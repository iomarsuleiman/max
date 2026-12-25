import { NextResponse } from "next/server";
import { serializeError } from "@/lib/domain/errors";
import { exchangeAppCode } from "@/lib/server/executor";
import { CredentialGate } from "@/lib/server/rateLimit";

export const dynamic = "force-dynamic";

/** 30 different failed exchanges a minute per address, per server instance. */
const gate = new CredentialGate(30);

/**
 * OAuth 2.0 authorization-code exchange for apps. After someone approves an app at
 * /apps/<client_id>?redirect_uri=…&state=…, Max redirects back with ?code=…; the app's server
 * POSTs { grant_type: "authorization_code", client_id, client_secret, code, redirect_uri } here
 * (JSON or form-encoded) and gets { access_token, refresh_token, expires_in, token_type, workspace, scopes }.
 *
 * Access tokens last an hour; trade the refresh token for new ones with grant_type=refresh_token
 * (each refresh token works once). Apps that can't keep a secret (mobile, desktop, browser) use
 * PKCE: code_challenge (S256) on the connect link, code_verifier here, and no client_secret.
 */
export async function POST(request: Request) {
  let body: Record<string, string> = {};
  try {
    const type = request.headers.get("content-type") ?? "";
    const sent: unknown = type.includes("application/json") ? await request.json() : Object.fromEntries(new URLSearchParams(await request.text()));
    if (!sent || typeof sent !== "object" || Array.isArray(sent)) throw new Error("Not an object");
    body = sent as Record<string, string>;
  } catch {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  // HTTP Basic client authentication is accepted too.
  const basic = /^Basic (.+)$/i.exec(request.headers.get("authorization") ?? "");
  if (basic) {
    let decoded: string;
    try {
      decoded = atob(basic[1]);
    } catch {
      return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    }
    const sep = decoded.indexOf(":");
    const id = sep >= 0 ? decoded.slice(0, sep) : decoded;
    const secret = sep >= 0 ? decoded.slice(sep + 1) : "";
    try {
      body.client_id ??= decodeURIComponent(id);
      body.client_secret ??= decodeURIComponent(secret);
    } catch {
      return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    }
  }
  const grant = body.grant_type ?? "authorization_code";
  if (!body.client_id || (grant === "authorization_code" ? !body.code : grant === "refresh_token" ? !body.refresh_token : true)) return NextResponse.json({ error: grant === "authorization_code" || grant === "refresh_token" ? "invalid_request" : "unsupported_grant_type" }, { status: 400 });
  // A client id is public, so only one that came with its secret can earn trust. Without one (PKCE), the
  // credential is the single-use code or refresh token itself.
  const credential = JSON.stringify([body.client_id, body.client_secret || (body.code ?? body.refresh_token)]);
  const attempt = gate.enter(request, credential);
  if (!attempt) return NextResponse.json({ error: "slow_down", error_description: "Too many failed attempts. Wait a minute." }, { status: 429, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });
  try {
    const result = await exchangeAppCode({ grantType: grant, clientId: body.client_id, clientSecret: body.client_secret || null, code: body.code, refreshToken: body.refresh_token, codeVerifier: body.code_verifier ?? null, redirectUri: body.redirect_uri ?? null });
    if (body.client_secret) attempt.worked();
    else attempt.unchecked();
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const e = serializeError(err);
    if (e.code === "UNAUTHENTICATED") attempt.failed();
    else attempt.unchecked();
    return NextResponse.json({ error: e.code === "UNAUTHENTICATED" ? "invalid_grant" : "server_error", error_description: e.message }, { status: e.code === "UNAUTHENTICATED" ? 400 : 500 });
  }
}
