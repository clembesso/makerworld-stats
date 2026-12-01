/*
 * Copies the value of makerworld.com's "token" cookie to the clipboard.
 * The value is never displayed, stored or sent anywhere by this extension.
 */
"use strict";

const ORIGINS = ["https://makerworld.com/*"];
const t = (key, ...subs) => chrome.i18n.getMessage(key, subs);
const statusLine = document.getElementById("status");

for (const n of document.querySelectorAll("[data-i18n]")) n.textContent = t(n.dataset.i18n);
document.documentElement.lang = chrome.i18n.getUILanguage();

function say(text, kind) {
  statusLine.textContent = text;
  statusLine.className = kind || "";
}

document.getElementById("copy").addEventListener("click", async () => {
  say("");
  document.getElementById("open").hidden = true;
  // Firefox lets users withhold host permissions: ask on this click, before
  // any other await (the request needs the click). Already granted: no prompt.
  if (!(await chrome.permissions.request({ origins: ORIGINS }))) {
    say(t("needPermission"), "err");
    return;
  }
  const cookie = await chrome.cookies.get({ url: "https://makerworld.com/", name: "token" });
  if (!cookie || !cookie.value) {
    say(t("notLoggedIn"), "err");
    document.getElementById("open").hidden = false;
    return;
  }
  try {
    await navigator.clipboard.writeText(cookie.value);
  } catch {
    say(t("copyFailed"), "err");
    return;
  }
  let text = t("copied");
  if (cookie.expirationDate) {
    const when = new Date(cookie.expirationDate * 1000).toLocaleDateString(chrome.i18n.getUILanguage(), { day: "numeric", month: "long", year: "numeric" });
    text += " " + t("expires", when);
  }
  say(text, "ok");
});
