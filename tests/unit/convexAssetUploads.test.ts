import { anyApi } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import schema from "@/convex/schema";

const modules = {
  "../../convex/_generated/server.ts": () => import("@/convex/_generated/server"),
  "../../convex/assetUploads.ts": () => import("@/convex/assetUploads"),
  "../../convex/http.ts": () => import("@/convex/http"),
  "../../convex/ops.ts": () => import("@/convex/ops"),
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("binds a Convex storage upload to its issuer and rejects forged or repeated registration", async () => {
  vi.useFakeTimers();
  vi.stubEnv("CONVEX_SITE_URL", "https://max.convex.site");
  vi.stubEnv("R2_ACCOUNT_ID", "");
  const backend = convexTest(schema, modules);
  const alice = backend.withIdentity({ subject: "alice" });
  const bob = backend.withIdentity({ subject: "bob" });
  const blob = new Blob(["test"], { type: "text/plain" });
  const unknown = await backend.run((ctx) => ctx.storage.store(blob));
  const attach = (storageId: string) => ({ op: "assets.register", args: { storageId, name: "test.txt", size: blob.size, type: blob.type } });
  await expect(alice.mutation(anyApi.ops.mutation, attach(unknown))).rejects.toThrow("isn't available");
  const { uploadUrl } = await alice.mutation(anyApi.ops.mutation, { op: "assets.createUploadUrl", args: { size: blob.size, type: blob.type } });
  const target = new URL(uploadUrl);
  const path = target.pathname + target.search;
  const upload = () => backend.fetch(path, { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
  const response = await upload();
  expect(response.status).toBe(200);
  const { storageId } = await response.json();
  expect((await upload()).status).toBe(403);
  await expect(bob.mutation(anyApi.ops.mutation, attach(storageId))).rejects.toThrow("isn't available");
  const asset = await alice.mutation(anyApi.ops.mutation, attach(storageId));
  await expect(alice.mutation(anyApi.ops.mutation, attach(storageId))).rejects.toThrow("isn't available");
  await expect(bob.query(anyApi.ops.query, { op: "assets.getUrl", args: { id: asset.id } })).rejects.toThrow("doesn't exist");
  await expect(alice.query(anyApi.ops.query, { op: "assets.getUrl", args: { id: asset.id } })).resolves.toMatchObject({ name: "test.txt" });
  const copy = await backend.run(async (ctx) => ctx.db.insert("assets", {
    ownerId: "bob", pageId: null, storageId, name: "test.txt",
    type: blob.type, size: blob.size, alt: "", borrowed: true, createdAt: Date.now(),
  }));
  await alice.mutation(anyApi.ops.mutation, { op: "assets.remove", args: { id: asset.id, confirm: true } });
  await expect(bob.query(anyApi.ops.query, { op: "assets.getUrl", args: { id: copy } })).resolves.toMatchObject({ name: "test.txt" });
  await backend.finishAllScheduledFunctions(vi.runAllTimers);
});
