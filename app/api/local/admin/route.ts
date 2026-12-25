import { NextResponse } from "next/server";
import { serializeError } from "@/lib/domain/errors";
import { LOCAL_ADMIN_FNS, localActor, runLocalAdmin } from "@/lib/server/local";
import { refuseLocal } from "@/lib/server/localRequest";

export const dynamic = "force-dynamic";

/** Local mode's admin dashboard and report form (the twin of convex/admin.ts). */
export async function POST(request: Request) {
  const refused = refuseLocal(request);
  if (refused) return refused;
  let body: Parameters<typeof runLocalAdmin>[0];
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: { code: "VALIDATION", message: "Invalid request." } }, { status: 400 });
  }
  if (!body || !LOCAL_ADMIN_FNS.includes(body.fn)) return NextResponse.json({ error: { code: "VALIDATION", message: "Invalid request." } }, { status: 400 });
  try {
    return NextResponse.json({ result: (await runLocalAdmin(body, localActor(request))) ?? null });
  } catch (err) {
    const error = serializeError(err);
    const status = { FORBIDDEN: 403, NOT_FOUND: 404, VALIDATION: 400, LIMIT: 429 }[error.code as string] ?? 500;
    return NextResponse.json({ error }, { status });
  }
}
