/* Calls to this server's API. A 401 sends the visitor to the sign-in page. */
export async function api(path, body) {
  const init = body === undefined
    ? { cache: "no-store", credentials: "same-origin" }
    : { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  let r;
  try {
    r = await fetch(path, init);
  } catch {
    throw Object.assign(new Error("offline"), { code: "offline" });
  }
  if (r.status === 401 && !location.pathname.endsWith("/login.html")) {
    location.href = "login.html";
    throw new Error("sign_in");
  }
  let data = {};
  try { data = await r.json(); } catch { /* empty answer */ }
  if (!r.ok) throw Object.assign(new Error(data.error || `http_${r.status}`), { code: data.error || `http_${r.status}`, status: r.status });
  return data;
}

/* Language before the settings can be read (sign-in pages). */
export const guessLang = () => ((navigator.language || "en").toLowerCase().startsWith("fr") ? "fr" : "en");
