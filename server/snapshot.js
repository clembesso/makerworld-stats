/*
 * One reading of the account: public counters + points history, stored in
 * DATA_DIR. Run every day at 12:00 (server time zone) and on demand from the
 * dashboard; re-running the same day refreshes that day's snapshot.
 */
import { compactBill, designRow, instanceChanges, isCardExchange, localDay, mergeBills, profileRow } from "../public/lib/core.js";
import { ApiError, createClient } from "./mw-api.js";
import { refreshAccess } from "./bambu-auth.js";
import { loadDays, loadSecrets, loadSettings, loadState, saveDays, saveSettings, saveState } from "./store.js";

const MAX_TITLE_LOOKUPS = 40;
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

/* Instance counters move for a few profiles a day: store only the moves.
   `inst.prev` is the last full reading of an earlier day, so re-reading the
   same day still compares with the day before. */
export function nextInstances(inst, day, full) {
  const cur = inst || {};
  const base = cur.day === day ? cur.prev : cur.snap;
  return {
    ic: instanceChanges(base, full),
    inst: { day, snap: full, prev: cur.day === day ? cur.prev : (cur.snap || null) },
  };
}

async function readBills(client, known) {
  const newest = known.length ? known[0][0] : "";
  let fresh = [];
  for (let offset = 0; offset < 20000; offset += 50) {
    const page = await client.bills(offset);
    const rows = (page.hits || []).map(compactBill);
    fresh = fresh.concat(rows);
    if (!rows.length || offset + 50 >= (page.total || 0) || (newest && rows.at(-1)[0] < newest)) break;
  }
  return mergeBills(known, fresh);
}

async function titlesFor(client, ids, cache) {
  let n = 0;
  for (const id of ids) {
    if (cache[id] || n >= MAX_TITLE_LOOKUPS) continue;
    n++;
    try {
      const d = await client.design(id);
      cache[id] = { title: d.title || "", slug: d.slug || "", by: (d.designCreator || {}).name || "" };
    } catch {
      cache[id] = { title: "", slug: "", by: "" };
    }
  }
  return cache;
}

/* New gift-card exchanges raise "already held" in the settings. The first
   run only sets the mark: older exchanges are already spent. */
async function creditExchanges(state, bills) {
  const settings = await loadSettings();
  const ex = bills.map(([t, k, v]) => ({ t, k, v: +v })).filter((b) => isCardExchange(b, settings.cardPoints));
  const newest = ex.length ? ex[0].t : "";
  if (state.exchangeMark == null) return newest;
  const fresh = ex.filter((b) => b.t > state.exchangeMark);
  if (fresh.length) {
    const cards = fresh.reduce((s, b) => s + Math.max(1, Math.round(-b.v / settings.cardPoints)), 0);
    await saveSettings({ ...settings, held: settings.held + cards * settings.cardValue });
  }
  return newest || state.exchangeMark;
}

let running = null;
/* One reading at a time: concurrent callers share the same run. */
export function runSnapshot(opts) {
  if (!running) {
    running = (async () => {
      const first = await doRun(opts);
      // Expired access token: try the refresh token once, then read again.
      if (!first.ok && first.error === "not_logged_in" && await refreshAccess()) return doRun(opts);
      return first;
    })().finally(() => { running = null; });
  }
  return running;
}

async function doRun({ now = Date.now() } = {}) {
  const nowSec = Math.floor(now / 1000);
  let state = await loadState();
  try {
    const { mw } = await loadSecrets();
    if (!mw || !mw.token) throw new ApiError("not_connected");
    const client = createClient(mw.token);
    const me = await client.me();
    const uid = me.uid || Number(me.uidStr);
    if (!uid) throw new ApiError("not_logged_in", "no uid");

    const [designs, instances, profile, pref] = await Promise.all([
      client.designs(uid), client.instances(uid),
      client.profile(uid).catch(() => me),
      client.preference().catch(() => ({})),
    ]);

    let days = await loadDays();
    // Another account than before: start a fresh history.
    if (state && state.uid && state.uid !== uid) { state = null; days = {}; }
    state = state || { uid, bills: [], titles: {}, points: {}, inst: null, exchangeMark: null };
    state.uid = uid;

    const day = localDay(new Date(now));
    const full = Object.fromEntries(instances.map((i) => [String(i.id), [i.downloadCount || 0, i.printCount || 0]]));
    const { ic, inst } = nextInstances(state.inst, day, full);
    state.inst = inst;

    let status = "ok";
    try {
      state.bills = await readBills(client, state.bills || []);
    } catch (err) {
      status = err.code || "error";
    }
    state.points = {
      status,
      read_at: status === "ok" ? nowSec : state.points?.read_at || null,
      balance: typeof me.point === "number" ? me.point : null,
    };
    if (status === "ok") state.exchangeMark = await creditExchanges(state, state.bills);

    const own = new Set(designs.map((d) => String(d.id)));
    const cited = [...new Set(state.bills.map((r) => String(r[3])).filter((id) => id && !own.has(id)))].sort();
    state.titles = await titlesFor(client, cited, state.titles || {});

    state.latest = {
      t: nowSec, uid,
      handle: pref.handle || profile.handle || "",
      name: me.name || profile.name || "",
      avatar: me.avatar || profile.avatar || "",
      profile: profileRow({ ...me, ...profile, MWCount: { ...(me.MWCount || {}), ...(profile.MWCount || {}) } }),
      designs: designs.map((d) => pick(d, ["id", "title", "slug", "coverUrl", "createTime", "isExclusive",
        "likeCount", "collectionCount", "printCount", "downloadCount", "commentCount", "boostCnt"])),
      instances: instances.map((i) => pick(i, ["id", "designId", "title", "downloadCount", "printCount"])),
    };
    days[day] = { t: nowSec, p: state.latest.profile, ic, d: Object.fromEntries(designs.map((d) => [String(d.id), designRow(d)])) };
    state.lastRun = { t: nowSec, ok: true };
    await saveDays(days);
    await saveState(state);
    return { ok: true, uid, points: status };
  } catch (err) {
    const code = err instanceof ApiError ? err.code : "internal";
    if (state) { state.lastRun = { t: nowSec, ok: false, code }; await saveState(state); }
    return { ok: false, error: code, detail: String(err.message || err).slice(0, 200) };
  }
}
