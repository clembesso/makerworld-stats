/*
 * Dashboard: shows what the server has stored, asks it for a fresh snapshot,
 * then draws everything again.
 */
import {
  addDays, billDate, dailyIncome, designRow, diffDays, dOf, forecast, forecastMulti, isCardExchange, isIncome, localDay, nextRewards, quantile,
} from "./lib/core.js";
import { api, offers } from "./lib/client.js";
import { normalize } from "./lib/settings.js";
import { strings } from "./lib/i18n.js";
import { $, currencySymbol, el, fmt, longDate, money, setFormat, shortDate, timeOf, yearDate } from "./lib/ui.js";
import { barChart, lineChart, multiChart } from "./lib/charts.js";

const RUNS = 4000;
const EVO_COLORS = ["#ff3d8b", "#8b5cf6", "#00c4b0", "#2f8cff", "#ff9500", "#16c467"];
const EVO_INDEX = [1, 2, 4, 3, 6, 5];   // positions in the profile row
const ZERO6 = [0, 0, 0, 0, 0, 0];

let T = strings("en");
let SET = null;          // settings
let P = null;            // prepared data
let LAST = null;         // result of the latest snapshot request
let FC = null;           // forecast of the next card
let ZONE;                // the server's time zone: days are cut there
const STATE = { range: 30, sort: { key: "d1", dir: -1 }, evoOff: new Set() };

/* ── language ─────────────────────────────────────────────────────────── */
function applyLang() {
  T = strings(SET.lang);
  setFormat(T.locale, SET.currency);
  document.documentElement.lang = SET.lang;
  for (const n of document.querySelectorAll("[data-t]")) {
    const v = T[n.dataset.t];
    if (typeof v === "string") n.textContent = v;
  }
  $("range").setAttribute("aria-label", T.rangeLabel);
  [...$("range").querySelectorAll("button")].forEach((b, i) => { b.textContent = T.range[i]; });
}

const modelUrl = (id, slug) => `https://makerworld.com/${T.mw}/models/${id}${slug ? "-" + slug : ""}`;

/* ── data ─────────────────────────────────────────────────────────────── */
function prepare(state, days, readings = []) {
  const latest = state.latest;
  const bills = (state.bills || []).map(([t, k, v, design, inst]) => ({
    t, k, v: +v, design: design ? String(design) : "", inst: inst ? String(inst) : "", day: localDay(billDate(t), ZONE),
  })).sort((a, b) => (a.t < b.t ? -1 : 1));
  const billSum = +bills.reduce((s, b) => s + b.v, 0).toFixed(2);
  // The profile gives a rounded balance; the history adds up to the exact one.
  const read = state.points?.balance;
  const balance = typeof read === "number" && Math.abs(read - billSum) >= 1 ? read : billSum;
  const designs = latest.designs.map((d) => ({
    id: d.id, title: d.title || "", slug: d.slug || "", cover: d.coverUrl || "", now: designRow(d),
  }));
  return {
    uid: latest.uid, handle: latest.handle, name: latest.name, avatar: latest.avatar, t: latest.t,
    bills, balance, offset: balance - billSum,
    designs, byId: Object.fromEntries(designs.map((d) => [String(d.id), d])),
    instances: latest.instances.map((i) => ({ id: i.id, design: i.designId, title: i.title || "", print: i.printCount || 0 })),
    days, dayKeys: Object.keys(days).sort(), readings,
    titles: state.titles || {}, points: state.points || {},
    today: localDay(new Date(), ZONE),
  };
}

async function loadAndRender() {
  const { settings, state, days, readings, timeZone } = await api("api/data");
  ZONE = timeZone || undefined;
  const before = SET?.lang;
  SET = normalize(settings);
  if (SET.lang !== before) applyLang();
  if (!state || !state.latest || !Object.keys(days).length) return false;
  P = prepare(state, days, readings);
  $("loading").hidden = true;
  $("gate").hidden = true;
  $("app").hidden = false;
  render();
  return true;
}

/* ── header, warnings ─────────────────────────────────────────────────── */
function renderHeader(p) {
  const latestKey = p.dayKeys.at(-1);
  $("name").textContent = p.name || p.handle || "MakerWorld";
  if (p.avatar) { $("avatar").src = p.avatar; $("avatar").hidden = false; }
  if (p.handle) $("profileLink").href = `https://makerworld.com/${T.mw}/@${encodeURIComponent(p.handle)}`;
  $("asof").textContent = T.asof(longDate(latestKey), timeOf(p.days[latestKey].t), p.dayKeys.length);
  document.title = `${T.title} · ${p.name || p.handle || ""}`;
  const warns = [];
  if (LAST && !LAST.ok) {
    warns.push(T.warnFail(LAST.error));
    const ageH = Math.round((Date.now() / 1000 - p.t) / 3600);
    if (ageH >= 2) warns.push(T.warnStale(ageH));
  } else if (p.points.status && p.points.status !== "ok") warns.push(T.warnPoints(p.points.status));
  $("err").style.display = warns.length ? "block" : "none";
  $("err").replaceChildren(...warns.map((w) => el("div", {}, el("b", { text: w }))));
}

