import "server-only";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { CLOUD, CONVEX_URL } from "@/lib/config";
import { MaxError, serializeError } from "@/lib/domain/errors";
import { localModeAllowed } from "./local";

/* The web server's part of provider connections: OAuth callbacks and provider change notices. */

function serverSecret(): string {
  const s = process.env.MAX_SERVER_SECRET;
  if (!s || s.length < 32) throw new MaxError("INTERNAL", "MAX_SERVER_SECRET is not configured.");
  return s;
}

export async function completeConnection(state: string, code: string, origin: string, accountId: string, browserBinding: string): Promise<{ provider: string }> {
  if (!CLOUD) {
    if (!localModeAllowed()) throw new MaxError("INTERNAL", "Max isn't configured on this server yet.");
    const { localConnectionsFlow } = await import("./local");
    return (await localConnectionsFlow("complete", { state, code, accountId, browserBinding }, origin)) as { provider: string };
  }
  try {
    return (await new ConvexHttpClient(CONVEX_URL).action(anyApi.connections.complete, { secret: serverSecret(), state, code, accountId, browserBinding })) as { provider: string };
  } catch (err) {
    const e = serializeError(err);
    throw new MaxError(e.code, e.message);
  }
}

export async function relayHook(syncId: string, body: string, signature: string): Promise<boolean> {
  if (!CLOUD) {
    if (!localModeAllowed()) return false;
    const { localConnectionsFlow } = await import("./local");
    return !!((await localConnectionsFlow("hook", { syncId, body, signature })) as { ok: boolean }).ok;
  }
  const r = (await new ConvexHttpClient(CONVEX_URL).mutation(anyApi.connections.hook, { secret: serverSecret(), syncId, body, signature })) as { ok: boolean };
  return r.ok;
}
