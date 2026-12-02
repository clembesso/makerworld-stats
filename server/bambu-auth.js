/*
 * Log in to the Bambu Lab account (the one used on MakerWorld) the way Bambu
 * Studio does, to get an access token. The password goes from the login form
 * straight to api.bambulab.com and is never stored; only the token is kept
 * (secrets.json, encrypted, mode 600).
 *
 * Flows answered by the login endpoint:
 *   - accessToken right away;
 *   - loginType "verifyCode": a code is sent by e-mail, then log in with it;
 *   - loginType "tfa": two-factor app code, checked on bambulab.com. That
 *     site blocks non-browsers (Cloudflare), so this usually fails and the
 *     page offers the pasted access key instead.
 */
import { API, ApiError, getJson } from "./mw-api.js";
import { loadSecrets, saveSecrets } from "./store.js";

const TFA_URL = "https://bambulab.com/api/sign-in/tfa";

async function keep(account, data) {
  if (!data || !data.accessToken) throw new ApiError("http", "no token in the answer");
  const secrets = await loadSecrets();
  secrets.mw = {
    account,
    token: data.accessToken,
    refreshToken: data.refreshToken || "",
    expiresAt: data.expiresIn ? Math.floor(Date.now() / 1000) + Number(data.expiresIn) : null,
    savedAt: Math.floor(Date.now() / 1000),
  };
  await saveSecrets(secrets);
  return { ok: true };
}

const post = (url, body) => getJson(url, { method: "POST", body });

/* Only a refusal by Bambu Lab means wrong credentials. A server error, a busy
   service or no network is reported as such, so nobody retypes a correct
   password (and burns the attempt limit) while Bambu Lab is down. */
function why(err, refused) {
  if (!(err instanceof ApiError)) return { ok: false, error: "internal" };
  if (err.code === "not_logged_in" || err.code === "rejected") return { ok: false, error: refused };
  if (err.code === "network") return { ok: false, error: "bambu_unreachable" };
  return { ok: false, error: "bambu_unavailable" };
}

/* Step 1: e-mail + password. Returns {ok} or {need: "code" | "tfa"}. */
export async function loginPassword(account, password, pending) {
  let r;
  try {
    r = await post(`${API}/user-service/user/login`, { account, password, apiError: "" });
  } catch (err) {
    return why(err, "bad_credentials");
  }
  if (r.accessToken) return keep(account, r);
  if (r.loginType === "verifyCode") {
    try {
      await post(`${API}/user-service/user/sendemail/code`, { email: account, type: "codeLogin" });
    } catch (err) {
      return why(err, "unexpected_answer");
    }
    pending.set(account, { kind: "code", at: Date.now() });
    return { ok: false, need: "code" };
  }
  if (r.loginType === "tfa" && r.tfaKey) {
    // Say it right away when the two-factor step cannot be reached from here,
    // rather than after the user has typed a code.
    if (await tfaBlocked()) return { ok: false, error: "tfa_blocked" };
    pending.set(account, { kind: "tfa", tfaKey: r.tfaKey, at: Date.now() });
    return { ok: false, need: "tfa" };
  }
  return { ok: false, error: "unexpected_answer" };
}

/* Step 2a: the code received by e-mail. */
export async function loginCode(account, code) {
  let r;
  try {
    r = await post(`${API}/user-service/user/login`, { account, code });
  } catch (err) {
    return why(err, "bad_code");
  }
  return r && r.accessToken ? keep(account, r) : { ok: false, error: "bad_code" };
}

const isChallenge = (r) => r.status === 403 && (r.headers.get("cf-mitigated") || "").includes("challenge");

async function tfaBlocked() {
  try {
    const r = await fetch(TFA_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", signal: AbortSignal.timeout(15000) });
    return isChallenge(r);
  } catch {
    return false;
  }
}

/* Step 2b: two-factor app code. The token comes back as a cookie. */
export async function loginTfa(account, tfaKey, tfaCode) {
  let r;
  try {
    r = await fetch(TFA_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (compatible; makerworld-stats-selfhosted/1.0)" },
      body: JSON.stringify({ tfaKey, tfaCode }),
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    return { ok: false, error: "bambu_unreachable" };
  }
  // bambulab.com sits behind a Cloudflare challenge that only real browsers
  // pass: the two-factor step then cannot be done from a server.
  if (isChallenge(r)) return { ok: false, error: "tfa_blocked" };
  if (r.status === 429 || r.status >= 500) return { ok: false, error: "bambu_unavailable" };
  if (!r.ok) return { ok: false, error: "bad_code" };
  const cookies = typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [];
  const token = cookies.map((c) => /^token=([^;]+)/.exec(c)).find(Boolean)?.[1];
  let body = {};
  try { body = await r.json(); } catch { /* answer without a body */ }
  const accessToken = token || body.accessToken || body.token;
  if (!accessToken) return { ok: false, error: "unexpected_answer" };
  return keep(account, { accessToken, refreshToken: body.refreshToken, expiresIn: body.expiresIn });
}

/* Fallback: a token pasted by hand (the "token" cookie of makerworld.com). */
export async function useToken(token) {
  let me;
  try {
    me = await getJson(`${API}/user-service/my/profile`, { token });
  } catch (err) {
    return why(err, "bad_token");
  }
  if (!me || !(me.uid || me.uidStr)) return { ok: false, error: "bad_token" };
  return keep(me.name || String(me.uid || ""), { accessToken: token });
}

/* Try the refresh token once when the access token has expired. */
export async function refreshAccess() {
  const secrets = await loadSecrets();
  const mw = secrets.mw;
  if (!mw || !mw.refreshToken) return false;
  try {
    const r = await post(`${API}/user-service/user/refreshtoken`, { refreshToken: mw.refreshToken });
    if (!r.accessToken) return false;
    await keep(mw.account, { ...r, refreshToken: r.refreshToken || mw.refreshToken });
    return true;
  } catch {
    return false;
  }
}

export async function forget() {
  const secrets = await loadSecrets();
  delete secrets.mw;
  await saveSecrets(secrets);
}
