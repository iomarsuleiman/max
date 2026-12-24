import { deleteAssetReference } from "../assetReferences";
import { z } from "zod";
import { isCustomerPrivate } from "../customerPrivacy";
import { isOrgNamespace } from "../organizations";
import { MaxError } from "../errors";
import { rankBetween } from "../rank";
import { DOCUMENT_SCHEMA_VERSION, countWords, documentText, markdownToBlocks, parseContent, referencedPageIds } from "../blocks";
import type { PageRow } from "../types";
import { confirm, defineOp, icon, id, title } from "./define";
import {
  LIMITS,
  allPages,
  assertWritable,
  byRank,
  cleanTitle,
  depthOf,
  descendants,
  newPageRow,
  rankAt,
  listing,
  requirePage,
  summary,
  templateMembers,
  treeChildren,
  upsertSettings,
  getSettingsRow,
  pageLimit,
} from "./helpers";
import type { OpContext } from "./define";
import { clearRoom, findRoom } from "../collabRoom";
import { defaultDatabaseFields } from "./databaseDefaults";
import { copyFormDefinitions, removeFormData, responseRowsIn } from "./formStore";

export const pagesTree = defineOp({
  name: "pages.tree",
  kind: "query",
  title: "List page tree",
  description:
    "Lists every live page and database in the sidebar hierarchy (lightweight metadata only, no content). Use parentId to rebuild nesting; siblings sort by rank. Database rows, and pages or databases nested inside a row, aren't listed: use databases_query and pages_children for those.",
  input: z.object({}),
  async run(ctx) {
    const pages = await allPages(ctx);
    const hidden = templateMembers(pages);
    // Database rows live in their database, not the sidebar, and so does everything inside a row
    // (its sub-pages and nested databases): left in, they'd lose their parent and show at the top.
    const byId = new Map(pages.map((p) => [p._id, p]));
    const insideRow = (page: (typeof pages)[number]) => {
      for (let cur = page, guard = 0; cur && guard < 64; guard++) {
        if (cur.databaseId) return true;
        if (!cur.parentId) return false;
        const up = byId.get(cur.parentId);
        if (!up) return false;
        cur = up;
      }
      return false;
    };
    const live = pages.filter((p) => !p.archivedAt && !hidden.has(p._id) && !insideRow(p));
    return { pages: live.sort(byRank).map(listing(ctx)) };
  },
});

export const pagesChildren = defineOp({
  name: "pages.children",
  kind: "query",
  title: "List child pages",
  description: "Lists the direct child pages of a page (or root pages when parentId is null), in sidebar order.",
  input: z.object({ parentId: id.nullable() }),
  async run(ctx, { parentId }) {
    if (parentId) await requirePage(ctx, parentId, { allowArchived: true });
    const rows = await ctx.db.list("pages", ctx.ownerId, { field: "parentId", value: parentId });
    return {
      pages: rows
        .filter((p) => !p.archivedAt && !p.isTemplate && !p.databaseId)
        .sort(byRank)
        .map(summary),
    };
  },
});

