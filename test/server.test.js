/* Starts the real server on a free port with a temporary data folder. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let proc, base, dir, setupCode;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "mws-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  base = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, ["server/index.js"], { env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_DIR: dir, DASHBOARD_PASSWORD: "" } });
  await new Promise((resolve, reject) => {
    let out = "";
    proc.stdout.on("data", (b) => {
      out += b;
      const m = /setup code to choose the page password: (\w+)/.exec(out);
      if (m) setupCode = m[1];
      if (out.includes("MakerWorld Stats on")) resolve();
    });
    proc.on("exit", () => reject(new Error(out)));
  });
});
after(async () => { proc.kill(); await rm(dir, { recursive: true, force: true }); });

const post = (path, body, cookie) => fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });

test("pages are served, private API needs the password", async () => {
  assert.equal((await fetch(base + "/")).status, 200);
  const page = await fetch(base + "/login.html");
  assert.match(page.headers.get("content-security-policy"), /default-src 'self'; object-src 'none'/);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.equal(page.headers.get("strict-transport-security"), null);   // plain HTTP: no HSTS
  assert.equal((await fetch(base + "/..%2Fpackage.json")).status, 404);
  assert.equal((await fetch(base + "/..%5Cpackage.json")).status, 404);
  assert.equal((await fetch(base + "/api/data")).status, 401);
  const st = await (await fetch(base + "/api/status")).json();
  assert.deepEqual([st.setUp, st.signedIn, st.mw], [false, false, undefined]);
  assert.equal((await fetch(base + "/%E0%A4%A")).status, 404);
});

test("first-start setup, then sign-in with the chosen password", async () => {
  assert.ok(setupCode, "setup code printed in the log");
  assert.equal((await post("/api/setup", { setupCode: "nope", password: "longenough" })).status, 403);
  assert.equal((await post("/api/setup", { setupCode, password: "short" })).status, 400);
  const r = await post("/api/setup", { setupCode, password: "longenough" });
  assert.equal(r.status, 200);
  const cookie = r.headers.get("set-cookie").split(";")[0];
  assert.match(r.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
  assert.equal((await post("/api/setup", { setupCode, password: "another-one" })).status, 409);

  const data = await (await fetch(base + "/api/data", { headers: { Cookie: cookie } })).json();
  assert.equal(data.state, null);
  assert.equal(data.settings.cardPoints, 524);

  assert.equal((await post("/api/login", { password: "wrong" })).status, 403);
  const ok = await post("/api/login", { password: "longenough" });
  assert.equal(ok.status, 200);

  // Settings are validated and saved.
  const saved = await (await post("/api/settings", { lang: "fr", held: 80, printers: [] }, cookie)).json();
  assert.deepEqual([saved.lang, saved.held, saved.printers.length], ["fr", 80, 0]);

  // No MakerWorld account yet: the refresh says so.
  const run = await (await post("/api/refresh", {}, cookie)).json();
  assert.deepEqual([run.ok, run.error], [false, "not_connected"]);

  // Secrets file is private and holds no plain password.
  const secrets = await readFile(join(dir, "secrets.json"), "utf8");
  assert.ok(!secrets.includes("longenough"));
  assert.ok(!secrets.includes("sessionKey"), "encrypted");
  if (process.platform !== "win32") {
    for (const f of ["secrets.json", "settings.json", "secret.key"]) assert.equal((await stat(join(dir, f))).mode & 0o777, 0o600, f);
    assert.equal((await stat(dir)).mode & 0o777, 0o700);
  }

  // Forged cookie is refused.
  assert.equal((await fetch(base + "/api/data", { headers: { Cookie: cookie.replace(/.$/, (c) => (c === "a" ? "b" : "a")) } })).status, 401);
  // POST without JSON is refused (no cross-site form posts).
  assert.equal((await fetch(base + "/api/login", { method: "POST", body: "password=x" })).status, 415);
});