function render() {
  const p = P;
  const latestKey = p.dayKeys.at(-1), prevKey = p.dayKeys.at(-2);
  renderHeader(p);
  computeForecast(p);
  renderTiles(p, latestKey);
  renderRecap(p, latestKey, prevKey);
  renderTop(p);
  renderSoon(p);
  renderPoints(p);
  renderBuy(p);
  renderWeeks(p);
  renderEarners(p);
  renderEvolution(p);
  renderModels(p);
  renderInstances(p);
}

/* ── forecast of the next gift card ───────────────────────────────────── */
function paceWindow(p) {
  const to = addDays(p.today, -1);
  const first = p.bills[0]?.day;
  let from = SET.paceFrom || addDays(p.today, -SET.paceDays);
  if (first && first > from) from = first;
  return { from, to };
}

/* How the pace window reads: "last 90 days" or "since 15 Nov". */
const paceLabel = (p) => (SET.paceFrom ? T.paceSince(shortDate(paceWindow(p).from)) : T.paceLast(SET.paceDays));
const paceCol = (p) => (SET.paceFrom ? T.paceSince(shortDate(paceWindow(p).from)) : T.colLast(SET.paceDays));

function computeForecast(p) {
  const { from, to } = paceWindow(p);
  const income = from <= to ? dailyIncome(p.bills, from, to) : [];
  const need = Math.max(0, SET.cardPoints - p.balance);
  const f = forecast(income, need, { runs: RUNS });
  const finite = f.hits.filter(Number.isFinite);
  const q = (k) => (finite.length > f.hits.length * k ? quantile(f.hits.map((h) => (Number.isFinite(h) ? h : 9999)), k) : Infinity);
  FC = {
    income, need, from, to, start: p.today,
    perDay: income.length ? income.reduce((a, b) => a + b, 0) / income.length : 0,
    p10: q(0.1), p50: q(0.5), p90: q(0.9), paths: f.paths,
  };
  return FC;
}

const card = () => money(SET.cardValue, SET.cardValue % 1 ? 2 : 0);

function renderTiles(p, latestKey) {
  const fc = FC, tiles = [];
  const pct = Math.min(100, p.balance / SET.cardPoints * 100);
  tiles.push(el("div", { class: "tile" },
    el("div", { class: "k", text: T.tPoints }),
    el("div", { class: "v num" }, fmt(p.balance, 2), el("small", { text: ` / ${fmt(SET.cardPoints)}` })),
    el("div", { class: "meter" }, el("i", { style: `width:${pct}%` })),
    el("div", { class: "d", text: T.tPointsSub(fmt(pct), card()) })));
  const eta = Number.isFinite(fc.p50) ? addDays(fc.start, Math.round(fc.p50)) : null;
  let rel = "";
  if (eta) {
    const n = diffDays(p.today, eta);
    rel = eta > p.today ? T.inDays(n) : eta === p.today ? T.today : T.past;
  }
  tiles.push(el("div", { class: "tile" },
    el("div", { class: "k", text: T.tEta(card()) }),
    el("div", { class: "v", text: eta ? shortDate(eta) : "—" }),
    el("div", { class: "d", text: eta
      ? T.tEtaSub(rel, shortDate(addDays(fc.start, Math.round(fc.p10))), Number.isFinite(fc.p90) ? shortDate(addDays(fc.start, Math.round(fc.p90))) : "?")
      : (fc.need <= 0 ? T.fcDone : T.noEstimate) })));
  tiles.push(el("div", { class: "tile" },
    el("div", { class: "k", text: T.tPace(paceLabel(p)) }),
    el("div", { class: "v num" }, fmt(fc.perDay, 1), el("small", { text: T.tPaceUnit })),
    el("div", { class: "d", text: T.tPaceSub(fmt(fc.perDay * 30), shortDate(fc.from), shortDate(fc.to)) })));
  const pr = p.days[latestKey].p;
  tiles.push(el("div", { class: "tile" },
    el("div", { class: "k", text: T.tProfile }),
    el("div", { class: "v num" }, fmt(pr[1]), el("small", { text: T.tProfileUnit })),
    el("div", { class: "d", text: T.tProfileSub(fmt(pr[2]), fmt(pr[4]), fmt(pr[3])) })));
  $("tiles").replaceChildren(...tiles);
}

