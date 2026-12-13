import { lookup } from "node:dns";
import { lookup as lookupAsync } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { isHosted } from "@/lib/entitlements";

/**
 * SSRF guard for URLs the owner (or an agent) gives us to POST to: webhooks and
 * the per-account outgoing webhook. A URL must reach the public internet, never
 * this box, the private network or a cloud metadata service. The check runs
 * when the URL is saved and again inside the connection's own DNS lookup at
 * delivery, so a name that later resolves to 10.0.0.1 (DNS rebinding) is
 * refused on the address actually dialled. Redirects are never followed.
 */

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier-grade NAT, tailnets
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, incl. 169.254.169.254 metadata
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved + broadcast
] as const)
  blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
  ["2001:db8::", 32],
  ["64:ff9b::", 96], // NAT64 can map to private v4
] as const)
  blocked.addSubnet(net, prefix, "ipv6");

const loopback = new BlockList();
loopback.addSubnet("127.0.0.0", 8, "ipv4");
loopback.addAddress("::1", "ipv6");

/** IPv4-mapped IPv6 (::ffff:10.0.0.1) is judged as the IPv4 address it carries. */
function unmap(ip: string) {
  const m = ip.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  return m ? m[1] : ip;
}

/** Self-hosted installs may post to this machine (local testing); hosted never. */
function loopbackAllowed() {
  return !isHosted();
}

export function isBlockedAddress(address: string, allowLoopback = loopbackAllowed()): boolean {
  const ip = unmap(address);
  const family = isIP(ip);
  if (family === 0) return true;
  const type = family === 4 ? "ipv4" : "ipv6";
  if (allowLoopback && loopback.check(ip, type)) return false;
  return blocked.check(ip, type);
}

export class UnsafeUrlError extends Error {}

function parse(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError("Not a valid URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new UnsafeUrlError("Use an https:// URL");
  if (url.username || url.password) throw new UnsafeUrlError("Put credentials in a header, not the URL");
  return url;
}

/** Resolve the host and refuse it if any address it resolves to is private. Throws UnsafeUrlError. */
export async function assertPublicUrl(raw: string): Promise<URL> {
  const url = parse(raw);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookupAsync(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (addresses.length === 0) throw new UnsafeUrlError(`${host} does not resolve`);
  if (addresses.some((a) => isBlockedAddress(a))) throw new UnsafeUrlError(`${host} points at a private or local address`);
  return url;
}

/** A DNS lookup that refuses private addresses, used by the socket that actually connects. */
export const guardedLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    const list = addresses as { address: string; family: number }[];
    const bad = list.find((a) => isBlockedAddress(a.address));
    if (bad || list.length === 0) {
      return callback(Object.assign(new Error(`${hostname} points at a private or local address`), { code: "EBLOCKED" }), "", 0);
    }
    if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: typeof list) => void)(null, list);
    callback(null, list[0].address, list[0].family);
  });
};

/**
 * POST a body to an owner-supplied URL with the SSRF guard on the connection.
 * Resolves with the status code; 3xx is returned as-is and never followed.
 */
export async function postToPublicUrl(
  raw: string,
  headers: Record<string, string>,
  body: string,
  timeoutMs = 5000
): Promise<{ status: number }> {
  const url = parse(raw);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && isBlockedAddress(host)) throw new UnsafeUrlError(`${host} is a private or local address`);
  const mod = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(
      url,
      {
        method: "POST",
        headers: { ...headers, "Content-Length": Buffer.byteLength(body).toString() },
        lookup: guardedLookup,
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        resolve({ status: res.statusCode ?? 0 });
      }
    );
    req.on("timeout", () => req.destroy(new Error(`Timed out after ${timeoutMs} ms`)));
    req.on("error", reject);
    req.end(body);
  });
}

/**
 * fetch() for an owner-supplied URL (knowledge sources, skills, tools): every hop,
 * redirects included, must resolve to a public address. shortcut: the check is
 * at resolve time, so a host that re-resolves between check and connect (DNS
 * rebinding) is not caught; move to an undici dispatcher with guardedLookup if
 * these URLs ever come from someone other than the owner.
 */
export async function fetchPublic(raw: string, init: RequestInit = {}, maxRedirects = 3): Promise<Response> {
  let url = raw;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertPublicUrl(url);
    const res = await fetch(url, { ...init, redirect: "manual" });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!next) return res;
    url = new URL(next, url).toString();
  }
  throw new UnsafeUrlError("Too many redirects");
}
