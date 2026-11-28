/**
 * Page sharing, like Notion: a page can be shared with people (by account) at one of four levels,
 * and the share covers the page and everything inside it. "Anyone with the link" gives signed-in
 * people holding the link a level too.
 *
 * Someone a page is shared with reaches it through `executeShared`, which:
 *  1. resolves their level on the page from shares and links (the highest one wins),
 *  2. checks the operation is allowed at that level and that every page it touches is inside the share,
 *  3. runs the ordinary operation as the page's owner, recording who acted.
 * So the editor, comments, history and databases behave the same for everyone, with one code path.
 */
import { MaxError, notFound } from "./errors";
import { copyFormDefinitions, responseRowsIn } from "./ops/formStore";
import { accountOf } from "./workspaces";
import { getOrg, isOrgNamespace, orgAccess, organizationsEnabled } from "./organizations";
import { memberLevel } from "./orgPageAccess";
import type { Db, Storage } from "./db";
import { execute } from "./ops";
import type { PageRow, ShareLevel, Source } from "./types";
import { LIMITS, descendants, pageLimit } from "./ops/helpers";
import { insertDocument } from "./ops/pages";
import { parseContent } from "./blocks";
import { compareRank, rankBetween } from "./rank";
import { keyBelongsTo, R2_PREFIX } from "./r2";
import { sitePage } from "./sites";
import { isCustomerPrivate } from "./customerPrivacy";

export const LEVELS: ShareLevel[] = ["view", "comment", "edit", "full_access"];
const rank = (level: ShareLevel | "owner" | null) => (level === "owner" ? 99 : level ? LEVELS.indexOf(level) : -1);
export const atLeast = (level: ShareLevel | "owner" | null, min: ShareLevel) => rank(level) >= rank(min);
const best = (a: ShareLevel | null, b: ShareLevel | null): ShareLevel | null => (rank(a) >= rank(b) ? a : b);

export const LEVEL_LABEL: Record<ShareLevel, string> = { full_access: "Full access", edit: "Can edit", comment: "Can comment", view: "Can view" };

export interface Actor {
  id: string;
  name: string;
  image: string | null;
}

export interface Access {
  level: ShareLevel | "owner" | null;
  ownerId: string;
  page: PageRow;
  /** The highest page in the chain that grants access (where the breadcrumb starts). */
  rootId: string | null;
  /** Set when the caller reaches the page as a member of the organization that owns it. */
  orgId?: string;
}

/** Who to name as a page's owner: the person, or the organization. */
async function ownerName(db: Db, ownerId: string): Promise<string | null> {
  if (isOrgNamespace(ownerId)) return (await getOrg(db, ownerId))?.name ?? null;
  return (await db.list("settings", accountOf(ownerId)))[0]?.displayName ?? null;
}

/** The page and its ancestors, nearest first (pages, database rows and databases alike). */
async function chain(db: Db, page: PageRow): Promise<PageRow[]> {
  const out = [page];
  let cur: PageRow | null = page;
  for (let guard = 0; cur && guard < 60; guard++) {
    const up: string | null = cur.parentId ?? cur.databaseId;
    if (!up) break;
    const next: PageRow | null = await db.get("pages", up);
    if (!next || next.ownerId !== page.ownerId) break;
    out.push(next);
    cur = next;
  }
  return out;
}

/** What `callerId` may do on `pageId`. Trashed pages aren't reachable through shares. */
/** Visitors without an account (pages published to the web) act as this id. */
export const ANONYMOUS = "anon";

/** Checks moderation standing for sharing & live co-editing entry points (mirrors execute()). */
export async function assertSharingStanding(db: Db, ownerId: string, callerId: string, write: boolean) {
  const ids = new Set([ownerId, callerId].filter((x) => !!x && x !== ANONYMOUS).map(accountOf));
  for (const id of ids) {
    const m = (await db.list("moderation", id))[0];
    if (!m) continue;
    if (m.status === "banned") {
      throw new MaxError("FORBIDDEN", id === accountOf(callerId) ? "This account has been banned from Max." : "This page is no longer available.");
    }
    if (write) {
      throw new MaxError("FORBIDDEN", id === accountOf(callerId) ? "This account is suspended: you can read pages but not change them." : "This workspace is read-only right now.");
    }
  }
}

