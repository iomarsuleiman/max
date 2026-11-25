import { z } from "zod";
import { MaxError } from "../errors";
import { atLeastRole, isOrgNamespace } from "../organizations";
import { defineOp, id } from "./define";
import { actorOf, requirePage, summary } from "./helpers";
import { people } from "./people";
import { notify } from "../notifications";
import { memberLevel } from "../orgPageAccess";

const DAY = 86_400_000;
const WEEK = 7 * DAY;

/* ── Wiki verification ───────────────────────────────────────────────────── */

export const pagesVerify = defineOp({
  name: "pages.verify",
  kind: "mutation",
  title: "Verify a page",
  description: "Marks a page as verified until a date: days from now (default 90), with optional separate document owner and reviewer roles. Pass days: null to remove verification. Verified pages show a badge, and a warning once the verification expires.",
  input: z.object({
    id,
    days: z.number().int().min(1).max(365).nullable().optional(),
    ownerId: z.string().max(256).nullable().optional(),
    reviewerId: z.string().max(256).nullable().optional(),
  }),
  async run(ctx, { id: pageId, days, ownerId, reviewerId }) {
    const page = await requirePage(ctx, pageId);
    const me = actorOf(ctx);
    if (!me) throw new MaxError("FORBIDDEN", "Sign in to verify pages.");
    const list = await people(ctx);
    const nameOf = (uid: string | null | undefined) => (uid ? (list.find((p) => p.id === uid)?.name ?? (uid === me ? (ctx.actor?.name ?? null) : null)) : null);
    if (days === null) {
      await ctx.db.patch("pages", page._id, { verification: null });
      return { verification: null };
    }
    const prev = page.verification;
    const effectiveDays = days ?? (prev ? Math.max(1, Math.round((prev.until - ctx.now) / DAY)) : 90);
    const nextOwnerId = ownerId !== undefined ? ownerId : (prev?.ownerId ?? me);
    const nextReviewerId = reviewerId !== undefined ? reviewerId : (prev?.reviewerId ?? null);
    const verification = {
      by: days !== undefined || !prev ? me : prev.by,
      byName: days !== undefined || !prev ? (ctx.actor?.name ?? nameOf(me)) : prev.byName,
      at: days !== undefined || !prev ? ctx.now : prev.at,
      until: days !== undefined || !prev ? ctx.now + effectiveDays * DAY : prev.until,
      ownerId: nextOwnerId,
      ownerName: nameOf(nextOwnerId),
      reviewerId: nextReviewerId,
      reviewerName: nameOf(nextReviewerId),
    };
    await ctx.db.patch("pages", page._id, { verification });
    return { verification };
  },
});

export const pagesStale = defineOp({
  name: "pages.stale",
  kind: "query",
  title: "Pages needing review",
  description: "Wiki knowledge dashboard queue: verified pages whose verification has expired or expires within 14 days, plus document owners and reviewers.",
  input: z.object({ includeAllVerified: z.boolean().optional() }),
  async run(ctx, { includeAllVerified = false }) {
    const all = (await ctx.db.list("pages", ctx.ownerId)).filter((p) => !p.archivedAt && !p.isTemplate && p.kind === "page" && !p.databaseId);
    const verified = all.filter((p) => p.verification);
    const stale = verified.filter((p) => includeAllVerified || p.verification!.until < ctx.now + 14 * DAY);
    return {
      pages: stale
        .sort((a, b) => a.verification!.until - b.verification!.until)
        .slice(0, 100)
        .map((p) => ({
          ...summary(p),
          verification: p.verification,
          expired: p.verification!.until < ctx.now,
          ownerId: p.verification?.ownerId ?? p.verification?.by ?? null,
          ownerName: p.verification?.ownerName ?? p.verification?.byName ?? null,
          reviewerId: p.verification?.reviewerId ?? null,
          reviewerName: p.verification?.reviewerName ?? null,
        })),
      summary: {
        totalDocs: all.length,
        verified: verified.filter((p) => p.verification!.until >= ctx.now).length,
        expired: verified.filter((p) => p.verification!.until < ctx.now).length,
        expiringSoon: verified.filter((p) => p.verification!.until >= ctx.now && p.verification!.until < ctx.now + 14 * DAY).length,
        unowned: all.filter((p) => !p.verification?.ownerId).length,
        withReviewer: verified.filter((p) => !!p.verification?.reviewerId).length,
      },
    };
  },
});

/* ── Activity and analytics ──────────────────────────────────────────────── */