export const pagesGet = defineOp({
  name: "pages.get",
  kind: "query",
  title: "Get page",
  description: "Returns a page's metadata, breadcrumbs, child pages and backlinks. Use documents.get for the content.",
  input: z.object({ id }),
  async run(ctx, { id: pageId }) {
    const page = await requirePage(ctx, pageId, { allowArchived: true });
    // Walk only this page's ancestor chain instead of scanning every page in the workspace.
    const chain: PageRow[] = [page];
    const seen = new Set<string>([page._id]);
    let cur: PageRow = page;
    for (let guard = 0; guard < 60; guard++) {
      const upId = cur.parentId ?? cur.databaseId;
      if (!upId || seen.has(upId)) break;
      const up = await ctx.db.get("pages", upId);
      if (!up || up.ownerId !== ctx.ownerId) break;
      seen.add(up._id);
      chain.push(up);
      cur = up;
    }
    const [childRows, archivedRoot, databaseRow, sharedChecks] = await Promise.all([
      ctx.db.list("pages", ctx.ownerId, { field: "parentId", value: page._id }),
      page.archivedRootId && page.archivedRootId !== page._id ? ctx.db.get("pages", page.archivedRootId) : Promise.resolve(null),
      page.databaseId ? ctx.db.get("pages", page.databaseId) : Promise.resolve(null),
      // Check share state in parallel so solo pages never block editor mount on a separate shares.list RTT.
      // An organization's pages are always edited live together; no per-page share lookup needed.
      page.kind !== "database" && !page.isTemplate && !page.archivedAt && !isOrgNamespace(ctx.ownerId)
        ? Promise.all(
            chain.map(async (p) => {
              const [s, l] = await Promise.all([
                ctx.db.list("shares", ctx.ownerId, { field: "pageId", value: p._id }),
                ctx.db.list("shareLinks", ctx.ownerId, { field: "pageId", value: p._id }),
              ]);
              return s.length > 0 || l.length > 0;
            }),
          )
        : Promise.resolve([]),
    ]);
    const children = childRows
      .filter((p) => !p.archivedAt && !p.isTemplate && !p.databaseId)
      .sort(byRank)
      .map(listing(ctx));
    const crumbs = [...chain].reverse().map(listing(ctx));
    return {
      page,
      breadcrumbs: crumbs,
      children,
      database: page.databaseId ? summary(databaseRow && databaseRow.ownerId === ctx.ownerId ? databaseRow : page) : null,
      inTrash: !!page.archivedAt,
      trashedWith: archivedRoot && archivedRoot.ownerId === ctx.ownerId && archivedRoot._id !== page._id ? summary(archivedRoot) : null,
      isShared: (isOrgNamespace(ctx.ownerId) && page.kind !== "database" && !page.isTemplate && !page.archivedAt) || sharedChecks.some(Boolean),
    };
  },
});

export async function syncPageReferences(ctx: OpContext, sourcePageId: string, blocks: unknown[]) {
  const existing = await ctx.db.list("pageReferences", ctx.ownerId, { field: "sourcePageId", value: sourcePageId });
  const nextTargets = new Set(referencedPageIds(blocks as never).filter((target) => target !== sourcePageId));
  const kept = new Set<string>();
  for (const row of existing) {
    if (nextTargets.has(row.targetPageId) && !kept.has(row.targetPageId)) {
      kept.add(row.targetPageId);
    } else {
      await ctx.db.delete("pageReferences", row._id);
    }
  }
  for (const targetPageId of nextTargets) {
    if (!kept.has(targetPageId)) {
      await ctx.db.insert("pageReferences", { ownerId: ctx.ownerId, sourcePageId, targetPageId });
    }
  }
}

export const pagesBacklinks = defineOp({
  name: "pages.backlinks",
  kind: "query",
  title: "List backlinks",
  description: "Lists live pages whose content links to or mentions this page.",
  input: z.object({ id }),
  async run(ctx, { id: pageId }) {
    await requirePage(ctx, pageId, { allowArchived: true });
    const refs = await ctx.db.list("pageReferences", ctx.ownerId, { field: "targetPageId", value: pageId });
    const sourceIds = [...new Set(refs.map((r) => r.sourcePageId).filter((sid) => sid !== pageId))];
    const loaded = await Promise.all(sourceIds.map((sid) => ctx.db.get("pages", sid)));
    const out = loaded
      .filter((p): p is PageRow => !!p && p.ownerId === ctx.ownerId && !p.archivedAt)
      .map(summary);
    return { pages: out };
  },
});

export const pagesRecents = defineOp({
  name: "pages.recents",
  kind: "query",
  title: "List recent pages",
  description: "Pages and records most recently opened, newest first.",
  input: z.object({ limit: z.number().int().min(1).max(50).optional() }),
  async run(ctx, { limit = 10 }) {
    const pages = await allPages(ctx);
    const hidden = templateMembers(pages);
    return {
      pages: pages
        .filter((p) => p.lastOpenedAt && !p.archivedAt && !hidden.has(p._id))
        .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
        .slice(0, limit)
        .map((p) => ({ ...listing(ctx)(p), lastOpenedAt: p.lastOpenedAt })),
    };
  },
});

export const pagesFavorites = defineOp({
  name: "pages.favorites",
  kind: "query",
  title: "List favorites",
  description: "Favorite pages in their saved order.",
  input: z.object({}),
  async run(ctx) {
    const pages = await allPages(ctx);
    return {
      pages: pages
        .filter((p) => p.favoriteRank && !p.archivedAt)
        .sort((a, b) => (a.favoriteRank! < b.favoriteRank! ? -1 : 1))
        .map(listing(ctx)),
    };
  },
});

