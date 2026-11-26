import { describe, expect, it } from "vitest";
import { setup } from "./harness";
import { projectSidebarRowDrop, resolveDestinationPlacement, siblingPlacementFor } from "@/lib/client/templateDrag";
import type { PageSummary } from "@/lib/client/types";

describe("template destinations, ordering and settings", () => {
  it("installs gallery templates at top-level, as a subpage, or at an exact sibling index", async () => {
    const { as } = setup();
    const call = as("user_tpl");

    const { page: first } = await call<{ page: { _id: string } }>("pages.create", { title: "First" });
    const { page: second } = await call<{ page: { _id: string } }>("pages.create", { title: "Second" });
    const { database: db } = await call<{ database: { _id: string } }>("databases.create", { title: "Tracker" });

    // Subpage inside First
    const { id: subId } = await call<{ id: string }>("gallery.install", { key: "meeting-notes", parentId: first._id });
    const subChildren = await call<{ pages: PageSummary[] }>("pages.children", { parentId: first._id });
    expect(subChildren.pages.map((p) => p._id)).toEqual([subId]);

    // Sibling right after First (index 1, before Second)
    const { id: sibId } = await call<{ id: string }>("gallery.install", { key: "journal", parentId: null, index: 1 });
    const roots = (await call<{ pages: PageSummary[] }>("pages.tree", {})).pages.filter((p) => !p.parentId);
    expect(roots.map((p) => p._id)).toEqual([first._id, sibId, second._id, db._id]);

    // Databases reject nested gallery templates (parity with templates.apply)
    await expect(call("gallery.install", { key: "journal", parentId: db._id })).rejects.toThrow(/database/i);
  });

  it("applies user templates as subpage, sibling at exact index, or top-level", async () => {
    const { as } = setup();
    const call = as("user_tpl2");

    const { page: parent } = await call<{ page: { _id: string } }>("pages.create", { title: "Parent" });
    const { page: childA } = await call<{ page: { _id: string } }>("pages.create", { title: "Child A", parentId: parent._id });
    const { page: childB } = await call<{ page: { _id: string } }>("pages.create", { title: "Child B", parentId: parent._id });
    const { template } = await call<{ template: { _id: string } }>("templates.create", { title: "Brief" });

    // Sibling right after Child A (index 1 inside Parent)
    const { id: sibId } = await call<{ id: string }>("templates.apply", { templateId: template._id, parentId: parent._id, index: 1 });
    const children = await call<{ pages: PageSummary[] }>("pages.children", { parentId: parent._id });
    expect(children.pages.map((p) => p._id)).toEqual([childA._id, sibId, childB._id]);
  });

  it("installs empty video projects and copies separate shot and schedule databases for every video", async () => {
    const { as } = setup();
    const call = as("video_creator");
    const { id: databaseId } = await call<{ id: string }>("gallery.install", { key: "video-projects" });
    const { total } = await call<{ total: number }>("databases.query", { databaseId });
    expect(total).toBe(0);
    const { templates } = await call<{ templates: PageSummary[] }>("templates.list", { databaseId });
    expect(templates.map(t => t.title)).toEqual(["New video"]);
    const create = (title: string) => call<{ id: string }>("templates.apply", { templateId: templates[0]._id, title });
    const a = await create("First video");
    const b = await create("Second video");
    const children = async (parentId: string) => (await call<{ pages: PageSummary[] }>("pages.children", { parentId })).pages;
    const aChildren = await children(a.id);
    const bChildren = await children(b.id);
    expect(aChildren.map(p => p.title)).toEqual(["Shot List", "Film Schedule"]);
    expect(bChildren.map(p => p.title)).toEqual(["Shot List", "Film Schedule"]);
    expect(aChildren.every(p => p.kind === "database" && !bChildren.some(q => q._id === p._id))).toBe(true);
    await call("records.create", { databaseId: aChildren[0]._id, values: { Name: "Opening" } });
    expect((await call("databases.query", { databaseId: aChildren[0]._id })).total).toBe(1);
    expect((await call("databases.query", { databaseId: bChildren[0]._id })).total).toBe(0);
  });

  it("persists templateDestination in account settings", async () => {
    const { as } = setup();
    const call = as("user_pref");

    for (const value of ["ask", "subpage", "sibling", "top_level"] as const) {
      await call("settings.update", { templateDestination: value });
      const { settings } = await call<{ settings: { templateDestination?: string } }>("settings.get", {});
      expect(settings.templateDestination).toBe(value);
    }
  });

  it("computes sibling placement, destination resolution, and sidebar row drop zones cleanly", () => {
    const pages: PageSummary[] = [
      { _id: "p1", kind: "page", parentId: null, databaseId: null, title: "Home", icon: null, cover: null, coverPosition: 50, rank: "a", favoriteRank: null, lastOpenedAt: null, updatedAt: 1, createdAt: 1 },
      { _id: "p2", kind: "page", parentId: "p1", databaseId: null, title: "Notes", icon: null, cover: null, coverPosition: 50, rank: "a", favoriteRank: null, lastOpenedAt: null, updatedAt: 1, createdAt: 1 },
      { _id: "p3", kind: "page", parentId: "p1", databaseId: null, title: "Ideas", icon: null, cover: null, coverPosition: 50, rank: "b", favoriteRank: null, lastOpenedAt: null, updatedAt: 1, createdAt: 1 },
      { _id: "db1", kind: "database", parentId: null, databaseId: null, title: "Tasks", icon: null, cover: null, coverPosition: 50, rank: "b", favoriteRank: null, lastOpenedAt: null, updatedAt: 1, createdAt: 1 },
    ];

    expect(siblingPlacementFor(pages, "p2")).toEqual({ parentId: "p1", index: 1 });
    expect(resolveDestinationPlacement("subpage", pages[0], pages)).toMatchObject({ parentId: "p1" });
    expect(resolveDestinationPlacement("sibling", pages[1], pages)).toMatchObject({ parentId: "p1", index: 1 });
    expect(resolveDestinationPlacement("top_level", pages[1], pages)).toMatchObject({ parentId: null });
    // Cannot nest inside a database -> gracefully falls back to top-level
    expect(resolveDestinationPlacement("subpage", pages[3], pages)).toMatchObject({ parentId: null });

    expect(projectSidebarRowDrop(pages, "p2", 0.1)).toMatchObject({ mode: "before", parentId: "p1", index: 0 });
    expect(projectSidebarRowDrop(pages, "p2", 0.5)).toMatchObject({ mode: "inside", parentId: "p2" });
    expect(projectSidebarRowDrop(pages, "p2", 0.9)).toMatchObject({ mode: "after", parentId: "p1", index: 1 });
    // Dropping in the middle of a database places below it instead of nesting
    expect(projectSidebarRowDrop(pages, "db1", 0.5)).toMatchObject({ mode: "after", parentId: null, index: 2 });
  });
});