export const activityList = defineOp({
  name: "activity.list",
  kind: "query",
  title: "Recent activity",
  description: "What changed recently in this workspace: pages and rows edited or created (and by whom), and new comments. Only what the caller can see.",
  input: z.object({ limit: z.number().int().min(1).max(100).optional() }),
  async run(ctx, { limit = 40 }) {
    const names = new Map((await people(ctx)).map((p) => [p.id, p.name]));
    const pages = (await ctx.db.list("pages", ctx.ownerId)).filter((p) => !p.archivedAt && !p.isTemplate);
    const comments = await ctx.db.list("comments", ctx.ownerId);
    const titles = new Map(pages.map((p) => [p._id, p.title || "Untitled"]));
    const items = [
      ...pages.map((p) => ({ at: p.updatedAt, kind: p.createdAt === p.updatedAt ? "created" : "edited", pageId: p._id, title: p.title || "Untitled", icon: p.icon, who: p.updatedBy ? (names.get(p.updatedBy) ?? "Someone") : null })),
      ...comments.filter((c) => titles.has(c.pageId)).map((c) => ({ at: c.createdAt, kind: "commented", pageId: c.pageId, title: titles.get(c.pageId)!, icon: null, who: c.authorName ?? (c.authorId ? (names.get(c.authorId) ?? "Someone") : null) })),
    ];
    return { items: items.sort((a, b) => b.at - a.at).slice(0, limit) };
  },
});

export const analyticsSummary = defineOp({
  name: "analytics.summary",
  kind: "query",
  title: "Workspace analytics",
  description: "Eight weeks of activity: pages created, pages edited, comments and active people per week, plus totals and the most active contributors. Admins only in an organization. Counts only, never content.",
  input: z.object({}),
  async run(ctx) {
    if (isOrgNamespace(ctx.ownerId) && !(ctx.org && (atLeastRole(ctx.org.role, "admin") || ctx.org.capability === "view_insights"))) throw new MaxError("FORBIDDEN", "Only the organization's admins can see analytics.");
    const pages = (await ctx.db.list("pages", ctx.ownerId)).filter((p) => !p.isTemplate);
    const comments = await ctx.db.list("comments", ctx.ownerId);
    const names = new Map((await people(ctx)).map((p) => [p.id, p.name]));
    const weeks = Array.from({ length: 8 }, (_, i) => {
      const start = ctx.now - (8 - i) * WEEK;
      const end = start + WEEK;
      const inWeek = (t: number) => t >= start && t < end;
      const editors = new Set(pages.filter((p) => inWeek(p.updatedAt) && p.updatedBy).map((p) => p.updatedBy!));
      for (const c of comments) if (inWeek(c.createdAt) && c.authorId) editors.add(c.authorId);
      return { weekStart: start, created: pages.filter((p) => inWeek(p.createdAt)).length, edited: pages.filter((p) => inWeek(p.updatedAt)).length, comments: comments.filter((c) => inWeek(c.createdAt)).length, activePeople: editors.size };
    });
    const contributions = new Map<string, number>();
    for (const p of pages) if (p.updatedBy && p.updatedAt > ctx.now - 4 * WEEK) contributions.set(p.updatedBy, (contributions.get(p.updatedBy) ?? 0) + 1);
    const live = pages.filter((p) => !p.archivedAt);
    // Workload: open rows per person across Person properties (done = checked box or Done status).
    const dbs = new Map(live.filter((p) => p.kind === "database").map((d) => [d._id, d.properties ?? []]));
    const load = new Map<string, number>();
    for (const r of live) {
      const props = r.databaseId ? dbs.get(r.databaseId) : null;
      if (!props) continue;
      const done = props.some((p) => (p.type === "checkbox" && r.values?.[p.id] === true) || (p.type === "status" && /^(done|complete|completed|closed)$/i.test(p.options?.find((o) => o.id === r.values?.[p.id])?.name ?? "")));
      if (done) continue;
      for (const p of props) if (p.type === "person" && Array.isArray(r.values?.[p.id])) for (const who of r.values![p.id] as string[]) load.set(who, (load.get(who) ?? 0) + 1);
    }
    const pending = (await ctx.db.list("approvals", ctx.ownerId)).filter((a) => a.status === "pending");
    return {
      workload: [...load].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([id, open]) => ({ id, name: names.get(id) ?? "Former member", open })),
      pendingReviews: pending.length,
      totals: { pages: live.filter((p) => p.kind === "page" && !p.databaseId).length, databases: live.filter((p) => p.kind === "database").length, rows: live.filter((p) => p.databaseId).length, comments: comments.length, verified: live.filter((p) => p.verification && p.verification.until > ctx.now).length, staleVerified: live.filter((p) => p.verification && p.verification.until <= ctx.now).length },
      weeks,
      topContributors: [...contributions].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, pagesEdited]) => ({ id, name: names.get(id) ?? "Former member", pagesEdited })),
    };
  },
});

