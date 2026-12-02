/* Settings: defaults and validation (shared by the server and the pages). */

export const DEFAULTS = Object.freeze({
  lang: "en",
  cardPoints: 524,      // points for one gift card
  cardValue: 40,        // value of one gift card
  currency: "EUR",
  held: 0,              // gift-card value already held
  paceDays: 90,         // window used to measure the points pace
  paceFrom: "",         // or a fixed start date (YYYY-MM-DD), which wins
  printers: [
    { name: "Bambu Lab P2S Combo", price: 599, url: "https://eu.store.bambulab.com/products/p2s" },
    { name: "Bambu Lab X2D Combo AMS", price: 749, url: "https://eu.store.bambulab.com/products/x2d" },
    { name: "Bambu Lab P3C Combo", price: 1149, url: "https://eu.store.bambulab.com/products/p3c" },
  ],
});

const num = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : fallback;
};

const safeUrl = (u) => {
  try {
    const url = new URL(String(u || ""));
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
};

/* Accepts anything, returns a complete, valid settings object. */
export function normalize(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  const printers = Array.isArray(s.printers) ? s.printers : DEFAULTS.printers;
  return {
    lang: s.lang === "fr" ? "fr" : "en",
    cardPoints: num(s.cardPoints, 1, 1e6, DEFAULTS.cardPoints),
    cardValue: num(s.cardValue, 0.01, 1e6, DEFAULTS.cardValue),
    currency: /^[A-Z]{3}$/.test(String(s.currency || "")) ? s.currency : DEFAULTS.currency,
    held: num(s.held, 0, 1e7, DEFAULTS.held),
    paceDays: [30, 60, 90, 180, 365].includes(Number(s.paceDays)) ? Number(s.paceDays) : DEFAULTS.paceDays,
    paceFrom: /^\d{4}-\d{2}-\d{2}$/.test(String(s.paceFrom || "")) && !Number.isNaN(Date.parse(s.paceFrom)) ? s.paceFrom : "",
    printers: printers.slice(0, 12)
      .map((p) => ({ name: String(p?.name || "").slice(0, 80).trim(), price: num(p?.price, 0, 1e7, 0), url: safeUrl(p?.url) }))
      .filter((p) => p.name && p.price > 0),
  };
}
