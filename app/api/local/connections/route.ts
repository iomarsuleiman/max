import { NextResponse } from "next/server";
import { serializeError } from "@/lib/domain/errors";
import { CLOUD } from "@/lib/config";
import { LOCAL_CONNECTION_FNS, localActor, localModeAllowed, runLocalConnections } from "@/lib/server/local";

export const dynamic = "force-dynamic";

/** Local mode's provider connections (the twin of convex/connections.ts). */
export async function POST(request: Request) {
  if (CLOUD || !localModeAllowed()) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Not available." } }, { status: 404 });
  if (request.headers.get("sec-fetch-site") === "cross-site") return NextResponse.json({ error: { code: "UNAUTHENTICATED", message: "Cross-site requests are not allowed." } }, { status: 403 });
  let body: { fn: string; [key: string]: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: { code: "VALIDATION", message: "Invalid request." } }, { status: 400 });
  }
  if (!body || typeof body.fn !== "string" || !LOCAL_CONNECTION_FNS.includes(body.fn)) return NextResponse.json({ error: { code: "VALIDATION", message: "Invalid request." } }, { status: 400 });
  try {
    return NextResponse.json({ result: (await runLocalConnections(body, localActor(request), new URL(request.url).origin)) ?? null });
  } catch (err) {
    const error = serializeError(err);
    const status = { FORBIDDEN: 403, NOT_FOUND: 404, VALIDATION: 400, LIMIT: 429, CONFLICT: 409, UNAUTHENTICATED: 401 }[error.code as string] ?? 500;
    return NextResponse.json({ error }, { status });
  }
}
