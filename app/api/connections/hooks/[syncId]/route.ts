import { NextResponse } from "next/server";
import { relayHook } from "@/lib/server/connections";

export const dynamic = "force-dynamic";

/**
 * Change notices from providers (GitHub repository webhooks): the sync runs right away instead
 * of waiting for its schedule. The body is signed with the sync's own secret (X-Hub-Signature-256);
 * nothing in it is trusted beyond "something changed".
 */
export async function POST(request: Request, { params }: { params: Promise<{ syncId: string }> }) {
  const { syncId } = await params;
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(syncId)) return NextResponse.json({ ok: false }, { status: 404 });
  if (Number(request.headers.get("content-length")) > 1_000_000) return NextResponse.json({ ok: false }, { status: 413 });
  const body = await request.text();
  if (body.length > 1_000_000) return NextResponse.json({ ok: false }, { status: 413 });
  if (request.headers.get("x-github-event") === "ping") return NextResponse.json({ ok: true });
  const ok = await relayHook(syncId, body, request.headers.get("x-hub-signature-256") ?? "").catch(() => false);
  return NextResponse.json({ ok }, { status: ok ? 202 : 401 });
}
