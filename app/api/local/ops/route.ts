import { NextResponse } from "next/server";
import { serializeError } from "@/lib/domain/errors";
import { fromTab, localActor, runLocal } from "@/lib/server/local";
import { refuseLocal } from "@/lib/server/localRequest";

export const dynamic = "force-dynamic";

/** The browser's entry point in local mode. Cloud mode talks to Convex directly instead. */
export async function POST(request: Request) {
  const refused = refuseLocal(request);
  if (refused) return refused;
  let body: { op?: string; args?: unknown; kind?: "query" | "mutation"; ws?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: { code: "VALIDATION", message: "Invalid request." } }, { status: 400 });
  }
  const op = body?.op;
  if (typeof op !== "string") return NextResponse.json({ error: { code: "VALIDATION", message: "Invalid request." } }, { status: 400 });
  try {
    const actor = localActor(request);
    const result = await fromTab(request, () => runLocal(op, body.args ?? {}, "ui", actor.id, body.kind, body.ws, actor.name));
    return new Response(JSON.stringify({ result: result ?? null }), { headers: { "Content-Type": "application/json" } });
  } catch (err) {
    const error = serializeError(err);
    if (error.code === "INTERNAL") console.error(JSON.stringify({ level: "error", op, message: err instanceof Error ? err.message : String(err) }));
    const status = { FORBIDDEN: 403, NOT_FOUND: 404, VALIDATION: 400, CONFLICT: 409, LIMIT: 413, CONFIRMATION_REQUIRED: 428, READ_ONLY: 423, UNAUTHENTICATED: 401, INTERNAL: 500 }[error.code] ?? 500;
    return NextResponse.json({ error }, { status });
  }
}
