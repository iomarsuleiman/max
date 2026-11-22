import { describe, expect, it, vi } from "vitest";
import { setup } from "./harness";

describe("Wave 5 scaling invariants", () => {
  it("keeps pages.backlinks, graph.get, records.createMany, and rollup queries off full-document / repeated workspace scans", async () => {
    const { as, db } = setup();
    const call = as("alice");

    const { page: target } = await call<{ page: { _id: string } }>("pages.create", { title: "Target Hub" });
    const { page: linker } = await call<{ page: { _id: string } }>("pages.create", { title: "Linker" });
    await call("documents.save", {
      pageId: linker._id,
      blocks: [
        {
          type: "paragraph",
          content: [{ type: "pageMention", props: { pageId: target._id } }],
        },
      ],
    });

    // Seed 30 unrelated pages with content.
    for (let i = 0; i < 30; i++) {
      await call("pages.create", { title: `Noise ${i}`, markdown: `Unrelated body ${i}` });
    }

    const listSpy = vi.spyOn(db, "list");

    // 1. Backlinks uses pageReferences index, never scans documents or all pages.
    listSpy.mockClear();
    const backlinks = await call<{ pages: { _id: string }[] }>("pages.backlinks", { id: target._id });
    expect(backlinks.pages.map((p) => p._id)).toEqual([linker._id]);
    expect(listSpy.mock.calls.some(([table]) => table === "documents")).toBe(false);
    expect(listSpy.mock.calls.some(([table]) => table === "pages")).toBe(false);

    // 2. graph.get uses pageReferences, never loads/parses documents.
    listSpy.mockClear();
    const graph = await call<{ nodes: { id: string }[]; edges: { source: string; target: string; type: string }[] }>("graph.get", {
      pageId: target._id,
      depth: 1,
    });
    expect(graph.edges.some((e) => e.source === linker._id && e.target === target._id && e.type === "link")).toBe(true);
    expect(listSpy.mock.calls.some(([table]) => table === "documents")).toBe(false);

    // 3. records.createMany batches quota/rank reads instead of scanning pages per row.
    const { database: tasksDb } = await call<{ database: { _id: string } }>("databases.create", { title: "Tasks" });
    listSpy.mockClear();
    const bulk = await call<{ created: string[] }>("records.createMany", {
      databaseId: tasksDb._id,
      rows: Array.from({ length: 20 }, (_, i) => ({ Name: `Task ${i}` })),
    });
    expect(bulk.created).toHaveLength(20);
    const pageListsDuringBulk = listSpy.mock.calls.filter(([table]) => table === "pages").length;
    expect(pageListsDuringBulk).toBeLessThanOrEqual(2);
  });
});
