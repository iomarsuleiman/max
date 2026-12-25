import { accountOf } from "@/lib/domain/workspaces";
import { APP_URL, CLOUD } from "@/lib/config";
import { handleMcpHttpRequest } from "@/lib/server/mcp";
import { ownerForToken } from "@/lib/server/executor";
import { localModeAllowed } from "@/lib/server/local";
import { CredentialGate, RateLimit } from "@/lib/server/rateLimit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const RESOURCE_METADATA = `${APP_URL}/.well-known/oauth-protected-resource/mcp`;

function unauthorized(message: string, requestId: string) {
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32001, message }, id: null }), {
    status: 401,
    headers: {
      "Content-Type": "application/json",
      "WWW-Authenticate": `Bearer resource_metadata="${RESOURCE_METADATA}"`,
      "X-Request-Id": requestId,
      "X-Max-MCP-Release": "max-mcp-2.0",
    },
  });
}

/** Per server instance: 240 requests a minute per account, and 30 different wrong access tokens a minute per address. */
const calls = new RateLimit(240);
const gate = new CredentialGate(30);

function tooMany(requestId: string) {
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Too many requests. Wait a minute and try again." }, id: null }), {
    status: 429,
    headers: { "Content-Type": "application/json", "Retry-After": "60", "X-Request-Id": requestId, "X-Max-MCP-Release": "max-mcp-2.0" },
  });
}

async function authenticate(request: Request): Promise<string | null | "limited"> {
  const header = request.headers.get("authorization") ?? "";
  const token = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim();
  if (!token) return null;
  if (token.startsWith("max_")) {
    const attempt = gate.enter(request, token);
    if (!attempt) return "limited";
    try {
      const owner = await ownerForToken(token);
      if (owner) attempt.worked();
      else attempt.failed();
      return owner;
    } catch (err) {
      attempt.unchecked();
      throw err;
    }
  }
  if (!CLOUD) return null;
  // OAuth access tokens issued by Clerk to MCP clients such as ChatGPT and Claude.
  const { auth } = await import("@clerk/nextjs/server");
  const result = await auth({ acceptsToken: "oauth_token" });
  return result.isAuthenticated ? (result.userId ?? null) : null;
}

async function handle(request: Request) {
  if (!CLOUD && !localModeAllowed()) return new Response("Not found", { status: 404 });
  const requestId = request.headers.get("x-request-id")?.slice(0, 128) || crypto.randomUUID();
  let ownerId: string | null = null;
  try {
    const who = await authenticate(request);
    if (who === "limited") return tooMany(requestId);
    // Always the account: assistants reach every workspace and choose one per call.
    ownerId = who ? accountOf(who) : null;
  } catch {
    ownerId = null;
  }
  if (!ownerId) return unauthorized("Connect Max with an access token (Settings → Connections) or sign in with OAuth.", requestId);
  if (!calls.take(ownerId)) return tooMany(requestId);
  return handleMcpHttpRequest(ownerId, request, requestId);
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
