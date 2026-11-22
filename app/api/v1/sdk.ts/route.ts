import { appOperations } from "@/lib/server/apiSpec";
import { EVENTS, SCOPES } from "@/lib/domain/integrations";

export const dynamic = "force-dynamic";

/**
 * A dependency-free TypeScript client for Max's app API, generated from the live operations:
 * OAuth with PKCE, refresh, calls, and webhook signature checks. Save it as max.ts.
 */
export async function GET(request: Request) {
  const origin = new URL(request.url).origin;
  const ops = appOperations();
  const names = ops.map((o) => `  | ${JSON.stringify(o.name)}`).join("\n");
  const docs = ops.map((o) => `  /** ${o.title}. ${o.description.replace(/\*\//g, "* /").replace(/\n/g, " ")} Needs ${o.scope}. */\n  ${JSON.stringify(o.name)}: Record<string, unknown>;`).join("\n");
  const src = `/**
 * Max API client (generated ${new Date().toISOString().slice(0, 10)} from ${origin}). No dependencies; works in Node 18+, Deno, Bun and browsers.
 *
 *   const max = new Max({ token: process.env.MAX_TOKEN! });
 *   const { page } = await max.call("pages.create", { title: "Hello" });
 *
 * Reference: ${origin}/docs/api-reference · OpenAPI: ${origin}/api/v1/openapi.json
 */

export type Operation =
${names};

export interface OperationArgs {
${docs}
}

export type Scope = ${Object.keys(SCOPES).map((s) => JSON.stringify(s)).join(" | ")};
export type WebhookEvent = ${[...EVENTS, "test.ping"].map((s) => JSON.stringify(s)).join(" | ")};

export class MaxError extends Error {
  constructor(public code: string, message: string, public status: number, public details?: unknown) {
    super(message);
  }
}

export interface Tokens {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  token_type: "bearer";
  workspace: string | null;
  scopes: Scope[];
}

export class Max {
  readonly baseUrl: string;
  private token: string;
  /** Called with new tokens after an automatic refresh, so you can store them. */
  onTokens?: (t: Tokens) => void;
  private refresh?: { clientId: string; clientSecret?: string; refreshToken: string };

  constructor(opts: { token: string; baseUrl?: string; refresh?: { clientId: string; clientSecret?: string; refreshToken: string }; onTokens?: (t: Tokens) => void }) {
    this.token = opts.token;
    this.baseUrl = (opts.baseUrl ?? ${JSON.stringify(origin)}).replace(/\\/$/, "");
    this.refresh = opts.refresh;
    this.onTokens = opts.onTokens;
  }

  /** Runs one operation. Refreshes an expired OAuth token once, if refresh details were given. */
  async call<T = any>(op: Operation, args: OperationArgs[typeof op] = {}, retry = true): Promise<T> {
    const res = await fetch(\`\${this.baseUrl}/api/v1/ops\`, { method: "POST", headers: { Authorization: \`Bearer \${this.token}\`, "Content-Type": "application/json" }, body: JSON.stringify({ op, args }) });
    const json = (await res.json().catch(() => ({}))) as { result?: T; error?: { code: string; message: string; details?: unknown } };
    if (res.status === 401 && retry && this.refresh) {
      const t = await Max.refresh({ baseUrl: this.baseUrl, ...this.refresh });
      this.token = t.access_token;
      if (t.refresh_token) this.refresh = { ...this.refresh, refreshToken: t.refresh_token };
      this.onTokens?.(t);
      return this.call<T>(op, args, false);
    }
    if (!res.ok || json.error) throw new MaxError(json.error?.code ?? "INTERNAL", json.error?.message ?? \`HTTP \${res.status}\`, res.status, json.error?.details);
    return json.result as T;
  }

  /** The address to send someone to, to connect your app. With no clientSecret on your side, use PKCE (pkce()). */
  static authorizeUrl(opts: { clientId: string; redirectUri: string; state: string; codeChallenge?: string; baseUrl?: string }) {
    const u = new URL(\`\${(opts.baseUrl ?? ${JSON.stringify(origin)}).replace(/\\/$/, "")}/apps/\${opts.clientId}\`);
    u.searchParams.set("redirect_uri", opts.redirectUri);
    u.searchParams.set("state", opts.state);
    if (opts.codeChallenge) {
      u.searchParams.set("code_challenge", opts.codeChallenge);
      u.searchParams.set("code_challenge_method", "S256");
    }
    return u.toString();
  }

  /** A PKCE verifier (keep it) and challenge (send it in authorizeUrl). */
  static async pkce() {
    const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
    const verifier = b64(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
    return { verifier, challenge };
  }

  static async exchangeCode(opts: { clientId: string; clientSecret?: string; code: string; redirectUri: string; codeVerifier?: string; baseUrl?: string }): Promise<Tokens> {
    return token(opts.baseUrl, { grant_type: "authorization_code", client_id: opts.clientId, client_secret: opts.clientSecret, code: opts.code, redirect_uri: opts.redirectUri, code_verifier: opts.codeVerifier });
  }

  /** Access tokens last an hour. Each refresh token works once: store the new one. */
  static async refresh(opts: { clientId: string; clientSecret?: string; refreshToken: string; baseUrl?: string }): Promise<Tokens> {
    return token(opts.baseUrl, { grant_type: "refresh_token", client_id: opts.clientId, client_secret: opts.clientSecret, refresh_token: opts.refreshToken });
  }

  /**
   * Checks a webhook's Max-Signature header ("t=<seconds>,v1=<hex>") against the raw body.
   * Rejects signatures older than \`toleranceSeconds\` (default 5 minutes) to stop replays.
   */
  static async verifyWebhook(rawBody: string, header: string | null, signingSecret: string, toleranceSeconds = 300): Promise<boolean> {
    const m = /^t=(\\d+),v1=([a-f0-9]{64})$/.exec(header ?? "");
    if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > toleranceSeconds) return false;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(signingSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(\`\${m[1]}.\${rawBody}\`))), (b) => b.toString(16).padStart(2, "0")).join("");
    let diff = 0;
    for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ m[2].charCodeAt(i);
    return diff === 0;
  }
}

async function token(baseUrl: string | undefined, form: Record<string, string | undefined>): Promise<Tokens> {
  const body = new URLSearchParams(Object.entries(form).filter((e): e is [string, string] => !!e[1]));
  const res = await fetch(\`\${(baseUrl ?? ${JSON.stringify(origin)}).replace(/\\/$/, "")}/api/v1/oauth/token\`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  const json = await res.json();
  if (!res.ok) throw new MaxError(json.error ?? "invalid_grant", json.error_description ?? "Max refused the token request.", res.status);
  return json as Tokens;
}
`;
  return new Response(src, { headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": 'inline; filename="max.ts"', "Cache-Control": "public, max-age=300" } });
}