export const pagesCreate = defineOp({
  name: "pages.create",
  kind: "mutation",
  title: "Create page",
  description:
    "Creates a page at the root or inside a parent page. Optional `index` places it among siblings (default: last). Optional `markdown` sets initial content. `teamspace: true` (top level only) makes it a teamspace: share it with people (shares_inviteByEmail) and it's listed under Teamspaces for everyone in it.",
  input: z.object({
    parentId: id.nullable().optional(),
    title: title.optional(),
    icon: icon.optional(),
    index: z.number().int().min(0).optional(),
    markdown: z.string().max(400_000).optional(),
    kind: z.enum(["page", "database"]).optional(),
    teamspace: z.boolean().optional(),
  }),
  async run(ctx, input) {
    const pages = await allPages(ctx);
    if (input.teamspace && (input.parentId || input.kind === "database")) throw new MaxError("VALIDATION", "A teamspace is a page at the top level.");
    const limit = await pageLimit(ctx);
    if (pages.length >= limit) {
      throw new MaxError("LIMIT", `You've reached the limit of ${limit.toLocaleString("en")} pages. Empty the trash or delete pages you no longer need.`);
    }
    const parentId = input.parentId ?? null;
    if (parentId) {
      const parent = await requirePage(ctx, parentId);
      if (parent.kind === "database") throw new MaxError("VALIDATION", "Add rows to a database with records.create instead of nesting pages under it.");
      if (depthOf(pages, parentId) >= LIMITS.depth) throw new MaxError("LIMIT", `Pages can be nested up to ${LIMITS.depth} levels deep.`);
    }
    const siblings = treeChildren(pages, parentId);
    const settings = await getSettingsRow(ctx);
    const row = newPageRow(ctx, {
      parentId,
      kind: input.kind ?? "page",
      title: cleanTitle(input.title),
      icon: input.icon ?? null,
      rank: rankAt(siblings, input.index),
      fullWidth: input.kind === "database" ? true : (settings?.defaultFullWidth ?? false),
      ...(input.kind === "database" ? defaultDatabaseFields() : {}),
      ...(input.teamspace ? { teamspace: true } : {}),
    });
    const pageId = await ctx.db.insert("pages", row);
    let blocks: unknown[] = [];
    if (input.markdown) blocks = markdownToBlocks(input.markdown);
    await insertDocument(ctx, pageId, blocks);
    return { page: { _id: pageId, ...row } };
  },
});

export async function insertDocument(ctx: OpContext, pageId: string, blocks: unknown[]) {
  const content = JSON.stringify(blocks);
  const text = documentText(blocks as never);
  await ctx.db.insert("documents", {
    ownerId: ctx.ownerId,
    pageId,
    content,
    text,
    revision: 1,
    schemaVersion: DOCUMENT_SCHEMA_VERSION,
    wordCount: countWords(text),
    updatedAt: ctx.now,
  });
  await syncPageReferences(ctx, pageId, blocks);
}

export const pagesUpdate = defineOp({
  name: "pages.update",
  kind: "mutation",
  title: "Update page",
  description: "Renames a page or changes its icon, cover, width, text size or lock. Only the fields you pass change.",
  input: z.object({
    id,
    title: title.optional(),
    icon: icon.optional(),
    cover: z.string().max(2000).nullable().optional(),
    coverPosition: z.number().min(0).max(100).optional(),
    fullWidth: z.boolean().optional(),
    smallText: z.boolean().optional(),
    locked: z.boolean().optional(),
    teamspace: z.boolean().optional().describe("Turns a top-level page into a teamspace (true) or back into a private page (false)."),
  }),
  async run(ctx, { id: pageId, ...patch }) {
    const page = await requirePage(ctx, pageId);
    if (patch.teamspace && (page.parentId || page.databaseId || page.kind === "database" || page.isTemplate)) {
      throw new MaxError("VALIDATION", "Only a page at the top level can become a teamspace. Move it to the top first.");
    }
    if (page.locked && patch.locked !== false && (patch.title !== undefined || patch.icon !== undefined || patch.cover !== undefined || patch.coverPosition !== undefined)) assertWritable(page);
    if (patch.cover && !/^(https:\/\/|max-asset:\/\/|gradient:\d+$|color:[a-z]+$|cover:[a-z0-9-]+$)/.test(patch.cover)) {
      throw new MaxError("VALIDATION", "Covers must be an https image link, an uploaded image, or a built-in gradient.");
    }
    const clean = Object.fromEntries(Object.entries({ ...patch, title: patch.title === undefined ? undefined : cleanTitle(patch.title) }).filter(([, v]) => v !== undefined));
    await ctx.db.patch("pages", pageId, { ...clean, updatedAt: ctx.now });
    return { page: { ...page, ...clean, updatedAt: ctx.now } };
  },
});

