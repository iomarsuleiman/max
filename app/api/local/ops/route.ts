import { NextResponse } from "next/server";
import { serializeError } from "@/lib/domain/errors";
import { CLOUD } from "@/lib/config";
import { fromTab, localActor, localModeAllowed, runLocal } from "@/lib/server/local";

export const dynamic = "force-dynamic";

/** The browser's entry point in local mode. Cloud mode talks to Convex directly instead. */
export async function POST(request: Request) {
  if (CLOUD || !localModeAllowed()) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Not available." } }, { status: 404 });
  if (request.headers.get("sec-fetch-site") === "cross-site") return NextResponse.json({ error: { code: "UNAUTHENTICATED", message: "Cross-site requests are not allowed." } }, { status: 403 });
  let body: { op?: string; args?: unknown; kind?: "query" | "mutation"; ws?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: { code: "VALIDATION", message: "Invalid request." } }, { status: 400 });
  }
  try {
    const actor = localActor(request);
    const result = await fromTab(request, () => runLocal(String(body.op), body.args ?? {}, "ui", actor.id, body.kind, body.ws, actor.name));
    return new Response(JSON.stringify({ result: result ?? null }), { headers: { "Content-Type": "application/json" } });
  } catch (err) {
    const error = serializeError(err);
    if (error.code === "INTERNAL") console.error(JSON.stringify({ level: "error", op: body.op, message: err instanceof Error ? err.message : String(err) }));
    const status = { FORBIDDEN: 403, NOT_FOUND: 404, VALIDATION: 400, CONFLICT: 409, LIMIT: 413, CONFIRMATION_REQUIRED: 428, READ_ONLY: 423, UNAUTHENTICATED: 401, INTERNAL: 500 }[error.code] ?? 500;
    return NextResponse.json({ error }, { status });
  }
}
