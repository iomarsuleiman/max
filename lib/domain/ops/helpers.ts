import { MaxError, notFound } from "../errors";
import { accountOf, workspaceOf, WORKSPACE_FIELDS } from "../workspaces";
import { isOrgNamespace } from "../organizations";
import { compareRank, rankBetween } from "../rank";
import type { PageRow, SettingsRow, SidebarSectionId } from "../types";
import type { OpContext } from "./define";

export const LIMITS = {
  pagesPerAccount: 20_000,
  titleLength: 500,
  depth: 40,
  propertiesPerDatabase: 60,
  viewsPerDatabase: 30,
  optionsPerProperty: 200,
  searchResults: 50,
  queryPage: 200,
  batchOperations: 50,
  uploadBytes: 50 * 1024 * 1024,
  tokens: 20,
};

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"];
/** Files Max stores: images, PDFs, office documents, text, archives, audio and video. */
export const UPLOAD_TYPES = [
  ...IMAGE_TYPES,
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "application/zip",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/ogg",
  "audio/webm",
  "video/mp4",
  "video/webm",
  "video/quicktime",
];

export async function allPages(ctx: OpContext): Promise<PageRow[]> {
  return ctx.db.list("pages", ctx.ownerId);
}

/** Returns an owned page. Another account's id gets the same answer as a missing one. */
export async function requirePage(ctx: OpContext, pageId: string, opts: { allowArchived?: boolean } = {}): Promise<PageRow> {
  const page = await ctx.db.get("pages", pageId);
  if (!page || page.ownerId !== ctx.ownerId) throw notFound();
  if (page.archivedAt && !opts.allowArchived) {
    throw new MaxError("READ_ONLY", "This page is in the trash. Restore it before editing.", { pageId });
  }
  return page;
}

export async function requireDatabase(ctx: OpContext, databaseId: string): Promise<PageRow> {
  const page = await requirePage(ctx, databaseId);
  if (page.kind !== "database") throw new MaxError("VALIDATION", "That page isn't a database.", { databaseId });
  return page;
}

export function assertWritable(page: PageRow) {
  if (page.locked) throw new MaxError("READ_ONLY", "This page is locked. Unlock it from the page menu to edit.", { pageId: page._id });
}

export const byRank = (a: { rank: string }, b: { rank: string }) => compareRank(a.rank, b.rank);

/** Live (not archived) tree children of a parent, sorted. Database records are never tree children. */
export function treeChildren(pages: PageRow[], parentId: string | null): PageRow[] {
  return pages.filter((p) => p.parentId === parentId && !p.databaseId && !p.archivedAt && !p.isTemplate).sort(byRank);
}

/** Ids of templates and everything inside them (subpages, database rows). They stay out of the tree, search and recents. */
export function templateMembers(pages: PageRow[]): Set<string> {
  const byId = new Map(pages.map((p) => [p._id, p]));
  const out = new Set<string>();
  for (const p of pages) {
    let cur: PageRow | undefined = p;
    let guard = 0;
    while (cur && guard++ < 60) {
      if (cur.isTemplate) {
        out.add(p._id);
        break;
      }
      const up: string | null = cur.parentId ?? cur.databaseId;
      cur = up ? byId.get(up) : undefined;
    }
  }
  return out;
}

export function descendants(pages: PageRow[], rootId: string): PageRow[] {
  const byParent = new Map<string, PageRow[]>();
  for (const p of pages) {
    const parentKey = p.parentId ?? p.databaseId;
    if (!parentKey) continue;
    if (!byParent.has(parentKey)) byParent.set(parentKey, []);
    byParent.get(parentKey)!.push(p);
  }
  const out: PageRow[] = [];
  const stack = [rootId];
  const seen = new Set<string>([rootId]);
  while (stack.length) {
    const next = stack.pop()!;
    for (const child of byParent.get(next) ?? []) {
      if (seen.has(child._id)) continue;
      seen.add(child._id);
      out.push(child);
      stack.push(child._id);
    }
  }
  return out;
}

/** Rank for inserting at `index` among `siblings` (already sorted, excluding the moved page). */
export function rankAt(siblings: { rank: string }[], index: number | undefined): string {
  const i = index === undefined ? siblings.length : Math.max(0, Math.min(siblings.length, index));
  return rankBetween(siblings[i - 1]?.rank ?? null, siblings[i]?.rank ?? null);
}

export function breadcrumbs(pages: PageRow[] | ReadonlyMap<string, PageRow>, page: PageRow): { _id: string; title: string; icon: string | null; kind: string }[] {
  const byId = Array.isArray(pages) ? new Map(pages.map((p) => [p._id, p])) : pages;
  const trail: PageRow[] = [];
  let cursor: PageRow | undefined = page;
  let guard = 0;
  while (cursor && guard++ < LIMITS.depth + 2) {
    trail.unshift(cursor);
    const parentKey: string | null = cursor.parentId ?? cursor.databaseId;
    cursor = parentKey ? byId.get(parentKey) : undefined;
  }
  return trail.map((p) => ({ _id: p._id, title: p.title, icon: p.icon, kind: p.kind }));
}

