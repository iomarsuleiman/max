import { describe, expect, it, vi } from "vitest";
import { invalidateLocal, prefetchOp, shouldInvalidateEntry } from "@/lib/client/data";

describe("Targeted local query invalidation", () => {
  it("scopes document saves to affected document/page/reference queries without refetching unrelated databases or sidebar trees", () => {
    const hint = { op: "documents.save", targetId: "page_a" };
    expect(shouldInvalidateEntry({ op: "documents.get", args: { pageId: "page_a" } }, hint)).toBe(true);
    expect(shouldInvalidateEntry({ op: "documents.get", args: { pageId: "page_b" } }, hint)).toBe(false);
    expect(shouldInvalidateEntry({ op: "pages.get", args: { id: "page_a" } }, hint)).toBe(true);
    expect(shouldInvalidateEntry({ op: "pages.get", args: { id: "page_b" } }, hint)).toBe(false);
    expect(shouldInvalidateEntry({ op: "pages.backlinks", args: { id: "page_b" } }, hint)).toBe(true);
    expect(shouldInvalidateEntry({ op: "pages.tree", args: {} }, hint)).toBe(false);
    expect(shouldInvalidateEntry({ op: "databases.query", args: { databaseId: "db_1" } }, hint)).toBe(false);
    expect(shouldInvalidateEntry({ op: "shares.list", args: { pageId: "page_a" } }, hint)).toBe(false);
  });

  it("scopes comments, presence pings, and settings mutations cleanly while keeping structural mutations full", () => {
    expect(shouldInvalidateEntry({ op: "comments.list", args: { pageId: "p1" } }, { op: "comments.create", targetId: "p1" })).toBe(true);
    expect(shouldInvalidateEntry({ op: "comments.list", args: { pageId: "p2" } }, { op: "comments.create", targetId: "p1" })).toBe(false);
    expect(shouldInvalidateEntry({ op: "comments.list", args: { pageId: "p1" } }, { op: "comments.resolve", targetId: "comment1" })).toBe(true);
    expect(shouldInvalidateEntry({ op: "pages.tree", args: {} }, { op: "comments.create", targetId: "p1" })).toBe(false);

    expect(shouldInvalidateEntry({ op: "sharing:here", args: { pageId: "p1" } }, { op: "ping", targetId: "p1" })).toBe(true);
    expect(shouldInvalidateEntry({ op: "pages.tree", args: {} }, { op: "ping", targetId: "p1" })).toBe(false);

    expect(shouldInvalidateEntry({ op: "pages.tree", args: {} }, { op: "pages.create", targetId: "p1" })).toBe(true);
    expect(shouldInvalidateEntry({ op: "pages.tree", args: {} }, undefined)).toBe(true);
  });

  it("keeps unrelated inactive page reads warm through saves, favorites, and visits", async () => {
    const fetch = vi.fn(async () => Response.json({ result: { ok: true } }));
    vi.stubGlobal("fetch", fetch);
    const reads = [
      { op: "pages.get", args: { id: "warm_page_a" } },
      { op: "pages.get", args: { id: "warm_page_b" } },
      { op: "documents.get", args: { pageId: "warm_page_b" } },
      { op: "comments.list", args: { pageId: "warm_page_b", includeResolved: true } },
    ];
    try {
      for (const { op, args } of reads) prefetchOp(op, args);
      await invalidateLocal({ op: "pages.setFavorite", targetId: "warm_page_a" });
      await invalidateLocal({ op: "documents.save", targetId: "warm_page_a" });
      await invalidateLocal({ op: "pages.touch", targetId: "warm_page_a" });
      expect(fetch).toHaveBeenCalledTimes(4);

      for (const { op, args } of reads) prefetchOp(op, args);
      expect(fetch).toHaveBeenCalledTimes(5);
      await invalidateLocal({ op: "comments.create", targetId: "warm_page_b" });
      prefetchOp(reads[3].op, reads[3].args);
      expect(fetch).toHaveBeenCalledTimes(6);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("discards an inactive prefetch that was in flight when its page changed", async () => {
    const response = Promise.withResolvers<Response>();
    const fetch = vi.fn(() => response.promise);
    vi.stubGlobal("fetch", fetch);
    try {
      const args = { pageId: "inflight_page" };
      prefetchOp("documents.get", args);
      const invalidated = invalidateLocal({ op: "documents.save", targetId: args.pageId });
      response.resolve(Response.json({ result: { blocks: ["old"] } }));
      await invalidated;
      fetch.mockResolvedValueOnce(Response.json({ result: { blocks: ["new"] } }));
      prefetchOp("documents.get", args);
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