/* ── recap since the previous snapshot ────────────────────────────────── */
function changesBetween(p, aKey, bKey) {
  const a = p.days[aKey].d, b = p.days[bKey].d, out = [];
  for (const [id, now] of Object.entries(b)) {
    const before = a[id] || ZERO6;
    const delta = now.map((v, i) => v - before[i]);
    if (delta.some((v) => v !== 0)) out.push({ id, delta, isNew: !a[id] });
  }
  const w = (d) => d[2] * 3 + d[0] + d[1] + d[3];
  return out.sort((x, y) => w(y.delta) - w(x.delta));
}

const thumb = (cover) => (cover
  ? el("img", { src: cover + "?x-oss-process=image/resize,w_96", alt: "", loading: "lazy" })
  : el("span", { class: "ph" }));

function renderRecap(p, latestKey, prevKey) {
  const ul = $("recap");
  ul.replaceChildren();
  if (!prevKey) {
    $("recap24").replaceChildren();
    $("recapSub").textContent = T.recapFirst(longDate(latestKey));
    return;
  }
  const ch = changesBetween(p, prevKey, latestKey);
  const gap = diffDays(prevKey, latestKey);
  const a = p.days[prevKey].p, z = p.days[latestKey].p;
  const span = gap > 1 ? T.spanDays(gap) : T.span24;
  const kpi = (v, label) => el("div", { class: "kpi" }, el("b", { text: (v >= 0 ? "+" : "") + fmt(v) }), el("span", { text: label }));
  $("recap24").replaceChildren(kpi(z[1] - a[1], T.kLikes(span)), kpi(z[2] - a[2], T.kFavs(span)),
    kpi(z[4] - a[4], T.kModelPrints(span)), kpi(z[6] - a[6], T.kProfilePrints(span)));
  $("recapSub").textContent = T.recapSub(longDate(prevKey), longDate(latestKey), gap, ch.length);
  const earned = p.bills.filter((b) => b.day > prevKey && b.day <= latestKey && b.v > 0);
  const SHOW = 5;
  let target = ul;
  ch.forEach((c, n) => {
    if (n === SHOW) {
      const more = el("ul", { class: "recap" });
      ul.append(el("li", { style: "display:block;border:0;background:none;padding:0" },
        el("details", { class: "more" }, el("summary", { text: T.recapMore(ch.length - SHOW) }), more)));
      target = more;
    }
    const d = p.byId[c.id] || {};
    const chips = el("div", { class: "chips" });
    c.delta.forEach((v, i) => { if (v) chips.append(el("span", { class: "chip num" }, (v > 0 ? "+" : "") + v + " ", el("em", { text: T.metrics[i] }))); });
    if (c.isNew) chips.append(el("span", { class: "chip", text: T.newModel }));
    const pts = earned.filter((b) => b.design === c.id).reduce((s, b) => s + b.v, 0);
    if (pts) chips.append(el("span", { class: "chip num" }, "+" + fmt(pts, 2) + " ", el("em", { text: T.points })));
    target.append(el("li", {}, thumb(d.cover),
      el("div", { class: "t" }, el("a", { href: modelUrl(c.id, d.slug), target: "_blank", rel: "noreferrer", text: d.title || "#" + c.id }), chips)));
  });
}

/* ── 7-day ranking: prints ×3 + downloads + favourites + likes ────────── */
const actScore = (d) => d[2] * 3 + d[3] + d[1] + d[0];
function deltaBetween(p, aKey, bKey, id) {
  const now = p.days[bKey].d[id] || ZERO6, was = p.days[aKey].d[id] || ZERO6;
  return now.map((v, i) => v - was[i]);
}