export async function resolveAccess(db: Db, callerId: string, pageId: string, linkToken?: string | null): Promise<Access> {
  const page = await db.get("pages", pageId);
  if (!page) throw notFound();
  const anonymous = callerId === ANONYMOUS;
  await assertSharingStanding(db, page.ownerId, callerId, false);
  if (!anonymous && accountOf(page.ownerId) === callerId) return { level: "owner", ownerId: page.ownerId, page, rootId: null };
  // An organization's members hold its pages the way an owner holds their own (live rooms,
  // presence and comments included); its guests only reach what is shared with them, below.
  if (!anonymous && isOrgNamespace(page.ownerId) && organizationsEnabled()) {
    const member = await orgAccess(db, callerId, page.ownerId);
    // Private pages: full members as owners; view/comment-only as that level; hidden ones fall
    // through to the ordinary share rules below.
    const level = member ? await memberLevel(db, page.ownerId, callerId, member.member.role, page._id) : "none";
    if (level === "full") return { level: "owner", ownerId: page.ownerId, page, rootId: null, orgId: page.ownerId };
    if (level === "view" || level === "comment") return { level, ownerId: page.ownerId, page, rootId: page._id, orgId: page.ownerId };
  }
  if (page.archivedAt) throw notFound();
  const ancestors = await chain(db, page);
  if(ancestors.some(p=>p.customerPrivate)) throw notFound();
  const ids = new Set(ancestors.map((p) => p._id));
  let level: ShareLevel | null = null;
  let rootId: string | null = null;
  const depth = (id: string) => ancestors.findIndex((p) => p._id === id);
  const consider = (lvl: ShareLevel, at: string) => {
    level = best(level, lvl);
    if (rootId === null || depth(at) > depth(rootId)) rootId = at;
  };
  if (!anonymous) {
    for (const share of await db.findBy("shares", "granteeId", callerId)) {
      if (share.ownerId === page.ownerId && ids.has(share.pageId)) consider(share.level, share.pageId);
    }
  }
  if (!anonymous) {
    // "Anyone in Max with the link": the page's own address is the link, like Notion. Anyone signed
    // in who opens it gets the link's level, with or without the token in the URL (sign-in
    // redirects and copied addresses often drop it).
    for (const p of ancestors) {
      for (const link of await db.findBy("shareLinks", "pageId", p._id)) {
        if (link.ownerId === page.ownerId && !linkExpired(link)) consider(link.public ? "view" : link.level, link.pageId);
      }
    }
  }
  if (linkToken) {
    for (const link of (await db.findBy("shareLinks", "token", linkToken)).filter((l) => !linkExpired(l))) {
      // Visitors without an account only get in through links published to the web, and only to view.
      if (anonymous && !link.public) continue;
      if (link.ownerId === page.ownerId && ids.has(link.pageId)) consider(anonymous ? "view" : link.level, link.pageId);
    }
  }
  if (!level) throw notFound();
  return { level, ownerId: page.ownerId, page, rootId };
}

type Targets = (args: Record<string, unknown>, db: Db) => Promise<(string | null | undefined)[]>;
const arg = (name: string): Targets => async (args) => [args[name] as string];
const viaRow = (table: "versions" | "comments" | "assets", key = "id"): Targets => async (args, db) => {
  const row = await db.get(table, String(args[key] ?? ""));
  return [row?.pageId ?? "\0missing"];
};

/**
 * Every operation a shared page may use, the level it needs, and the pages it touches.
 * Anything not listed is refused (account settings, trash, tokens, search across the workspace…).
 */
