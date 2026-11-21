/**
 * Secrets for provider connections. Access and refresh tokens are encrypted at rest with
 * AES-256-GCM under MAX_CONNECTIONS_KEY (32 bytes, base64 or hex), never returned to browsers,
 * and only decrypted inside server actions that call the provider.
 */
import { MaxError } from "../errors";

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (bytes: Uint8Array) => b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function parseKey(raw: string | undefined | null): Uint8Array {
  const s = (raw ?? "").trim();
  const bytes = /^[0-9a-f]{64}$/i.test(s) ? Uint8Array.from(s.match(/../g)!.map((h) => parseInt(h, 16))) : (() => {
    try {
      return unb64(s);
    } catch {
      return new Uint8Array();
    }
  })();
  if (bytes.length !== 32) throw new MaxError("INTERNAL", "Connections need MAX_CONNECTIONS_KEY: 32 random bytes as base64 or hex (openssl rand -base64 32).");
  return bytes;
}

async function aesKey(key: Uint8Array) {
  return crypto.subtle.importKey("raw", key as BufferSource, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/** "v1.<iv>.<ciphertext>", base64. */
export async function seal(key: Uint8Array, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(key), enc.encode(plain)));
  return `v1.${b64(iv)}.${b64(ct)}`;
}

export async function open(key: Uint8Array, sealed: string): Promise<string> {
  const [v, iv, ct] = sealed.split(".");
  if (v !== "v1" || !iv || !ct) throw new MaxError("INTERNAL", "A stored connection secret is unreadable.");
  try {
    return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await aesKey(key), unb64(ct)));
  } catch {
    throw new MaxError("INTERNAL", "A stored connection secret can't be decrypted (was MAX_CONNECTIONS_KEY changed?).");
  }
}

export function randomToken(bytes = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** PKCE (RFC 7636): a verifier kept on the server and its S256 challenge sent to the provider. */
export async function pkce() {
  const verifier = randomToken(48);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(verifier))));
  return { verifier, challenge };
}

export async function sha256(value: string) {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(value));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A stable short hash of values, for change detection. */
export async function hashValues(values: Record<string, unknown>) {
  const sorted = Object.keys(values).sort().map((k) => [k, values[k]]);
  return (await sha256(JSON.stringify(sorted))).slice(0, 24);
}

/** Constant-time HMAC-SHA256 check of a provider's webhook signature ("sha256=<hex>"). */
export async function hmacHex(secret: string, body: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body))), (b) => b.toString(16).padStart(2, "0")).join("");
}
export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