function renderTop(p) {
  const keys = p.dayKeys, last = keys.at(-1);
  const box = $("top");
  box.replaceChildren();
  const a = keys.find((k) => k >= addDays(last, -7));
  if (!a || a === last) { $("topSub").textContent = T.topNeed; return; }
  const b = keys.find((k) => k >= addDays(a, -7));
  const hasPrev = b && b !== a && diffDays(b, a) >= 6;
  const rows = Object.keys(p.days[last].d).map((id) => {
    const d = deltaBetween(p, a, last, id);
    return { id, d, score: actScore(d), prev: hasPrev ? actScore(deltaBetween(p, b, a, id)) : null };
  }).filter((r) => r.score > 0).sort((x, y) => y.score - x.score || y.d[2] - x.d[2]).slice(0, 8);
  $("topSub").textContent = T.topSub(longDate(a), longDate(last));
  rows.forEach((r, n) => {
    const m = p.byId[r.id] || {};
    const chips = el("div", { class: "chips" });
    const c = (v, label, main) => { if (v) chips.append(el("span", { class: "chip num" + (main ? " main" : "") }, "+" + v + " ", el("em", { text: label }))); };
    c(r.d[2], T.printsWord(r.d[2]), true); c(r.d[3], T.dlShort); c(r.d[1], T.favWord); c(r.d[0], T.likeWord);
    if (r.prev != null) {
      if (r.prev === 0) chips.append(el("span", { class: "tag up", text: T.tagNew }));
      else if (r.score >= r.prev * 1.25) chips.append(el("span", { class: "tag up", text: T.tagUp(fmt(r.prev), fmt(r.score)) }));
      else if (r.score <= r.prev * 0.75) chips.append(el("span", { class: "tag down", text: T.tagDown(fmt(r.prev), fmt(r.score)) }));
    }
    if (r.d[1] >= 5 && r.d[2] <= 2) chips.append(el("span", { class: "tag hint", text: T.tagHint }));
    box.append(el("li", {},
      el("span", { class: "rk", text: String(n + 1) }), thumb(m.cover),
      el("div", { class: "t" }, el("a", { href: modelUrl(r.id, m.slug), target: "_blank", rel: "noreferrer", text: m.title || "#" + r.id }),
        el("div", { class: "sub", text: T.printsTotal(fmt(m.now?.[2] ?? p.days[last].d[r.id][2])) }), chips)));
  });
}

/* ── models close to their next reward ────────────────────────────────── */
function renderSoon(p) {
  const box = $("soon");
  box.replaceChildren();
  if (p.dayKeys.length < 3 || !p.bills.some((b) => b.k === "d")) { $("soonSub").textContent = T.soonNeed; return; }
  // The counters read on this visit are fresher than the noon snapshot.
  const live = { t: p.t, d: Object.fromEntries(p.designs.map((d) => [String(d.id), d.now])) };
  const rows = nextRewards(p.bills, p.days, { readings: [...p.readings, live] });
  $("soonSub").textContent = rows.length ? T.soonSub : T.soonNone;
  const pct = (v) => Math.round(v * 20) * 5;   // no false precision
  for (const r of rows) {
    const m = p.byId[r.id] || {};
    const tag = r.tonight >= 0.5 ? el("span", { class: "tag up", text: T.soonTonight(pct(r.tonight)) })
      : el("span", { class: "tag" + (r.soon >= 0.6 ? " hint" : ""), text: T.soonThree(pct(r.soon)) });
    const chips = el("div", { class: "chips" }, tag);
    if (r.first) chips.append(el("span", { class: "tag", text: T.soonFirst }));
    const fill = el("i");
    fill.style.width = `${Math.min(100, Math.max(0, Math.round((1 - r.left / r.step) * 100)))}%`;   // CSSOM: allowed by the CSP
    box.append(el("li", {}, thumb(m.cover),
      el("div", { class: "t" },
        el("a", { href: modelUrl(r.id, m.slug), target: "_blank", rel: "noreferrer", text: m.title || "#" + r.id }),
        el("div", { class: "sub", text: r.left > 0 ? T.soonLeft(fmt(r.left), fmt(r.milestone)) : T.soonReached(fmt(r.milestone)) }),
        el("div", { class: "bar" }, fill), chips),
      el("span", { class: "pts num", text: T.soonPoints(fmt(Math.round(r.points))) })));
  }
}

