import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { combineDatabasePages, DATABASE_PAGE_SIZE, databaseQueryKey } from "@/components/database/useDatabase";
import { useWatchOp } from "@/lib/client/data";
import type { DatabaseView } from "@/lib/domain/types";
import { setup } from "./harness";

vi.mock("@/components/workspace/context", () => ({}));

afterEach(() => vi.unstubAllGlobals());

describe("client database pagination", () => {
  it("appends three bounded server pages and preserves prior rows while a cursor has no result", async () => {
    const call = setup().as("alice");
    const { database } = await call("databases.create", { title: "Paged rows" });
    for (let number = 0; number < 225; number++) {
      await call("records.create", { databaseId: database._id, values: { Name: `Row ${number}` } });
    }
    type Page = Parameters<typeof combineDatabasePages>[0];
    const query = (cursor?: number) => call<Page>("databases.query", {
      databaseId: database._id, cursor, limit: DATABASE_PAGE_SIZE,
    });
    const first = await query();
    expect(first.nextCursor).toBe(100);
    const second = await query(100);
    expect(second.nextCursor).toBe(200);
    const pages = new Map([[100, second]]);
    const duringFailure = combineDatabasePages(first, pages);
    expect(duringFailure.records).toEqual([...first.records, ...second.records]);
    expect(duringFailure.nextCursor).toBe(200);

    const third = await query(200);
    pages.set(200, third);
    const complete = combineDatabasePages(first, pages);
    expect(complete.records).toEqual([...first.records, ...second.records, ...third.records]);
    expect(new Set(complete.records.map((record) => record._id)).size).toBe(225);
    expect(complete.nextCursor).toBeNull();
  });

  it("retries the failed cursor without requesting the first page", async () => {
    const fetchPage = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: { code: "INTERNAL", message: "Page unavailable" } }, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ result: { records: [], nextCursor: null } }));
    vi.stubGlobal("fetch", fetchPage);
    let watch: ReturnType<typeof useWatchOp> | undefined;
    function Query() {
      watch = useWatchOp();
      return null;
    }
    renderToString(createElement(Query));
    if (!watch) throw new Error("Query did not mount");
    const watchPage = watch;
    const args = { databaseId: "retry-db", cursor: 200, limit: DATABASE_PAGE_SIZE };
    const request = () => new Promise<{
      data: unknown;
      error: Error | null;
    }>((resolve) => {
      const unsubscribe = watchPage("databases.query", args, (result) => {
        unsubscribe();
        resolve(result);
      });
    });
    expect((await request()).error?.message).toBe("Page unavailable");
    expect((await request()).data).toEqual({ records: [], nextCursor: null });
    expect(fetchPage).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchPage.mock.calls) {
      expect(init?.body).toBe(JSON.stringify({ op: "databases.query", args, kind: "query" }));
    }
  });

  it("keys loaded pages by database, view, search, filters and sorts", async () => {
    const call = setup().as("alice");
    const { database } = await call<{ database: { _id: string; views: DatabaseView[] } }>("databases.create", { title: "Views" });
    const [view] = database.views;
    const key = databaseQueryKey(database._id, view, "");
    expect(databaseQueryKey(database._id, { ...view, name: "Renamed" }, "")).toBe(key);
    for (const changed of [
      databaseQueryKey("other-db", view, ""),
      databaseQueryKey(database._id, { ...view, id: "other-view" }, ""),
      databaseQueryKey(database._id, view, "find me"),
      databaseQueryKey(database._id, { ...view, filters: [{ id: "empty-name", propertyId: "name", operator: "is_empty" }] }, ""),
      databaseQueryKey(database._id, { ...view, sorts: [{ propertyId: "name", direction: "desc" }] }, ""),
    ]) expect(changed).not.toBe(key);
  });
});
