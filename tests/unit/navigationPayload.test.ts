import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { anyApi } from "convex/server";
import schema from "@/convex/schema";
import { shouldInvalidateEntry } from "@/lib/client/data";
import { convexModules } from "./convexModules";
import { setup } from "./harness";

type Page = { _id: string; title: string };

describe("sidebar payload", () => {
  it("doesn't change when a page is opened or its content is saved", async () => {
    const { as, advance } = setup();
    const call = as("u1");
    const { page: a } = await call<{ page: Page }>("pages.create", { title: "A" });
    const { page: child } = await call<{ page: Page }>("pages.create", { title: "Child", parentId: a._id });
    await call("pages.setFavorite", { id: a._id, favorite: true });
    const read = async () => JSON.stringify([await call("pages.tree"), await call("pages.favorites")]);

    const before = await read();
    advance(5 * 60_000);
    await call("pages.touch", { id: child._id });
    await call("documents.save", { pageId: a._id, blocks: [{ type: "paragraph", content: "typed" }] });
    expect(await read()).toBe(before);

    // Everything the sidebar shows still gets through.
    await call("pages.update", { id: child._id, title: "Renamed" });
    expect(await read()).not.toBe(before);
  });

  it("is the same on Convex, where an unchanged result is what keeps open tabs quiet", async () => {
    const secret = "s".repeat(48);
    vi.stubEnv("MAX_SERVER_SECRET", secret);
    vi.useFakeTimers({ now: 1_800_000_000_000, toFake: ["Date"] });
    try {
      const t = convexTest(schema, convexModules);
      const me = t.withIdentity({ subject: "u1", name: "U" });
      const write = (op: string, args: unknown) => me.mutation(anyApi.ops.mutation, { op, args }) as Promise<{ page: Page }>;
      const read = async () => JSON.stringify(await Promise.all(["pages.tree", "pages.favorites"].map((op) => me.query(anyApi.ops.query, { op, args: {} }))));
      const { page: a } = await write("pages.create", { title: "A" });
      const { page: child } = await write("pages.create", { title: "Child", parentId: a._id });
      await write("pages.setFavorite", { id: a._id, favorite: true });

      const before = await read();
      expect(before).toContain("Child");
      expect(before).not.toContain("updatedAt");
      vi.setSystemTime(1_800_000_300_000);
      await write("pages.touch", { id: child._id });
      await write("documents.save", { pageId: a._id, blocks: [{ type: "paragraph", content: "typed" }] });
      expect(await read()).toBe(before);
      await write("pages.update", { id: child._id, title: "Renamed" });
      expect(await read()).toContain("Renamed");

      const assistant = (await t.query(anyApi.ops.serverQuery, { secret, ownerId: "u1", op: "pages.tree", args: {} })) as { pages: unknown[] };
      expect(assistant.pages[0]).toHaveProperty("updatedAt");
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it("keeps the documented full summary for assistants", async () => {
    const { as } = setup();
    await as("u1")("pages.create", { title: "A" });
    const [page] = (await as("u1", "mcp")<{ pages: Record<string, unknown>[] }>("pages.tree")).pages;
    expect(page).toMatchObject({ title: "A", databaseId: null, coverPosition: 50, lastOpenedAt: null });
    expect(page).toHaveProperty("updatedAt");
    expect(page).toHaveProperty("createdAt");
  });

  it("refetches only Recents, your place and the page's own insights when a page is opened", () => {
    const opened = { op: "pages.touch", targetId: "a" };
    const refetched = (op: string, args: Record<string, unknown> = {}) => shouldInvalidateEntry({ op, args }, opened);
    expect(refetched("pages.recents")).toBe(true);
    expect(refetched("settings.get")).toBe(true);
    expect(refetched("pages.insights", { id: "a" })).toBe(true);
    expect(refetched("pages.insights", { id: "b" })).toBe(false);
    for (const op of ["pages.tree", "pages.favorites", "documents.get", "databases.query"]) expect(refetched(op)).toBe(false);
    expect(refetched("pages.get", { id: "a" })).toBe(false);
  });
});

describe("local live events", () => {
  const globals = globalThis as { __maxLocal?: unknown };
  let dir: string;
  beforeEach(async () => {
    vi.resetModules();
    dir = await mkdtemp(path.join(os.tmpdir(), "max-events-"));
    vi.stubEnv("MAX_DATA_DIR", dir);
  });
  afterEach(async () => {
    delete globals.__maxLocal;
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  const tab = "0123456789abcdef01234567";
  const post = async (op: string, args: unknown, header?: string) => {
    const { POST } = await import("@/app/api/local/ops/route");
    const res = await POST(new Request("http://localhost/api/local/ops", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(header ? { "X-Max-Tab": header } : {}) },
      body: JSON.stringify({ op, args }),
    }));
    expect(res.status).toBe(200);
    return ((await res.json()) as { result: { page: Page } }).result;
  };

  it("name the tab that made the change, and ignore a malformed name", async () => {
    const { localEvents } = await import("@/lib/server/local");
    const seen: { op: string; targetId?: string | null; tab?: string }[] = [];
    localEvents().on("change", (e) => seen.push(e));
    const { page } = await post("pages.create", { title: "Mine" }, tab);
    await post("pages.update", { id: page._id, title: "Elsewhere" });
    await post("pages.update", { id: page._id, title: "Odd" }, "not a tab\u00e9".slice(0, 9));
    expect(seen.filter((e) => e.op.startsWith("pages."))).toEqual([
      { op: "pages.create", source: "ui", targetId: null, tab },
      { op: "pages.update", source: "ui", targetId: page._id },
      { op: "pages.update", source: "ui", targetId: page._id },
    ]);
  });

  it("stay quiet when a background check changed nothing", async () => {
    const { localDb, localEvents, maybeTickAnnouncements } = await import("@/lib/server/local");
    await post("pages.create", { title: "Any" });
    const db = await localDb();
    const commit = vi.spyOn(db, "commit");
    const seen: { op: string }[] = [];
    localEvents().on("change", (e) => seen.push(e));
    maybeTickAnnouncements();
    await vi.waitFor(() => expect(commit).toHaveBeenCalled());
    await Promise.all(commit.mock.results.map((r) => r.value));
    expect(seen).toEqual([]);
  });
});
