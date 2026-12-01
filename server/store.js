/*
 * Files in DATA_DIR (default ./data), written atomically:
 *
 *   settings.json   user settings (see public/lib/settings.js)
 *   state.json      { uid, bills, titles, points, latest, inst, exchangeMark, lastRun }
 *   days.json       { "YYYY-MM-DD": { t, p, d, ic } }   one snapshot per day
 *   secrets.json    page password hash, session key, MakerWorld token (mode 600)
 */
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
function writeJson(name, value, mode = 0o644) {
  const prev = queues.get(name) || Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    await mkdir(DATA_DIR, { recursive: true });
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

export const loadSecrets = () => readJson("secrets.json", {});
export const saveSecrets = (s) => writeJson("secrets.json", s, 0o600);

/* Forget the account's data (settings and secrets are kept). */
export async function clearData() {
  await Promise.all([writeJson("state.json", null), writeJson("days.json", {})]);
}
