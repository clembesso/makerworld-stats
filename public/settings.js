/* Settings page. */
import { DEFAULTS, normalize } from "./lib/settings.js";
import { strings } from "./lib/i18n.js";
import { api } from "./lib/client.js";
import { $, el, errorText } from "./lib/ui.js";

let T = strings("en");
let printers = [];
let STATUS = null;

function applyLang(lang) {
  T = strings(lang);
  document.documentElement.lang = lang;
  for (const n of document.querySelectorAll("[data-t]")) {
    const v = T[n.dataset.t];
    if (typeof v === "string") n.textContent = v;
  }
  const pace = $("paceDays"), cur = pace.value;
  pace.replaceChildren(...[30, 60, 90, 180, 365].map((n) => el("option", { value: n, text: T.oPaceDays(n) })));
  if (cur) pace.value = cur;
  drawPrinters();
  showStatus();
}

function drawPrinters() {
  const host = $("printers");
  host.replaceChildren();
  printers.forEach((p, i) => {
    const name = el("input", { class: "field wide", type: "text", maxlength: 80, placeholder: T.oName, "aria-label": T.oName });
    const price = el("input", { class: "field", type: "number", min: 0, step: "0.01", placeholder: T.oPrice, "aria-label": T.oPrice });
    const url = el("input", { class: "field wide url", type: "url", placeholder: T.oUrl, "aria-label": T.oUrl });
    name.value = p.name; price.value = p.price || ""; url.value = p.url || "";
    name.addEventListener("input", () => { printers[i].name = name.value; });
    price.addEventListener("input", () => { printers[i].price = +price.value; });
    url.addEventListener("input", () => { printers[i].url = url.value; });
    const del = el("button", { type: "button", class: "btn danger", text: "✕", "aria-label": T.oRemove, title: T.oRemove });
    del.addEventListener("click", () => { printers.splice(i, 1); drawPrinters(); });
    host.append(el("div", { class: "p" }, name, price, url, del));
  });
}

function showStatus() {
  if (!STATUS) return;
  const run = STATUS.lastRun;
  $("lastRun").textContent = run ? T.oLastRun(new Date(run.t * 1000).toLocaleString(T.locale), run.ok) : T.oNever;
  $("account").textContent = STATUS.mw.connected ? T.oConnectedAs(STATUS.mw.account) : T.oNotConnected;
  $("disconnect").hidden = !STATUS.mw.connected;
}

function fill(s) {
  $("lang").value = s.lang;
  $("paceDays").value = String(s.paceDays);
  $("paceFrom").value = s.paceFrom;
  $("cardPoints").value = s.cardPoints;
  $("cardValue").value = s.cardValue;
  $("currency").value = s.currency;
  $("held").value = s.held;
  printers = s.printers.map((p) => ({ ...p }));
}

$("lang").addEventListener("change", () => applyLang($("lang").value));
$("add").addEventListener("click", () => { printers.push({ name: "", price: 0, url: "" }); drawPrinters(); });
$("resetPrinters").addEventListener("click", () => { printers = DEFAULTS.printers.map((p) => ({ ...p })); drawPrinters(); });

/* Every button reports a failure next to it instead of failing silently. */
function guarded(msgId, fn) {
  return async (e) => {
    const button = e?.submitter || e?.currentTarget;
    if (button) button.disabled = true;
    try {
      await fn(e);
    } catch (err) {
      $(msgId).textContent = errorText(T, err);
      $(msgId).classList.add("err");
    } finally {
      if (button) button.disabled = false;
    }
  };
}
const ok = (id, text) => { $(id).classList.remove("err"); $(id).textContent = text; };

$("form").addEventListener("submit", guarded("saved", async (e) => {
  e.preventDefault();
  const saved = normalize(await api("api/settings", {
    lang: $("lang").value,
    paceDays: +$("paceDays").value,
    paceFrom: $("paceFrom").value,
    cardPoints: +$("cardPoints").value,
    cardValue: +$("cardValue").value,
    currency: $("currency").value.trim().toUpperCase(),
    held: +$("held").value,
    printers,
  }));
  fill(saved);
  applyLang(saved.lang);
  ok("saved", T.oSaved);
  setTimeout(() => { $("saved").textContent = ""; }, 2500);
}));

$("export").addEventListener("click", guarded("saved", async () => {
  const blob = new Blob([JSON.stringify(await api("api/export"), null, 1)], { type: "application/json" });
  const a = el("a", { href: URL.createObjectURL(blob), download: `makerworld-stats-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}));

$("clear").addEventListener("click", guarded("cleared", async () => {
  if (!confirm(T.oClearConfirm)) return;
  await api("api/clear", {});
  ok("cleared", T.oCleared);
}));

$("disconnect").addEventListener("click", guarded("cleared", async () => {
  if (!confirm(T.oDisconnectConfirm)) return;
  await api("api/mw/logout", {});
  STATUS = await api("api/status");
  showStatus();
}));

guarded("saved", async () => {
  const [s, status] = await Promise.all([api("api/settings"), api("api/status")]);
  STATUS = status;
  const settings = normalize(s);
  applyLang(settings.lang);
  fill(settings);
  drawPrinters();
})();