const POLICY: Record<string, { min: ShareLevel; targets: Targets }> = {
  "pages.get": { min: "view", targets: arg("id") },
  "pages.touch": { min: "view", targets: arg("id") },
  "pages.insights": { min: "view", targets: arg("id") },
  "pages.children": { min: "view", targets: arg("parentId") },
  "pages.backlinks": { min: "view", targets: arg("id") },
  "documents.get": { min: "view", targets: arg("pageId") },
  "databases.get": { min: "view", targets: arg("databaseId") },
  "databases.query": { min: "view", targets: arg("databaseId") },
  "analytics.query": { min: "view", targets: arg("databaseId") },
  "comments.list": { min: "view", targets: arg("pageId") },
  "versions.list": { min: "view", targets: arg("pageId") },
  "versions.get": { min: "view", targets: viaRow("versions") },
  "assets.getUrl": { min: "view", targets: viaRow("assets") },
  // Shared viewers resolve files only row by row (files.resolve then limits them to that row's cells).
  "files.resolve": { min: "view", targets: async (args) => [typeof args.recordId === "string" && args.recordId ? args.recordId : "\0missing"] },
  "export.page": { min: "view", targets: arg("id") },
  "comments.add": { min: "comment", targets: arg("pageId") },
  "comments.resolve": { min: "comment", targets: viaRow("comments") },
  "comments.react": { min: "comment", targets: viaRow("comments") },
  "approvals.list": { min: "view", targets: arg("pageId") },
  "pages.verify": { min: "edit", targets: arg("id") },
  "automations.list": { min: "view", targets: arg("databaseId") },
  "automations.press": { min: "edit", targets: arg("recordId") },
  "approvals.get": { min: "view", targets: async (args, db) => [(await db.get("approvals", String(args.id ?? "")))?.pageId ?? "\0missing"] },
  "approvals.suggest": { min: "comment", targets: arg("pageId") },
  "approvals.request": { min: "edit", targets: arg("pageId") },
  "approvals.decide": { min: "comment", targets: async (args, db) => [(await db.get("approvals", String(args.id ?? "")))?.pageId ?? "\0missing"] },
  "comments.update": { min: "comment", targets: viaRow("comments") },
  "comments.delete": { min: "comment", targets: viaRow("comments") },
  "documents.save": { min: "edit", targets: arg("pageId") },
  "pages.update": { min: "edit", targets: arg("id") },
  "pages.create": { min: "edit", targets: arg("parentId") },
  "versions.create": { min: "edit", targets: arg("pageId") },
  "versions.restore": { min: "edit", targets: viaRow("versions") },
  "records.create": { min: "edit", targets: arg("databaseId") },
  "records.update": { min: "edit", targets: arg("id") },
  "records.move": { min: "edit", targets: arg("id") },
  "records.delete": { min: "edit", targets: async (args) => (Array.isArray(args.ids) && args.ids.length ? (args.ids as string[]) : ["\0missing"]) },
  "views.create": { min: "edit", targets: arg("databaseId") },
  "views.duplicate": { min: "edit", targets: arg("databaseId") },
  "views.update": { min: "edit", targets: arg("databaseId") },
  "views.delete": { min: "edit", targets: arg("databaseId") },
  "properties.add": {
    min: "edit",
    targets: async (args) => (args.relationDatabaseId !== undefined ? [args.databaseId as string, args.relationDatabaseId as string] : [args.databaseId as string]),
  },
  "properties.update": { min: "edit", targets: arg("databaseId") },
  "properties.delete": { min: "edit", targets: arg("databaseId") },
  "assets.createUploadUrl": { min: "edit", targets: async () => [] },
  "assets.register": { min: "edit", targets: arg("pageId") },
  "shares.list": { min: "full_access", targets: arg("pageId") },
  "shares.invite": { min: "full_access", targets: arg("pageId") },
  "shares.update": { min: "full_access", targets: async (args, db) => [(await db.get("shares", String(args.id ?? "")))?.pageId ?? "\0missing"] },
  "shares.revokeInvitation": { min: "full_access", targets: async (args, db) => [(await db.get("pageInvitations",String(args.id??"")))?.pageId ?? "\0missing"] },
  "shares.remove": { min: "full_access", targets: async (args, db) => [(await db.get("shares", String(args.id ?? "")))?.pageId ?? "\0missing"] },
  "shares.setLink": { min: "full_access", targets: arg("pageId") },
};