/* ── points chart + past gift cards ───────────────────────────────────── */
function renderPoints(p) {
  const fc = FC, goal = SET.cardPoints;
  $("legGoal").textContent = T.legGoal(fmt(goal), card());
  // past: end-of-day balance over the last 180 days
  const from = addDays(fc.start, -179);
  const bal = {};
  let s = p.offset;
  for (const b of p.bills) { s += b.v; bal[b.day] = s; }
  let cur = p.offset + p.bills.filter((b) => b.day < from).reduce((a, b) => a + b.v, 0);
  const dates = [], values = [];
  for (let d = from; d <= fc.start; d = addDays(d, 1)) {
    if (bal[d] != null) cur = bal[d];
    dates.push(d); values.push(+Math.max(0, cur).toFixed(2));
  }
  values[values.length - 1] = p.balance;
  // future: 10/50/90 % bands until 9 runs out of 10 pass the threshold
  const hz = Math.min(fc.paths[0]?.length || 0, Number.isFinite(fc.p90) ? Math.ceil(fc.p90) + 3 : 200);
  const lo = values.map(() => null), mid = values.map(() => null), hi = values.map(() => null);
  lo[lo.length - 1] = mid[mid.length - 1] = hi[hi.length - 1] = values.at(-1);
  for (let k = 0; k < hz; k++) {
    const col = fc.paths.map((path) => p.balance + path[k]);
    dates.push(addDays(fc.start, k + 1)); values.push(null);
    lo.push(quantile(col, 0.1)); mid.push(quantile(col, 0.5)); hi.push(quantile(col, 0.9));
  }
  const top = Math.max(...values.filter((v) => v != null), ...hi.filter((v) => v != null), goal * 1.05);
  lineChart($("pointsChart"), {
    dates, values, band: { lo, hi, mid }, threshold: goal, yMax: top, height: 280,
    tipRows: (i) => (values[i] != null
      ? [el("div", { class: "row" }, el("span", { class: "key" }), el("b", { class: "num", text: fmt(values[i], 2) }), el("span", { class: "muted", text: T.tipPoints }))]
      : [el("div", { class: "row" }, el("b", { class: "num", text: fmt(mid[i], 0) }), el("span", { class: "muted", text: T.tipMedian })),
        el("div", { class: "muted num", text: T.tipRange(fmt(lo[i]), fmt(hi[i])) })]),
  });
  const eta = Number.isFinite(fc.p50) ? addDays(fc.start, Math.round(fc.p50)) : null;
  $("fcSub").textContent = fc.need <= 0 ? T.fcDone : eta
    ? T.fcSub(fmt(fc.need, 2), fmt(fc.perDay, 1), paceLabel(p), fmt(RUNS), longDate(eta), Math.round(diffDays(p.today, eta)))
    : T.fcNone(fmt(fc.need, 2), paceLabel(p));
  const ex = p.bills.filter((b) => isCardExchange(b, goal));
  const box = $("cycles");
  box.replaceChildren();
  ex.forEach((b, i) => {
    const prev = ex[i - 1];
    box.append(el("div", { class: "c" }, el("b", { text: yearDate(b.day) }),
      el("span", { class: "muted", text: prev ? T.cycleAfter(diffDays(prev.day, b.day)) : T.cycleFirst })));
  });
  if (ex.length) box.append(el("div", { class: "c" }, el("b", { text: eta ? yearDate(eta) : "?" }),
    el("span", { class: "muted", text: eta ? T.cycleNext(diffDays(ex.at(-1).day, eta)) : T.cycleNextUnknown })));
}

/* ── printers paid with gift cards ────────────────────────────────────── */
function renderBuy(p) {
  const fc = FC, held = Math.max(0, SET.held);
  $("buyTitle").textContent = T.buyTitle(card());
  $("heldLabel").textContent = T.heldLabel(currencySymbol());
  if (document.activeElement !== $("held")) $("held").value = held;
  $("buySub").textContent = T.buySub(fmt(SET.cardPoints), card(), fmt(fc.perDay, 1), fmt(SET.cardPoints / Math.max(0.01, fc.perDay), 0));
  const tbl = $("buy");
  tbl.replaceChildren();
  if (!SET.printers.length) { tbl.append(el("tbody", {}, el("tr", {}, el("td", { text: T.buyEmpty })))); return; }
  const rows = SET.printers.map((pr) => {
    const rest = Math.max(0, pr.price - held);
    const cards = Math.ceil(rest / SET.cardValue - 1e-9);
    return { ...pr, rest, cards, need: Math.max(0, cards * SET.cardPoints - p.balance) };
  });
  const sims = forecastMulti(fc.income, rows.map((r) => r.need));
  const q = (arr, k) => quantile(arr.map((v) => (Number.isFinite(v) ? v : 1e6)), k);
  const when = (d) => (d >= 1e6 ? T.over10y : yearDate(addDays(fc.start, Math.round(d))));
  const months = (d) => (d >= 1e6 ? "—" : d < 45 ? T.daysShort(Math.round(d)) : T.months(fmt(d / 30.44, 0)));
  const th = (t) => el("th", { text: t });
  tbl.append(el("thead", {}, el("tr", {}, th(T.thPrinter), th(T.thPrice), th(T.thRest), th(T.thCards), th(T.thNeed), th(T.thDate), th(T.thRange), th(T.thIn))));
  const tb = el("tbody");
  rows.forEach((r, i) => {
    const s = sims[i], mid = q(s, 0.5), go = r.cards > 0;
    const td = (label, text) => el("td", { class: "num", "data-l": label, text });
    tb.append(el("tr", {},
      el("td", {}, r.url ? el("a", { href: r.url, target: "_blank", rel: "noreferrer", text: r.name }) : r.name),
      td(T.thPrice, money(r.price)),
      td(T.thRest, money(r.rest)),
      td(T.thCards, `${r.cards} (${money(r.cards * SET.cardValue)})`),
      td(T.thNeed, go ? fmt(r.need) : T.alreadyPayable),
      td(T.thDate, go ? (r.need <= 0 ? T.now : when(mid)) : T.now),
      td(T.thRange, go && r.need > 0 ? `${when(q(s, 0.1))} – ${when(q(s, 0.9))}` : "—"),
      td(T.thIn, go && r.need > 0 ? months(mid) : "—")));
  });
  tbl.append(tb);
}

