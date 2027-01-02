import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays, compactBill, dailyIncome, diffDays, forecast, forecastMulti, instanceChanges, isCardExchange, mergeBills, profileRow,
} from "../public/lib/core.js";
import { normalize, DEFAULTS } from "../public/lib/settings.js";
import { nextInstances } from "../server/snapshot.js";

test("compactBill keeps time, kind, value and ids", () => {
  const row = compactBill({
    type: "design_reward_v2", pointTime: "2026-11-30T10:12:33Z", pointChangeRegular: 1.5, pointChangeExclusive: 0.25,
    designRewardV2: { id: 42 },
  });
  assert.deepEqual(row, ["2026-11-30 10:12", "d", 1.75, 42, ""]);
  assert.equal(compactBill({ type: "exchange", pointTime: "2026-11-11T08:00:00Z", pointChangeRegular: -524 })[1], "x");
  assert.equal(compactBill({ type: "something_new", pointTime: "2026-11-11T08:00:00Z" })[1], "o");
});

test("mergeBills counts duplicates instead of dropping them", () => {
  const a = ["2026-11-30 10:00", "d", 1, 7, ""];
  const known = [a, a];
  const merged = mergeBills(known, [a, a, a, ["2026-12-01 09:00", "i", "2.0", 7, 9]]);
  assert.equal(merged.length, 4);
  assert.equal(merged[0][0], "2026-12-01 09:00");
  assert.equal(mergeBills(known, [["2026-11-30 10:00", "d", "1.00", 7, ""]]).length, 2);
});

test("instanceChanges reports only moved profiles", () => {
  assert.deepEqual(instanceChanges({ 1: [3, 1], 2: [0, 0] }, { 1: [5, 1], 2: [0, 0], 3: [1, 1] }), { 1: [2, 0], 3: [1, 1] });
  assert.deepEqual(instanceChanges(null, { 1: [1, 1] }), {});
});

test("nextInstances compares a same-day re-read with the previous day", () => {
  let { ic, inst } = nextInstances(null, "2026-12-01", { 1: [1, 0] });
  assert.deepEqual(ic, {});
  ({ ic, inst } = nextInstances(inst, "2026-12-02", { 1: [3, 1] }));
  assert.deepEqual(ic, { 1: [2, 1] });
  ({ ic, inst } = nextInstances(inst, "2026-12-02", { 1: [4, 1] }));
  assert.deepEqual(ic, { 1: [3, 1] });
  ({ ic } = nextInstances(inst, "2026-12-03", { 1: [4, 2] }));
  assert.deepEqual(ic, { 1: [0, 1] });
});

test("profileRow reads totals", () => {
  assert.deepEqual(profileRow({ fanCount: 3, likeCount: 4, collectionCount: 5, MWCount: { myDesignPrintCount: 6 } }), [3, 4, 5, 0, 6, 0, 0]);
});

test("date helpers", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(diffDays("2026-03-28", "2026-03-30"), 2);
});

test("dailyIncome sums recurring rewards per day, zero-filled", () => {
  const bills = [
    { k: "d", v: 2, day: "2026-11-01" }, { k: "i", v: 1, day: "2026-11-01" },
    { k: "x", v: -524, day: "2026-11-02" }, { k: "b", v: 3, day: "2026-11-03" }, { k: "o", v: 50, day: "2026-11-03" },
  ];
  assert.deepEqual(dailyIncome(bills, "2026-11-01", "2026-11-04"), [3, 0, 3, 0]);
});

test("forecast: constant income reaches the goal on the right day", () => {
  const f = forecast(Array(14).fill(10), 95, { runs: 50, keepPaths: 5 });
  assert.ok(f.hits.every((h) => h === 10));
  assert.equal(f.paths.length, 5);
  assert.ok(forecast([], 10, { runs: 5 }).hits.every((h) => h === Infinity));
  assert.ok(forecast([1], 0, { runs: 3 }).hits.every((h) => h === 0));
});

test("forecastMulti returns one series per threshold", () => {
  const out = forecastMulti(Array(7).fill(5), [0, 10, 52], { runs: 10, horizon: 100 });
  assert.deepEqual(out[0], Array(10).fill(0));
  assert.deepEqual(out[1], Array(10).fill(2));
  assert.deepEqual(out[2], Array(10).fill(11));
});