export const pagesInsights = defineOp({
  name: "pages.insights",
  kind: "query",
  title: "Page updates and analytics",
  description: "Returns one page's update timeline (edits, versions, comments, subpage updates) and view analytics (daily series, viewers, editors) over 7, 28, or 90 days.",
  input: z.object({ id, days: z.union([z.literal(7), z.literal(28), z.literal(90)]).optional() }),
  async run(ctx, { id: pageId, days = 28 }) {
    const page = await requirePage(ctx, pageId, { allowArchived: true });
    const [versions, comments, children, views, roster, ownerSettings] = await Promise.all([
      ctx.db.list("versions", ctx.ownerId, { field: "pageId", value: pageId }),
      ctx.db.list("comments", ctx.ownerId, { field: "pageId", value: pageId }),
      ctx.db.list("pages", ctx.ownerId, { field: "parentId", value: pageId }),
      ctx.db.list("pageViews", ctx.ownerId, { field: "pageId", value: pageId }),
      people(ctx),
      ctx.db.list("settings", ctx.ownerId),
    ]);
    const peopleById = new Map(roster.map((p) => [p.id, p]));
    const fallbackName = ownerSettings[0]?.displayName ?? ctx.actor?.name ?? "You";
    const resolvePerson = (uid: string | null | undefined, nameHint?: string | null, imageHint?: string | null) => {
      const hit = uid ? peopleById.get(uid) : undefined;
      return {
        id: uid ?? ctx.ownerId,
        name: nameHint || hit?.name || (uid && uid !== ctx.ownerId ? "Collaborator" : fallbackName),
        image: imageHint ?? hit?.image ?? null,
      };
    };

    const sortedVersions = [...versions].sort((a, b) => b.at - a.at || b.revision - a.revision);
    const latestSource: "ui" | "mcp" = sortedVersions[0]?.source === "mcp" && Math.abs(page.updatedAt - sortedVersions[0].at) < 15 * 60_000 ? "mcp" : "ui";
    const createdBy = { ...resolvePerson(page.createdBy), at: page.createdAt };
    const updatedBy = { ...resolvePerson(page.updatedBy ?? page.createdBy), at: page.updatedAt, source: latestSource };

    type UpdateItem = {
      id: string;
      kind: "edited" | "assistant" | "restored" | "subpage" | "comment" | "created";
      at: number;
      actor: { id: string; name: string; image: string | null };
      detail: string;
      versionId?: string;
      wordCount?: number;
      subpageId?: string;
      subpageTitle?: string;
      subpageIcon?: string | null;
      commentBody?: string;
    };

    const updates: UpdateItem[] = [];
    if (sortedVersions.length) {
      for (const v of sortedVersions.slice(0, 25)) {
        updates.push({
          id: `v:${v._id}`,
          kind: v.source === "mcp" || v.reason === "assistant" ? "assistant" : v.reason === "before-restore" ? "restored" : "edited",
          at: v.at,
          actor: resolvePerson(page.updatedBy ?? page.createdBy),
          detail: v.source === "mcp" ? "Edited with an assistant" : v.reason === "before-restore" ? "Restored an earlier version" : v.reason === "manual" ? "Saved a named snapshot" : "Edited page",
          versionId: v._id,
          wordCount: v.wordCount,
        });
      }
    } else if (page.updatedAt > page.createdAt + 1000) {
      updates.push({
        id: `edit:${page.updatedAt}`,
        kind: "edited",
        at: page.updatedAt,
        actor: resolvePerson(page.updatedBy ?? page.createdBy),
        detail: "Edited page",
      });
    }

    for (const child of children.filter((c) => !c.archivedAt && !c.isTemplate)) {
      updates.push({
        id: `sub:${child._id}`,
        kind: "subpage",
        at: child.updatedAt,
        actor: resolvePerson(child.updatedBy ?? child.createdBy),
        detail: child.createdAt === child.updatedAt ? "Created subpage" : "Edited subpage",
        subpageId: child._id,
        subpageTitle: child.title || "Untitled",
        subpageIcon: child.icon,
      });
    }

    for (const c of comments.filter((x) => !x.parentId).slice(-20)) {
      updates.push({
        id: `c:${c._id}`,
        kind: "comment",
        at: c.createdAt,
        actor: resolvePerson(c.authorId, c.authorName, c.authorImage),
        detail: c.resolvedAt ? "Commented (resolved)" : "Commented",
        commentBody: c.body.slice(0, 140),
      });
    }

    updates.push({
      id: `created:${page._id}`,
      kind: "created",
      at: page.createdAt,
      actor: resolvePerson(page.createdBy),
      detail: "Created page",
    });
    updates.sort((a, b) => b.at - a.at);

    // Daily view series across the requested UTC day window.
    const dayKeys: string[] = [];
    const todayUtc = new Date(ctx.now);
    todayUtc.setUTCHours(0, 0, 0, 0);
    for (let i = days - 1; i >= 0; i--) {
      dayKeys.push(new Date(todayUtc.getTime() - i * DAY).toISOString().slice(0, 10));
    }
    const minDay = dayKeys[0];
    const inRange = views.filter((v) => v.day >= minDay);
    const byDay = new Map<string, { views: number; viewers: Set<string> }>();
    for (const v of inRange) {
      const slot = byDay.get(v.day) ?? { views: 0, viewers: new Set<string>() };
      slot.views += v.count;
      slot.viewers.add(v.viewerId);
      byDay.set(v.day, slot);
    }
const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

    const series = dayKeys.map((day) => {
      const slot = byDay.get(day);
      return {
        day,
        label: `${Number(day.slice(8, 10))} ${MONTH_ABBR[Number(day.slice(5, 7)) - 1] ?? ""}`,
        views: slot?.views ?? 0,
        unique: slot?.viewers.size ?? 0,
      };
    });

    const viewerMap = new Map<string, { id: string; name: string; image: string | null; lastViewedAt: number; views: number }>();
    for (const v of views) {
      const person = resolvePerson(v.viewerId, v.viewerName, v.viewerImage);
      const prev = viewerMap.get(v.viewerId);
      if (!prev) viewerMap.set(v.viewerId, { ...person, lastViewedAt: v.lastViewedAt, views: v.count });
      else {
        prev.views += v.count;
        if (v.lastViewedAt > prev.lastViewedAt) prev.lastViewedAt = v.lastViewedAt;
      }
    }
    const totalViews = inRange.reduce((sum, v) => sum + v.count, 0);
    const uniqueViewers = new Set(inRange.map((v) => v.viewerId)).size;

    return {
      createdBy,
      updatedBy,
      updates: updates.slice(0, 50),
      analytics: {
        days,
        totalViews,
        uniqueViewers,
        series,
        viewers: [...viewerMap.values()].sort((a, b) => b.lastViewedAt - a.lastViewedAt).slice(0, 30),
        editors: { createdBy, updatedBy },
      },
    };
  },
});

