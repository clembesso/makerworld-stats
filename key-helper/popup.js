/*
 * Puts the value of makerworld.com's "token" cookie into the MakerWorld Stats
 * connection page open in the current tab, and submits it.
 *
 * - Nothing goes through the clipboard, so nothing is left behind there.
 * - The key is read only on the click, and only handed to a page that
 *   declares itself a MakerWorld Stats connection page, whose address is
 *   shown first. It is never displayed, stored or sent anywhere else.
 * - "activeTab": the extension can reach the current tab only after a click
 *   on its icon, and no other site.
 */
"use strict";

const ORIGINS = ["https://makerworld.com/*"];
const t = (key, ...subs) => chrome.i18n.getMessage(key, subs);
const $ = (id) => document.getElementById(id);

for (const n of document.querySelectorAll("[data-i18n]")) n.textContent = t(n.dataset.i18n);
document.documentElement.lang = chrome.i18n.getUILanguage();

function say(text, kind) {
  $("status").textContent = text;
  $("status").className = kind || "";
}

const isLocal = (host) => host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "[::1]"
  || /^(10|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(host) || host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".home.arpa");

let tab = null;
(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let url = null;
  try { url = new URL(tab.url); } catch { /* chrome:// pages etc. */ }
  if (!url || !/^https?:$/.test(url.protocol)) { $("send").disabled = true; say(t("notHere"), "err"); return; }
  $("where").textContent = t("thisPage", url.origin);
  $("insecure").hidden = url.protocol === "https:" || url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (!isLocal(url.hostname) && url.protocol !== "https:") $("send").disabled = true;
})();

/* Runs inside the page, only if it is a MakerWorld Stats connection page. */
function fill(token) {
  if (!document.querySelector('meta[name="makerworld-stats"][content="connect"]')) return "not_here";
  const form = document.getElementById("tokenForm"), input = document.getElementById("token"), box = document.getElementById("tokenBox");
  if (!form || !input) return "not_here";
  if (box) box.open = true;
  input.value = token;
  form.requestSubmit();
  return "sent";
}

$("send").addEventListener("click", async () => {
  say("");
  $("open").hidden = true;
  // Firefox lets users withhold host permissions: ask on this click, before
  // any other await (the request needs the click). Already granted: no prompt.
  if (!(await chrome.permissions.request({ origins: ORIGINS }))) { say(t("needPermission"), "err"); return; }
  const cookie = await chrome.cookies.get({ url: "https://makerworld.com/", name: "token" });
  if (!cookie || !cookie.value) { say(t("notLoggedIn"), "err"); $("open").hidden = false; return; }
  let result;
  try {
    [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fill, args: [cookie.value] });
  } catch {
    say(t("failed"), "err");
    return;
  }
  if (result !== "sent") { say(t("notHere"), "err"); return; }
  let text = t("sent", new URL(tab.url).origin);
  if (cookie.expirationDate) {
    const when = new Date(cookie.expirationDate * 1000).toLocaleDateString(chrome.i18n.getUILanguage(), { day: "numeric", month: "long", year: "numeric" });
    text += " " + t("expires", when);
  }
  say(text, "ok");
});
