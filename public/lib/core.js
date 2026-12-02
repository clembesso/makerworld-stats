/*
 * Pure functions shared by the background worker, the dashboard and the tests.
 * No browser API in here.
 */

export const DAY_MS = 86400000;

const TYPES = {
  design_reward_v2: "d", design_reward: "d",
  instance_reward_v2: "i", instance_reward: "i",
  exchange: "x", boost_exchange_point: "b",
};

/* ── dates (YYYY-MM-DD strings) ───────────────────────────────────────────
   One time zone for everything: the server's (TZ), which also sets the hour
   of the daily snapshot. The page gets it from the server, so a browser in
   another zone shows the same days. Without a zone: the local one. */
const dayFormats = new Map();
export function localDay(date, timeZone) {
  const key = timeZone || "";
  if (!dayFormats.has(key)) {
    let f;
    try { f = new Intl.DateTimeFormat("sv-SE", { timeZone: timeZone || undefined, year: "numeric", month: "2-digit", day: "2-digit" }); }
    catch { f = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" }); }
    dayFormats.set(key, f);
  }
  return dayFormats.get(key).format(date);
}
export const billDate = (t) => new Date(t.replace(" ", "T") + ":00Z");
export const dOf = (s) => new Date(s + "T12:00:00Z");
export const addDays = (s, n) => new Date(dOf(s).getTime() + n * DAY_MS).toISOString().slice(0, 10);
export const diffDays = (a, b) => Math.round((dOf(b) - dOf(a)) / DAY_MS);

/* ── API rows → compact rows ──────────────────────────────────────────── */
// [likes, favourites, prints, downloads, comments, boosts]
export function designRow(d) {
  return [d.likeCount || 0, d.collectionCount || 0, d.printCount || 0,
    d.downloadCount || 0, d.commentCount || 0, d.boostCnt || 0];
}

// [followers, likes received, favourites received, model downloads,
//  model prints, profile downloads, profile prints]
export function profileRow(p) {
  const c = p.MWCount || {};
  return [p.fanCount || 0, p.likeCount || 0, p.collectionCount || 0,
    c.myDesignDownloadCount || 0, c.myDesignPrintCount || 0,
    c.myInstanceDownloadCount || 0, c.myInstancePrintCount || 0];
}

// Two identical rewards in the same minute exist: 9, 9.0 and "9" share a key.
export const billKey = ([when, kind, value, design, inst]) =>
  `${when}|${kind}|${Number(value).toFixed(2)}|${design}|${inst}`;

// [ "YYYY-MM-DD HH:MM" (UTC), kind, points, designId, instanceId ]
export function compactBill(h) {
  const d = h.designRewardV2 || {};
  const i = h.instanceRewardV2 || {};
  const value = Math.round(((h.pointChangeRegular || 0) + (h.pointChangeExclusive || 0)) * 100) / 100;
  return [String(h.pointTime || h.createTime || "").slice(0, 16).replace("T", " "), TYPES[h.type] || "o", value,
    d.id || i.designId || "", i.instanceId || ""];
}

/* Merge freshly read rows into the known ones, counting duplicates instead of
   blindly dropping them. Newest first. */
export function mergeBills(known, fresh) {
  const have = new Map();
  for (const r of known) have.set(billKey(r), (have.get(billKey(r)) || 0) + 1);
  const added = [];
  for (const r of fresh) {
    const k = billKey(r);
    if (have.get(k)) have.set(k, have.get(k) - 1);
    else added.push(r);
  }
  return [...known, ...added].sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
}

/* Print profiles whose counters moved between two full readings. */
export function instanceChanges(before, after) {
  if (!before || !after) return {};
  const out = {};
  for (const [id, [dl, pr]] of Object.entries(after)) {
    const [bdl, bpr] = before[id] || [0, 0];
    if (dl !== bdl || pr !== bpr) out[id] = [dl - bdl, pr - bpr];
  }
  return out;
}

/* ── statistics ───────────────────────────────────────────────────────── */
export const quantile = (arr, q) => {
  const a = [...arr].sort((x, y) => x - y);
  const i = (a.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return a[lo] + (a[hi] - a[lo]) * (i - lo);
};

export function niceStep(raw) {
  if (raw <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

// Recurring income: daily rewards (models, profiles) and converted boosts.
export const isIncome = (k) => k === "d" || k === "i" || k === "b";

export function dailyIncome(bills, from, to) {
  const m = {};
  for (const b of bills) if (isIncome(b.k) && b.day >= from && b.day <= to) m[b.day] = (m[b.day] || 0) + b.v;
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(m[d] || 0);
  return out;
}

/* Monte-Carlo with 7-day blocks: keeps good and bad weeks together instead
   of shuffling single days. Blocks wrap around the series (end → start) so
   every day weighs the same, even on a short history. */
export function forecast(income, need, { horizon = 400, runs = 4000, keepPaths = 600, rand = Math.random } = {}) {
  const n = income.length, hits = [], paths = [];
  const B = 7;
  const mean = income.reduce((a, b) => a + b, 0) / Math.max(1, n);
  for (let r = 0; r < runs; r++) {
    let sum = 0, day = 0, hit = need <= 0 ? 0 : null;
    const path = r < keepPaths ? [] : null;
    while (day < horizon && n && mean > 0) {
      const s = Math.floor(rand() * n);
      for (let k = 0; k < B && day < horizon; k++, day++) {
        sum += income[(s + k) % n];
        if (path) path.push(sum);
        if (hit == null && sum >= need) hit = day + 1;
      }
      if (hit != null && !path) break;
    }
    hits.push(hit ?? Infinity);
    if (path) paths.push(path);
  }
  return { hits, paths };
}

/* Same weekly draw, long horizon, several thresholds at once: for each
   threshold, the day each run reaches it. */
export function forecastMulti(income, needs, { horizon = 3650, runs = 2000, rand = Math.random } = {}) {
  const n = income.length, B = 7, out = needs.map(() => []);
  const order = needs.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const mean = income.reduce((a, b) => a + b, 0) / Math.max(1, n);
  for (let r = 0; r < runs; r++) {
    let sum = 0, day = 0, k = 0;
    while (k < order.length && order[k][0] <= 0) { out[order[k][1]].push(0); k++; }
    while (day < horizon && k < order.length && mean > 0) {
      const s = Math.floor(rand() * n);
      for (let j = 0; j < B && day < horizon; j++) {
        sum += income[(s + j) % n]; day++;
        while (k < order.length && sum >= order[k][0]) { out[order[k][1]].push(day); k++; }
      }
    }
    while (k < order.length) { out[order[k][1]].push(Infinity); k++; }
  }
  return out;
}

/* Gift-card exchanges: bills of kind "x" worth about one card or more. */
export const isCardExchange = (b, cardPoints) => b.k === "x" && b.v <= -cardPoints + 1;
