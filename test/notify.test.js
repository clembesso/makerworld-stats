import { test } from "node:test";
import assert from "node:assert/strict";
import { alertFor, problemOf, requestFor } from "../server/notify.js";

test("an alert is sent when a problem starts and when it ends, not every day", () => {
  assert.equal(problemOf({ ok: true, points: "ok" }), null);
  assert.equal(problemOf({ ok: true, points: "not_logged_in" }), "not_logged_in");
  assert.equal(problemOf({ ok: true, points: "http" }), "points:http");
  let a = alertFor({ ok: false, error: "not_logged_in" }, null, "fr");
  assert.match(a.message, /expiré/);
  assert.equal(a.reported, "not_logged_in");
  assert.equal(alertFor({ ok: false, error: "not_logged_in" }, a.reported).message, null);
  a = alertFor({ ok: true, points: "ok" }, a.reported);
  assert.equal(a.message, "The daily snapshot works again.");
  assert.equal(a.reported, null);
  assert.equal(alertFor({ ok: true, points: "ok" }, null).message, null);
  assert.match(alertFor({ ok: false, error: "http_503" }, null).message, /\(http_503\)/);
});

test("the message is shaped for the service behind the URL", () => {
  assert.equal(requestFor("https://ntfy.sh/my-topic", "hi").body, "hi");
  assert.equal(JSON.parse(requestFor("https://discord.com/api/webhooks/1/x", "hi").body).content, "**MakerWorld Stats**: hi");
  assert.equal(JSON.parse(requestFor("https://hooks.slack.com/services/x", "hi").body).text, "*MakerWorld Stats*: hi");
});
