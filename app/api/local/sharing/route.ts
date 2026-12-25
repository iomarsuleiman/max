import { NextResponse } from "next/server";
import { serializeError } from "@/lib/domain/errors";
import { fromTab, localActor, runLocalSharing } from "@/lib/server/local";
import { refuseLocal } from "@/lib/server/localRequest";

export const dynamic = "force-dynamic";

/** Local mode's sharing entry point (the twin of convex/sharing.ts). */
export async function POST(request: Request) {
  const refused = refuseLocal(request);
  if (refused) return refused;
  let body: Parameters<typeof runLocalSharing>[0];
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: { code: "VALIDATION", message: "Invalid request." } }, { status: 400 });
  }
  if (!body || !["query", "mutation", "access", "withMe", "ping", "here", "public", "duplicate", "collab", "join", "leave"].includes(body.fn)) return NextResponse.json({ error: { code: "VALIDATION", message: "Invalid request." } }, { status: 400 });
  try {
    const result = await fromTab(request, () => runLocalSharing(body, localActor(request)));
    return NextResponse.json({ result: result ?? null });
  } catch (err) {
    const error = serializeError(err);
    const status = { FORBIDDEN: 403, NOT_FOUND: 404, VALIDATION: 400, CONFLICT: 409, LIMIT: 413, CONFIRMATION_REQUIRED: 428, READ_ONLY: 423, UNAUTHENTICATED: 401, INTERNAL: 500 }[error.code] ?? 500;
    return NextResponse.json({ error }, { status });
  }
}
