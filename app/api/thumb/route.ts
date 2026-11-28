import { NextResponse } from "next/server";
import { MaxError } from "@/lib/domain/errors";
import { fetchStoredFile } from "@/lib/server/storedFile";
import { detect } from "@/lib/server/fileContent";

/**
 * Small WebP thumbnails for Files & media cells and gallery cards. Takes only a link Max itself
 * issued for its own storage (checked by fetchStoredFile: the local store, Convex or R2); holding
 * that short-lived link is the permission, exactly as for the full file. Cached privately and
 * briefly, so a deleted file's thumbnail stops working with it.
 */

const WIDTHS = new Set([96, 160, 320]);
const cache = new Map<string, { at: number; body: Uint8Array }>();
const CACHE = { entries: 300, ttl: 10 * 60_000 };

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const url = params.get("u") ?? "";
  const width = Number(params.get("w"));
  if (!url || url.length > 4096 || !WIDTHS.has(width)) return new NextResponse("Bad request", { status: 400 });
  const key = `${width}:${url}`;
  const hit = cache.get(key);
  let body = hit && Date.now() - hit.at < CACHE.ttl ? hit.body : null;
  if (!body) {
    try {
      const bytes = await fetchStoredFile(url);
      if (detect(bytes, "", "").kind !== "image") return new NextResponse("Not an image", { status: 415 });
      const { default: sharp } = await import("sharp");
      body = new Uint8Array(await sharp(Buffer.from(bytes), { limitInputPixels: 80_000_000, animated: false }).rotate().resize({ width, height: width, fit: "inside", withoutEnlargement: true }).webp({ quality: 72 }).toBuffer());
    } catch (err) {
      const status = err instanceof MaxError ? (err.code === "FORBIDDEN" ? 403 : err.code === "NOT_FOUND" ? 404 : err.code === "LIMIT" ? 413 : 502) : 502;
      return new NextResponse(null, { status });
    }
    cache.set(key, { at: Date.now(), body });
    if (cache.size > CACHE.entries) cache.delete(cache.keys().next().value!);
  }
  return new NextResponse(body as BodyInit, { headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
}