export function depthOf(pages: PageRow[], pageId: string | null): number {
  const byId = new Map(pages.map((p) => [p._id, p]));
  let depth = 0;
  let cursor = pageId ? byId.get(pageId) : undefined;
  while (cursor && depth < 1000) {
    depth++;
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return depth;
}

export function summary(p: PageRow) {
  return {
    _id: p._id,
    kind: p.kind,
    parentId: p.parentId,
    databaseId: p.databaseId,
    title: p.title,
    icon: p.icon,
    cover: p.cover,
    coverPosition: p.coverPosition ?? 50,
    rank: p.rank,
    favoriteRank: p.favoriteRank,
    lastOpenedAt: p.lastOpenedAt,
    updatedAt: p.updatedAt,
    createdAt: p.createdAt,
    ...(p.teamspace ? { teamspace: true } : {}),
    ...(p.form ? { form: true } : {}),
  };
}
export type PageSummary = ReturnType<typeof summary>;

/**
 * What the app's always-mounted navigation needs, and nothing that changes while you read or type.
 * A timestamp in here would resend the whole sidebar on every page open and every autosave.
 */
export interface NavPage {
  _id: string;
  kind: PageRow["kind"];
  parentId: string | null;
  title: string;
  icon: string | null;
  rank: string;
  favoriteRank?: string | null;
  teamspace?: boolean;
  form?: boolean;
}

export function navSummary(p: PageRow): NavPage {
  return {
    _id: p._id,
    kind: p.kind,
    parentId: p.parentId,
    title: p.title,
    icon: p.icon,
    rank: p.rank,
    ...(p.favoriteRank ? { favoriteRank: p.favoriteRank } : {}),
    ...(p.teamspace ? { teamspace: true } : {}),
    ...(p.form ? { form: true } : {}),
  };
}

/** The app gets the lean shape; assistants and connected apps keep the full summary they're documented to receive. */
export const listing = (ctx: OpContext): ((p: PageRow) => NavPage) => (ctx.source === "ui" ? navSummary : summary);

/** Sidebar sections, like Notion: databases live in the page tree, not in a section of their own. */
export const DEFAULT_SIDEBAR: SidebarSectionId[] = ["favorites", "recents", "teamspaces", "shared", "pages"];

/**
 * Drops retired sections (an older "databases" section) and adds any that are missing, in their
 * default place: Teamspaces and Shared go just above your pages, where they used to be.
 */
export function normalizeSidebar(sections: SidebarSectionId[] | undefined): SidebarSectionId[] {
  const kept = (sections ?? []).filter((s, i, all) => DEFAULT_SIDEBAR.includes(s) && all.indexOf(s) === i);
  for (const missing of DEFAULT_SIDEBAR.filter((s) => !kept.includes(s))) {
    const before = missing === "teamspaces" || missing === "shared" ? kept.indexOf("pages") : -1;
    if (before >= 0) kept.splice(missing === "shared" && kept.includes("teamspaces") ? kept.indexOf("teamspaces") + 1 : before, 0, missing);
    else kept.push(missing);
  }
  return kept;
}

export function defaultSettings(ownerId: string, now: number): Omit<SettingsRow, "_id"> {
  return {
    ownerId,
    joinedAt: now,
    theme: "system",
    font: "default",
    defaultFullWidth: false,
    density: "comfortable",
    textDirection: "auto",
    spellcheck: true,
    showRecents: true,
    reduceMotion: "system",
    sidebarWidth: 248,
    sidebarSections: [...DEFAULT_SIDEBAR],
    collapsedSections: [],
    expandedPageIds: [],
    lastPageId: null,
    displayName: null,
    onboarded: false,
    updatedAt: now,
  };
}

/**
 * Your settings. In an extra workspace, the account's settings come with that workspace's own
 * sidebar and space settings on top (see lib/domain/workspaces.ts).
 */
export async function getSettingsRow(ctx: OpContext): Promise<SettingsRow | null> {
  const { account, ws, org } = settingsScope(ctx);
  const row = (await ctx.db.list("settings", account))[0] ?? null;
  if ((!ws && !org) || !row) return row;
  const defaults = defaultSettings(ctx.ownerId, ctx.now) as Partial<SettingsRow>;
  const base = Object.fromEntries(WORKSPACE_FIELDS.map((f) => [f, defaults[f] ?? null]));
  const prefs = org ? (row.orgPrefs?.[org] ?? {}) : (row.workspaces?.find((w) => w.id === ws)?.prefs ?? {});
  return { ...row, ...base, ...prefs };
}

/** Whose settings row a call reads, and which workspace's or organization's own prefs sit on top. */
function settingsScope(ctx: OpContext): { account: string; ws: string | null; org: string | null } {
  if (isOrgNamespace(ctx.ownerId)) {
    if (!ctx.actor?.id) throw new MaxError("FORBIDDEN", "Sign in to use this organization.");
    return { account: ctx.actor.id, ws: null, org: ctx.ownerId };
  }
  return { account: accountOf(ctx.ownerId), ws: workspaceOf(ctx.ownerId), org: null };
}

export async function upsertSettings(ctx: OpContext, input: Partial<Omit<SettingsRow, "_id" | "ownerId">>): Promise<SettingsRow> {
  const { account, ws, org } = settingsScope(ctx);
  // A row's identity never changes through a patch (defaults carry an ownerId of their own).
  const { ownerId: _o, _id: _i, ...rest } = input as Partial<SettingsRow>;
  let patch: Partial<Omit<SettingsRow, "_id" | "ownerId">> = rest;
  let existing = (await ctx.db.list("settings", account))[0] ?? null;
  if (!existing) {
    const row = { ...defaultSettings(account, ctx.now), ...(ws || org ? {} : patch) };
    const _id = await ctx.db.insert("settings", row);
    existing = { _id, ...row } as SettingsRow;
    if (!ws && !org) return existing;
  }
  if (ws || org) {
    // Workspace fields go to this workspace (or organization); the rest to the account.
    const own = Object.fromEntries(Object.entries(patch).filter(([k]) => (WORKSPACE_FIELDS as readonly string[]).includes(k)));
    const shared = Object.fromEntries(Object.entries(patch).filter(([k]) => !(WORKSPACE_FIELDS as readonly string[]).includes(k)));
    if (org) {
      const orgPrefs = { ...(existing.orgPrefs ?? {}), [org]: { ...(existing.orgPrefs?.[org] ?? {}), ...own } };
      await ctx.db.patch("settings", existing._id, { ...shared, orgPrefs, joinedAt: existing.joinedAt, updatedAt: ctx.now });
    } else {
      const workspaces = (existing.workspaces ?? []).map((w) => (w.id === ws ? { ...w, prefs: { ...w.prefs, ...own } } : w));
      await ctx.db.patch("settings", existing._id, { ...shared, workspaces, joinedAt: existing.joinedAt, updatedAt: ctx.now });
    }
    return (await getSettingsRow(ctx))!;
  }
  patch = { ...patch, joinedAt: existing.joinedAt };
  await ctx.db.patch("settings", existing._id, { ...patch, updatedAt: ctx.now });
  return { ...existing, ...patch, updatedAt: ctx.now };
}

export function cleanTitle(value: string | undefined): string {
  return (value ?? "").replace(/[\r\n\t]+/g, " ").slice(0, LIMITS.titleLength);
}

export function newPageRow(ctx: OpContext, fields: Partial<PageRow> & { rank: string }): Omit<PageRow, "_id"> {
  return {
    ownerId: ctx.ownerId,
    kind: "page",
    parentId: null,
    databaseId: null,
    title: "",
    icon: null,
    cover: null,
    coverPosition: 50,
    favoriteRank: null,
    archivedAt: null,
    archivedRootId: null,
    lastOpenedAt: null,
    fullWidth: false,
    smallText: false,
    locked: false,
    isTemplate: false,
    createdAt: ctx.now,
    updatedAt: ctx.now,
    createdBy: actorOf(ctx),
    updatedBy: actorOf(ctx),
    ...fields,
  };
}

/** The person acting: whoever is signed in (a member, a share guest), else the workspace's account. */
export function actorOf(ctx: OpContext): string | null {
  if (ctx.actor?.id && ctx.actor.id !== "anon") return ctx.actor.id;
  return isOrgNamespace(ctx.ownerId) ? null : accountOf(ctx.ownerId);
}

export async function randomToken(bytes = 24): Promise<string> {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  return Array.from(buf, (b) => alphabet[b % alphabet.length]).join("");
}

export async function sha256(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** How many pages this namespace may hold: an organization's own limit (set by Max's admins), or the default. */
export async function pageLimit(ctx: OpContext): Promise<number> {
  if (!ctx.ownerId.startsWith("org_")) return LIMITS.pagesPerAccount;
  const org = (await ctx.db.list("orgs", ctx.ownerId))[0];
  return org?.maxPages ?? LIMITS.pagesPerAccount;
}

/** Refuses an upload that would take an organization past its storage limit. */
export async function checkStorage(ctx: OpContext, adding: number) {
  if (!ctx.ownerId.startsWith("org_")) return;
  const org = (await ctx.db.list("orgs", ctx.ownerId))[0];
  if (!org?.maxStorageBytes) return;
  const used = (await ctx.db.list("assets", ctx.ownerId)).filter((a) => !a.borrowed).reduce((n, a) => n + a.size, 0);
  if (used + adding > org.maxStorageBytes) throw new MaxError("LIMIT", `This organization has used its ${Math.round(org.maxStorageBytes / 1_048_576).toLocaleString("en")} MB of storage. Ask an admin to make room.`);
}