/* ── weekly points + who earns them ───────────────────────────────────── */
function renderWeeks(p) {
  const end = p.today, weeks = 26, labels = [], values = [], ranges = [];
  const dow = (dOf(end).getUTCDay() + 6) % 7;
  const lastMonday = addDays(end, -dow);
  for (let w = weeks - 1; w >= 0; w--) {
    const a = addDays(lastMonday, -7 * w), b = addDays(a, 6);
    const v = p.bills.filter((x) => isIncome(x.k) && x.day >= a && x.day <= b).reduce((s, x) => s + x.v, 0);
    labels.push(shortDate(a)); values.push(+v.toFixed(2)); ranges.push([a, b]);
  }
  barChart($("weekChart"), { labels, values, unit: T.tipPoints, tipLabel: (i) => T.weekTip(shortDate(ranges[i][0]), shortDate(ranges[i][1])) });
}

function labelFor(p, id, inst) {
  const own = p.byId[id];
  if (own) return { text: own.title + (inst ? T.profileSuffix : ""), href: modelUrl(id, own.slug) };
  const t = p.titles[id] || {};
  if (t.title) return { text: T.profileOn(t.title, t.by), href: modelUrl(id, t.slug) };
  return { text: T.removed(id), href: modelUrl(id) };
}

function renderEarners(p) {
  const from = SET.paceFrom || addDays(p.today, -SET.paceDays + 1), to = p.today;
  const agg = {};
  for (const b of p.bills) if ((b.k === "d" || b.k === "i") && b.design && b.day >= from && b.day <= to) {
    const k = b.design + (b.k === "i" && p.byId[b.design] ? ":i" : "");
    agg[k] = (agg[k] || 0) + b.v;
  }
  const boosts = p.bills.filter((b) => b.k === "b" && b.day >= from && b.day <= to).reduce((s, b) => s + b.v, 0);
  const rows = Object.entries(agg).sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((s, r) => s + r[1], 0) + boosts;
  $("earnSub").textContent = T.earnSub(fmt(total, 2), shortDate(from), shortDate(to));
  const max = Math.max(1, ...rows.map((r) => r[1]), boosts);
  const host = $("earners");
  host.replaceChildren();
  const line = (text, href, v) => host.append(el("div", { class: "hbar" },
    el("div", { class: "lab" }, href ? el("a", { href, target: "_blank", rel: "noreferrer", text }) : text),
    el("div", { class: "bar" }, el("i", { style: `width:${v / max * 100}%` })),
    el("div", { class: "val num", text: fmt(v, 1) })));
  rows.slice(0, 12).forEach(([k, v]) => { const [id, i] = k.split(":"); const l = labelFor(p, id, i); line(l.text, l.href, v); });
  if (boosts) line(T.boostsLine, null, boosts);
  if (rows.length > 12) host.append(el("div", { class: "sub", text: T.othersLine(rows.length - 12, fmt(rows.slice(12).reduce((s, r) => s + r[1], 0), 1)) }));
}

/* ── profile evolution ────────────────────────────────────────────────── */
function windowStart(p) {
  const keys = p.dayKeys, want = addDays(keys.at(-1), -STATE.range);
  return keys.find((k) => k >= want) || keys[0];
}

