/*
 * MakerWorld Stats, self-hosted: a small web server with no dependency.
 *
 *   PORT                 port to listen on (default 8080)
 *   HOST                 address to listen on (default 0.0.0.0)
 *   DATA_DIR             where data is kept (default ./data)
 *   TZ                   time zone of the daily 12:00 snapshot (e.g. Europe/Paris)
 *   DASHBOARD_PASSWORD   page password (otherwise chosen at first start)
 *   COOKIE_SECURE        "1" to force Secure cookies (set automatically behind
 *                        an HTTPS proxy that sends X-Forwarded-Proto)
 *   TRUST_PROXY          number of reverse proxies in front (e.g. "1" behind
 *                        nginx, Caddy, Traefik): attempt limits then count per
 *                        visitor, read from the address the proxy adds
 *   SECRET_KEY           key that encrypts secrets.json (or SECRET_KEY_FILE,
 *                        a file holding it). Default: DATA_DIR/secret.key
 *   NOTIFY_URL           optional alert when the daily snapshot fails (ntfy,
 *                        Discord or Slack webhook, any plain-text POST URL)
 *   DEMO                 "1" for an invented account, without password (try-out
 *                        and screenshots only, on an empty DATA_DIR)
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize as normPath, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { localDay } from "../public/lib/core.js";
import { clearData, loadDays, loadSecrets, loadSettings, loadState, saveSettings, saveState, sealOldSecrets, lockDataDir, DATA_DIR } from "./store.js";
import { alertFor, send as notify } from "./notify.js";
import { runSnapshot } from "./snapshot.js";
import { seedDemo } from "./demo.js";
import { forget, loginCode, loginPassword, loginTfa, useToken } from "./bambu-auth.js";
import { checkPassword, clearCookie, ensureSetup, isSetUp, newSession, readSession, same, sessionCookie, setPassword, throttle } from "./auth.js";
import { clientIp, proxyHops } from "./client-ip.js";

const PUBLIC = resolve(fileURLToPath(new URL("../public", import.meta.url)));
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "0.0.0.0";
const MAX_BODY = 200_000;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2", ".ico": "image/x-icon" };
const SECURITY = {
  "Content-Security-Policy": "default-src 'self'; object-src 'none'; img-src 'self' https: data:; style-src 'self'; style-src-attr 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
};
const DEMO = process.env.DEMO === "1";
const signedIn = (req, secrets) => DEMO || readSession(req, secrets);
const log = (...a) => process.stdout.write(`[${new Date().toISOString()}] ${a.join(" ")}\n`);
const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/* Nothing should stop the server: log what slipped through and carry on. */
process.on("unhandledRejection", (err) => log("unexpected error (kept running):", String(err?.stack || err).slice(0, 500)));
process.on("uncaughtException", (err) => log("unexpected error (kept running):", String(err?.stack || err).slice(0, 500)));

/* ── helpers ──────────────────────────────────────────────────────────── */
function send(res, status, body, headers = {}) {
  if (res.headersSent || res.destroyed) return;
  const isJson = typeof body !== "string" && !Buffer.isBuffer(body);
  // HTTPS through a proxy: browsers keep using HTTPS for a year.
  const hsts = res.req && secure(res.req) ? { "Strict-Transport-Security": "max-age=31536000" } : {};
  res.writeHead(status, { ...SECURITY, ...hsts, "Cache-Control": "no-store",
    "Content-Type": isJson ? "application/json; charset=utf-8" : headers["Content-Type"] || "text/plain; charset=utf-8", ...headers });
  res.end(isJson ? JSON.stringify(body) : body);
}

async function readBody(req) {
  if (!(req.headers["content-type"] || "").startsWith("application/json")) throw Object.assign(new Error("json_required"), { status: 415 });
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw Object.assign(new Error("too_large"), { status: 413 });
    chunks.push(c);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
    return v;
  } catch {
    throw Object.assign(new Error("invalid_json"), { status: 400 });
  }
}

