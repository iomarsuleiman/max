import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["168.63.129.16", 32], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) blocked.addSubnet(network, prefix, "ipv4");

const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
for (const [network, prefix] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  return family === 6 && globalV6.check(address, "ipv6") && !blocked.check(address, "ipv6");
}

export class UnsafeDestination extends Error {}

export function validatePublicHttps(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      (isIP(host) && !isPublicAddress(host))) throw new UnsafeDestination();
  return host;
}

async function resolvePublic(host: string, signal: AbortSignal) {
  const family = isIP(host);
  if (family) return { address: host, family };
  const addresses = await new Promise<Awaited<ReturnType<typeof lookupAll>>>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    lookupAll(host).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    if (signal.aborted) abort();
  });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) throw new UnsafeDestination();
  return addresses[0];
}

const lookupAll = (host: string) => lookup(host, { all: true });

export async function openPublicHttps(
  initial: URL,
  options: { timeoutMs: number; headers: Record<string, string>; checkUrl?: (url: URL) => void },
) {
  const signal = AbortSignal.timeout(options.timeoutMs);
  let url = initial;
  for (let hop = 0; hop <= 3; hop++) {
    signal.throwIfAborted();
    options.checkUrl?.(url);
    const target = await resolvePublic(validatePublicHttps(url), signal);
    const response = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
      const req = request(url, {
        agent: false,
        family: target.family,
        lookup: (_host, _options, callback) => callback(null, target.address, target.family),
        headers: { ...options.headers, "Accept-Encoding": "identity" },
        signal,
      }, resolve);
      req.on("error", reject);
      req.end();
    });
    const status = response.statusCode ?? 0;
    const location = response.headers.location;
    if ([301, 302, 303, 307, 308].includes(status) && location) {
      response.destroy();
      if (hop === 3) throw new UnsafeDestination();
      url = new URL(location, url);
      continue;
    }
    return { url, response };
  }
  throw new UnsafeDestination();
}
