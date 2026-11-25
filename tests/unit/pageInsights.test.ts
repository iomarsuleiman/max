import { describe, expect, it } from "vitest";
import { MemoryDb } from "@/lib/domain/memoryDb";
import { execute } from "@/lib/domain/ops";

const OWNER = "acct_insights";

function run(db: MemoryDb, op: string, args: Record<string, unknown>, now = Date.now(), source: "ui" | "mcp" = "ui") {
  return execute(op, args, {
    db,
    storage: null,
    ownerId: OWNER,
    now,
    source,
    actor: { id: OWNER, name: "Omar", image: null },
  });
}

describe("pages.insights & per-page view analytics", () => {
  it("records throttled day-bucketed views and builds daily series, viewers and updates", async () => {
    const db = new MemoryDb();
    const day0 = Date.UTC(2026, 10, 20, 10, 0, 0);
    const { page } = (await run(db, "pages.create", { title: "Roadmap", markdown: "Initial draft" }, day0)) as { page: { _id: string } };
    await run(db, "pages.create", { title: "Sub-roadmap", parentId: page._id }, day0 + 30_000);
    await run(db, "comments.add", { pageId: page._id, body: "Looks sharp!" }, day0 + 40_000);

    // First view on day0, second view within 60s (throttled), third view 2 minutes later (counted).
    await run(db, "pages.touch", { id: page._id }, day0 + 10_000);
    await run(db, "pages.touch", { id: page._id }, day0 + 30_000);
    await run(db, "pages.touch", { id: page._id }, day0 + 130_000);

    // Another view 2 days later.
    const day2 = day0 + 2 * 86_400_000;
    await run(db, "pages.touch", { id: page._id }, day2);

    const res = (await run(db, "pages.insights", { id: page._id, days: 7 }, day2 + 60_000)) as {
      updates: { kind: string; subpageTitle?: string; commentBody?: string }[];
      analytics: { totalViews: number; uniqueViewers: number; series: { day: string; views: number }[]; viewers: { name: string; views: number }[] };
    };

    expect(res.analytics.totalViews).toBe(3);
    expect(res.analytics.uniqueViewers).toBe(1);
    expect(res.analytics.series).toHaveLength(7);
    expect(res.analytics.viewers[0]).toMatchObject({ name: "Omar", views: 3 });
    expect(res.updates.some((u) => u.kind === "subpage" && u.subpageTitle === "Sub-roadmap")).toBe(true);
    expect(res.updates.some((u) => u.kind === "comment" && u.commentBody === "Looks sharp!")).toBe(true);
    expect(res.updates.some((u) => u.kind === "created")).toBe(true);
  });

  it("respects showViewHistory: false and cleans up pageViews on permanent delete", async () => {
    const db = new MemoryDb();
    const now = Date.UTC(2026, 10, 25, 12, 0, 0);
    const { page } = (await run(db, "pages.create", { title: "Private Note" }, now)) as { page: { _id: string } };
    await run(db, "settings.update", { showViewHistory: false }, now + 1000);
    await run(db, "pages.touch", { id: page._id }, now + 2000);

    const hidden = (await run(db, "pages.insights", { id: page._id }, now + 3000)) as { analytics: { totalViews: number } };
    expect(hidden.analytics.totalViews).toBe(0);

    await run(db, "settings.update", { showViewHistory: true }, now + 4000);
    await run(db, "pages.touch", { id: page._id }, now + 5000);
    expect((await db.list("pageViews", OWNER, { field: "pageId", value: page._id })).length).toBe(1);

    await run(db, "pages.archive", { id: page._id }, now + 6000);
    await run(db, "pages.deletePermanently", { id: page._id, confirm: true }, now + 7000);
    expect((await db.list("pageViews", OWNER, { field: "pageId", value: page._id })).length).toBe(0);
  });
});