export const pagesMove = defineOp({
  name: "pages.move",
  kind: "mutation",
  title: "Move page",
  description:
    "Moves a page to a new parent (null for the top level) and position. `index` is the position among the new siblings, not counting the page itself. A page can't move inside itself or its own subpages.",
  input: z.object({ id, parentId: id.nullable(), index: z.number().int().min(0).optional() }),
  async run(ctx, { id: pageId, parentId, index }) {
    const page = await requirePage(ctx, pageId);
    if(await isCustomerPrivate(ctx.db,page)) throw new MaxError("FORBIDDEN","Managed customer pages cannot be moved.");
    if (page.databaseId) throw new MaxError("VALIDATION", "Database rows stay in their database. Reorder them with a view sort instead.");
    const pages = await allPages(ctx);
    if (parentId) {
      if (parentId === pageId || descendants(pages, pageId).some((p) => p._id === parentId)) {
        throw new MaxError("VALIDATION", "A page can't be moved inside itself or one of its subpages.");
      }
      const parent = await requirePage(ctx, parentId);
      if(await isCustomerPrivate(ctx.db,parent)) throw new MaxError("FORBIDDEN","Move is not available inside managed customer operations.");
      if (parent.kind === "database") throw new MaxError("VALIDATION", "Pages can't be nested inside a database.");
      const subtreeDepth = Math.max(0, ...descendants(pages, pageId).map((d) => depthOf(pages, d._id) - depthOf(pages, pageId)));
      if (depthOf(pages, parentId) + 1 + subtreeDepth > LIMITS.depth) throw new MaxError("LIMIT", `Pages can be nested up to ${LIMITS.depth} levels deep.`);
    }
    const siblings = treeChildren(pages, parentId).filter((p) => p._id !== pageId);
    const rank = rankAt(siblings, index);
    // A teamspace moved inside another page becomes an ordinary page there.
    const teamspace = parentId && page.teamspace ? { teamspace: false } : {};
    await ctx.db.patch("pages", pageId, { parentId, rank, updatedAt: ctx.now, ...teamspace });
    return { page: { ...page, parentId, rank, ...teamspace } };
  },
});

export const pagesDuplicate = defineOp({
  name: "pages.duplicate",
  kind: "mutation",
  title: "Duplicate page",
  description: "Copies a page with its content, placed right after the original. Subpages (and database rows) are copied too unless includeChildren is false.",
  input: z.object({ id, includeChildren: z.boolean().optional() }),
  async run(ctx, { id: pageId, includeChildren = true }) {
    const page = await requirePage(ctx, pageId);
    const pages = await allPages(ctx);
    const all = includeChildren ? descendants(pages, pageId) : [];
    // A copied form starts empty: its response rows stay with the original.
    const responses = await responseRowsIn(ctx.db, ctx.ownerId, all, [page]);
    const subtree = all.filter((p) => !responses.has(p._id));
    if(await isCustomerPrivate(ctx.db,page)||subtree.some(p=>p.customerPrivate)) throw new MaxError("FORBIDDEN","Managed customer pages cannot be duplicated.");
    if (pages.length + subtree.length + 1 > (await pageLimit(ctx))) throw new MaxError("LIMIT", "Duplicating this would go past your page limit.");
    const idMap = new Map<string, string>();
    const siblings = page.databaseId
      ? pages.filter((p) => p.databaseId === page.databaseId && !p.parentId && !p.archivedAt).sort(byRank)
      : treeChildren(pages, page.parentId);
    const at = siblings.findIndex((p) => p._id === pageId);
    const rank = rankBetween(page.rank, siblings[at + 1]?.rank ?? null);
    const copy = async (source: PageRow, overrides: Partial<PageRow>) => {
      const { _id, ...rest } = source;
      const newId = await ctx.db.insert("pages", {
        ...rest,
        favoriteRank: null,
        lastOpenedAt: null,
        createdAt: ctx.now,
        updatedAt: ctx.now,
        ...overrides,
      });
      idMap.set(_id, newId);
      const doc = (await ctx.db.list("documents", ctx.ownerId, { field: "pageId", value: _id }))[0];
      if (doc) {
        const { _id: _doc, ...docRest } = doc;
        await ctx.db.insert("documents", { ...docRest, pageId: newId, revision: 1, updatedAt: ctx.now });
      }
      return newId;
    };
    const newId = await copy(page, { title: page.title ? `${page.title} (copy)` : "", rank });
    // Parents before children so their new ids exist.
    const ordered = [...subtree].sort((a, b) => depthOf(pages, a._id) - depthOf(pages, b._id));
    for (const child of ordered) {
      await copy(child, {
        parentId: child.parentId ? (idMap.get(child.parentId) ?? null) : null,
        databaseId: child.databaseId ? (idMap.get(child.databaseId) ?? child.databaseId) : null,
      });
    }
    // Relations inside a duplicated database point at the copied rows.
    if (page.kind === "database") {
      for (const [oldId, nid] of idMap) {
        const source = pages.find((p) => p._id === oldId);
        if (!source?.values) continue;
        const values = Object.fromEntries(
          Object.entries(source.values).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => idMap.get(x) ?? x) : v]),
        );
        await ctx.db.patch("pages", nid, { values });
      }
    }
    await copyFormDefinitions(ctx, idMap, [page, ...subtree]);
    return { id: newId, copied: idMap.size };
  },
});

