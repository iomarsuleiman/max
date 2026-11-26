import { MaxError, notFound } from "./errors";
import { accountOf } from "./workspaces";
import type { Db, Storage } from "./db";
import { execute } from "./ops";
import type { PageRow, SiteRow } from "./types";
import { USERNAME, usernameOf } from "./usernames";
import { pageIdFromParam, pageSlug, personalSitePagePath } from "../pageUrl";
import { MAX_SITE_PAGES, PERSONAL_SITE_KEY, personalSite, personalSiteRoots, personalSiteSlug } from "./personalSites";
import { byRank, summary } from "./ops/helpers";
import { isOrgNamespace } from "./organizations";
import { isCustomerPrivate } from "./customerPrivacy";

/**
 * Reading a published website (lib/domain/ops/sites.ts publishes one). Visitors need no account:
 * everything is read through the site's address, and only pages inside the published page are
 * reachable. Comments, history and the rest of the workspace never are.
 */

const SITE_OPS = new Set(["pages.get", "pages.children", "documents.get", "databases.get", "databases.query", "assets.getUrl"]);
export async function siteBySlug(db: Db, slug: string): Promise<SiteRow> {
  if (!slug || slug.length > 60) throw notFound("site");
  const address = slug.toLowerCase();
  const handle = address.startsWith(PERSONAL_SITE_KEY) ? address.slice(1) : null;
  const owner = handle && USERNAME.test(handle) ? (await db.findBy("usernames", "username", handle))[0] : null;
  const site = handle === null ? (await db.findBy("sites", "slug", address))[0] : owner ? await personalSite(db, owner.ownerId) : null;
  if (!site) throw notFound("site");
  // Sites of banned accounts go offline.
  if ((await db.list("moderation", accountOf(site.ownerId))).some((m) => m.status === "banned")) throw notFound("site");
  return handle === null ? site : { ...site, slug: address };
}

/** Traverse only live branches rooted at published entries. */
async function sitePages(db: Db, site: SiteRow) {
  const standalone = site.personal ? null : await db.get("pages", site.pageId);
  const roots = site.personal
    ? await personalSiteRoots(db, site.ownerId, site.personal.rootIds)
    : standalone && standalone.ownerId === site.ownerId && !standalone.archivedAt && !standalone.isTemplate && !await isCustomerPrivate(db,standalone) ? [standalone] : [];
  const root = roots.find((p) => p._id === site.personal?.homeId) ?? roots[0];
  if (!root) throw notFound("site");
  const excluded = new Set(site.personal?.excludedIds);
  if (site.personal) {
    const owners = [...new Set(roots.map((p) => p.ownerId))];
    const separateSites = await Promise.all(owners.map((owner) => db.list("sites", owner)));
    for (const sites of separateSites) for (const separate of sites) if (!separate.personal) excluded.add(separate.pageId);
  }
  const entries = new Set(roots.map((p) => p._id));
  const inside = new Map([root, ...roots].map((p) => [p._id, p]));
  const frontier = [...inside.values()];
  while (frontier.length && inside.size < MAX_SITE_PAGES) {
    const batch = frontier.splice(0, 32);
    const children = await Promise.all(batch.map(async (page) => {
      const [pages, records] = await Promise.all([
        db.list("pages", page.ownerId, { field: "parentId", value: page._id }),
        page.kind === "database" ? db.list("pages", page.ownerId, { field: "databaseId", value: page._id }) : [],
      ]);
      return [...pages, ...records].filter((child) => (child.parentId ?? child.databaseId) === page._id);
    }));
    for (const p of children.flat()) {
      if (inside.size >= MAX_SITE_PAGES) break;
      if (!p.archivedAt && !p.isTemplate && !p.customerPrivate && !excluded.has(p._id) && !inside.has(p._id)) {
        inside.set(p._id, p);
        frontier.push(p);
      }
    }
  }
  return { root, inside, entries };
}

function siteTrail(inside: ReadonlyMap<string, PageRow>, entries: ReadonlySet<string>, page: PageRow) {
  const chain: PageRow[] = [];
  let cursor: PageRow | undefined = page;
  for (let depth = 0; cursor && depth < 50; depth++) {
    chain.unshift(cursor);
    if (entries.has(cursor._id)) break;
    const parentId: string | null = cursor.parentId ?? cursor.databaseId;
    cursor = parentId ? inside.get(parentId) : undefined;
  }
  return chain;
}

/** A page a visitor can read on a published site: inside the site, not trashed. */
export async function sitePage(db: Db, slug: string, pageId: string) {
  const site = await siteBySlug(db, slug);
  const { inside } = await sitePages(db, site);
  const page = inside.get(pageId);
  if (!page) throw notFound();
  return { ownerId: page.ownerId, page, inside };
}