test("isCardExchange", () => {
  assert.ok(isCardExchange({ k: "x", v: -524 }, 524));
  assert.ok(!isCardExchange({ k: "x", v: -100 }, 524));
  assert.ok(!isCardExchange({ k: "d", v: -524 }, 524));
});

test("settings are normalised", () => {
  assert.deepEqual(normalize({}), { ...DEFAULTS, printers: DEFAULTS.printers.map((p) => ({ ...p })) });
  const s = normalize({ lang: "fr", cardPoints: "600", currency: "usd", held: -5, paceDays: 7,
    printers: [{ name: " X ", price: "100", url: "javascript:alert(1)" }, { name: "", price: 5 }] });
  assert.equal(s.lang, "fr");
  assert.equal(s.cardPoints, 600);
  assert.equal(s.currency, "EUR");
  assert.equal(s.held, 0);
  assert.equal(s.paceDays, 90);
  assert.deepEqual(s.printers, [{ name: "X", price: 100, url: "" }]);
});

test("next rewards: fixed milestones, activity up to the day before, first reward at 10", async () => {
  const { nextRewards, MILESTONES } = await import("../public/lib/core.js");
  assert.deepEqual(MILESTONES.slice(0, 9), [0, 10, 20, 30, 40, 50, 75, 100, 125]);
  const row = (dl, pr) => [0, 0, pr, dl, 0, 0];
  const noon = (d) => Date.UTC(2026, 11, d, 12) / 1000;
  const day = (d) => `2026-12-${String(d).padStart(2, "0")}`;
  const days = {};
  // a: 5 a day, paid at each 25; b: new, passes 10 on the 10th; c: still
  for (let d = 1; d <= 12; d++) days[day(d)] = { t: noon(d), d: { a: row(70 + 5 * d, 0), b: row(d >= 10 ? 7 : 1, d >= 10 ? 4 : 0), c: row(51, 0) } };
  const old = (id, n) => Array.from({ length: n }, (_, i) => ({ k: "d", v: 14, design: id, t: `2026-10-${String(i + 1).padStart(2, "0")} 22:10` }));
  const bills = [...old("a", 6), ...old("c", 5),
    { k: "d", v: 12, design: "a", t: "2026-12-07 22:10" }];          // milestone 100, counter 102.5 at midnight
  const at = (d) => nextRewards(bills, Object.fromEntries(Object.entries(days).filter(([k]) => k <= day(d))), { minChance: 0 });
  const a = at(8).find((x) => x.id === "a");
  assert.equal(a.milestone, 125);
  assert.equal(a.step, 25);
  assert.ok(a.left > 12 && a.left < 24, `left ${a.left}`);
  assert.ok(a.tonight < 0.05);                                       // just paid
  assert.equal(a.points, 13.3);
  const a12 = at(12).find((x) => x.id === "a");
  assert.ok(a12.soon > 0.5 && a12.soon > a12.tonight);
  const b = at(11).find((x) => x.id === "b");
  assert.equal(b.first, true);
  assert.ok(b.tonight > 0.3);
  assert.equal(nextRewards(bills, days).some((x) => x.id === "c"), false);
});

test("next rewards: a reward already received tonight is not announced again", async () => {
  const { nextRewards } = await import("../public/lib/core.js");
  const days = {};
  for (let d = 1; d <= 6; d++) days[`2026-12-0${d}`] = { t: Date.UTC(2026, 11, d, 12) / 1000, d: { a: [0, 0, 0, 3 * d, 0, 0] } };
  const live = { t: Date.UTC(2026, 11, 6, 22, 30) / 1000, d: { a: [0, 0, 0, 19, 0, 0] } };
  const before = nextRewards([], days, { minChance: 0 })[0];
  const after = nextRewards([{ k: "d", v: 9, design: "a", t: "2026-12-06 22:05" }], days, { readings: [live], minChance: 0 })[0];
  assert.ok(before.tonight > 0.25, `tonight ${before.tonight}`);   // 16 or 17 shown, about 30 % may not count
  assert.equal(after.tonight, 0);
  assert.equal(after.milestone, 20);
});
