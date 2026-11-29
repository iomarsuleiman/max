import { NextResponse } from "next/server";
import { MaxError } from "@/lib/domain/errors";
import { fetchStoredFile } from "@/lib/server/storedFile";
import { detect } from "@/lib/server/fileContent";

/**
 * Small WebP thumbnails for Files & media cells and gallery cards. The storage
 * link grants access to the original file. Keep thumbnail responses private and brief.
 */

const WIDTHS = new Set([96, 160, 320]);
const cache = new Map<string, { at: number; body: Uint8Array<ArrayBuffer> }>();
const CACHE = { entries: 300, ttl: 60_000 };
const limits = new Map<string, number>();
let resetAt = 0;

function allowThumbnail(request: Request) {
  const now = Date.now();
  if (now >= resetAt) {
    limits.clear();
    resetAt = now + 60_000;
  }
  const ip = process.env.VERCEL ? request.headers.get("x-vercel-forwarded-for") : null;
  const key = ip ?? "unknown";
  const used = limits.get(key) ?? 0;
  if (used >= (ip ? 240 : 1200) || (!used && limits.size >= 10_000)) return false;
  limits.set(key, used + 1);
  return true;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const url = params.get("u") ?? "";
  const width = Number(params.get("w"));
  if (!url || url.length > 4096 || !WIDTHS.has(width)) return new NextResponse("Bad request", { status: 400 });
  const key = `${width}:${url}`;
  const hit = cache.get(key);
  let body = hit && Date.now() - hit.at < CACHE.ttl ? hit.body : null;
  if (!body) {
    if (!allowThumbnail(request)) return new NextResponse(null, { status: 429, headers: { "Retry-After": "60" } });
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
    const oldest = cache.keys().next();
    if (cache.size > CACHE.entries && !oldest.done) cache.delete(oldest.value);
  }
  return new NextResponse(body, { headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=60", "X-Content-Type-Options": "nosniff" } });
}
