/*
 * One reading of the account: public counters + points history. Run every day
 * at 12:00 in the time zone `timeZone` (default: the process's, i.e. TZ) and on demand from the dashboard.
 *
 * The day's snapshot is the 12:00 one, so the recap always runs from noon the
 * day before to noon today. A reading on demand refreshes the points and the
 * models but writes the day's counters only when that day has none yet and it
 * is past 12:00 (missed run), or when nothing was recorded at all. Pass
 * `{ daily: true }` from the 12:00 job: it always writes the day.
 *
 * `createSnapshot(store, { refresh })` works with any storage that has the
 * functions of store.js (files here, a database elsewhere). `runSnapshot` is
 * the one this server uses, with files in DATA_DIR.
 */
import { compactBill, designRow, instanceChanges, isCardExchange, localDay, mergeBills, profileRow } from "../public/lib/core.js";
import { ApiError, createClient } from "./mw-api.js";
import { refreshAccess } from "./bambu-auth.js";
import * as fileStore from "./store.js";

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

/* Full identity of a history line, to the second. A reward that arrives
   while the pages are read pushes every line down by one: the last line of a
   page then comes back first on the next page. The same line read twice in
   one run is that shift, not a second reward. */
export const hitKey = (h) => {
  const d = h.designRewardV2 || {}, i = h.instanceRewardV2 || {};
  return [h.type, h.pointTime, h.createTime, h.pointChangeRegular, h.pointChangeExclusive, h.pointChange,
    d.id, d.earningTime, i.designId, i.instanceId, i.earningTime].join("|");
};

export async function readBills(client, known) {
  const newest = known.length ? known[0][0] : "";
  const fresh = [], seen = new Set();
  for (let offset = 0; offset < 20000; offset += 50) {
    const page = await client.bills(offset);
    const hits = page.hits || [];
    for (const h of hits) {
      const k = hitKey(h);
      if (seen.has(k)) continue;
      seen.add(k);
      fresh.push(compactBill(h));
    }
    if (!hits.length || offset + 50 >= (page.total || 0) || (newest && compactBill(hits.at(-1))[0] < newest)) break;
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
async function creditExchanges(store, state, bills) {
  const settings = await store.loadSettings();
  const ex = bills.map(([t, k, v]) => ({ t, k, v: +v })).filter((b) => isCardExchange(b, settings.cardPoints));
  const newest = ex.length ? ex[0].t : "";
  if (state.exchangeMark == null) return newest;
  const fresh = ex.filter((b) => b.t > state.exchangeMark);
  if (fresh.length) {
    const cards = fresh.reduce((s, b) => s + Math.max(1, Math.round(-b.v / settings.cardPoints)), 0);
    await store.saveSettings({ ...settings, held: settings.held + cards * settings.cardValue });
  }
  return newest || state.exchangeMark;
}

/* One reading at a time per store: concurrent callers share the same run. */
export function createSnapshot(store, { refresh = async () => false, timeZone } = {}) {
  let running = null;
  return function run(opts) {
    if (!running) {
      running = (async () => {
        const o = { timeZone, ...opts };
        const first = await doRun(store, o);
        // Expired access token: try the refresh token once, then read again.
        const expired = first.error === "not_logged_in" || first.points === "not_logged_in";
        if (expired && await refresh().catch(() => false)) return doRun(store, o);
        return first;
      })().finally(() => { running = null; });
    }
    return running;
  };
}

export const runSnapshot = createSnapshot(fileStore, { refresh: refreshAccess });

/* Hour of the day (0-23) in `timeZone`. */
function localHour(date, timeZone) {
  try {
    return +new Intl.DateTimeFormat("en-GB", { timeZone: timeZone || undefined, hour: "2-digit", hourCycle: "h23" }).format(date);
  } catch {
    return date.getHours();
  }
}

async function doRun(store, { now = Date.now(), timeZone, daily = false } = {}) {
  const nowSec = Math.floor(now / 1000);
  let state = await store.loadState();
  try {
    const { mw } = await store.loadSecrets();
    if (!mw || !mw.token) throw new ApiError("not_connected");
    const client = createClient(mw.token);
    /* Expired sign-in on an account already followed: the counters are
       public, so the day is still recorded; only the points wait. */
    let me, signedIn = true;
    try {
      me = await client.me();
    } catch (err) {
      if (!(err instanceof ApiError && err.code === "not_logged_in" && state?.uid)) throw err;
      signedIn = false;
      const l = state.latest || {};
      me = { uid: state.uid, name: l.name, avatar: l.avatar, point: state.points?.balance };
    }
    const uid = me.uid || Number(me.uidStr);
    if (!uid) throw new ApiError("not_logged_in", "no uid");

    const [designs, instances, profile, pref] = await Promise.all([
      client.designs(uid), client.instances(uid),
      client.profile(uid).catch(() => me),
      signedIn ? client.preference().catch(() => ({})) : { handle: state.latest?.handle },
    ]);

    let days = await store.loadDays();
    // Another account than before: start a fresh history.
    if (state && state.uid && state.uid !== uid) { state = null; days = {}; }
    state = state || { uid, bills: [], titles: {}, points: {}, inst: null, exchangeMark: null };
    state.uid = uid;

    const day = localDay(new Date(now), timeZone);
    const writeDay = daily || !Object.keys(days).length || (!days[day] && localHour(new Date(now), timeZone) >= 12);
    const full = Object.fromEntries(instances.map((i) => [String(i.id), [i.downloadCount || 0, i.printCount || 0]]));
    const { ic, inst } = nextInstances(state.inst, day, full);
    if (writeDay) state.inst = inst;

    let status = signedIn ? "ok" : "not_logged_in";
    if (signedIn) {
      try {
        state.bills = await readBills(client, state.bills || []);
      } catch (err) {
        status = err.code || "error";
      }
    }
    state.points = {
      status,
      read_at: status === "ok" ? nowSec : state.points?.read_at || null,
      balance: typeof me.point === "number" ? me.point : null,
    };
    if (status === "ok") state.exchangeMark = await creditExchanges(store, state, state.bills);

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
    state.lastRun = { t: nowSec, ok: true };
    if (writeDay) {
      days[day] = { t: nowSec, p: state.latest.profile, ic, d: Object.fromEntries(designs.map((d) => [String(d.id), designRow(d)])) };
      await store.saveDays(days);
    }
    await store.saveState(state);
    return { ok: true, uid, points: status };
  } catch (err) {
    const code = err instanceof ApiError ? err.code : "internal";
    if (state) {
      state.lastRun = { t: nowSec, ok: false, code };
      await store.saveState(state).catch(() => {});   // full disk etc.: still answer
    }
    return { ok: false, error: code, detail: String(err.message || err).slice(0, 200) };
  }
}
