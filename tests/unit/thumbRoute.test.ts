import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

const dir = mkdtempSync(path.join(tmpdir(), "max-thumb-"));
process.env.MAX_DATA_DIR = dir;
process.env.MAX_LOCAL_MODE = "true";
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const get = async (query: string) => {
  const { GET } = await import("@/app/api/thumb/route");
  return GET(new Request(`http://localhost/api/thumb?${query}`));
};

describe("GET /api/thumb", () => {
  it("serves small private WebP thumbnails of stored images only", { timeout: 15_000 }, async () => {
    const { runLocal } = await import("@/lib/server/local");
    const { saveLocalFile } = await import("@/lib/server/local");
    const png = await sharp({ create: { width: 900, height: 600, channels: 3, background: "#3c6ea8" } }).png().toBuffer();
    const start = (await runLocal("assets.createUploadUrl", { type: "image/png", size: png.length }, "ui")) as { uploadUrl: string };
    const storageId = await saveLocalFile(new URL(start.uploadUrl, "http://x").searchParams.get("t")!, "local", png.buffer as ArrayBuffer, "image/png");
    const { url } = (await runLocal("assets.register", { storageId, pageId: null, name: "p.png", type: "image/png", size: png.length }, "ui")) as { url: string };
    const { url: fileUrl } = (await runLocal("assets.getUrl", { id: url.slice(12) }, "ui")) as { url: string };

    const ok = await get(`w=96&u=${encodeURIComponent(fileUrl)}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/webp");
    expect(ok.headers.get("cache-control")).toBe("private, max-age=60");
    const meta = await sharp(Buffer.from(await ok.arrayBuffer())).metadata();
    expect(meta.width).toBe(96);

    expect((await get(`w=97&u=${encodeURIComponent(fileUrl)}`)).status).toBe(400);
    expect((await get("w=96&u=")).status).toBe(400);
    // Never a proxy for other sites, and never for files Max doesn't hold.
    expect((await get(`w=96&u=${encodeURIComponent("https://example.com/cat.png")}`)).status).toBe(403);
    expect((await get(`w=96&u=${encodeURIComponent("/api/local/files/aaaaaaaaaaaaaaaa")}`)).status).toBe(404);
  });
});
