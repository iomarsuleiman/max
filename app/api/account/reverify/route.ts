import { NextResponse } from "next/server";
import { CLOUD } from "@/lib/config";

export const dynamic = "force-dynamic";

/**
 * Verifies that the caller has recently reverified their Clerk session before destructive
 * account actions (such as wiping workspace data and deleting the Clerk user). Clients wrap
 * this request in `useReverification()` so Clerk prompts before any data is deleted.
 */
export async function POST() {
  if (!CLOUD) return NextResponse.json({ ok: true });
  const { auth, reverificationErrorResponse } = await import("@clerk/nextjs/server");
  const { userId, has } = await auth();
  if (!userId) {
    return NextResponse.json({ error: { code: "UNAUTHENTICATED", message: "Sign in first." } }, { status: 401 });
  }
  if (!has({ reverification: "strict" })) {
    return reverificationErrorResponse("strict");
  }
  return NextResponse.json({ ok: true });
}
