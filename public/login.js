/* Page password: first-start setup or sign-in. */
import { api, guessLang } from "./lib/client.js";
import { strings } from "./lib/i18n.js";
import { $, errorText } from "./lib/ui.js";

let T = strings(guessLang());
let setup = false;

function show() {
  for (const n of document.querySelectorAll("[data-t]")) n.textContent = T[n.dataset.t];
  $("title").textContent = setup ? T.lSetupTitle : T.lTitle;
  $("intro").textContent = setup ? T.lSetupText : T.lText;
  $("go").textContent = setup ? T.lSetupButton : T.lButton;
  $("codeLine").hidden = !setup;
  $("setupCode").required = setup;
  $("password").autocomplete = setup ? "new-password" : "current-password";
  $("password").minLength = setup ? 8 : 1;
}

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("msg").textContent = "";
  $("go").disabled = true;
  try {
    if (setup) await api("api/setup", { setupCode: $("setupCode").value.trim(), password: $("password").value });
    else await api("api/login", { password: $("password").value });
    const st = await api("api/status");
    location.href = st.mw.connected ? "./" : "connect.html";
  } catch (err) {
    $("msg").textContent = errorText(T, err);
  } finally {
    $("go").disabled = false;
  }
});

(async () => {
  let st;
  try {
    st = await api("api/status");
  } catch (err) {
    show();
    $("msg").textContent = errorText(T, err);   // server unreachable: say so
    return;
  }
  if (st.lang) T = strings(st.lang);
  if (st.signedIn) { location.href = st.mw.connected ? "./" : "connect.html"; return; }
  setup = !st.setUp;
  show();
  (setup ? $("setupCode") : $("password")).focus();
})();
