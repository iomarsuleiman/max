import { NextResponse } from "next/server";
import { completeConnection } from "@/lib/server/connections";

export const dynamic = "force-dynamic";

/**
 * Where GitHub, Google and Slack send people back after they approve a connection. The state
 * is single-use and expires in 10 minutes; the code is exchanged on the server with the PKCE
 * verifier, so nothing secret reaches the browser. Always lands back in Settings → Connections.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const back = new URL("/home", url.origin);
  back.searchParams.set("settings", "connections");
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const denied = url.searchParams.get("error");
  if (denied || !state || !code) {
    back.searchParams.set("connection_error", denied === "access_denied" ? "You cancelled the connection." : "The provider didn't finish the sign-in.");
    return NextResponse.redirect(back, { headers: { "Cache-Control": "no-store" } });
  }
  try {
    const r = await completeConnection(state.slice(0, 200), code.slice(0, 2000), url.origin);
    back.searchParams.set("connected", r.provider);
  } catch (err) {
    back.searchParams.set("connection_error", err instanceof Error ? err.message.slice(0, 200) : "Connecting failed.");
  }
  return NextResponse.redirect(back, { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
