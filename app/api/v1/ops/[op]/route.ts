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
  // The caller's address goes along, so the same limits apply here.
  const forwarded = new Headers({ "Content-Type": "application/json" });
  for (const name of ["authorization", "x-vercel-forwarded-for"]) {
    const value = request.headers.get(name);
    if (value) forwarded.set(name, value);
  }
  return run(new Request(request.url, { method: "POST", headers: forwarded, body: JSON.stringify({ op, args }) }));
}
