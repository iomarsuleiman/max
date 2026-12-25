import { NextResponse } from "next/server";
import { serializeError } from "@/lib/domain/errors";
import { localActor, runLocalForms, type LocalFormCall } from "@/lib/server/local";
import { refuseLocal } from "@/lib/server/localRequest";

export const dynamic = "force-dynamic";

const STATUS: Record<string, number> = { FORBIDDEN: 403, NOT_FOUND: 404, VALIDATION: 400, CONFLICT: 409, LIMIT: 429, UNAUTHENTICATED: 401 };

/** Local mode's form respondent endpoint (the twin of convex/forms.ts): no workspace access. */
export async function POST(request: Request) {
  const refused = refuseLocal(request);
  if (refused) return refused;
  let body: { fn?: unknown; token?: unknown; resultKey?: unknown; input?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: { code: "VALIDATION", message: "Invalid request." } }, { status: 400 });
  }
  const fn = body?.fn;
  const invalid = () => NextResponse.json({ error: { code: "VALIDATION", message: "Invalid request." } }, { status: 400 });
  if (typeof fn !== "string" || !["get", "result", "submit", "start", "save", "event", "finish", "uploadStart", "uploadFinish"].includes(fn)) return invalid();
  if ((fn === "get" || fn === "result") && typeof body.token !== "string") return invalid();
  if (fn === "result" && typeof body.resultKey !== "string") return invalid();
  try {
    const actor = localActor(request);
    const call: LocalFormCall = fn === "get" ? { fn, token: body.token as string } : fn === "result" ? { fn, token: body.token as string, resultKey: body.resultKey as string } : { fn: fn as "submit", input: body.input };
    return NextResponse.json({ result: (await runLocalForms(call, { id: actor.id, name: actor.name })) ?? null });
  } catch (err) {
    const error = serializeError(err);
    return NextResponse.json({ error }, { status: STATUS[error.code] ?? 500 });
  }
}
