/*
 * Optional alert when the daily snapshot cannot read the account, so a
 * MakerWorld sign-in that expired does not go unnoticed for weeks.
 *
 *   NOTIFY_URL   where to send it. ntfy (https://ntfy.sh/<topic> or your own
 *                server), a Discord or Slack webhook, or any URL that accepts
 *                a plain-text POST (Gotify: https://host/message?token=...).
 *
 * One message when a problem starts, one when it is solved: not every day.
 */
const TEXT = {
  en: {
    title: "MakerWorld Stats",
    not_connected: "No MakerWorld account is connected: the daily snapshot cannot run. Connect it again in Settings.",
    not_logged_in: "The MakerWorld sign-in has expired: the points are no longer read (the counters still are). Connect the account again in Settings.",
    points: "The points history could not be read today (%s). Counters are still recorded.",
    other: "The daily snapshot failed (%s). It will be tried again tomorrow at 12:00.",
    back: "The daily snapshot works again.",
  },
  fr: {
    title: "MakerWorld Stats",
    not_connected: "Aucun compte MakerWorld n'est connecté : le relevé quotidien ne peut pas se faire. Reconnectez-le dans les Réglages.",
    not_logged_in: "La connexion à MakerWorld a expiré : les points ne sont plus lus (les compteurs, si). Reconnectez le compte dans les Réglages.",
    points: "L'historique des points n'a pas pu être lu aujourd'hui (%s). Les compteurs sont quand même enregistrés.",
    other: "Le relevé quotidien a échoué (%s). Nouvel essai demain à 12 h.",
    back: "Le relevé quotidien fonctionne à nouveau.",
  },
};

/* Problem key of a snapshot result, or null when everything was read. */
export function problemOf(r) {
  if (!r.ok) return r.error;
  if (r.points === "not_logged_in") return "not_logged_in";
  return r.points && r.points !== "ok" ? `points:${r.points}` : null;
}

/* What to send after a run, given the problem already reported (if any). */
export function alertFor(r, reported, lang = "en") {
  const t = TEXT[lang] || TEXT.en;
  const now = problemOf(r);
  if (now === reported) return { message: null, reported };
  if (!now) return { message: t.back, reported: null };
  let message;
  if (now === "not_connected" || now === "not_logged_in") message = t[now];
  else if (now.startsWith("points:")) message = t.points.replace("%s", now.slice(7));
  else message = t.other.replace("%s", now);
  return { message, reported: now };
}

export function requestFor(url, message, title = TEXT.en.title) {
  const host = new URL(url).hostname;
  if (/(^|\.)discord(app)?\.com$/.test(host)) return { body: JSON.stringify({ content: `**${title}**: ${message}` }), headers: { "Content-Type": "application/json" } };
  if (host === "hooks.slack.com") return { body: JSON.stringify({ text: `*${title}*: ${message}` }), headers: { "Content-Type": "application/json" } };
  return { body: message, headers: { "Content-Type": "text/plain; charset=utf-8", Title: title, Tags: "warning" } };
}

export async function send(message, url = process.env.NOTIFY_URL) {
  if (!url || !message) return false;
  const { body, headers } = requestFor(url, message);
  const res = await fetch(url, { method: "POST", body, headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`notification refused (HTTP ${res.status})`);
  return true;
}
