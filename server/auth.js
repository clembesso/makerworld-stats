/*
 * Page password and sessions.
 *
 * - The password is DASHBOARD_PASSWORD, or one chosen at first start with a
 *   one-time setup code printed in the server log. It is kept as a scrypt hash.
 * - A session is a signed cookie (HMAC-SHA256, 30 days, HttpOnly,
 *   SameSite=Strict). Changing the password invalidates every session.
 */
import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { loadSecrets, saveSecrets } from "./store.js";

const scrypt = promisify(scryptCb);
const COOKIE = "mws_session";
const DAYS = 30;

const hash = async (password, salt) => (await scrypt(password, salt, 64)).toString("hex");
export const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

export const isSetUp = (secrets) => Boolean(process.env.DASHBOARD_PASSWORD || secrets.passwordHash);

/* Creates the session key, and a setup code when no password exists yet. */
export async function ensureSetup() {
  const secrets = await loadSecrets();
  let changed = false;
  if (!secrets.sessionKey) { secrets.sessionKey = randomBytes(32).toString("hex"); changed = true; }
  if (!isSetUp(secrets) && !secrets.setupCode) { secrets.setupCode = randomBytes(5).toString("hex"); changed = true; }
  if (changed) await saveSecrets(secrets);
  return isSetUp(secrets) ? null : secrets.setupCode;
}

export async function setPassword(password) {
  const secrets = await loadSecrets();
  const salt = randomBytes(16).toString("hex");
  secrets.passwordHash = `${salt}:${await hash(password, salt)}`;
  secrets.sessionKey = randomBytes(32).toString("hex");
  delete secrets.setupCode;
  await saveSecrets(secrets);
}

export async function checkPassword(password) {
  if (!password) return false;
  if (process.env.DASHBOARD_PASSWORD) return same(password, process.env.DASHBOARD_PASSWORD);
  const secrets = await loadSecrets();
  if (!secrets.passwordHash) return false;
  const [salt, h] = secrets.passwordHash.split(":");
  return same(await hash(password, salt), h);
}

const sign = (key, payload) => createHmac("sha256", key).update(payload).digest("hex");

export async function newSession() {
  const { sessionKey } = await loadSecrets();
  const payload = `${Math.floor(Date.now() / 1000) + DAYS * 86400}.${randomBytes(8).toString("hex")}`;
  return `${payload}.${sign(sessionKey, payload)}`;
}

export function readSession(req, secrets) {
  const raw = (req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith(COOKIE + "="));
  if (!raw || !secrets.sessionKey) return false;
  const value = raw.slice(COOKIE.length + 1);
  const i = value.lastIndexOf(".");
  if (i < 0) return false;
  const payload = value.slice(0, i), mac = value.slice(i + 1);
  if (!same(mac, sign(secrets.sessionKey, payload))) return false;
  return Number(payload.split(".")[0]) > Date.now() / 1000;
}

const attrs = (secure) => `Path=/; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
export const sessionCookie = (value, secure) => `${COOKIE}=${value}; Max-Age=${DAYS * 86400}; ${attrs(secure)}`;
export const clearCookie = (secure) => `${COOKIE}=; Max-Age=0; ${attrs(secure)}`;

/* At most 10 password or code attempts per address per 10 minutes, and 100
   in all: even if the addresses are wrong (a proxy without TRUST_PROXY, or
   forged ones), nobody can try passwords at speed. */
const attempts = new Map();
const ALL = "*all*";
function count(key, now, windowMs) {
  const list = (attempts.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now);
  attempts.set(key, list);
  return list.length;
}
export function throttle(ip, max = 10, windowMs = 600000, maxAll = 100) {
  const now = Date.now();
  if (attempts.size > 1000) for (const [k, v] of attempts) if (now - v.at(-1) >= windowMs) attempts.delete(k);
  const mine = count(String(ip), now, windowMs);
  const all = count(ALL, now, windowMs);
  return mine <= max && all <= maxAll;
}
export const resetThrottle = () => attempts.clear();
