import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * SSRF-safe external link preview metadata fetcher for Bookmark blocks inside Max pages.
 * Only fetches public https:// URLs, reads at most 64 KB of HTML, and extracts OpenGraph / title metadata.
 */

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[::1\]|\[fc|\[fd|\[fe80)/i;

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
  const raw = new URL(request.url).searchParams.get("url")?.trim();
  if (!raw) return NextResponse.json({ error: "Missing url" }, { status: 400 });

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return NextResponse.json({ error: "Invalid url" }, { status: 400 });
  }
  if (url.protocol !== "https:" || url.username || url.password || PRIVATE_HOST.test(url.hostname)) {
    return NextResponse.json({ error: "Only public https:// links can be previewed." }, { status: 400 });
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
    const res = await fetch(url.href, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": "Max-LinkPreview/1 (+https://max.chaos.fail)",
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return NextResponse.json(fallback);
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("text/html") && !ct.includes("application/xhtml")) return NextResponse.json(fallback);

    const reader = res.body?.getReader();
    let html = "";
    if (reader) {
      const dec = new TextDecoder();
      let bytes = 0;
      while (bytes < 65_536) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        html += dec.decode(value, { stream: true });
        if (html.includes("</head>")) break;
      }
      await reader.cancel().catch(() => undefined);
    }

    const titleTag = /<title[^>]*>([^<]{1,300})<\/title>/i.exec(html)?.[1];
    const title = metaContent(html, ["og:title", "twitter:title"]) ?? (titleTag ? decodeEntities(titleTag) : host);
    const description = metaContent(html, ["og:description", "twitter:description", "description"]) ?? "";
    const siteName = metaContent(html, ["og:site_name"]) ?? host;
    const rawImg = metaContent(html, ["og:image", "twitter:image"]);
    let image: string | null = null;
    if (rawImg) {
      try {
        const resolved = new URL(rawImg, url.href);
        if (resolved.protocol === "https:" && !PRIVATE_HOST.test(resolved.hostname)) image = resolved.href;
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
  } catch {
    return NextResponse.json(fallback);
  }
}
