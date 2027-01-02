/*
 * The invented demo account (61 days of snapshots, 400 days of points),
 * computed for a given day. Used by DEMO=1 and by the online demo page.
 */
import { addDays, MILESTONES, stepScore } from "./core.js";

const NAMES = ["Articulated Dragon", "Cable Organiser", "Desk Planter", "Snap-fit Box", "Phone Stand", "Gear Fidget",
  "Lithophane Lamp", "Bag Clip Set", "Wall Hook", "Spool Holder", "Mini Vase", "Coaster Set"];

export function demoData(today) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const uid = 1000001;
  const designs = NAMES.map((title, i) => ({ id: 9000 + i, title, slug: title.toLowerCase().replace(/ /g, "-"), coverUrl: "" }));
  const pop = designs.map((_, i) => 1 / (i + 1));
  const days = {};
  let tot = designs.map(() => [0, 0, 0, 0, 0, 0].map(() => Math.floor(rnd() * 200)));
  let prof = [500, 3000, 2500, 9000, 4000, 1500, 800];
  for (let k = 60; k >= 0; k--) {
    const day = addDays(today, -k);
    tot = tot.map((row, i) => row.map((v, j) => v + Math.floor(rnd() * pop[i] * [6, 4, 5, 8, 1, 0.3][j])));
    prof = prof.map((v, j) => v + Math.floor(rnd() * [3, 20, 15, 40, 25, 8, 6][j]));
    days[day] = { t: Math.floor(new Date(day + "T12:00:00").getTime() / 1000), p: prof,
      d: Object.fromEntries(designs.map((d, i) => [String(d.id), tot[i]])), ic: k % 3 ? { 7001: [1, 1] } : {} };
  }
  const bills = [];
  let bal = 0;
  // In the snapshots, models are rewarded at their milestones like the real ones.
  const paid = designs.map(() => 0), valid = designs.map(() => 0);
  const milestones = (k) => designs.forEach((d, i) => {
    const row = (n) => stepScore(days[addDays(today, -n)].d[d.id]);
    if (k === 59) {
      valid[i] = Math.floor(0.95 * row(60));
      paid[i] = MILESTONES.findIndex((m) => m > valid[i]) - 1;
    }
    valid[i] += row(k + 1) - row(Math.min(60, k + 2));
    if (valid[i] < MILESTONES[paid[i] + 1]) return;
    const v = Math.round((8 + 8 * rnd()) * 100) / 100;
    bills.push([`${addDays(today, -k)} 22:10`, "d", v, d.id, ""]);
    paid[i]++; bal += v;
  });
  for (let k = 400; k >= 1; k--) {
    const day = addDays(today, -k);
    for (let n = 0; n < 3; n++) {
      const v = Math.round(rnd() * 6 * 100) / 100, i = Math.floor(rnd() * rnd() * designs.length);
      if (n < 2 && k < 60) continue;
      bills.push([`${day} 0${n + 1}:00`, n === 2 ? "i" : "d", v, designs[i].id, n === 2 ? 7001 : ""]);
      bal += v;
    }
    if (k < 60) milestones(k);
    if (bal >= 524 && rnd() < 0.3) { bills.push([`${day} 09:30`, "x", -524, "", ""]); bal -= 524; }
  }
  bills.reverse();
  const last = days[today];
  const state = {
    demo: true, uid, bills, titles: {}, exchangeMark: bills.find((b) => b[1] === "x")?.[0] || "",
    points: { status: "ok", read_at: last.t, balance: Math.round(bal * 100) / 100 },
    latest: {
      t: last.t, uid, handle: "DemoMaker", name: "DemoMaker", avatar: "", profile: last.p,
      designs: designs.map((d) => ({ ...d, likeCount: last.d[d.id][0], collectionCount: last.d[d.id][1], printCount: last.d[d.id][2],
        downloadCount: last.d[d.id][3], commentCount: last.d[d.id][4], boostCnt: last.d[d.id][5] })),
      instances: [{ id: 7001, designId: 9000, title: "0.2 mm PLA, no supports", downloadCount: 120, printCount: 80 }],
    },
    lastRun: { t: last.t, ok: true },
  };
  return { state, days, settings: { held: 200 } };
}
