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

test("next rewards: progress since the last reward, the model's own step, first reward at 10", async () => {
  const { nextRewards } = await import("../public/lib/core.js");
  const row = (dl, pr) => [0, 0, pr, dl, 0, 0];
  const days = {
    "2026-12-01": { d: { a: row(10, 0), b: row(0, 0), c: row(100, 0) } },
    "2026-12-05": { d: { a: row(30, 0), b: row(4, 0), c: row(101, 0) } },
    "2026-12-09": { d: { a: row(50, 0), b: row(6, 2), c: row(102, 0) } },
    "2026-12-12": { d: { a: row(68, 0), b: row(7, 2), c: row(103, 0) } },
  };
  const bills = [
    { k: "d", v: 12, design: "a", day: "2026-12-01" },
    { k: "d", v: 14, design: "a", day: "2026-12-05" },
    { k: "d", v: 16, design: "a", day: "2026-12-09" },
    { k: "d", v: 9, design: "c", day: "2026-12-11" },
  ];
  const r = nextRewards(bills, days);
  const a = r.find((x) => x.id === "a");
  assert.equal(a.step, 20);          // steps of 20 seen twice
  assert.equal(a.progress, 18);
  assert.equal(a.points, 14);        // mean of the last three
  assert.equal(a.daysLeft, 1);       // 2 left at 38 / 11 days pace
  const b = r.find((x) => x.id === "b");
  assert.equal(b.first, true);       // 7 + 2 × 2 = 11 ≥ 10
  assert.equal(b.ratio >= 1, true);
  assert.equal(r.some((x) => x.id === "c"), false);   // just paid
});