/** What a visitor without an account may read on a page published to the web. No comments or history. */
const PUBLIC_OPS = new Set(["pages.get", "pages.children", "documents.get", "databases.get", "databases.query", "assets.getUrl", "files.resolve"]);

export interface SharedContext {
  db: Db;
  storage: Storage | null;
  actor: Actor;
  now: number;
  source?: Source;
  /** The page whose share the caller is using (any page they opened through it). */
  scopePageId: string;
  linkToken?: string | null;
}

/** Runs `op` for someone a page is shared with, as described at the top of this file. */
export async function executeShared(op: string, rawArgs: unknown, ctx: SharedContext, kind?: "query" | "mutation") {
  const policy = POLICY[op];
  if (!policy) throw new MaxError("FORBIDDEN", "That isn't available on a shared page.");
  if (ctx.actor.id === ANONYMOUS && (!PUBLIC_OPS.has(op) || kind === "mutation")) throw new MaxError("FORBIDDEN", "That isn't available on a published page.");
  const args = (rawArgs ?? {}) as Record<string, unknown>;
  const scope = await resolveAccess(ctx.db, ctx.actor.id, ctx.scopePageId, ctx.linkToken);
  if (!atLeast(scope.level, policy.min)) throw new MaxError("FORBIDDEN", `You need “${LEVEL_LABEL[policy.min]}” access to do that.`);
  // Every page the operation touches must be reachable at the required level too (fail closed on missing/null targets).
  const targetAccess = new Map<string, Access>();
  for (const target of await policy.targets(args, ctx.db)) {
    if (typeof target !== "string" || !target) throw new MaxError("FORBIDDEN", "That page isn't shared with you.");
    let access: Access;
    try {
      access = await resolveAccess(ctx.db, ctx.actor.id, target, ctx.linkToken);
    } catch {
      throw new MaxError("FORBIDDEN", "That page isn't shared with you.");
    }
    if (access.ownerId !== scope.ownerId || !atLeast(access.level, policy.min)) throw new MaxError("FORBIDDEN", "That page isn't shared with you.");
    targetAccess.set(target, access);
  }
  const primaryAccess = targetAccess.values().next().value ?? scope;
  // Comment text belongs to its author; resolving is open to commenters, deleting to authors and full access.
  if (op === "comments.update" || op === "comments.delete") {
    const comment = await ctx.db.get("comments", String(args.id ?? ""));
    const mine = comment?.authorId === ctx.actor.id;
    if (!mine && !(op === "comments.delete" && atLeast(primaryAccess.level, "full_access"))) throw new MaxError("FORBIDDEN", "Only the person who wrote a comment can change it.");
  }
  if (op === "pages.update" && args.teamspace !== undefined && primaryAccess.level !== "owner") {
    throw new MaxError("FORBIDDEN", "Only the owner can turn a page into a teamspace.");
  }
  if (op === "pages.update" && args.locked !== undefined && !atLeast(primaryAccess.level, "full_access")) {
    throw new MaxError("FORBIDDEN", "Only people with full access can lock a page.");
  }
  if (op === "shares.invite" && args.level === "full_access" && primaryAccess.level !== "owner" && !atLeast(primaryAccess.level, "full_access")) {
    throw new MaxError("FORBIDDEN", "You can't give more access than you have.");
  }
  // Organization members acting on its pages run as members (their role is checked by the org
  // gate); everyone else runs inside the share they hold.
  const member = primaryAccess.orgId ? await orgAccess(ctx.db, ctx.actor.id, primaryAccess.orgId) : null; // primaryAccess.orgId is set only when they can see it
  const opCtx = member ? { org: { role: member.member.role } } : { viaShare: true };
  const canReadSharedPage = (op === "databases.query" || op === "analytics.query") && primaryAccess.level !== "owner"
    ? async (page: PageRow) => {
        if (page.ownerId !== scope.ownerId || page.archivedAt) return false;
        try {
          return atLeast((await resolveAccess(ctx.db, ctx.actor.id, page._id, ctx.linkToken)).level, "view");
        } catch (error) {
          if (error instanceof MaxError) return false;
          throw error;
        }
      }
    : undefined;
  const result = await execute(op, args, { db: ctx.db, storage: ctx.storage, ownerId: scope.ownerId, now: ctx.now, source: ctx.source ?? "ui", actor: ctx.actor, canReadSharedPage, ...opCtx }, kind);
  if (op === "pages.get") return trimBreadcrumbs(result, primaryAccess);
  if (op === "pages.backlinks" && primaryAccess.level !== "owner") {
    const r = result as { pages: { _id: string }[] };
    const visible: { _id: string }[] = [];
    for (const p of r.pages) {
      try {
        const a = await resolveAccess(ctx.db, ctx.actor.id, p._id, ctx.linkToken);
        if (a.ownerId === scope.ownerId) visible.push(p);
      } catch {
        // Private backlinks outside the share stay hidden.
      }
    }
    return { pages: visible };
  }
  if (op === "shares.list" && primaryAccess.level !== "owner" && primaryAccess.rootId) {
    const r = result as { direct: unknown[]; inherited: { fromPageId: string }[]; link: unknown };
    const allowed = new Set<string>();
    const targetPage = await ctx.db.get("pages", String(args.pageId ?? ""));
    if (targetPage) {
      for (const p of await chain(ctx.db, targetPage)) {
        allowed.add(p._id);
        if (p._id === primaryAccess.rootId) break;
      }
    }
    return { ...r, inherited: r.inherited.filter((item) => allowed.has(item.fromPageId)) };
  }
  return result;
}