export const pagesTouch = defineOp({
  name: "pages.touch",
  kind: "mutation",
  title: "Mark page as opened",
  description: "Records that a page was opened so it appears in Recents and per-page view analytics.",
  input: z.object({ id }),
  async run(ctx, { id: pageId }) {
    const page = await requirePage(ctx, pageId, { allowArchived: true });
    if (page.archivedAt) return { ok: true };
    // Avoid reactive invalidation storms when re-visiting the same page within a minute.
    if (!ctx.viaShare && (!page.lastOpenedAt || ctx.now - page.lastOpenedAt >= 60_000)) {
      await ctx.db.patch("pages", pageId, { lastOpenedAt: ctx.now });
    }
    const current = ctx.source === "ui" && !ctx.viaShare ? await getSettingsRow(ctx) : null;
    if (ctx.source === "ui" && !ctx.viaShare && current?.lastPageId !== pageId) {
      await upsertSettings(ctx, { lastPageId: pageId });
    }
    // Bounded per-page view tracking: one row per (page, viewer, UTC day), throttled to 60s.
    if (ctx.source === "ui" && !page.isTemplate) {
      const viewerId = ctx.actor?.id ?? ctx.ownerId;
      const viewerSettings = viewerId === ctx.ownerId ? current : (await ctx.db.list("settings", viewerId))[0];
      if (viewerSettings?.showViewHistory !== false) {
        const day = new Date(ctx.now).toISOString().slice(0, 10);
        const existing = await ctx.db.list("pageViews", ctx.ownerId, { field: "pageId", value: pageId });
        const today = existing.find((v) => v.viewerId === viewerId && v.day === day);
        const viewerName = ctx.actor?.name ?? viewerSettings?.displayName ?? null;
        const viewerImage = ctx.actor?.image ?? null;
        if (!today) {
          await ctx.db.insert("pageViews", {
            ownerId: ctx.ownerId,
            pageId,
            viewerId,
            viewerName,
            viewerImage,
            day,
            count: 1,
            lastViewedAt: ctx.now,
          });
        } else if (ctx.now - today.lastViewedAt >= 60_000) {
          await ctx.db.patch("pageViews", today._id, {
            count: today.count + 1,
            lastViewedAt: ctx.now,
            viewerName: viewerName ?? today.viewerName,
            viewerImage: viewerImage ?? today.viewerImage,
          });
        }
      }
    }
    return { ok: true };
  },
});

export const pagesForget = defineOp({
  name: "pages.forgetRecent",
  kind: "mutation",
  title: "Remove from recents",
  description: "Removes a page from Recents without changing the page.",
  input: z.object({ id }),
  async run(ctx, { id: pageId }) {
    await requirePage(ctx, pageId, { allowArchived: true });
    await ctx.db.patch("pages", pageId, { lastOpenedAt: null });
    return { ok: true };
  },
});

