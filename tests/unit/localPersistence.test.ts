import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const globals = globalThis as { __maxLocal?: unknown };
let dir: string;
let file: string;

beforeEach(async () => {
  vi.resetModules();
  dir = await mkdtemp(path.join(os.tmpdir(), "max-local-test-"));
  file = path.join(dir, "db.json");
  vi.stubEnv("MAX_DATA_DIR", dir);
  vi.stubEnv("MAX_LOCAL_MULTIUSER", "true");
});

afterEach(async () => {
  delete globals.__maxLocal;
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

it("fails closed on cold-start errors and retries after the persisted file is repaired", async () => {
  await writeFile(file, "{invalid");
  const { localDb, runLocal } = await import("@/lib/server/local");
  const results = await Promise.allSettled([localDb(), runLocal("pages.create", { title: "Lost" }, "ui")]);
  expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
  expect(await readFile(file, "utf8")).toBe("{invalid");

  await writeFile(file, "{}");
  await runLocal("pages.create", { title: "Saved" }, "ui");
  expect((await (await localDb()).list("pages", "local")).map((page) => page.title)).toContain("Saved");
});

it("keeps the committed data and file after a failed write, then commits and cleans up on retry", async () => {
  const { localDb, readLocalFile, runLocal } = await import("@/lib/server/local");
  const { POST } = await import("@/app/api/local/upload/route");
  const { page } = await runLocal("pages.create", { title: "Files" }, "ui") as { page: { _id: string } };
  const { uploadUrl } = await runLocal("assets.createUploadUrl", { type: "text/plain", size: 4 }, "ui") as { uploadUrl: string };
  const upload = (cookie?: string) => POST(new Request(new URL(uploadUrl, "http://localhost"), {
    method: "POST",
    headers: { "Content-Type": "text/plain", ...(cookie ? { Cookie: cookie } : {}) },
    body: "test",
  }));
  expect((await upload("max-dev-user=other")).status).toBe(403);
  const uploaded = await upload();
  expect(uploaded.status).toBe(200);
  const { storageId } = await uploaded.json() as { storageId: string };
  expect((await upload()).status).toBe(403);
  const data = { storageId, name: "test.txt", type: "text/plain", size: 4 };
  await expect(runLocal("assets.register", data, "ui", "other")).rejects.toMatchObject({ code: "FORBIDDEN" });
  await runLocal("assets.register", { ...data, pageId: page._id }, "ui");
  await expect(runLocal("assets.register", data, "ui")).rejects.toMatchObject({ code: "FORBIDDEN" });
  await runLocal("pages.archive", { id: page._id }, "ui");

  const tempPath = `${file}.${process.pid}.tmp`;
  await mkdir(tempPath);
  const remove = () => runLocal("pages.deletePermanently", { id: page._id, confirm: true }, "ui");
  const previous = await readFile(file, "utf8");
  await expect(remove()).rejects.toThrow();
  expect(await readFile(file, "utf8")).toBe(previous);
  expect(await (await localDb()).get("pages", page._id)).toBeTruthy();
  expect((await readLocalFile(storageId))?.body.toString()).toBe("test");

  await rm(tempPath, { recursive: true });
  await remove();
  expect(await (await localDb()).get("pages", page._id)).toBeNull();
  expect(await readLocalFile(storageId)).toBeNull();
  await expect(readFile(path.join(dir, "files", storageId))).rejects.toMatchObject({ code: "ENOENT" });
  await expect(readFile(path.join(dir, "files", `${storageId}.type`))).rejects.toMatchObject({ code: "ENOENT" });
});

it("keeps local cursors out of the committed database and change events", async () => {
  const { localEvents, runLocal, runLocalSharing } = await import("@/lib/server/local");
  const { page } = await runLocal("pages.create", { title: "Shared draft" }, "ui") as { page: { _id: string } };
  const actor = { id: "local", name: "Local", image: null };
  const clientId = "editor";
  const { roomId, epoch } = await runLocalSharing({ fn: "collab", call: "join", args: { pageId: page._id, clientId } }, actor) as { roomId: string; epoch: number };
  const previous = await readFile(file, "utf8");
  const changed = vi.fn();
  localEvents().on("change", changed);
  await runLocalSharing({ fn: "collab", call: "awareness", args: { roomId, epoch, clientId, data: "cursor" } }, actor);
  const pull = () => runLocalSharing({ fn: "collab", call: "pull", args: { roomId, afterSeq: 0 } }, actor);
  expect(await pull()).toMatchObject({ awareness: [{ clientId, data: "cursor" }] });
  await runLocalSharing({ fn: "collab", call: "leave", args: { roomId, clientId } }, actor);
  expect(await pull()).toMatchObject({ awareness: [] });
  expect(await readFile(file, "utf8")).toBe(previous);
  expect(changed).not.toHaveBeenCalled();
});

it("rejects a webhook when its hostname resolves to a private address", async () => {
  const lookup = vi.fn().mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
  vi.doMock("node:dns/promises", () => ({ lookup }));
  try {
    const { localDb, localDeliver } = await import("@/lib/server/local");
    const { createIntegration } = await import("@/lib/domain/integrations");
    const db = await localDb();
    const now = Date.now();
    const { clientId } = await createIntegration(db, "local", {
      name: "Test webhook",
      description: "Test outbound delivery",
      scopes: ["read_content"],
      webhookUrl: "https://webhook.example.com",
    }, now);
    const id = await db.insert("webhookDeliveries", {
      ownerId: "local", installationId: "test-installation", integrationId: clientId,
      event: "page.created", payload: "{}", status: "pending", attempts: 0,
      nextAt: now, lastError: null, createdAt: now,
    });
    await localDeliver();
    expect(lookup).toHaveBeenCalledWith("webhook.example.com", { all: true });
    expect(await db.get("webhookDeliveries", id)).toMatchObject({
      status: "pending", attempts: 1, lastError: "Webhook must resolve to a public address.",
    });
  } finally {
    vi.doUnmock("node:dns/promises");
  }
});

it("accepts uploads through a second copy of the module, as when a page opened the database before an API route did", async () => {
  // Next loads the module once for pages and once for API routes; both use the one database.
  const pages = await import("@/lib/server/local");
  await pages.localDb();
  vi.resetModules();
  const routes = await import("@/lib/server/local");
  expect(routes).not.toBe(pages);
  const { uploadUrl } = (await routes.runLocal("assets.createUploadUrl", { type: "image/png", size: 70 }, "ui")) as { uploadUrl: string };
  expect(uploadUrl).toMatch(/^\/api\/local\/upload\?t=/);
});
