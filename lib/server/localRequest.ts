import "server-only";
import { isIP } from "node:net";
import { NextResponse } from "next/server";
import { APP_URL, CLOUD } from "@/lib/config";
import { localModeAllowed } from "./local";

/** Names no one on the internet can register, so none of them can be pointed at this machine. */
const PRIVATE_NAME = /(?:^|\.)(?:localhost|local|lan|internal|home\.arpa)$/;

/**
 * Local mode has no sign-in: reaching it is enough to use it. A website can point its own domain at
 * 127.0.0.1 and have the browser treat Max as part of that site (DNS rebinding), so only addresses that
 * can't be borrowed that way are answered: IP addresses, private names, and the ones configured here.
 */
export function isTrustedHost(host: string | null): boolean {
  if (!host) return false;
  let name: string;
  try {
    name = new URL(`http://${host}`).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return false;
  }
  if (isIP(name.replace(/^\[|\]$/g, "")) || !name.includes(".") || PRIVATE_NAME.test(name)) return true;
  if (name === new URL(APP_URL).hostname) return true;
  const sites = (process.env.SITES_DOMAIN ?? "").toLowerCase();
  if (sites && (name === sites || name.endsWith(`.${sites}`))) return true;
  return (process.env.MAX_LOCAL_HOSTS ?? "").toLowerCase().split(",").some((h) => h.trim() === name);
}

/** Why this request may not use local mode, or null when it may. Every /api/local route asks first. */
export function localRefusal(request: Request, { crossSite = false } = {}): { status: 403 | 404; code: "NOT_FOUND" | "UNAUTHENTICATED"; message: string } | null {
  if (CLOUD || !localModeAllowed()) return { status: 404, code: "NOT_FOUND", message: "Not available." };
  if (!isTrustedHost(request.headers.get("host") ?? new URL(request.url).host)) {
    return { status: 403, code: "UNAUTHENTICATED", message: "Max doesn't recognize this address. If it's your server, add the name to MAX_LOCAL_HOSTS." };
  }
  if (!crossSite && request.headers.get("sec-fetch-site") === "cross-site") return { status: 403, code: "UNAUTHENTICATED", message: "Cross-site requests are not allowed." };
  return null;
}

/** The refusal as the JSON the app expects, or null. */
export function refuseLocal(request: Request, options?: { crossSite?: boolean }): NextResponse | null {
  const no = localRefusal(request, options);
  return no && NextResponse.json({ error: { code: no.code, message: no.message } }, { status: no.status });
}
