import { POST as run } from "../route";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** POST /api/v1/ops/pages.create with the arguments as the body: the same as POST /api/v1/ops { op, args }. */
export async function POST(request: Request, { params }: { params: Promise<{ op: string }> }) {
  const { op } = await params;
  let args: unknown = {};
  try {
    const text = await request.text();
    args = text ? JSON.parse(text) : {};
  } catch {
    return Response.json({ error: { code: "VALIDATION", message: "Send the arguments as JSON." } }, { status: 400 });
  }
  return run(new Request(request.url, { method: "POST", headers: { Authorization: request.headers.get("authorization") ?? "", "Content-Type": "application/json" }, body: JSON.stringify({ op: decodeURIComponent(op), args }) }));
}