const str = (v, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const secure = (req) => process.env.COOKIE_SECURE === "1" || (proxyHops() > 0 && req.headers["x-forwarded-proto"] === "https");
let warnedProxy = false;
const ip = (req) => {
  if (!warnedProxy && !proxyHops() && req.headers["x-forwarded-for"]) {
    warnedProxy = true;
    log("This server seems to be behind a reverse proxy: set TRUST_PROXY=1 so that attempt limits count per visitor.");
  }
  return clientIp(req);
};

async function serveStatic(req, res, path) {
  let rel;
  try { rel = path === "/" ? "index.html" : decodeURIComponent(path); } catch { return send(res, 404, "Not found"); }
  const file = normPath(join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + sep)) return send(res, 404, "Not found");   // sep: "\\" on Windows
  try {
    const body = await readFile(file);
    send(res, 200, body, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
  } catch {
    send(res, 404, "Not found");
  }
}

/* ── API ──────────────────────────────────────────────────────────────── */
const pendingMw = new Map();   // account → { kind, tfaKey, at } while a login waits for a code

/* Visitors who are not signed in only learn whether the page is set up. */
async function status(req) {
  const secrets = await loadSecrets();
  const ok = signedIn(req, secrets);
  const base = { setUp: DEMO || isSetUp(secrets), signedIn: ok, lang: (await loadSettings()).lang };
  if (!ok) return base;
  const state = await loadState();
  return {
    ...base,
    mw: DEMO ? { connected: true, account: "demo" } : secrets.mw ? { connected: true, account: secrets.mw.account, savedAt: secrets.mw.savedAt } : { connected: false },
    lastRun: state?.lastRun || null,
  };
}

const routes = {
  "GET /api/status": async (req) => [200, await status(req)],

  // First start without DASHBOARD_PASSWORD: choose the page password with
  // the one-time setup code printed in the server log.
  "POST /api/setup": async (req, body) => {
    const secrets = await loadSecrets();
    if (isSetUp(secrets)) return [409, { error: "already_set_up" }];
    if (!throttle(ip(req))) return [429, { error: "too_many_attempts" }];
    if (!secrets.setupCode || !same(str(body.setupCode, 64), secrets.setupCode)) return [403, { error: "bad_setup_code" }];
    const password = str(body.password, 200);
    if (password.length < 8) return [400, { error: "password_too_short" }];
    await setPassword(password);
    return [200, { ok: true }, { "Set-Cookie": sessionCookie(await newSession(), secure(req)) }];
  },

  "POST /api/login": async (req, body) => {
    if (!throttle(ip(req))) return [429, { error: "too_many_attempts" }];
    if (!(await checkPassword(str(body.password, 200)))) return [403, { error: "bad_password" }];
    return [200, { ok: true }, { "Set-Cookie": sessionCookie(await newSession(), secure(req)) }];
  },

  "POST /api/logout": async (req) => [200, { ok: true }, { "Set-Cookie": clearCookie(secure(req)) }],
};

// Routes below need the page password.
const privateRoutes = {
  "GET /api/data": async () => {
    const [state, days, settings] = await Promise.all([loadState(), loadDays(), loadSettings()]);
    if (!state || !state.latest) return [200, { settings, state: null, days: {}, timeZone: TIME_ZONE }];
    const { inst: _inst, ...rest } = state;   // full instance counters: not needed by the page
    return [200, { settings, state: rest, days, timeZone: TIME_ZONE }];
  },
  "POST /api/refresh": async () => [200, DEMO ? { ok: true, demo: true } : await runSnapshot({ timeZone: TIME_ZONE })],
  "GET /api/settings": async () => [200, await loadSettings()],
  "POST /api/settings": async (req, body) => [200, await saveSettings(body)],

  "POST /api/mw/login": async (req, body) => {
    if (!throttle(ip(req))) return [429, { error: "too_many_attempts" }];
    const account = str(body.account, 200), password = typeof body.password === "string" ? body.password.slice(0, 200) : "";
    if (!account || !password) return [400, { error: "missing_fields" }];
    return [200, await loginPassword(account, password, pendingMw)];
  },
  "POST /api/mw/code": async (req, body) => {
    if (!throttle(ip(req))) return [429, { error: "too_many_attempts" }];
    const account = str(body.account, 200), code = str(body.code, 20);
    for (const [k, v] of pendingMw) if (Date.now() - v.at > 15 * 60000) pendingMw.delete(k);
    const p = pendingMw.get(account);
    if (!p) return [400, { error: "start_again" }];
    const r = p.kind === "tfa" ? await loginTfa(account, p.tfaKey, code) : await loginCode(account, code);
    if (r.ok) pendingMw.delete(account);
    return [200, r];
  },
  "POST /api/mw/token": async (req, body) => {
    if (!throttle(ip(req))) return [429, { error: "too_many_attempts" }];
    const token = str(body.token, 4000);
    if (!token) return [400, { error: "missing_fields" }];
    return [200, await useToken(token)];
  },
  "POST /api/mw/logout": async () => { await forget(); return [200, { ok: true }]; },

  "GET /api/export": async () => {
    const [state, days, settings] = await Promise.all([loadState(), loadDays(), loadSettings()]);
    return [200, { exported_at: new Date().toISOString(), settings, state, days }];
  },
  "POST /api/clear": async () => { await clearData(); return [200, { ok: true }]; },
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const key = `${req.method} ${url.pathname}`;
  try {
    if (!url.pathname.startsWith("/api/")) {
      if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");
      return await serveStatic(req, res, url.pathname);
    }
    const open = routes[key], priv = privateRoutes[key];
    if (!open && !priv) return send(res, 404, { error: "not_found" });
    if (priv && !signedIn(req, await loadSecrets())) return send(res, 401, { error: "sign_in" });
    if (DEMO && key.startsWith("POST /api/mw/")) return send(res, 403, { error: "demo" });
    const body = req.method === "POST" ? await readBody(req) : null;
    const [status, payload, headers] = await (open || priv)(req, body);
    send(res, status, payload, headers);
  } catch (err) {
    if (err.status) return send(res, err.status, { error: err.message });
    log("error on", key, String(err.message || err).slice(0, 200));
    send(res, 500, { error: "internal" });
  }
});
// Malformed requests and dropped connections: answer or close, never crash.
server.on("clientError", (err, socket) => {
  if (socket.writable && !socket.destroyed) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
  else socket.destroy();
});
server.on("error", (err) => {
  log(err.code === "EADDRINUSE" ? `Port ${PORT} is already used by another program: set PORT to another number.` : `server error: ${err.message}`);
  process.exit(1);
});

