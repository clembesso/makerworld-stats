/*
 * MakerWorld's unofficial API (api.bambulab.com), as used by the website and
 * Bambu Studio. Public data needs no authentication; the points history and
 * "who am I" need the account's access token.
 *
 * The token is never logged: error messages carry the path only.
 */
export const API = "https://api.bambulab.com/v1";
const UA = "Mozilla/5.0 (compatible; makerworld-stats-selfhosted/1.0)";

export class ApiError extends Error {
  constructor(code, detail = "", status = 0) {
    super(code + (detail ? `: ${detail}` : ""));
    this.code = code;   // "not_logged_in" | "rejected" | "unavailable" | "http" | "network"
    this.status = status;
  }
}

export async function getJson(url, { token, method = "GET", body } = {}) {
  const headers = { "User-Agent": UA, Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";
  let r;
  try {
    r = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
  } catch (err) {
    throw new ApiError("network", `${url.split("?")[0]} (${err.message})`);
  }
  const where = url.split("?")[0];
  if (r.status === 401 || r.status === 403) throw new ApiError("not_logged_in", where, r.status);
  // Bambu Lab's side is down or busy: say so, never "wrong password".
  if (r.status === 429 || r.status >= 500) throw new ApiError("unavailable", `${r.status} on ${where}`, r.status);
  if (r.status >= 400) throw new ApiError("rejected", `${r.status} on ${where}`, r.status);
  if (!r.ok) throw new ApiError("http", `${r.status} on ${where}`, r.status);
  try {
    return await r.json();
  } catch {
    throw new ApiError("http", `not JSON on ${where}`, r.status);
  }
}

export function createClient(token) {
  const auth = (path) => getJson(`${API}/${path}`, { token });
  const pub = (path) => getJson(`${API}/${path}`);

  async function paged(path) {
    let hits = [];
    for (let offset = 0; offset < 5000; offset += 50) {
      const page = await pub(`${path}?limit=50&offset=${offset}`);
      hits = hits.concat(page.hits || []);
      if (!page.hits || !page.hits.length || offset + 50 >= (page.total || 0)) break;
    }
    return hits;
  }

  return {
    me: () => auth("user-service/my/profile"),
    preference: () => auth("design-user-service/my/preference"),
    profile: (uid) => pub(`user-service/user/profile/${uid}`),
    designs: (uid) => paged(`design-service/published/${uid}/design`),
    instances: (uid) => paged(`design-service/published/${uid}/instance`),
    design: (id) => pub(`design-service/design/${id}`),
    bills: (offset) => auth(`point-service/point-bill/my?offset=${offset}&limit=50&filter=all`),
  };
}