/** Breadcrumbs stop at the shared page: people never see the titles of pages above it. */
function trimBreadcrumbs(result: unknown, scope: Access) {
  const r = result as { breadcrumbs?: { _id: string }[]; database?: { _id: string } | null; trashedWith?: unknown } | null;
  if (!r?.breadcrumbs || scope.level === "owner" || !scope.rootId) return result;
  const at = r.breadcrumbs.findIndex((b) => b._id === scope.rootId);
  const breadcrumbs = at >= 0 ? r.breadcrumbs.slice(at) : r.breadcrumbs.slice(-1);
  // A row shared on its own doesn't reveal the database it lives in.
  const database = r.database && breadcrumbs.some((b) => b._id === r.database!._id) ? r.database : null;
  return { ...r, breadcrumbs, database, trashedWith: null };
}

/** What the signed-in person sees in the share menu header and the page chrome. */
export async function accessInfo(db: Db, callerId: string, pageId: string, linkToken?: string | null) {
  const a = await resolveAccess(db, callerId, pageId, linkToken);
  const owner = a.level === "owner" ? null : { displayName: await ownerName(db, a.ownerId) };
  // Someone visiting through a link (no share of their own) can join: the page, or the teamspace it
  // belongs to, then stays in their sidebar like an invitation.
  let invite: { pageId: string; title: string; icon: string | null; teamspace: boolean } | null = null;
  if (a.level !== "owner" && callerId !== ANONYMOUS) {
    const ancestors = await chain(db, a.page);
    const ids = new Set(ancestors.map((p) => p._id));
    const joined = (await db.findBy("shares", "granteeId", callerId)).some((s) => s.ownerId === a.ownerId && ids.has(s.pageId));
    if (!joined) {
      const link = await nearestLink(db, ancestors);
      const root = link && ancestors.find((p) => p._id === link.pageId);
      if (root) invite = { pageId: root._id, title: root.title, icon: root.icon, teamspace: !!root.teamspace };
    }
  }
  return { you: callerId, level: a.level, ownerId: a.ownerId, orgId: a.orgId ?? null, ownerName: owner?.displayName ?? null, rootId: a.rootId, pageId: a.page._id, title: a.page.title, icon: a.page.icon, kind: a.page.kind, invite };
}

/** Expiring links stop working at their time; nothing else changes. */
const linkExpired = (l: { expiresAt?: number | null }) => !!l.expiresAt && l.expiresAt <= Date.now();

/** The link nearest a page among its ancestors (the page itself first). */
async function nearestLink(db: Db, ancestors: PageRow[]) {
  for (const p of ancestors) {
    const link = (await db.findBy("shareLinks", "pageId", p._id)).find((l) => l.ownerId === p.ownerId && !linkExpired(l));
    if (link) return link;
  }
  return null;
}

