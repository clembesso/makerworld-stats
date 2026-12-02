/* DOM helpers and locale-aware formatting shared by the pages. */
import { dOf } from "./core.js";

let LOCALE = "en-GB";
let CURRENCY = "EUR";
export function setFormat(locale, currency) { LOCALE = locale; CURRENCY = currency; }

export const $ = (id) => document.getElementById(id);

export const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else n.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) n.append(k);
  return n;
};

/* Message for a failed call, in the page language. The sign-in redirect
   needs none (the page is already leaving). */
export const errorText = (T, err) => (err && err.message === "sign_in" ? "" : T.errors[err?.code] || T.errors.generic);

export const svgEl = (tag, attrs = {}) => {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};

export const fmt = (n, d = 0) => Number(n).toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d });

export const money = (n, d = 0) => {
  try {
    return Number(n).toLocaleString(LOCALE, { style: "currency", currency: CURRENCY, minimumFractionDigits: d, maximumFractionDigits: d });
  } catch {
    return `${fmt(n, d)} ${CURRENCY}`;
  }
};

export const currencySymbol = () => {
  try {
    return (0).toLocaleString(LOCALE, { style: "currency", currency: CURRENCY }).replace(/[\d\s.,\u00a0\u202f]/g, "") || CURRENCY;
  } catch {
    return CURRENCY;
  }
};

export const longDate = (s) => dOf(s).toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
export const shortDate = (s) => dOf(s).toLocaleDateString(LOCALE, { day: "numeric", month: "short", timeZone: "UTC" });
export const yearDate = (s) => dOf(s).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const timeOf = (sec) => new Date(sec * 1000).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