/* ── Announcements ───────────────────────────────────────────────────────── */

export const announcementsSend = defineOp({
  name: "announcements.send",
  kind: "mutation",
  title: "Announce a page",
  description: "In an organization (admins only): tells everyone, or chosen teams, about a page in their inbox. Only people who can open the page are told.",
  input: z.object({ pageId: id, message: z.string().trim().min(1).max(500), teamIds: z.array(z.string().max(64)).max(50).optional() }),
  async run(ctx, { pageId, message, teamIds }) {
    if (!isOrgNamespace(ctx.ownerId) || !ctx.org || !(atLeastRole(ctx.org.role, "admin") || ctx.org.capability === "announce")) throw new MaxError("FORBIDDEN", "Only an organization's admins can make announcements.");
    const page = await requirePage(ctx, pageId);
    const db = ctx.unrestrictedDb ?? ctx.db;
    const members = (await db.list("orgMembers", ctx.ownerId)).filter((m) => m.status === "active" && m.role !== "guest");
    const inTeams = teamIds?.length ? new Set((await db.list("orgTeams", ctx.ownerId)).filter((t) => teamIds.includes(t._id) && !t.archivedAt).flatMap((t) => t.memberIds)) : null;
    const recipients: string[] = [];
    for (const m of members) {
      if (inTeams && !inTeams.has(m.accountId)) continue;
      if ((await memberLevel(db, ctx.ownerId, m.accountId, m.role, pageId)) !== "none") recipients.push(m.accountId);
    }
    const sent = await notify(ctx.db, recipients, { kind: "announcement", ownerId: ctx.ownerId, pageId, actor: { id: actorOf(ctx) ?? "", name: ctx.actor?.name ?? null }, title: `📣 ${page.title || "Untitled"}`, body: message }, ctx.now);
    return { sent };
  },
});
