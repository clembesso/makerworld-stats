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
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize as normPath, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { localDay } from "../public/lib/core.js";
import { clearData, loadDays, loadSecrets, loadSettings, loadState, saveSettings, DATA_DIR } from "./store.js";
import { runSnapshot } from "./snapshot.js";
import { forget, loginCode, loginPassword, loginTfa, useToken } from "./bambu-auth.js";
import { checkPassword, ensureSetup, isSetUp, newSession, readSession, sessionCookie, setPassword, clearCookie, throttle } from "./auth.js";

const PUBLIC = resolve(fileURLToPath(new URL("../public", import.meta.url)));
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "0.0.0.0";
const MAX_BODY = 200_000;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2", ".ico": "image/x-icon" };
const SECURITY = {
  "Content-Security-Policy": "default-src 'self'; img-src 'self' https: data:; style-src 'self'; style-src-attr 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};
const log = (...a) => process.stdout.write(`[${new Date().toISOString()}] ${a.join(" ")}\n`);

/* ── helpers ──────────────────────────────────────────────────────────── */
function send(res, status, body, headers = {}) {
  const isJson = typeof body !== "string" && !Buffer.isBuffer(body);
  res.writeHead(status, { ...SECURITY, "Cache-Control": "no-store",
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
const secure = (req) => process.env.COOKIE_SECURE === "1" || req.headers["x-forwarded-proto"] === "https";
const clientIp = (req) => req.socket.remoteAddress || "?";

async function serveStatic(req, res, path) {
  const file = normPath(join(PUBLIC, path === "/" ? "index.html" : decodeURIComponent(path)));
  if (!file.startsWith(PUBLIC + "/")) return send(res, 404, "Not found");
  try {
    const body = await readFile(file);
    send(res, 200, body, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
  } catch {
    send(res, 404, "Not found");
  }
}

/* ── API ──────────────────────────────────────────────────────────────── */
const pendingMw = new Map();   // account → { kind, tfaKey, at } while a login waits for a code

async function status(req) {
  const secrets = await loadSecrets();
  const state = await loadState();
  return {
    setUp: isSetUp(secrets),
    signedIn: readSession(req, secrets),
    mw: secrets.mw ? { connected: true, account: secrets.mw.account, savedAt: secrets.mw.savedAt } : { connected: false },
    lastRun: state?.lastRun || null,
    lang: (await loadSettings()).lang,
  };
}

const routes = {
  "GET /api/status": async (req) => [200, await status(req)],

  // First start without DASHBOARD_PASSWORD: choose the page password with
  // the one-time setup code printed in the server log.
  "POST /api/setup": async (req, body) => {
    const secrets = await loadSecrets();
    if (isSetUp(secrets)) return [409, { error: "already_set_up" }];
    if (!throttle(clientIp(req))) return [429, { error: "too_many_attempts" }];
    if (str(body.setupCode, 64) !== secrets.setupCode) return [403, { error: "bad_setup_code" }];
    const password = str(body.password, 200);
    if (password.length < 8) return [400, { error: "password_too_short" }];
    await setPassword(password);
    return [200, { ok: true }, { "Set-Cookie": sessionCookie(await newSession(), secure(req)) }];
  },

  "POST /api/login": async (req, body) => {
    if (!throttle(clientIp(req))) return [429, { error: "too_many_attempts" }];
    if (!(await checkPassword(str(body.password, 200)))) return [403, { error: "bad_password" }];
    return [200, { ok: true }, { "Set-Cookie": sessionCookie(await newSession(), secure(req)) }];
  },

  "POST /api/logout": async (req) => [200, { ok: true }, { "Set-Cookie": clearCookie(secure(req)) }],
};

// Routes below need the page password.
const privateRoutes = {
  "GET /api/data": async () => {
    const [state, days, settings] = await Promise.all([loadState(), loadDays(), loadSettings()]);
    if (!state || !state.latest) return [200, { settings, state: null, days: {} }];
    const { inst: _inst, ...rest } = state;   // full instance counters: not needed by the page
    return [200, { settings, state: rest, days }];
  },
  "POST /api/refresh": async () => [200, await runSnapshot()],
  "GET /api/settings": async () => [200, await loadSettings()],
  "POST /api/settings": async (req, body) => [200, await saveSettings(body)],

  "POST /api/mw/login": async (req, body) => {
    if (!throttle(clientIp(req))) return [429, { error: "too_many_attempts" }];
    const account = str(body.account, 200), password = typeof body.password === "string" ? body.password.slice(0, 200) : "";
    if (!account || !password) return [400, { error: "missing_fields" }];
    return [200, await loginPassword(account, password, pendingMw)];
  },
  "POST /api/mw/code": async (req, body) => {
    if (!throttle(clientIp(req))) return [429, { error: "too_many_attempts" }];
    const account = str(body.account, 200), code = str(body.code, 20);
    const p = pendingMw.get(account);
    if (!p || Date.now() - p.at > 15 * 60000) return [400, { error: "start_again" }];
    const r = p.kind === "tfa" ? await loginTfa(account, p.tfaKey, code) : await loginCode(account, code);
    if (r.ok) pendingMw.delete(account);
    return [200, r];
  },
  "POST /api/mw/token": async (req, body) => {
    const token = str(body.token, 4000);
    if (!token) return [400, { error: "missing_fields" }];
    try {
      return [200, await useToken(token)];
    } catch {
      return [200, { ok: false, error: "bad_token" }];
    }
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
      return serveStatic(req, res, url.pathname);
    }
    const open = routes[key], priv = privateRoutes[key];
    if (!open && !priv) return send(res, 404, { error: "not_found" });
    if (priv && !readSession(req, await loadSecrets())) return send(res, 401, { error: "sign_in" });
    const body = req.method === "POST" ? await readBody(req) : null;
    const [status, payload, headers] = await (open || priv)(req, body);
    send(res, status, payload, headers);
  } catch (err) {
    if (err.status) return send(res, err.status, { error: err.message });
    log("error on", key, String(err.message || err).slice(0, 200));
    send(res, 500, { error: "internal" });
  }
});

/* ── daily snapshot at 12:00 (server time zone) ───────────────────────── */
function msToNextNoon(now = new Date()) {
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  if (d <= now) d.setDate(d.getDate() + 1);
  return d - now;
}

async function daily() {
  const r = await runSnapshot();
  log("daily snapshot:", r.ok ? `ok (points ${r.points})` : `failed (${r.error})`);
}

function schedule() {
  setTimeout(() => { daily().finally(schedule); }, msToNextNoon());
}

/* Started after 12:00 without today's snapshot: take it now. */
async function catchUp() {
  const state = await loadState();
  const ranToday = state?.lastRun?.ok && localDay(new Date(state.lastRun.t * 1000)) === localDay(new Date());
  if (!ranToday && new Date().getHours() >= 12 && (await loadSecrets()).mw) await daily();
}

const setupCode = await ensureSetup();
if (setupCode) log(`First start: open the page and use this setup code to choose the page password: ${setupCode}`);
server.listen(PORT, HOST, () => {
  log(`MakerWorld Stats on http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT} (data in ${DATA_DIR}, time zone ${Intl.DateTimeFormat().resolvedOptions().timeZone})`);
  schedule();
  catchUp().catch((err) => log("catch-up failed:", err.message));
});