function renderEvolution(p) {
  const keys = p.dayKeys, start = windowStart(p);
  const sel = keys.filter((k) => k >= start);
  $("evoSub").textContent = keys.length < 2 ? T.evoFirst(longDate(keys[0])) : T.evoSub(longDate(sel[0]));
  const all = EVO_INDEX.map((i, n) => {
    const totals = sel.map((k) => p.days[k].p?.[i] ?? null);
    const base = totals.find((v) => v != null) ?? 0;
    return { name: T.evo[n], color: EVO_COLORS[n], totals, values: totals.map((v) => (v == null ? null : v - base)), key: i };
  });
  const leg = $("evoLegend");
  leg.replaceChildren();
  for (const s of all) {
    const on = !STATE.evoOff.has(s.key);
    const b = el("button", { type: "button", "aria-pressed": on, style: `--c:${s.color}` },
      el("i"), el("span", { text: s.name }), el("b", { text: "+" + fmt(s.values.at(-1) ?? 0) }),
      el("span", { class: "g", text: "/ " + fmt(s.totals.at(-1) ?? 0) }));
    b.addEventListener("click", () => {
      if (on && all.length - STATE.evoOff.size <= 1) return;   // keep at least one line
      if (on) STATE.evoOff.add(s.key); else STATE.evoOff.delete(s.key);
      renderEvolution(p);
    });
    leg.append(b);
  }
  requestAnimationFrame(() => multiChart($("evoChart"), {
    dates: sel, series: all.filter((s) => !STATE.evoOff.has(s.key)),
    tipTitle: (d, from) => T.evoTip(longDate(d), shortDate(from)),
  }));
}

/* ── tables ───────────────────────────────────────────────────────────── */
function renderModels(p) {
  const keys = p.dayKeys, last = keys.at(-1), start = windowStart(p), prev = keys.at(-2);
  const ptsFrom = SET.paceFrom || addDays(p.today, -SET.paceDays + 1);
  const pts = {};
  for (const b of p.bills) if ((b.k === "d" || b.k === "i") && b.day >= ptsFrom && p.byId[b.design]) pts[b.design] = (pts[b.design] || 0) + b.v;
  const rows = p.designs.map((d) => {
    const id = String(d.id), now = p.days[last].d[id] || d.now;
    const was = p.days[start].d[id] || ZERO6;
    const y = prev ? (p.days[prev].d[id] || ZERO6) : now;
    return { id, d, now, delta: now.map((v, i) => v - was[i]), d1: now.reduce((s, v, i) => s + v - y[i], 0), pts: pts[id] || 0 };
  });
  const cols = [
    { key: "title", label: T.colModel, get: (r) => r.d.title.toLowerCase() },
    { key: "like", label: T.colLikes, get: (r) => r.now[0], i: 0 },
    { key: "fav", label: T.colFav, get: (r) => r.now[1], i: 1 },
    { key: "print", label: T.colPrints, get: (r) => r.now[2], i: 2 },
    { key: "dl", label: T.colDl, get: (r) => r.now[3], i: 3 },
    { key: "boost", label: T.colBoosts, get: (r) => r.now[5], i: 5 },
    { key: "pts", label: T.colPts(paceCol(p)), get: (r) => r.pts },
    { key: "d1", label: T.colDay, get: (r) => r.d1 },
  ];
  const s = STATE.sort, col = cols.find((c) => c.key === s.key) || cols[7];
  rows.sort((a, b) => { const x = col.get(a), y = col.get(b); return (x < y ? -1 : x > y ? 1 : 0) * s.dir || b.now[2] - a.now[2]; });
  const tbl = $("models");
  tbl.replaceChildren();
  const tr = el("tr");
  for (const c of cols) {
    const th = el("th", { text: c.label, scope: "col", tabindex: 0 });
    if (c.key === s.key) th.setAttribute("aria-sort", s.dir < 0 ? "descending" : "ascending");
    const act = () => { STATE.sort = { key: c.key, dir: c.key === s.key ? -s.dir : (c.key === "title" ? 1 : -1) }; renderModels(p); };
    th.addEventListener("click", act);
    th.addEventListener("keydown", (e) => { if (e.key === "Enter") act(); });
    tr.append(th);
  }
  tbl.append(el("thead", {}, tr));
  const tb = el("tbody");
  for (const r of rows) {
    const cells = [el("td", {}, el("a", { href: modelUrl(r.id, r.d.slug), target: "_blank", rel: "noreferrer", text: r.d.title || "#" + r.id }))];
    for (const c of cols.slice(1)) {
      const td = el("td", { class: "num" });
      if (c.i != null) {
        td.append(fmt(r.now[c.i]));
        if (r.delta[c.i]) td.append(el("span", { class: "dl", text: (r.delta[c.i] > 0 ? "+" : "") + r.delta[c.i] }));
      } else td.append(c.key === "pts" ? (r.pts ? fmt(r.pts, 1) : "—") : (r.d1 ? "+" + r.d1 : "—"));
      cells.push(td);
    }
    tb.append(el("tr", {}, ...cells));
  }
  tbl.append(tb);
}

