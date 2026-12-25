import { NextResponse } from "next/server";
import { serializeError } from "@/lib/domain/errors";
import { LOCAL_CONNECTION_FNS, localActor, runLocalConnections } from "@/lib/server/local";
import { refuseLocal } from "@/lib/server/localRequest";

export const dynamic = "force-dynamic";

/** Local mode's provider connections (the twin of convex/connections.ts). */
export async function POST(request: Request) {
  const refused = refuseLocal(request);
  if (refused) return refused;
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
