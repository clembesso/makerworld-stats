/* Connect the MakerWorld (Bambu Lab) account to this server. */
import { api } from "./lib/client.js";
import { strings } from "./lib/i18n.js";
import { $, errorText } from "./lib/ui.js";

let T = strings("en");
let account = "";

const done = () => { location.href = "./"; };
const fail = (id, err) => { $(id).textContent = err.error ? T.errors[err.error] || T.errors.generic : errorText(T, err); };

async function attempt(id, call) {
  $(id).textContent = "";
  const button = document.querySelector(`#${id.replace("Msg", "Form")} button[type=submit]`);
  button.disabled = true;
  $(id).textContent = T.cWorking;
  try {
    const r = await call();
    $(id).textContent = "";
    if (r.ok) return done();
    if (r.need) {
      $("loginForm").hidden = true;
      $("codeForm").hidden = false;
      $("codeText").textContent = r.need === "tfa" ? T.cTfaText : T.cCodeText(account);
      $("code").focus();
      return;
    }
    fail(id, r);
    if (r.error === "tfa_blocked") {
      $("codeForm").hidden = true;
      $("loginForm").hidden = false;
      $("loginMsg").textContent = T.errors.tfa_blocked;
      $("tokenBox").open = true;
      $("tokenBox").scrollIntoView({ behavior: "smooth" });
      $("token").focus();
    }
  } catch (err) {
    fail(id, err);
  } finally {
    button.disabled = false;
  }
}

$("loginForm").addEventListener("submit", (e) => {
  e.preventDefault();
  account = $("account").value.trim();
  const password = $("mwPassword").value;
  $("mwPassword").value = "";
  attempt("loginMsg", () => api("api/mw/login", { account, password }));
});
$("codeForm").addEventListener("submit", (e) => {
  e.preventDefault();
  attempt("codeMsg", () => api("api/mw/code", { account, code: $("code").value.trim() }));
});
$("restart").addEventListener("click", () => { $("codeForm").hidden = true; $("loginForm").hidden = false; $("code").value = ""; });
$("tokenForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const token = $("token").value.trim();
  $("token").value = "";
  attempt("tokenMsg", () => api("api/mw/token", { token }));
});

(async () => {
  let st;
  try {
    st = await api("api/status");
  } catch (err) {
    $("loginMsg").textContent = errorText(T, err);   // server unreachable: say so
    return;
  }
  if (!st.signedIn) { location.href = "login.html"; return; }
  T = strings(st.lang || "en");
  document.documentElement.lang = st.lang || "en";
  for (const n of document.querySelectorAll("[data-t]")) {
    const v = T[n.dataset.t];
    if (typeof v === "string") n.textContent = v;
  }
  $("back").hidden = !st.mw.connected;
  if (new URLSearchParams(location.search).has("expired")) $("expired").style.display = "block";
  if (st.mw.account && st.mw.account.includes("@")) $("account").value = st.mw.account;
})();
