/*
 * Files in DATA_DIR (default ./data), written atomically:
 *
 *   settings.json   user settings (see public/lib/settings.js)
 *   state.json      { uid, bills, titles, points, latest, inst, exchangeMark, lastRun }
 *   days.json       { "YYYY-MM-DD": { t, p, d, ic } }   one snapshot per day
 *   secrets.json    page password hash, session key, MakerWorld token,
 *                   encrypted (AES-256-GCM) and readable by its owner only
 *   secret.key      the encryption key, unless SECRET_KEY or SECRET_KEY_FILE
 *                   gives it from outside the data folder (better)
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile, chmod } from "node:fs/promises";
import { join, resolve } from "node:path";
import { normalize } from "../public/lib/settings.js";

export const DATA_DIR = resolve(process.env.DATA_DIR || "data");

async function readJson(name, fallback) {
  try {
    return JSON.parse(await readFile(join(DATA_DIR, name), "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return fallback;
    throw err;
  }
}

// One write at a time per file, through a temporary file then a rename.
const queues = new Map();
// Every file is readable by the server's user only: the history is private too.
function writeJson(name, value, mode = 0o600) {
  const prev = queues.get(name) || Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
    const tmp = join(DATA_DIR, `.${name}.${process.pid}.tmp`);
    await writeFile(tmp, JSON.stringify(value), { mode });
    await chmod(tmp, mode);
    await rename(tmp, join(DATA_DIR, name));
  });
  queues.set(name, next);
  return next;
}

export const loadSettings = async () => normalize(await readJson("settings.json", {}));
export const saveSettings = async (s) => { const clean = normalize(s); await writeJson("settings.json", clean); return clean; };

export const loadState = () => readJson("state.json", null);
export const saveState = (s) => writeJson("state.json", s);

export const loadDays = () => readJson("days.json", {});
export const saveDays = (d) => writeJson("days.json", d);

/* ── secrets, encrypted at rest ──────────────────────────────────────────
   Someone who copies secrets.json alone (a backup, a shared folder) cannot
   read the MakerWorld token. Keep the key elsewhere (SECRET_KEY or
   SECRET_KEY_FILE) so that the data folder alone is not enough either. */
let keyPromise = null;
function secretKey() {
  keyPromise ||= (async () => {
    let raw = process.env.SECRET_KEY || "";
    if (!raw && process.env.SECRET_KEY_FILE) raw = (await readFile(process.env.SECRET_KEY_FILE, "utf8")).trim();
    if (!raw) {
      const file = join(DATA_DIR, "secret.key");
      try {
        raw = (await readFile(file, "utf8")).trim();
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
        raw = randomBytes(32).toString("hex");
        await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
        await writeFile(file, raw + "\n", { mode: 0o600, flag: "wx" }).catch(async (e) => {
          if (e.code !== "EEXIST") throw e;
          raw = (await readFile(file, "utf8")).trim();   // created meanwhile
        });
      }
    }
    if (raw.length < 16) throw new Error("SECRET_KEY must be at least 16 characters");
    return createHash("sha256").update(raw).digest();
  })();
  keyPromise.catch(() => { keyPromise = null; });
  return keyPromise;
}

export async function seal(value) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", await secretKey(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return { v: 1, alg: "aes-256-gcm", data: Buffer.concat([iv, c.getAuthTag(), body]).toString("base64") };
}

export async function unseal(box) {
  const buf = Buffer.from(box.data, "base64");
  const d = createDecipheriv("aes-256-gcm", await secretKey(), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  try {
    return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8"));
  } catch {
    throw new Error("secrets.json cannot be decrypted: wrong SECRET_KEY or secret.key");
  }
}

export async function loadSecrets() {
  const raw = await readJson("secrets.json", {});
  return raw && raw.alg === "aes-256-gcm" ? unseal(raw) : raw || {};
}
export const saveSecrets = async (s) => writeJson("secrets.json", await seal(s), 0o600);

/* Folders created by older versions were readable by other users. */
export async function lockDataDir() {
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") await chmod(DATA_DIR, 0o700).catch(() => {});
}

/* Files written by older versions kept the secrets in clear: encrypt them. */
export async function sealOldSecrets() {
  const raw = await readJson("secrets.json", null);
  if (raw && raw.alg !== "aes-256-gcm") { await saveSecrets(raw); return true; }
  return false;
}

/* Forget the account's data (settings and secrets are kept). */
export async function clearData() {
  await Promise.all([writeJson("state.json", null), writeJson("days.json", {})]);
}
