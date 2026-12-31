import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** True for loopback, private, link-local, carrier, multicast and reserved addresses (IPv4, IPv6 and IPv4 inside IPv6). */
export function isPrivateAddress(ip: string): boolean {
  const v4 = (s: string) => {
    const [a, b] = s.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19));
  };
  if (isIP(ip) === 4) return v4(ip);
  const s = ip.toLowerCase();
  if (s.includes(".")) return true;                         // IPv4-mapped IPv6: never a normal public answer
  return !/^[23]/.test(s) || /^2002:/.test(s) || /^64:ff9b:/.test(s) || /^::ffff:/.test(s); // only global unicast is public
}

/** The address when it is a public https:// one typed as a real domain, else null: no IP, localhost, single-word or internal name, no user:pass@, default port only. */
export function publicHttpsUrl(raw: string): URL | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  const h = u.hostname.toLowerCase().replace(/\.$/, "");
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
  if (h.startsWith("[") || isIP(h) || !h.includes(".") || /(^|\.)(localhost|local|internal|lan|home|corp|localdomain|arpa)$/.test(h)) return null;
  return u;
}

type Resolve = (host: string) => Promise<Array<{ address: string }>>;
/** POSTs JSON to an address the owner typed, without letting it reach this server's own network: the name must resolve to public addresses and redirects are not followed. */
export async function postPublicJson(raw: string, body: unknown, resolve: Resolve = h => lookup(h, { all: true })): Promise<Response> {
  const u = publicHttpsUrl(raw);
  if (!u) throw new Error("address not allowed");
  const found = await resolve(u.hostname);
  if (!found.length || found.some(a => isPrivateAddress(a.address))) throw new Error("address not allowed");
  return fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(15000) });
}
