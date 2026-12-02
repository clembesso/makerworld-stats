/*
 * The visitor's address, for the attempt limits.
 *
 * Behind a reverse proxy (nginx, Caddy, Traefik, a tunnel) every request
 * comes from the proxy, so all visitors would share one limit. With
 * TRUST_PROXY=<number of proxies> the address is read from X-Forwarded-For,
 * counting from the right: each proxy appends the address it saw, while the
 * entries further left are sent by the visitor and can be forged.
 */
export function proxyHops(value = process.env.TRUST_PROXY) {
  if (!value) return 0;
  if (value === "true") return 1;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 10) : 0;
}

export function clientIp(req, hops = proxyHops()) {
  const direct = req.socket?.remoteAddress || "?";
  if (!hops) return direct;
  const list = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!list.length) return direct;
  return list.length >= hops ? list[list.length - hops] : list[0];
}