/**
 * Accepts a link as an invitation: the caller gets their own share (at the link's level) on the page
 * the link was made for, so it stays in their sidebar (under Teamspaces for a teamspace) even if the
 * link is turned off later. The owner sees them in the Share menu and can change or remove them.
 */
export async function joinByLink(db: Db, actor: Actor, pageId: string, now: number, linkToken?: string | null) {
  if (actor.id === ANONYMOUS) throw new MaxError("UNAUTHENTICATED", "Sign in to Max to join.");
  const a = await resolveAccess(db, actor.id, pageId, linkToken);
  await assertSharingStanding(db, a.ownerId, actor.id, true);
  if (a.level === "owner") throw new MaxError("VALIDATION", "This page is already yours.");
  const ancestors = await chain(db, a.page);
  const link = await nearestLink(db, ancestors);
  if (!link) throw new MaxError("FORBIDDEN", "This page isn't open to people with the link.");
  const existing = (await db.findBy("shares", "granteeId", actor.id)).find((s) => s.ownerId === link.ownerId && s.pageId === link.pageId);
  const root = ancestors.find((p) => p._id === link.pageId)!;
  if (existing) return { pageId: root._id, title: root.title, teamspace: !!root.teamspace, joined: false };
  await db.insert("shares", { ownerId: link.ownerId, pageId: link.pageId, granteeId: actor.id, email: null, name: actor.name, image: actor.image, level: link.public ? "view" : link.level, invitedBy: "link", createdAt: now });
  return { pageId: root._id, title: root.title, teamspace: !!root.teamspace, joined: true };
}

/** Pages other people shared with the caller (the share roots), newest first. */
export async function sharedWithMe(db: Db, callerId: string) {
  const out: { _id: string; title: string; icon: string | null; kind: PageRow["kind"]; level: ShareLevel; ownerId: string; ownerName: string | null; sharedAt: number; teamspace: boolean }[] = [];
  const seen = new Set<string>();
  const shares = (await db.findBy("shares", "granteeId", callerId)).sort((a, b) => b.createdAt - a.createdAt);
  for (const share of shares) {
    if (seen.has(share.pageId)) continue;
    const page = await db.get("pages", share.pageId);
    if (!page || page.archivedAt || page.ownerId !== share.ownerId || await isCustomerPrivate(db,page)) continue;
    seen.add(page._id);
    out.push({ _id: page._id, title: page.title, icon: page.icon, kind: page.kind, level: share.level, ownerId: share.ownerId, ownerName: await ownerName(db, share.ownerId), sharedAt: share.createdAt, teamspace: !!page.teamspace });
  }
  return out;
}

/* ── Presence: who has a page open ─────────────────────────────────────── */

export const PRESENCE_TTL_MS = 45_000;

export async function heartbeat(db: Db, actor: Actor, pageId: string, now: number, linkToken?: string | null) {
  const access = await resolveAccess(db, actor.id, pageId, linkToken);
  const rows = (await db.findBy("presence", "pageId", pageId)).filter((r) => r.accountId === actor.id);
  if (rows[0]) await db.patch("presence", rows[0]._id, { at: now, name: actor.name, image: actor.image });
  else await db.insert("presence", { ownerId: access.ownerId, pageId, accountId: actor.id, name: actor.name, image: actor.image, at: now });
  for (const extra of rows.slice(1)) await db.delete("presence", extra._id);
  // Tidy: forget anyone who left long ago.
  for (const stale of (await db.findBy("presence", "pageId", pageId)).filter((r) => now - r.at > PRESENCE_TTL_MS * 20)) await db.delete("presence", stale._id);
}

export async function present(db: Db, callerId: string, pageId: string, now: number, linkToken?: string | null) {
  await resolveAccess(db, callerId, pageId, linkToken);
  const people = (await db.findBy("presence", "pageId", pageId))
    .filter((r) => now - r.at < PRESENCE_TTL_MS)
    .map((r) => ({ accountId: r.accountId, name: r.name, image: r.image, at: r.at }));
  return { you: callerId, people };
}