export const pagesSetFavorite = defineOp({
  name: "pages.setFavorite",
  kind: "mutation",
  title: "Add or remove favorite",
  description: "Adds a page to Favorites (at the end) or removes it.",
  input: z.object({ id, favorite: z.boolean() }),
  async run(ctx, { id: pageId, favorite }) {
    const page = await requirePage(ctx, pageId);
    if (!favorite) {
      await ctx.db.patch("pages", pageId, { favoriteRank: null });
      return { favorite: false };
    }
    if (page.favoriteRank) return { favorite: true };
    const pages = await allPages(ctx);
    const last = pages.map((p) => p.favoriteRank).filter((r): r is string => !!r).sort().at(-1) ?? null;
    await ctx.db.patch("pages", pageId, { favoriteRank: rankBetween(last, null) });
    return { favorite: true };
  },
});

export const pagesMoveFavorite = defineOp({
  name: "pages.moveFavorite",
  kind: "mutation",
  title: "Reorder favorite",
  description: "Moves a favorite to a new position in the Favorites list.",
  input: z.object({ id, index: z.number().int().min(0) }),
  async run(ctx, { id: pageId, index }) {
    const page = await requirePage(ctx, pageId);
    if (!page.favoriteRank) throw new MaxError("VALIDATION", "Add this page to Favorites first.");
    const pages = await allPages(ctx);
    const favs = pages
      .filter((p) => p.favoriteRank && !p.archivedAt && p._id !== pageId)
      .map((p) => ({ rank: p.favoriteRank! }))
      .sort((a, b) => (a.rank < b.rank ? -1 : 1));
    const favoriteRank = rankAt(favs, index);
    await ctx.db.patch("pages", pageId, { favoriteRank });
    return { favoriteRank };
  },
});

export const pagesArchive = defineOp({
  name: "pages.archive",
  kind: "mutation",
  title: "Move page to trash",
  description:
    "Moves a page, its subpages and (for databases) its rows to the trash. Reversible with pages.restore until the trash is emptied.",
  input: z.object({ id }),
  async run(ctx, { id: pageId }) {
    const page = await requirePage(ctx, pageId);
    const pages = await allPages(ctx);
    const subtree = descendants(pages, pageId).filter((p) => !p.archivedAt);
    for (const p of [page, ...subtree]) {
      await ctx.db.patch("pages", p._id, { archivedAt: ctx.now, archivedRootId: pageId });
    }
    return { archived: subtree.length + 1, id: pageId, title: page.title };
  },
});

export const pagesRestore = defineOp({
  name: "pages.restore",
  kind: "mutation",
  title: "Restore page from trash",
  description:
    "Restores a trashed page and everything trashed with it. If its original parent is gone or still in the trash, it returns to the top level.",
  input: z.object({ id }),
  async run(ctx, { id: pageId }) {
    const page = await requirePage(ctx, pageId, { allowArchived: true });
    if (!page.archivedAt) return { restored: 0, parentId: page.parentId };
    const pages = await allPages(ctx);
    const byId = new Map(pages.map((p) => [p._id, p]));
    const rootId = page.archivedRootId ?? pageId;
    // Restoring a page that was trashed together with its parent restores just that branch.
    const branchRoot = rootId === pageId ? page : page;
    const members = [branchRoot, ...descendants(pages, branchRoot._id)].filter((p) => p.archivedAt && p.archivedRootId === rootId);
    let parentId = branchRoot.parentId;
    const databaseId = branchRoot.databaseId;
    const parent = parentId ? byId.get(parentId) : undefined;
    if (parentId && (!parent || parent.archivedAt)) parentId = null;
    if (databaseId) {
      const db = byId.get(databaseId);
      if (!db || db.archivedAt) {
        throw new MaxError("VALIDATION", "This row's database is in the trash. Restore the database first.", { databaseId });
      }
    }
    const siblings = databaseId ? [] : treeChildren(pages, parentId);
    const rank = parentId !== branchRoot.parentId ? rankAt(siblings, undefined) : branchRoot.rank;
    for (const p of members) {
      const patch: Partial<PageRow> = { archivedAt: null, archivedRootId: null };
      if (p._id === branchRoot._id) Object.assign(patch, { parentId, rank, databaseId });
      await ctx.db.patch("pages", p._id, patch);
    }
    return { restored: members.length, parentId };
  },
});

