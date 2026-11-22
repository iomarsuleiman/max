import { describe, expect, it } from "vitest";
import { shouldInvalidateEntry } from "@/lib/client/data";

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
    expect(shouldInvalidateEntry({ op: "pages.tree", args: {} }, { op: "comments.create", targetId: "p1" })).toBe(false);

    expect(shouldInvalidateEntry({ op: "sharing:here", args: { pageId: "p1" } }, { op: "ping", targetId: "p1" })).toBe(true);
    expect(shouldInvalidateEntry({ op: "pages.tree", args: {} }, { op: "ping", targetId: "p1" })).toBe(false);

    expect(shouldInvalidateEntry({ op: "pages.tree", args: {} }, { op: "pages.create", targetId: "p1" })).toBe(true);
    expect(shouldInvalidateEntry({ op: "pages.tree", args: {} }, undefined)).toBe(true);
  });
});