function renderInstances(p) {
  const keys = p.dayKeys.filter((k) => k > windowStart(p) || p.dayKeys.length === 1);
  const agg = {};
  for (const k of keys) for (const [iid, [dl, pr]] of Object.entries(p.days[k].ic || {})) {
    agg[iid] = agg[iid] || [0, 0];
    agg[iid][0] += dl; agg[iid][1] += pr;
  }
  const inst = Object.fromEntries(p.instances.map((i) => [String(i.id), i]));
  const rows = Object.entries(agg).filter(([, v]) => v[0] || v[1]).sort((a, b) => b[1][1] - a[1][1] || b[1][0] - a[1][0]);
  $("instSub").textContent = p.dayKeys.length < 2 ? T.instNeed(p.instances.length) : T.instSub(rows.length, p.instances.length);
  const tbl = $("insts");
  tbl.replaceChildren();
  if (!rows.length) return;
  tbl.append(el("thead", {}, el("tr", {}, el("th", { text: T.colProfile }), el("th", { text: T.colModel, style: "text-align:left" }),
    el("th", { text: T.colPlusPrints }), el("th", { text: T.colPlusDl }), el("th", { text: T.colTotalPrints }))));
  const tb = el("tbody");
  for (const [iid, [dl, pr]] of rows) {
    const i = inst[iid] || {}, d = p.byId[String(i.design)] || {};
    tb.append(el("tr", {},
      el("td", {}, el("a", { href: modelUrl(i.design, d.slug) + "#profileId-" + iid, target: "_blank", rel: "noreferrer", text: i.title || "#" + iid })),
      el("td", { text: d.title || "", style: "text-align:left" }),
      el("td", { class: "num", text: pr ? "+" + pr : "—" }),
      el("td", { class: "num", text: dl ? "+" + dl : "—" }),
      el("td", { class: "num", text: fmt(i.print || 0) })));
  }
  tbl.append(tb);
}

/* ── gate: no data yet ────────────────────────────────────────────────── */
function showGate() {
  $("loading").hidden = true;
  $("app").hidden = true;
  $("gate").hidden = false;
  $("asof").textContent = "";
  $("gateTitle").textContent = T.firstTitle;
  $("gateMsg").textContent = LAST && !LAST.ok ? T.warnFail(LAST.error) : T.firstText;
  $("gateAction").textContent = T.gateRetry;
  $("gateAction").onclick = () => refresh();
}

/* ── refresh ──────────────────────────────────────────────────────────── */
let busy = false;
async function refresh() {
  if (busy) return;
  busy = true;
  $("refresh").disabled = true;
  $("refresh").textContent = T.refreshing;
  try {
    LAST = await api("api/refresh", {}).catch((err) => ({ ok: false, error: err.code || "network" }));
    if (!LAST.ok && offers("account") && (LAST.error === "not_connected" || LAST.error === "not_logged_in")) {
      location.href = "connect.html" + (LAST.error === "not_logged_in" ? "?expired=1" : "");
      return;
    }
    if (!(await loadAndRender().catch((err) => { LAST = { ok: false, error: err.code || "network" }; return false; }))) showGate();
  } finally {
    busy = false;
    $("refresh").disabled = false;
    $("refresh").textContent = T.refresh;
  }
}

/* ── controls ─────────────────────────────────────────────────────────── */
$("range").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  for (const x of $("range").querySelectorAll("button")) x.setAttribute("aria-pressed", x === b);
  STATE.range = +b.dataset.v;
  if (P) render();
});
$("tab").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  for (const x of $("tab").querySelectorAll("button")) x.setAttribute("aria-pressed", x === b);
  $("tabModels").hidden = b.dataset.v !== "0";
  $("tabInsts").hidden = b.dataset.v !== "1";
});
$("refresh").addEventListener("click", () => refresh());

let heldTimer;
$("held").addEventListener("input", () => {
  const v = +$("held").value;
  if (!Number.isFinite(v) || v < 0) return;
  SET = { ...SET, held: v };
  if (P) renderBuy(P);
  clearTimeout(heldTimer);
  heldTimer = setTimeout(() => api("api/settings", SET).catch(() => {}), 600);
});

$("signout").addEventListener("click", async () => {
  await api("api/logout", {}).catch(() => {});
  location.href = "login.html";
});

let rz, lastW = innerWidth;
addEventListener("resize", () => {
  if (innerWidth === lastW) return;
  lastW = innerWidth;
  clearTimeout(rz);
  rz = setTimeout(() => P && render(), 200);
});

/* ── start ────────────────────────────────────────────────────────────── */
(async () => {
  SET = normalize({});
  applyLang();
  $("refresh").textContent = T.refresh;
  // Show what is already stored at once, then refresh in place.
  await loadAndRender().catch(() => false);
  await refresh();
})();
