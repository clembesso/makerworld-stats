/* The points raised in review: secrets at rest, proxy, Bambu errors, pages
   read twice, one time zone. */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clientIp, proxyHops } from "../server/client-ip.js";
import { resetThrottle, throttle } from "../server/auth.js";
import { readBills } from "../server/snapshot.js";
import { localDay } from "../public/lib/core.js";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

test("secrets.json is encrypted, and old clear files are encrypted at start", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mws-sec-"));
  process.env.DATA_DIR = dir;
  try {
    const store = await import(`../server/store.js?${Date.now()}`);
    await writeFile(join(dir, "secrets.json"), JSON.stringify({ mw: { token: "SECRET-TOKEN-123" } }));
    assert.equal(await store.sealOldSecrets(), true);
    const disk = await readFile(join(dir, "secrets.json"), "utf8");
    assert.ok(!disk.includes("SECRET-TOKEN-123"));
    assert.equal(JSON.parse(disk).alg, "aes-256-gcm");
    assert.equal((await store.loadSecrets()).mw.token, "SECRET-TOKEN-123");
    assert.equal(await store.sealOldSecrets(), false);
    // Tampered file: refused, not silently read.
    const box = JSON.parse(disk);
    box.data = box.data.slice(0, -4) + (box.data.endsWith("AAAA") ? "BBBB" : "AAAA");
    await writeFile(join(dir, "secrets.json"), JSON.stringify(box));
    await assert.rejects(store.loadSecrets(), /cannot be decrypted/);
  } finally {
    delete process.env.DATA_DIR;
    await rm(dir, { recursive: true, force: true });
  }
});

test("behind a proxy the address is the one the proxy added, not a forged one", () => {
  const req = (xff, remote = "10.0.0.2") => ({ headers: xff ? { "x-forwarded-for": xff } : {}, socket: { remoteAddress: remote } });
  assert.equal(clientIp(req("1.2.3.4"), 0), "10.0.0.2");                 // no TRUST_PROXY: header ignored
  assert.equal(clientIp(req("1.2.3.4"), 1), "1.2.3.4");
  assert.equal(clientIp(req("6.6.6.6, 1.2.3.4"), 1), "1.2.3.4");         // forged entry on the left
  assert.equal(clientIp(req("6.6.6.6, 1.2.3.4, 10.0.0.9"), 2), "1.2.3.4");
  assert.equal(clientIp(req(""), 1), "10.0.0.2");
  assert.deepEqual([proxyHops(""), proxyHops("1"), proxyHops("true"), proxyHops("2"), proxyHops("x")], [0, 1, 1, 2, 0]);
});

test("attempt limits: per address, and in all", () => {
  resetThrottle();
  for (let i = 0; i < 10; i++) assert.ok(throttle("a"));
  assert.equal(throttle("a"), false);
  resetThrottle();
  let ok = 0;
  for (let i = 0; i < 150; i++) if (throttle(`forged-${i}`)) ok++;
  assert.equal(ok, 100);
  resetThrottle();
});

test("Bambu Lab down is not reported as a wrong password", async () => {
  const { loginPassword, useToken } = await import("../server/bambu-auth.js");
  const pending = new Map();
  globalThis.fetch = async () => json({ message: "oops" }, 503);
  assert.equal((await loginPassword("a@b.c", "pw", pending)).error, "bambu_unavailable");
  assert.equal((await useToken("tok")).error, "bambu_unavailable");
  globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
  assert.equal((await loginPassword("a@b.c", "pw", pending)).error, "bambu_unreachable");
  globalThis.fetch = async () => json({ code: 1, error: "bad" }, 400);
  assert.equal((await loginPassword("a@b.c", "pw", pending)).error, "bad_credentials");
  globalThis.fetch = async () => json({}, 401);
  assert.equal((await useToken("tok")).error, "bad_token");
});

test("a line pushed onto the next page while reading is kept once", async () => {
  const hit = (s, v = 1) => ({ type: "design_reward_v2", pointTime: `2026-12-01T10:${s}Z`, createTime: `2026-12-01T10:${s}Z`, pointChangeRegular: v, designRewardV2: { id: 5 } });
  const all = Array.from({ length: 60 }, (_, i) => hit(`${String(59 - i).padStart(2, "0")}:00`));
  // A new reward arrives between page 1 and page 2: page 2 starts one line early.
  const pages = { 0: all.slice(0, 50), 50: [hit("59:30"), ...all].slice(50, 100) };
  const client = { bills: async (offset) => ({ total: 61, hits: pages[offset] || [] }) };
  const rows = await readBills(client, []);
  assert.equal(rows.length, 60);
  // Two real identical rewards in the same minute stay two.
  const twin = { bills: async () => ({ total: 2, hits: [hit("05:01"), hit("05:40")] }) };
  assert.equal((await readBills(twin, [])).length, 2);
});

test("days are cut in one time zone, whatever the machine's", () => {
  const t = new Date("2026-12-01T23:30:00Z");
  assert.equal(localDay(t, "Europe/Paris"), "2026-12-02");
  assert.equal(localDay(t, "America/New_York"), "2026-12-01");
  assert.equal(localDay(t, "UTC"), "2026-12-01");
  assert.match(localDay(t, "Not/AZone"), /^\d{4}-\d{2}-\d{2}$/);
});
