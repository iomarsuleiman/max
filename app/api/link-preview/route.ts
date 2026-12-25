import { NextResponse } from "next/server";

import { CLOUD } from "@/lib/config";
import { localActor } from "@/lib/server/local";
import { localRefusal } from "@/lib/server/localRequest";
import { openPublicHttps, UnsafeDestination, validatePublicHttps } from "@/lib/server/egress";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * SSRF-safe external link preview metadata fetcher for Bookmark blocks inside Max pages.
 * Only fetches public https:// URLs, reads at most 64 KB of HTML, and extracts OpenGraph / title metadata.
 */

const limits = new Map<string, { count: number; expires: number }>();
let sweepAfter = 0;

function allowPreview(keys: string[]) {
  const now = Date.now();
  if (now >= sweepAfter) {
    for (const [key, bucket] of limits) if (bucket.expires <= now) limits.delete(key);
    sweepAfter = now + 60_000;
  }
  for (const key of keys) {
    const bucket = limits.get(key);
    if (bucket && bucket.expires <= now) limits.delete(key);
  }
  if (keys.some((key) => (limits.get(key)?.count ?? 0) >= 30) || limits.size >= 10_000) return false;
  for (const key of keys) {
    const bucket = limits.get(key) ?? { count: 0, expires: now + 60_000 };
    bucket.count++;
    limits.set(key, bucket);
  }
  return true;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .trim();
}

function metaContent(html: string, keys: string[]): string | null {
  for (const key of keys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const patterns = [
      new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']{1,500})["']`, "i"),
      new RegExp(`<meta[^>]+content=["']([^"']{1,500})["'][^>]+(?:property|name)=["']${escaped}["']`, "i"),
    ];
    for (const re of patterns) {
      const m = re.exec(html);
      if (m?.[1]) return decodeEntities(m[1]);
    }
  }
  return null;
}

export async function GET(request: Request) {
  const refused = CLOUD ? null : localRefusal(request);
  if (refused) return NextResponse.json({ error: refused.message }, { status: refused.status });
  const caller = CLOUD ? (await (await import("@clerk/nextjs/server")).auth()).userId : localActor(request).id;
  if (!caller) return NextResponse.json({ error: "Sign in to preview links." }, { status: 401 });
  const ip = process.env.VERCEL ? request.headers.get("x-vercel-forwarded-for") : null;
  if (!allowPreview([`caller:${caller}`, ...(ip ? [`ip:${ip}`] : [])])) {
    return NextResponse.json({ error: "Too many previews." }, { status: 429, headers: { "Retry-After": "60" } });
  }
  const raw = new URL(request.url).searchParams.get("url")?.trim();
  if (!raw) return NextResponse.json({ error: "Missing url" }, { status: 400 });

  let url: URL;
  try {
    url = new URL(raw);
    validatePublicHttps(url);
  } catch {
    return NextResponse.json({ error: "Invalid url" }, { status: 400 });
  }
  const host = url.hostname.replace(/^www\./, "");
  const fallback = {
    url: url.href,
    title: host,
    description: "",
    siteName: host,
    image: null as string | null,
    favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=32`,
  };

  try {
    const { url: finalUrl, response } = await openPublicHttps(url, {
      timeoutMs: 5000,
      headers: {
        "User-Agent": "Max-LinkPreview/1 (+https://max.wareed.io)",
        Accept: "text/html,application/xhtml+xml;q=0.9",
      },
    });
    let html = "";
    try {
      const status = response.statusCode ?? 0;
      const type = response.headers["content-type"] ?? "";
      if (status < 200 || status >= 300 || !/^(text\/html|application\/xhtml\+xml)(?:;|$)/i.test(type)) {
        return NextResponse.json(fallback);
      }
      const decoder = new TextDecoder();
      let remaining = 65_536;
      for await (const chunk of response as AsyncIterable<Buffer>) {
        const bytes = chunk.subarray(0, remaining);
        html += decoder.decode(bytes, { stream: true });
        remaining -= bytes.length;
        if (!remaining || html.includes("</head>")) break;
      }
      html += decoder.decode();
    } finally {
      response.destroy();
    }

    const titleTag = /<title[^>]*>([^<]{1,300})<\/title>/i.exec(html)?.[1];
    const title = metaContent(html, ["og:title", "twitter:title"]) ?? (titleTag ? decodeEntities(titleTag) : host);
    const description = metaContent(html, ["og:description", "twitter:description", "description"]) ?? "";
    const siteName = metaContent(html, ["og:site_name"]) ?? host;
    const rawImg = metaContent(html, ["og:image", "twitter:image"]);
    let image: string | null = null;
    if (rawImg) {
      try {
        const resolved = new URL(rawImg, finalUrl);
        validatePublicHttps(resolved);
        image = resolved.href;
      } catch {
        image = null;
      }
    }
    return NextResponse.json({
      url: url.href,
      title: title.slice(0, 200),
      description: description.slice(0, 320),
      siteName: siteName.slice(0, 80),
      image,
      favicon: fallback.favicon,
    });
  } catch (error) {
    if (error instanceof UnsafeDestination) return NextResponse.json({ error: "Only public HTTPS links can be previewed." }, { status: 400 });
    return NextResponse.json(fallback);
  }
}