/* ── Duplicate a shared or published page into your own workspace ─────────── */

/**
 * Copies a page you can open (and the sub-pages and rows inside it) into your workspace as a new
 * top-level page, like Notion's "Duplicate" on shared and published pages. Links between the copied
 * pages point at the copies; files stay where they are and are referenced, never deleted by you.
 */
/** Copies a shared page (and its sub-pages) into `target`: the workspace the person has open (default: their main one). */
export async function duplicateShared(db: Db, actor: Actor, pageId: string, now: number, linkToken?: string | null, target: string = actor.id, siteSlug?: string | null) {
  if (accountOf(target) !== actor.id) throw new MaxError("FORBIDDEN", "You can only copy into your own workspaces.");
  if (actor.id === ANONYMOUS) throw new MaxError("UNAUTHENTICATED", "Sign in to Max to duplicate this page into your workspace.");
  // A page on a published website is readable by anyone, so its site address is enough to copy it.
  const published = siteSlug != null ? await sitePage(db, siteSlug, pageId) : null;
  // Public site reads have no organization membership context.
  if (published && isOrgNamespace(published.ownerId)) throw notFound();
  const access = published ?? await resolveAccess(db, actor.id, pageId, linkToken);
  await assertSharingStanding(db, target, actor.id, true);
  if ("level" in access && access.level === "owner") throw new MaxError("VALIDATION", "This page is already yours. Use Duplicate in its ⋯ menu.");
  const source = access.page;
  const ownerPages = published ? [...published.inside.values()].filter((p) => p.ownerId === access.ownerId) : await db.list("pages", access.ownerId);
  const candidates = descendants(ownerPages, pageId).filter((p) => !p.archivedAt);
  const restricted = await Promise.all(candidates.map(p=>isCustomerPrivate(db,p)));
  const responses = await responseRowsIn(db, access.ownerId, candidates, [source]);
  const subtree = candidates.filter((p,i)=>!restricted[i] && !responses.has(p._id));
  const mine = await db.list("pages", target);
  const ctx = { db, storage: null, ownerId: target, now, source: "ui" as const, actor };
  if (mine.length + subtree.length + 1 > await pageLimit(ctx)) throw new MaxError("LIMIT", "Duplicating this would go past your page limit.");
  // descendants visits parents first. Database rows start their own page nesting depth.
  const depths = new Map([[pageId, 1]]);
  for (const child of subtree) {
    const depth = child.parentId ? (depths.get(child.parentId) ?? 0) + 1 : 1;
    if (depth > LIMITS.depth) throw new MaxError("LIMIT", `Pages can be nested up to ${LIMITS.depth} levels deep.`);
    depths.set(child._id, depth);
  }
  const lastTop = mine.filter((p) => !p.parentId && !p.databaseId && !p.archivedAt && !p.isTemplate).sort((a, b) => compareRank(a.rank, b.rank)).at(-1);
  const idMap = new Map<string, string>();
  const copied: { from: PageRow; to: string }[] = [];
  const copy = async (from: PageRow, overrides: Partial<PageRow>) => {
    const { _id, automations, verification, ...rest } = from;
    const to = await db.insert("pages", {
      ...rest,
      ownerId: target,
      favoriteRank: null,
      lastOpenedAt: null,
      archivedAt: null,
      archivedRootId: null,
      isTemplate: false,
      locked: false,
      createdBy: actor.id,
      updatedBy: actor.id,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    });
    idMap.set(_id, to);
    copied.push({ from, to });
    return to;
  };
  // A database row copied on its own becomes an ordinary page (its property values stay with the database).
  const rootId = await copy(source, { parentId: null, databaseId: null, rank: rankBetween(lastTop?.rank ?? null, null), ...(source.databaseId ? { values: {} } : {}) });
  for (const child of subtree) {
    await copy(child, { parentId: child.parentId ? (idMap.get(child.parentId) ?? null) : null, databaseId: child.databaseId ? (idMap.get(child.databaseId) ?? null) : null });
  }
  // Forms come along as unpublished drafts: never their responses, versions or respondent link.
  await copyFormDefinitions(ctx, idMap, [source, ...subtree], access.ownerId);
  // Point links, mentions and relations between copied pages at the copies.
  const remap = (text: string) => {
    let out = text;
    for (const [from, to] of idMap) out = out.split(from).join(to);
    return out;
  };
  const borrowed = new Map<string, string>();
  const borrow = async (text: string) => {
    let out = text;
    for (const m of new Set(text.match(/max-asset:\/\/[A-Za-z0-9_]+/g) ?? [])) {
      const assetId = m.slice("max-asset://".length);
      let next = borrowed.get(assetId);
      if (!next) {
        const asset = await db.get("assets", assetId);
        const visible = asset?.pageId && published?.inside.get(asset.pageId)?.ownerId === asset.ownerId;
        const foreignKey = asset && !asset.borrowed && asset.storageId.startsWith(R2_PREFIX)
          && !(await keyBelongsTo(asset.storageId.slice(R2_PREFIX.length), accountOf(asset.ownerId)));
        if (!asset || asset.ownerId !== access.ownerId || foreignKey || (published && !visible)) {
          if (published) out = out.split(m).join("");
          continue;
        }
        const { _id, ...rest } = asset;
        next = await db.insert("assets", { ...rest, ownerId: target, pageId: rest.pageId ? (idMap.get(rest.pageId) ?? null) : null, borrowed: true, createdAt: now });
        borrowed.set(assetId, next);
      }
      out = out.split(m).join(`max-asset://${next}`);
    }
    return out;
  };
  for (const { from, to } of copied) {
    const doc = (await db.list("documents", access.ownerId, { field: "pageId", value: from._id }))[0];
    await insertDocument(ctx, to, doc ? parseContent(await borrow(remap(doc.content))) : []);
    const patch: Partial<PageRow> = {};
    if (from.values) patch.values = JSON.parse(remap(JSON.stringify(from.values)));
    if (from.icon?.startsWith("max-asset://")) patch.icon = await borrow(from.icon) || null;
    if (from.cover?.startsWith("max-asset://")) patch.cover = await borrow(from.cover) || null;
    if (from.properties) patch.properties = JSON.parse(remap(JSON.stringify(from.properties)));
    if (Object.keys(patch).length) await db.patch("pages", to, patch);
  }
  return { id: rootId, title: source.title, copied: idMap.size };
}

