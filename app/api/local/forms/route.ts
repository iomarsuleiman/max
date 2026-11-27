import { NextResponse } from "next/server";
import { serializeError } from "@/lib/domain/errors";
import { CLOUD } from "@/lib/config";
import { localActor, localModeAllowed, runLocalForms } from "@/lib/server/local";

export const dynamic = "force-dynamic";

const STATUS: Record<string, number> = { FORBIDDEN: 403, NOT_FOUND: 404, VALIDATION: 400, CONFLICT: 409, LIMIT: 429, UNAUTHENTICATED: 401 };

/** Local mode's form respondent endpoint (the twin of convex/forms.ts): no workspace access. */
export async function POST(request: Request) {
  if (CLOUD || !localModeAllowed()) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Not available." } }, { status: 404 });
  if (request.headers.get("sec-fetch-site") === "cross-site") return NextResponse.json({ error: { code: "FORBIDDEN", message: "Cross-site requests are not allowed." } }, { status: 403 });
  let body: { fn?: unknown; token?: unknown; input?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: { code: "VALIDATION", message: "Invalid request." } }, { status: 400 });
  }
  if (body?.fn !== "get" && body?.fn !== "submit") return NextResponse.json({ error: { code: "VALIDATION", message: "Invalid request." } }, { status: 400 });
  if (body.fn === "get" && typeof body.token !== "string") return NextResponse.json({ error: { code: "VALIDATION", message: "Invalid request." } }, { status: 400 });
  try {
    const actor = localActor(request);
    const call = body.fn === "get" ? { fn: "get" as const, token: body.token as string } : { fn: "submit" as const, input: body.input };
    return NextResponse.json({ result: (await runLocalForms(call, { id: actor.id, name: actor.name })) ?? null });
  } catch (err) {
    const error = serializeError(err);
    return NextResponse.json({ error }, { status: STATUS[error.code] ?? 500 });
  }
}
