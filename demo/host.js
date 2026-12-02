/*
 * Online demo (GitHub Pages): the real pages, with the invented account of
 * public/lib/demo-data.js instead of a server. Settings changes stay in this
 * browser tab.
 */
(() => {
  const KEY = "mws-demo-settings";
  const lang = new URLSearchParams(location.search).get("lang")
    || ((navigator.language || "en").toLowerCase().startsWith("fr") ? "fr" : "en");
  let data = null;
  async function load() {
    if (!data) {
      const [{ demoData }, { localDay }] = await Promise.all([import("./lib/demo-data.js"), import("./lib/core.js")]);
      data = demoData(localDay(new Date()));
      data.settings = { ...data.settings, lang, ...JSON.parse(sessionStorage.getItem(KEY) || "{}") };
    }
    return data;
  }
  async function api(path, body) {
    const d = await load();
    if (path === "api/settings" && body) {
      sessionStorage.setItem(KEY, JSON.stringify(body));
      return (d.settings = { ...d.settings, ...body });
    }
    if (path === "api/settings") return d.settings;
    if (path === "api/status") return { setUp: true, signedIn: true, lastRun: d.state.lastRun, mw: { connected: true, account: "DemoMaker" } };
    if (path === "api/refresh" || path === "api/logout") return { ok: true, demo: true };
    if (path === "api/data" || path === "api/export") return d;
    throw Object.assign(new Error("not_found"), { code: "not_found", status: 404 });
  }
  window.MWS_HOST = { api, hide: ["account", "clear", "signout", "profile"] };
})();