/** Leaves a page or teamspace someone shared with you: removes your own share on it. */
export async function leaveShare(db: Db, actor: Actor, pageId: string) {
  const mine = (await db.findBy("shares", "granteeId", actor.id)).filter((s) => s.pageId === pageId);
  if (!mine.length) throw new MaxError("NOT_FOUND", "You aren't a member of this page.");
  for (const s of mine) await db.delete("shares", s._id);
  return { left: true };
}

/**
 * What a shared link shows in a link preview (chat apps, social sites): the page's title and
 * icon and who shared it. Only for a valid link that covers the page; nothing else is revealed.
 */
export async function linkPreview(db: Db, token: string, pageId: string): Promise<{ title: string; icon: string | null; from: string | null; public: boolean; teamspace: boolean } | null> {
  if (!/^[a-f0-9]{16,64}$/.test(token) || !pageId) return null;
  const link = (await db.findBy("shareLinks", "token", token))[0];
  if (!link || linkExpired(link)) return null;
  const page = await db.get("pages", pageId).catch(() => null);
  if (!page || page.archivedAt || page.ownerId !== link.ownerId) return null;
  const ancestors=await chain(db,page);
  if(ancestors.some(p=>p.customerPrivate)||!ancestors.some(p=>p._id===link.pageId))return null;
  if ((await db.list("moderation", accountOf(link.ownerId))).some((m) => m.status === "banned")) return null;
  const owner = (await db.list("settings", accountOf(link.ownerId)))[0];
  return { title: page.title?.trim() || "Untitled", icon: page.icon ?? null, from: owner?.displayName?.trim() || null, public: !!link.public, teamspace: !!page.teamspace };
}