const publicSite = (s: SiteRow, rootId: string) => ({
  slug: s.slug,
  name: s.name,
  icon: s.icon,
  description: s.description,
  search: s.search,
  indexable: s.indexable !== false,
  root: !!s.root,
  rootId,
});

/** Single canonical URL path for a published site or one of its pages. */
export function canonicalSitePath(
  site: { slug: string; root?: boolean; personal?: unknown },
  handle: string | null,
  page?: { _id: string; title: string; isRoot?: boolean } | null,
): string {
  const base = site.personal ? `/${handle}` : site.root ? `/${site.slug}` : handle ? `/${handle}/${site.slug}` : `/site/${site.slug}`;
  if (!page || page.isRoot) return base;
  if (site.personal) return personalSitePagePath(base, page._id, page.title);
  return `${base}/${encodeURI(pageSlug(page.title))}-${page._id}`;
}

function cleanExcerpt(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export interface SiteSeoInfo {
  site: {
    slug: string;
    name: string;
    icon: string | null;
    description: string;
    search: boolean;
    root: boolean;
    indexable: boolean;
    rootId: string;
    createdAt: number;
    updatedAt: number;
  };
  page: {
    _id: string;
    title: string;
    icon: string | null;
    isRoot: boolean;
    createdAt: number;
    updatedAt: number;
  };
  excerpt: string;
  handle: string | null;
  canonicalPath: string;
  breadcrumbs: { _id: string; title: string; path: string }[];
}

/** Public SEO metadata lookup for a published site and optional subpage (never exposes private pages). */
export async function siteSeo(db: Db, slug: string, pageParam?: string | null): Promise<SiteSeoInfo | null> {
  let site: SiteRow;
  let tree: Awaited<ReturnType<typeof sitePages>>;
  try {
    site = await siteBySlug(db, slug);
    tree = await sitePages(db, site);
  } catch {
    return null;
  }
  const { root, inside, entries } = tree;
  const pageId = pageParam ? pageIdFromParam(pageParam) : root._id;
  const page = inside.get(pageId);
  if (!page) return null;

  const handle = site.root ? null : await usernameOf(db, site.ownerId);
  const docs = await db.list("documents", page.ownerId, { field: "pageId", value: page._id });
  const excerpt = cleanExcerpt(docs[0]?.text ?? "");
  const isRoot = page._id === root._id;

  const breadcrumbs = siteTrail(inside, entries, page).map((p) => ({
    _id: p._id,
    title: p._id === root._id ? site.name : p.title || "Untitled",
    path: canonicalSitePath(site, handle, { _id: p._id, title: p.title, isRoot: p._id === root._id }),
  }));

  return {
    site: {
      slug: site.slug,
      name: site.name,
      icon: site.icon,
      description: site.description,
      search: site.search,
      root: !!site.root,
      indexable: site.indexable !== false,
      rootId: root._id,
      createdAt: site.createdAt,
      updatedAt: site.updatedAt,
    },
    page: {
      _id: page._id,
      title: page.title || (isRoot ? site.name : "Untitled"),
      icon: page.icon,
      isRoot,
      createdAt: page.createdAt,
      updatedAt: page.updatedAt,
    },
    excerpt,
    handle,
    canonicalPath: canonicalSitePath(site, handle, { _id: page._id, title: page.title, isRoot }),
    breadcrumbs,
  };
}

export interface SitemapSiteEntry {
  canonicalPath: string;
  updatedAt: number;
  isRoot: boolean;
}

/** Lists canonical paths of every indexable, non-banned published site and its pages for sitemap.xml. */
export async function listIndexableSites(db: Db, maxSites = 200, maxPagesPerSite = 200): Promise<SitemapSiteEntry[]> {
  const sites = await db.listAll("sites", maxSites);
  const entries: SitemapSiteEntry[] = [];
  for (const site of sites) {
    if (site.indexable === false) continue;
    const banned = (await db.list("moderation", accountOf(site.ownerId))).some((m) => m.status === "banned");
    if (banned) continue;
    let tree: Awaited<ReturnType<typeof sitePages>>;
    try {
      tree = await sitePages(db, site);
    } catch {
      continue;
    }
    const handle = site.root ? null : await usernameOf(db, site.ownerId);
    if (site.personal && !handle) continue;
    let added = 0;
    for (const page of tree.inside.values()) {
      if (page.databaseId) continue;
      if (added++ >= maxPagesPerSite) break;
      const isRoot = page._id === tree.root._id;
      entries.push({
        canonicalPath: canonicalSitePath(site, handle, { _id: page._id, title: page.title, isRoot }),
        updatedAt: Math.max(page.updatedAt, isRoot ? site.updatedAt : 0),
        isRoot,
      });
    }
  }
  return entries;
}

/** The site's details and its navigation: every page (and database) inside it, without database rows. */
export async function siteNav(db: Db, slug: string) {
  const site = await siteBySlug(db, slug);
  const { root, inside, entries } = await sitePages(db, site);
  const nav = [...inside.values()]
    .filter((p) => !p.databaseId)
    .map((p) => ({ _id: p._id, title: p.title, icon: p.icon, kind: p.kind, parentId: entries.has(p._id) ? null : p.parentId, rank: p.rank }))
    .sort((a, b) => Number(b._id === root._id) - Number(a._id === root._id) || byRank(a, b));
  return { site: publicSite(site, root._id), nav };
}

/** Runs one read-only operation for a visitor, on a page inside the site. */
export async function siteRead(db: Db, storage: Storage | null, slug: string, op: string, rawArgs: unknown, now: number) {
  if (!SITE_OPS.has(op)) throw new MaxError("FORBIDDEN", "That isn't available on a website.");
  const site = await siteBySlug(db, slug);
  const { inside, entries } = await sitePages(db, site);
  const args = (rawArgs && typeof rawArgs === "object" ? rawArgs : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : "");
  let target = "";
  let cleanArgs: Record<string, unknown>;
  if (op === "pages.get") {
    target = str(args.id);
    cleanArgs = { id: target };
  } else if (op === "pages.children") {
    target = str(args.parentId);
    cleanArgs = { parentId: target };
  } else if (op === "documents.get") {
    target = str(args.pageId);
    cleanArgs = { pageId: target, format: args.format };
  } else if (op === "databases.get") {
    target = str(args.databaseId);
    cleanArgs = { databaseId: target };
  } else if (op === "databases.query") {
    target = str(args.databaseId);
    cleanArgs = {
      databaseId: target,
      ...(typeof args.viewId === "string" ? { viewId: args.viewId } : {}),
      ...(typeof args.search === "string" ? { search: args.search } : {}),
      ...(Array.isArray(args.filters) ? { filters: args.filters } : {}),
      ...(Array.isArray(args.sorts) ? { sorts: args.sorts } : {}),
      ...(typeof args.cursor === "number" ? { cursor: args.cursor } : {}),
      ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
    };
  } else if (op === "assets.getUrl") {
    const assetId = str(args.id);
    const asset = assetId ? await db.get("assets", assetId) : null;
    target = asset?.pageId && inside.get(asset.pageId)?.ownerId === asset.ownerId ? asset.pageId : "";
    cleanArgs = { id: assetId };
  } else {
    throw new MaxError("FORBIDDEN", "That isn't available on a website.");
  }
  const page = inside.get(target);
  if (!page) throw notFound();
  const context = { db, storage, ownerId: page.ownerId, now, source: "ui" as const, publishedPages: inside };
  if (isOrgNamespace(page.ownerId)) return execute(op, cleanArgs, context, "query");
  const children = () => [...inside.values()].filter((p) => p.parentId === page._id && !p.databaseId && !entries.has(p._id)).sort(byRank).map(summary);
  if (op === "pages.children") return { pages: children() };
  if (op === "pages.get") {
    const database = page.databaseId ? inside.get(page.databaseId) : null;
    return {
      page: entries.has(page._id) ? { ...page, parentId: null, databaseId: null } : page,
      breadcrumbs: siteTrail(inside, entries, page).map(summary), children: children(),
      database: database ? summary(database) : null, inTrash: false, trashedWith: null, isShared: false,
    };
  }
  return execute(op, cleanArgs, context, "query");
}

/** Finds pages in the site by title or text, with a short excerpt around the first match. */
export async function siteSearch(db: Db, slug: string, query: string) {
  const site = await siteBySlug(db, slug);
  if (!site.search) throw new MaxError("FORBIDDEN", "Search is off for this site.");
  const q = query.trim().toLowerCase().slice(0, 100);
  if (q.length < 2) return { results: [] };
  const { inside } = await sitePages(db, site);
  const results: { _id: string; title: string; icon: string | null; excerpt: string }[] = [];
  const pages = [...inside.values()];
  for (let start = 0; start < pages.length && results.length < 20; start += 32) {
    const batch = pages.slice(start, start + 32);
    const docs = await Promise.all(batch.map((p) => db.list("documents", p.ownerId, { field: "pageId", value: p._id })));
    for (const [i, p] of batch.entries()) {
      const text = docs[i][0]?.text ?? "";
      const inTitle = p.title.toLowerCase().includes(q);
      const at = text.toLowerCase().indexOf(q);
      if (!inTitle && at < 0) continue;
      const excerpt = at >= 0 ? `${at > 40 ? "…" : ""}${text.slice(Math.max(0, at - 40), at + q.length + 80).trim()}${at + q.length + 80 < text.length ? "…" : ""}` : text.slice(0, 120);
      results.push({ _id: p._id, title: p.title, icon: p.icon, excerpt });
      if (results.length >= 20) break;
    }
  }
  results.sort((a, b) => Number(b.title.toLowerCase().includes(q)) - Number(a.title.toLowerCase().includes(q)));
  return { results };
}
