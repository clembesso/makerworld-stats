/* The snapshot against an in-memory store and a fake MakerWorld API. */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createSnapshot } from "../server/snapshot.js";
import { normalize } from "../public/lib/settings.js";

function memoryStore(init = {}) {
  const m = { state: null, days: {}, settings: {}, secrets: { mw: { token: "t" } }, ...init };
  return {
    m,
    loadState: async () => structuredClone(m.state), saveState: async (s) => { m.state = structuredClone(s); },
    loadDays: async () => structuredClone(m.days), saveDays: async (d) => { m.days = structuredClone(d); },
    loadSettings: async () => normalize(m.settings), saveSettings: async (s) => { m.settings = s; },
    loadSecrets: async () => m.secrets,
  };
}

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function fakeApi({ signedIn = true } = {}) {
  globalThis.fetch = async (url, init) => {
    const u = new URL(url), path = u.pathname.replace("/v1/", "");
    const authed = !!init?.headers?.Authorization;
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
    if (path.includes("/my/") || path.endsWith("/my")) {
      if (!signedIn) return json({}, 401);
      if (path.endsWith("my/profile")) return json({ uid: 7, name: "Ann", avatar: "a.png", point: 30 });
      if (path.endsWith("my/preference")) return json({ handle: "ann" });
      if (path.startsWith("point-service")) return json({ total: 1, hits: [{ pointTime: "2026-12-01T10:00:00Z", type: "design_reward_v2", pointChangeRegular: 30, designRewardV2: { id: 1 } }] });
    }
    if (path === "user-service/user/profile/7") return json({ fanCount: 3, likeCount: 9 });
    if (path === "design-service/published/7/design") return json({ total: 1, hits: [{ id: 1, title: "Box", likeCount: 9, printCount: 4 }] });
    if (path === "design-service/published/7/instance") return json({ total: 1, hits: [{ id: 11, designId: 1, printCount: 2 }] });
    return json({ authed }, 404);
  };
}

test("a snapshot is stored through any store", async () => {
  fakeApi();
  const store = memoryStore();
  const r = await createSnapshot(store)({ now: Date.parse("2026-12-02T11:00:00Z") });
  assert.deepEqual(r, { ok: true, uid: 7, points: "ok" });
  assert.equal(store.m.state.latest.handle, "ann");
  assert.equal(store.m.state.bills.length, 1);
  assert.deepEqual(Object.keys(store.m.days), ["2026-12-02"]);
});

test("an expired sign-in still records the public counters", async () => {
  fakeApi();
  const store = memoryStore();
  await createSnapshot(store)({ now: Date.parse("2026-12-02T11:00:00Z") });
  fakeApi({ signedIn: false });
  let refreshed = 0;
  const r = await createSnapshot(store, { refresh: async () => { refreshed++; return false; }, timeZone: "Europe/Paris" })({ now: Date.parse("2026-12-03T11:00:00Z") });
  assert.deepEqual(r, { ok: true, uid: 7, points: "not_logged_in" });
  assert.equal(refreshed, 1);
  assert.equal(store.m.state.latest.name, "Ann");
  assert.equal(store.m.state.points.status, "not_logged_in");
  assert.equal(store.m.state.bills.length, 1);
  assert.deepEqual(Object.keys(store.m.days).sort(), ["2026-12-02", "2026-12-03"]);
});

test("an account never read cannot run without a sign-in", async () => {
  fakeApi({ signedIn: false });
  const r = await createSnapshot(memoryStore())();
  assert.equal(r.ok, false);
  assert.equal(r.error, "not_logged_in");
});

test("the day's counters are the 12:00 ones: visits do not move the recap", async () => {
  fakeApi();
  const store = memoryStore();
  const run = createSnapshot(store, { timeZone: "Europe/Paris" });
  await run({ now: Date.parse("2026-12-02T11:00:00Z"), daily: true });          // 12:00 Paris
  const noon = store.m.days["2026-12-02"].t;
  await run({ now: Date.parse("2026-12-02T17:00:00Z") });                      // visit at 18:00
  assert.equal(store.m.days["2026-12-02"].t, noon);
  await run({ now: Date.parse("2026-12-03T08:00:00Z") });                      // visit at 09:00 next day
  assert.deepEqual(Object.keys(store.m.days), ["2026-12-02"]);
  assert.equal(store.m.state.lastRun.t, Date.parse("2026-12-03T08:00:00Z") / 1000);  // points still read
  await run({ now: Date.parse("2026-12-03T13:00:00Z") });                      // missed noon: 14:00 visit fills it
  assert.deepEqual(Object.keys(store.m.days), ["2026-12-02", "2026-12-03"]);
  const filled = store.m.days["2026-12-03"].t;
  await run({ now: Date.parse("2026-12-03T15:00:00Z") });
  assert.equal(store.m.days["2026-12-03"].t, filled);
});
