import "server-only";
import { createHash } from "node:crypto";
import { openPublicHttps, UnsafeDestination } from "./egress";
import TurndownService from "turndown";
import { MaxError } from "@/lib/domain/errors";
import { LIMITS, UPLOAD_TYPES } from "@/lib/domain/ops/helpers";
import { runForOwner } from "./executor";
import { saveLocalFile } from "./local";
import { CLOUD } from "@/lib/config";

/**
 * Composite assistant tools that need the server's network or Node APIs. They do their checks,
 * then call the same domain operations the app uses (assets.createUploadUrl/register, import.markdown).
 */

/** Fetches a public HTTPS URL and rejects responses that exceed the byte limit. */
export async function safeFetch(rawUrl: string, maxBytes: number): Promise<{ bytes: Uint8Array; type: string; url: URL }> {
  let initial: URL;
  try {
    initial = new URL(rawUrl);
  } catch {
    throw new MaxError("VALIDATION", "That isn't a valid URL.");
  }
  const { response, url } = await openPublicHttps(initial, {
    timeoutMs: 15_000,
    headers: { "User-Agent": "Max/1.0 (+https://max.chaos.fail)" },
  }).catch((error) => {
    if (error instanceof UnsafeDestination) throw new MaxError("VALIDATION", "Only public HTTPS addresses can be fetched. Links to a private network are blocked.");
    throw error;
  });
  try {
    const status = response.statusCode ?? 0;
    if (status < 200 || status >= 300) throw new MaxError("VALIDATION", `The server returned ${status} for that link.`);
    const tooLarge = () => new MaxError("LIMIT", `That file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`);
    if (Number(response.headers["content-length"] ?? 0) > maxBytes) throw tooLarge();
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of response as AsyncIterable<Buffer>) {
      total += chunk.byteLength;
      if (total > maxBytes) throw tooLarge();
      chunks.push(chunk);
    }
    const type = (response.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    return { bytes: Buffer.concat(chunks, total), type, url };
  } finally {
    response.destroy();
  }
}

function sniffImageType(bytes: Uint8Array): string | null {
  const b = bytes;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return "image/webp";
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return "image/avif";
  return null;
}

/** Uploads an image from a public URL or base64 data, using the app's own upload flow. */
export async function uploadAsset(
  ownerId: string,
  input: { url?: string; base64?: string; name?: string; pageId?: string | null; alt?: string; expectedSha256?: string },
  workspaceId: string | null = null,
) {
  let bytes: Uint8Array;
  let name = input.name ?? "image";
  if (input.url) {
    const fetched = await safeFetch(input.url, LIMITS.uploadBytes);
    bytes = fetched.bytes;
    if (!input.name) name = decodeURIComponent(fetched.url.pathname.split("/").pop() || "image").slice(0, 120);
  } else if (input.base64) {
    const clean = input.base64.replace(/^data:[^;]+;base64,/, "");
    bytes = new Uint8Array(Buffer.from(clean, "base64"));
    if (bytes.byteLength > LIMITS.uploadBytes) throw new MaxError("LIMIT", "That image is larger than 20 MB.");
  } else {
    throw new MaxError("VALIDATION", "Pass either url or base64.");
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (input.expectedSha256 && input.expectedSha256.trim().toLowerCase() !== sha256) {
    throw new MaxError("VALIDATION", "File checksum mismatch: uploaded bytes do not match expectedSha256.");
  }
  // Reject executable/HTML/SVG payloads even if mislabeled; magic bytes decide true MIME type.
  const head = Buffer.from(bytes.subarray(0, 256)).toString("utf8").trimStart().toLowerCase();
  if (head.startsWith("<svg") || head.startsWith("<!doctype html") || head.startsWith("<html") || head.startsWith("<script")) {
    throw new MaxError("VALIDATION", "Executable HTML and SVG uploads are blocked.");
  }
  // The file's real bytes decide its type, not the name or the server's header.
  const type = sniffImageType(bytes);
  if (!type || !UPLOAD_TYPES.includes(type)) throw new MaxError("VALIDATION", "That isn't a PNG, JPEG, WebP, GIF or AVIF image.");
  const start = (await runForOwner(ownerId, "assets.createUploadUrl", { type, size: bytes.byteLength }, workspaceId)) as { uploadUrl: string; method?: "PUT"; headers?: Record<string, string>; storageId?: string };
  let storageId: string;
  if (!CLOUD) {
    const token = new URL(start.uploadUrl, "http://localhost").searchParams.get("t") ?? "";
    const saved = await saveLocalFile(token, ownerId, new Uint8Array(bytes).buffer, type);
    if (!saved) throw new MaxError("INTERNAL", "Storing the image failed. Try again.");
    storageId = saved;
  } else {
    const res = await fetch(start.uploadUrl, { method: start.method ?? "POST", headers: start.headers ?? { "Content-Type": type }, body: bytes as BodyInit });
    if (!res.ok) throw new MaxError("INTERNAL", "Storing the image failed. Try again.");
    storageId = start.method === "PUT" && start.storageId ? start.storageId : ((await res.json()) as { storageId: string }).storageId;
  }
  const registered = (await runForOwner(ownerId, "assets.register", { storageId, pageId: input.pageId ?? null, name, type, size: bytes.byteLength, alt: input.alt ?? "" }, workspaceId)) as Record<string, unknown>;
  return { ...registered, sha256 };
}

const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-", emDelimiter: "*" });
turndown.remove(["script", "style", "noscript", "iframe", "object", "embed", "form"]);

export function htmlToMarkdown(html: string): string {
  return turndown.turndown(html.slice(0, 2_000_000));
}

/** Imports HTML (pasted or from a public URL) as a new page. */
export async function importHtml(ownerId: string, input: { html?: string; url?: string; title?: string; parentId?: string | null }, workspaceId: string | null = null) {
  let html = input.html;
  let title = input.title;
  if (!html && input.url) {
    const res = await safeFetch(input.url, 5 * 1024 * 1024);
    if (!res.type.includes("html")) throw new MaxError("VALIDATION", "That link isn't a web page.");
    html = new TextDecoder().decode(res.bytes);
  }
  if (!html) throw new MaxError("VALIDATION", "Pass html or url.");
  if (!title) title = /<title[^>]*>([^<]{1,300})<\/title>/i.exec(html)?.[1]?.trim();
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  const markdown = htmlToMarkdown(body).slice(0, 400_000);
  return runForOwner(ownerId, "import.markdown", { markdown, title, parentId: input.parentId ?? null }, workspaceId);
}
