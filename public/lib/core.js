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

/* ── next model rewards ───────────────────────────────────────────────────
   MakerWorld pays a model at fixed milestones of "downloads + 2 × prints":
   every 10 up to 50, every 25 up to 500, every 50 up to 1000, then every 100
   (the last one is a guess). At most one reward per evening, around 22:00
   UTC, for the activity up to the end of the day before (UTC): the counters
   of today play no part in tonight's points.
   Only "valid" downloads count, and that number is hidden. So each model
   keeps a probability for its margin (shown counter - valid counter),
   corrected every evening by what happened: a reward means the milestone was
   reached, no reward that it was probably not. Young models lose about 30 %
   of their counter, older ones almost nothing.
   `bills`: [{ k, v, design, t: "YYYY-MM-DD HH:MM" in UTC }],
   `days`: { day: { t, d: { id: row } } }, `readings`: more [{ t, d }]. */
export const stepScore = (row) => (row ? row[3] + 2 * row[2] : 0);
const DAY_S = 86400;
export const MILESTONES = [0];
while (MILESTONES.length < 1000) {
  const m = MILESTONES.at(-1);
  MILESTONES.push(m + (m < 50 ? 10 : m < 500 ? 25 : m < 1000 ? 50 : 100));
}
/* Midnight UTC that closes the day paid by a reward received at `sec`
   (a late payment can slip past midnight). */
const paidUntil = (sec) => Math.floor((sec - 6 * 3600) / DAY_S) * DAY_S;

/* Counter at the time `t`, between two readings ([[t, score]], sorted). */
function counterAt(points, t) {
  if (t < points[0][0] - 3600 || t > points.at(-1)[0]) return null;
  if (t <= points[0][0]) return points[0][1];
  const n = points.findIndex((p) => p[0] >= t);
  const [a, x] = points[n - 1], [b, y] = points[n];
  return x + (y - x) * (t - a) / Math.max(1, b - a);
}

/* `margin`: possible margin → probability. It may be slightly negative: the
   counters are read at other hours than MakerWorld's. */
const LOW = -12, SLIP = 0.03, LATE = 0.3;
function trackModel(points, paid, lastCut) {
  const first = Math.ceil((points[0][0] - 3600) / DAY_S) * DAY_S;
  if (first > lastCut || counterAt(points, first) == null) return null;
  const hits = new Set(paid);
  let raw = Math.round(counterAt(points, first));
  let k = paid.filter((c) => c < first).length;
  while (k > 0 && MILESTONES[k] > raw + 5) k--;   // rewards from older, denser rules
  let margin = new Map();
  for (let x = LOW; x <= raw; x++) {
    const valid = raw - x;
    if (valid >= MILESTONES[k] && valid < MILESTONES[k + 1]) margin.set(x, Math.exp(-Math.abs(x) / (0.2 * raw + 3)));
  }
  const normalize = () => {
    let sum = 0;
    for (const p of margin.values()) sum += p;
    for (const [x, p] of margin) if (p / sum < 1e-7) margin.delete(x); else margin.set(x, p / sum);
  };
  const spread = (shifts) => {
    const next = new Map();
    for (const [x, p] of margin) for (const [d, q] of shifts) if (x + d >= LOW) next.set(x + d, (next.get(x + d) || 0) + p * q);
    margin = next;
  };
  const move = (to, noise = 0.25) => {
    const n = to - raw;
    if (n <= 0) return;
    const lost = MILESTONES[k] < 50 ? 0.3 : 0.02, shifts = [];
    for (let j = 0, p = (1 - lost) ** n; j <= n; j++) { shifts.push([j, p]); p *= (n - j) / (j + 1) * lost / (1 - lost); }
    spread(shifts);
    for (let s = noise * n; s > 0; s--) { const d = Math.min(1, s) / 2; spread([[-1, d], [0, 1 - 2 * d], [1, d]]); }
    raw = to;
  };
  const evening = (rewarded) => {
    for (const [x, p] of margin) margin.set(x, p * ((raw - x >= MILESTONES[k + 1]) === rewarded ? 1 - SLIP : rewarded ? SLIP : LATE));
    normalize();
    if (rewarded) k++;
  };
  normalize();
  for (let c = first; c <= lastCut; c += DAY_S) {
    move(Math.round(counterAt(points, c) ?? raw));
    evening(hits.has(c));
  }
  return {
    move, evening,
    chance: () => { let p = 0; for (const [x, q] of margin) if (raw - x >= MILESTONES[k + 1]) p += q; return p * (1 - LATE); },
    left: () => { let n = 0; for (const [x, q] of margin) n += q * Math.max(0, MILESTONES[k + 1] - raw + x); return n; },
    get step() { return MILESTONES[k + 1] - MILESTONES[k]; },
    get milestone() { return MILESTONES[k + 1]; },
  };
}

/* Models likely to be rewarded in the next evenings, the likeliest first.
   `tonight` and `soon` (within `horizon` evenings) are probabilities. */
export function nextRewards(bills, days, { readings = [], now, horizon = 3, minChance = 0.25, limit = 6 } = {}) {
  const all = Object.entries(days).map(([day, v]) => ({ t: v.t || dOf(day).getTime() / 1000, d: v.d || {} })).concat(readings).sort((a, b) => a.t - b.t);
  if (!all.length) return [];
  const last = all.at(-1), at = now ?? last.t;
  const cut = Math.floor((at + 3600) / DAY_S) * DAY_S;   // after 23:00 UTC tonight's points are in
  const rewards = bills.filter((b) => b.k === "d" && b.design).map((b) => ({ ...b, sec: billDate(b.t).getTime() / 1000 })).sort((a, b) => a.sec - b.sec);
  const recent = rewards.filter((b) => b.sec >= at - 90 * DAY_S).map((b) => b.v);
  const usual = recent.length ? quantile(recent, 0.5) : 10;
  const out = [];
  for (const id of Object.keys(last.d)) {
    const points = all.filter((r) => r.d[id]).map((r) => [r.t, stepScore(r.d[id])]);
    const paid = rewards.filter((b) => b.design === id);
    const cuts = paid.map((b) => paidUntil(b.sec));
    const done = cuts.includes(cut);                     // tonight's reward already here
    const model = trackModel(points, cuts, done ? cut : cut - DAY_S);
    if (!model) continue;
    const end = points.at(-1), from = Math.max(points[0][0], end[0] - 7 * DAY_S);
    const pace = end[0] > from ? Math.max(0, (end[1] - counterAt(points, from)) / (end[0] - from)) : 0;
    let none = 1, tonight = 0, left = null;
    for (let n = done ? 1 : 0; n < horizon; n++) {
      const c = cut + n * DAY_S;
      model.move(Math.round(c <= end[0] ? counterAt(points, c) : end[1] + pace * (c - end[0])));
      const p = model.chance();
      left ??= model.left();   // as of the first evening to come
      if (n === 0) tonight = p;
      none *= 1 - p;
      model.evening(false);
    }
    if (1 - none < minChance) continue;
    const lastThree = paid.slice(-3).map((b) => b.v);
    out.push({ id, tonight, soon: 1 - none, left: Math.round(left), step: model.step, milestone: model.milestone, first: !paid.length,
      points: Math.round((lastThree.length ? lastThree.reduce((a, b) => a + b, 0) / lastThree.length : usual) * 10) / 10 });
  }
  return out.sort((a, b) => b.soon - a.soon || b.tonight - a.tonight).slice(0, limit);
}
