import { NextResponse } from "next/server";
import { openApi } from "@/lib/server/apiSpec";

export const dynamic = "force-dynamic";

/** OpenAPI 3.1 description of Max's app API, generated from the operations themselves. */
export async function GET(request: Request) {
  return NextResponse.json(openApi(new URL(request.url).origin), { headers: { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" } });
}