/* ── daily snapshot at 12:00 (server time zone) ───────────────────────── */
function msToNextNoon(now = new Date()) {
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  if (d <= now) d.setDate(d.getDate() + 1);
  return d - now;
}

async function daily() {
  const r = await runSnapshot({ timeZone: TIME_ZONE });
  log("daily snapshot:", r.ok ? `ok (points ${r.points})` : `failed (${r.error})`);
  if (!process.env.NOTIFY_URL) return;
  try {
    const state = await loadState();
    if (!state) return; // nothing set up yet
    const { message, reported } = alertFor(r, state?.alerted ?? null, (await loadSettings()).lang);
    if (!message) return;
    await notify(message);
    log("alert sent:", message);
    await saveState({ ...(await loadState()), alerted: reported });
  } catch (err) {
    log("alert not sent:", err.message);
  }
}

function schedule() {
  setTimeout(() => {
    daily().catch((err) => log("daily snapshot failed:", err.message)).finally(schedule);
  }, msToNextNoon());
}

/* Started after 12:00 without today's snapshot: take it now. */
async function catchUp() {
  if (DEMO) return;
  const state = await loadState();
  const ranToday = state?.lastRun?.ok && localDay(new Date(state.lastRun.t * 1000), TIME_ZONE) === localDay(new Date(), TIME_ZONE);
  if (!ranToday && new Date().getHours() >= 12 && (await loadSecrets()).mw) await daily();
}

let setupCode = null;
try {
  if (DEMO) {
    await seedDemo();
    log("DEMO mode: invented account, no page password. Do not use with real data.");
  } else {
    await lockDataDir();
    if (await sealOldSecrets()) log("secrets.json is now encrypted.");
    setupCode = await ensureSetup();
  }
} catch (err) {
  log(`Cannot start: ${err.message}`);
  process.exit(1);
}
if (setupCode) log(`First start: open the page and use this setup code to choose the page password: ${setupCode}`);
server.listen(PORT, HOST, () => {
  log(`MakerWorld Stats on http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT} (data in ${DATA_DIR}, time zone ${TIME_ZONE})`);
  schedule();
  catchUp().catch((err) => log("catch-up failed:", err.message));
});