export const trashList = defineOp({
  name: "trash.list",
  kind: "query",
  title: "List trash",
  description: "Pages in the trash (only the pages you trashed directly; their subpages come back with them).",
  input: z.object({ query: z.string().max(200).optional() }),
  async run(ctx, { query }) {
    const pages = await allPages(ctx);
    const q = query?.trim().toLowerCase();
    const roots = pages
      .filter((p) => p.archivedAt && (p.archivedRootId === p._id || !p.archivedRootId))
      .filter((p) => !q || (p.title || "untitled").toLowerCase().includes(q))
      .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
    const byId = new Map(pages.map((p) => [p._id, p]));
    return {
      pages: roots.map((p) => ({
        ...summary(p),
        archivedAt: p.archivedAt,
        contains: pages.filter((x) => x.archivedRootId === p._id && x._id !== p._id).length,
        parentTitle: p.parentId ? (byId.get(p.parentId)?.title ?? null) : p.databaseId ? (byId.get(p.databaseId)?.title ?? null) : null,
      })),
    };
  },
});

async function removePageCompletely(ctx: OpContext, page: PageRow) {
  const docs = await ctx.db.list("documents", ctx.ownerId, { field: "pageId", value: page._id });
  for (const d of docs) await ctx.db.delete("documents", d._id);
  for (const r of await ctx.db.list("pageReferences", ctx.ownerId, { field: "sourcePageId", value: page._id })) await ctx.db.delete("pageReferences", r._id);
  for (const r of await ctx.db.list("pageReferences", ctx.ownerId, { field: "targetPageId", value: page._id })) await ctx.db.delete("pageReferences", r._id);
  for (const v of await ctx.db.list("pageViews", ctx.ownerId, { field: "pageId", value: page._id })) await ctx.db.delete("pageViews", v._id);
  for (const v of await ctx.db.list("versions", ctx.ownerId, { field: "pageId", value: page._id })) await ctx.db.delete("versions", v._id);
  for (const c of await ctx.db.list("comments", ctx.ownerId, { field: "pageId", value: page._id })) await ctx.db.delete("comments", c._id);
  for (const i of await ctx.db.list("pageInvitations",ctx.ownerId,{field:"pageId",value:page._id})) await ctx.db.delete("pageInvitations",i._id);
  for (const s of await ctx.db.list("shares", ctx.ownerId, { field: "pageId", value: page._id })) await ctx.db.delete("shares", s._id);
  for (const l of await ctx.db.list("shareLinks", ctx.ownerId, { field: "pageId", value: page._id })) await ctx.db.delete("shareLinks", l._id);
  for (const p of await ctx.db.list("presence", ctx.ownerId, { field: "pageId", value: page._id })) await ctx.db.delete("presence", p._id);
  for (const site of await ctx.db.list("sites", ctx.ownerId, { field: "pageId", value: page._id })) await ctx.db.delete("sites", site._id);
  if (page.form) await removeFormData(ctx, page._id);
  const room = await findRoom(ctx.db, ctx.ownerId, page._id);
  if (room) {
    await clearRoom(ctx.db, room);
    await ctx.db.delete("collabRooms", room._id);
  }
  const assets = await ctx.db.list("assets", ctx.ownerId, { field: "pageId", value: page._id });
  for (const a of assets) {
    await deleteAssetReference(ctx.unrestrictedDb ?? ctx.db, ctx.storage, a);
  }
  await ctx.db.delete("pages", page._id);
}

export const pagesDeletePermanently = defineOp({
  name: "pages.deletePermanently",
  kind: "mutation",
  title: "Delete page permanently",
  destructive: true,
  description: "Permanently deletes a page that is already in the trash, with everything trashed with it and its uploaded files. This cannot be undone.",
  input: z.object({ id, confirm }),
  async run(ctx, { id: pageId }) {
    const page = await requirePage(ctx, pageId, { allowArchived: true });
    if (!page.archivedAt) throw new MaxError("VALIDATION", "Move the page to the trash first; only trashed pages can be deleted permanently.");
    const pages = await allPages(ctx);
    const members = [page, ...descendants(pages, pageId)];
    for (const p of members) await removePageCompletely(ctx, p);
    return { deleted: members.length };
  },
});

export const trashEmpty = defineOp({
  name: "trash.empty",
  kind: "mutation",
  title: "Empty trash",
  destructive: true,
  description: "Permanently deletes every page in the trash and its uploaded files. This cannot be undone.",
  input: z.object({ confirm }),
  async run(ctx) {
    const pages = await allPages(ctx);
    const trashed = pages.filter((p) => p.archivedAt);
    for (const p of trashed) await removePageCompletely(ctx, p);
    return { deleted: trashed.length };
  },
});

export { removePageCompletely };
