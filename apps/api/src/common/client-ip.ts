/**
 * Real client IP behind cPanel (LiteSpeed → Passenger → Node).
 *
 * On cPanel the app never sees the visitor's socket: Passenger hands it the
 * request over a local socket, so `req.ip` / `socket.remoteAddress` is
 * loopback or empty for EVERY visitor. Anything keyed on that value (the rate
 * limiter) puts the whole internet in one bucket: one bot hitting /login ten
 * times a minute locks every real user out, and normal panel traffic from a few
 * people trips the global 120/min limit.
 *
 * Rule:
 *  - The direct peer is a public address → that is the client (no proxy in
 *    front, X-Forwarded-For is ignored because anyone can send it).
 *  - The direct peer is loopback / private / a local socket → it is our own
 *    proxy, and the proxy APPENDS the address it saw to X-Forwarded-For, so the
 *    right-most entry is the one we can trust. Left-most entries are whatever
 *    the visitor typed and are never used for limits.
 */
export interface IpRequestLike {
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
  socket?: { remoteAddress?: string | null } | null;
}

const PRIVATE_V4 = [/^10\./, /^127\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./];

function normalize(ip: string | null | undefined): string {
  const v = String(ip ?? "").trim();
  return v.startsWith("::ffff:") ? v.slice(7) : v;
}

/** Loopback, private ranges, unique-local IPv6 or a unix socket (no address). */
export function isLocalPeer(ip: string | null | undefined): boolean {
  const v = normalize(ip);
  if (!v) return true;
  if (v === "::1" || v === "localhost") return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(v) || /^fe80:/i.test(v)) return true;
  return PRIVATE_V4.some((re) => re.test(v));
}

function forwardedList(req: IpRequestLike): string[] {
  const raw = req.headers?.["x-forwarded-for"];
  const joined = Array.isArray(raw) ? raw.join(",") : String(raw ?? "");
  return joined
    .split(",")
    .map((s) => normalize(s))
    .filter(Boolean);
}

/** IP to use for rate limits and audit logs. Never throws. */
export function clientIp(req: IpRequestLike): string {
  const peer = normalize(req.socket?.remoteAddress ?? req.ip);
  if (peer && !isLocalPeer(peer)) return peer;
  const list = forwardedList(req);
  // Walk from the right past our own proxies; the first non-local hop is the
  // address the outermost proxy saw.
  for (let i = list.length - 1; i >= 0; i--) {
    if (!isLocalPeer(list[i])) return list[i]!;
  }
  return list[list.length - 1] || peer || "unknown";
}
