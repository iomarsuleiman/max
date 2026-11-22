import { describe, expect, it } from "vitest";
import { setup } from "./harness";

describe("graph.get", () => {
  it("returns pages, links, nesting, and a local graph by depth", async () => {
    const h = { call: setup().as("u1") };
    const a = (await h.call<{ page: { _id: string } }>("pages.create", { title: "A" })).page;
    const b = (await h.call<{ page: { _id: string } }>("pages.create", { title: "B" })).page;
    const c = (await h.call<{ page: { _id: string } }>("pages.create", { title: "C", parentId: b._id })).page;
    const lone = (await h.call<{ page: { _id: string } }>("pages.create", { title: "Lone" })).page;
    await h.call("documents.writeMarkdown", { pageId: a._id, markdown: `See [B](/p/${b._id})` });

    const all = await h.call<{ nodes: { id: string; degree: number }[]; edges: { source: string; target: string; type: string }[] }>("graph.get", {});
    const ids = all.nodes.map((n) => n.id);
    expect(ids).toEqual(expect.arrayContaining([a._id, b._id, c._id, lone._id]));
    expect(all.edges).toEqual(expect.arrayContaining([{ source: a._id, target: b._id, type: "link" }, { source: b._id, target: c._id, type: "parent" }]));
    expect(all.nodes.find((n) => n.id === b._id)?.degree).toBe(2);

    const local1 = await h.call<{ nodes: { id: string; depth: number }[] }>("graph.get", { pageId: a._id, depth: 1 });
    expect(local1.nodes.map((n) => n.id).sort()).toEqual([a._id, b._id].sort());
    const local2 = await h.call<{ nodes: { id: string; depth: number }[] }>("graph.get", { pageId: a._id, depth: 2 });
    expect(local2.nodes.find((n) => n.id === c._id)?.depth).toBe(2);

    await h.call("pages.archive", { id: b._id });
    const after = await h.call<{ nodes: { id: string }[] }>("graph.get", {});
    expect(after.nodes.map((n) => n.id)).not.toContain(b._id);
  });
});

describe("sidebar settings", () => {
  it("drops the retired databases section and adds Teamspaces and Shared above your pages", async () => {
    const call = setup().as("u1");
    await call("settings.update", { sidebarSections: ["pages", "databases", "favorites", "recents"], collapsedSections: ["databases", "recents"] });
    const { settings } = await call<{ settings: { sidebarSections: string[]; collapsedSections: string[] } }>("settings.get");
    expect(settings.sidebarSections).toEqual(["teamspaces", "shared", "pages", "favorites", "recents"]);
    expect(settings.collapsedSections).toEqual(["recents"]);
  });

  it("turns sections off and on, and keeps any order", async () => {
    const call = setup().as("u1");
    await call("settings.update", { sidebarSections: ["pages", "shared", "favorites", "teamspaces", "recents"], hiddenSections: ["shared", "recents"] });
    const { settings } = await call<{ settings: { sidebarSections: string[]; hiddenSections: string[] } }>("settings.get");
    expect(settings.sidebarSections).toEqual(["pages", "shared", "favorites", "teamspaces", "recents"]);
    expect(settings.hiddenSections).toEqual(["shared", "recents"]);
  });
});

it("clips edges and node degrees at the graph node limit", async () => {
  const { db, as } = setup();
  const call = as("u1");
  const { page } = await call<{ page: { _id: string } }>("pages.create", { title: "Root" });
  const root = await db.get("pages", page._id);
  if (!root) throw new Error("Missing graph root");
  const { _id, ...row } = root;
  for (let i = 0; i < 5_000; i++) {
    await db.insert("pages", { ...row, title: String(i), parentId: _id });
  }
  const result = await call<{
    nodes: { id: string; degree: number }[];
    edges: { source: string; target: string }[];
    truncated: boolean;
  }>("graph.get");
  const ids = new Set(result.nodes.map((node) => node.id));
  expect(result.truncated).toBe(true);
  expect(result.nodes).toHaveLength(5_000);
  expect(result.edges).toHaveLength(4_999);
  expect(result.edges.every((edge) => ids.has(edge.source) && ids.has(edge.target))).toBe(true);
  expect(result.nodes.find((node) => node.id === _id)?.degree).toBe(4_999);
});
