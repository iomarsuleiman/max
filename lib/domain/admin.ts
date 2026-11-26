import { MaxError, notFound } from "./errors";
import { accountOf, ownerFor } from "./workspaces";
import { atLeastRole, deleteOrganization, filterEvents, getOrg, handOver, isOrgNamespace, logEvent, offboardConnections, organizationCreationAccess, PLATFORM } from "./organizations";
import { memberLevel } from "./orgPageAccess";
import type { Db } from "./db";
import type { ModerationRow, PageRow, ReportRow } from "./types";

/**
 * Max's admin dashboard: everyone's accounts with how they use Max, suspending or banning, and the
 * inbox of reported problems. Only callers whose sign-in email is in MAX_ADMIN_EMAILS get here
 * (convex/admin.ts and the local route check before calling).
 */

export const REPORTS = "reports";

export function isAdminEmail(email: string | null | undefined, list = process.env.MAX_ADMIN_EMAILS ?? "") {
  if (!email) return false;
  return list
    .split(/[,\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(email.trim().toLowerCase());
}

/**
 * Platform staff roles, separate from any organization role. Everyone on staff can look (never
 * at page contents); what they may change depends on the role:
 *   admin (MAX_ADMIN_EMAILS)    everything
 *   org_ops                     organizations: limits, ownership recovery, removing members,
 *                               moderation, switching organizations on for people
 *   moderator                   people's standing, reports, marketplace review, org moderation
 *   comms                       official Max announcements and release notes
 *   security, support           read-only (support: MAX_SUPPORT_EMAILS)
 * Other staff are listed in MAX_STAFF as "email:role", comma-separated.
 */
export type PlatformRole = "admin" | "org_ops" | "moderator" | "security" | "support" | "comms";
export type StaffAction = "orgs" | "moderate" | "people" | "reports" | "apps" | "features" | "delete" | "comms";
const STAFF_CAN: Record<PlatformRole, StaffAction[]> = {
  admin: ["orgs", "moderate", "people", "reports", "apps", "features", "delete", "comms"],
  comms: ["comms"],
  org_ops: ["orgs", "moderate", "features"],
  moderator: ["moderate", "people", "reports", "apps"],
  security: [],
  support: [],
};
export const staffCan = (role: PlatformRole, action: StaffAction) => STAFF_CAN[role].includes(action);

export function platformRole(email: string | null | undefined): PlatformRole | null {
  if (isAdminEmail(email)) return "admin";
  const e = email?.trim().toLowerCase();
  if (e) {
    for (const entry of (process.env.MAX_STAFF ?? "").split(/[,\s]+/)) {
      const [who, role] = entry.split(":").map((x) => x.trim().toLowerCase());
      if (who === e && (role === "org_ops" || role === "moderator" || role === "security" || role === "support" || role === "comms")) return role;
    }
  }
  if (isAdminEmail(email, process.env.MAX_SUPPORT_EMAILS ?? "")) return "support";
  return null;
}

const WEEK = 7 * 86_400_000;
const SCAN = 5000;

/** Weekly counts for the last `weeks` weeks, oldest first. */
function weekly(times: number[], now: number, weeks = 8) {
  const out = Array.from({ length: weeks }, (_, i) => ({ weekStart: now - (weeks - i) * WEEK, count: 0 }));
  for (const t of times) {
    const i = weeks - 1 - Math.floor((now - t) / WEEK);
    if (i >= 0 && i < weeks) out[i].count++;
  }
  return out;
}

/**
 * The dashboard's headline numbers and trends. Counts only, from metadata: never page contents.
 * Per-person usage is loaded a page at a time (adminUsers), so this stays fast as Max grows.
 */
export async function adminOverview(db: Db, now: number) {
  const [settings, moderation, sites, orgRows, events, audit, reports] = await Promise.all([
    db.listAll("settings", SCAN),
    db.listAll("moderation", SCAN),
    db.listAll("sites", SCAN),
    db.listAll("orgs", SCAN),
    db.listAll("orgEvents", 2000),
    db.listAll("audit", 2000),
    db.list("reports", REPORTS),
  ]);
  const week = now - WEEK;
  const memberships = (await Promise.all(orgRows.map((o) => db.list("orgMembers", o.ownerId)))).flat();
  const invites = (await Promise.all(orgRows.map((o) => db.list("orgInvites", o.ownerId)))).flat();
  const activeOrgs = new Set(events.filter((e) => e.at >= week && e.ownerId !== PLATFORM).map((e) => e.ownerId));
  const failures = audit.filter((a) => !a.ok && a.at >= week);
  const people = settings.filter((s) => !isOrgNamespace(s.ownerId));
  return {
    totals: {
      users: people.length,
      activeThisWeek: people.filter((u) => (u.updatedAt ?? 0) >= week).length,
      newThisWeek: people.filter((u) => (u.joinedAt ?? 0) >= week).length,
      organizations: orgRows.length,
      activeOrganizations: orgRows.filter((o) => activeOrgs.has(o.ownerId) || o.updatedAt >= week).length,
      orgMembers: memberships.filter((m) => m.status === "active").length,
      pendingInvites: invites.filter((i) => i.status === "pending" && i.expiresAt > now).length,
      sites: sites.length,
      suspended: moderation.filter((m) => !isOrgNamespace(m.ownerId)).length,
      suspendedOrgs: moderation.filter((m) => isOrgNamespace(m.ownerId)).length,
      openReports: reports.filter((r) => r.status === "open").length,
      failuresThisWeek: failures.length,
      truncated: settings.length >= SCAN || orgRows.length >= SCAN,
    },
    trends: { signups: weekly(people.map((p) => p.joinedAt ?? 0), now), organizations: weekly(orgRows.map((o) => o.createdAt), now) },
    // What people told us in onboarding (counts only).
    onboarding: (() => {
      const answered = people.filter((p) => p.onboarding?.completedAt && !p.onboarding.skipped);
      const count = (values: (string | null | undefined)[]) => Object.entries(values.reduce<Record<string, number>>((acc, v) => (v ? ((acc[v] = (acc[v] ?? 0) + 1), acc) : acc), {})).map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n);
      return {
        started: people.filter((p) => p.onboarding).length,
        finished: answered.length,
        skipped: people.filter((p) => p.onboarding?.skipped).length,
        audience: count(answered.map((p) => p.onboarding?.audience)),
        uses: count(answered.flatMap((p) => p.onboarding?.uses ?? [])),
        roles: count(answered.map((p) => p.onboarding?.role)),
        teamSizes: count(answered.map((p) => p.onboarding?.teamSize)),
      };
    })(),
    incidents: Object.entries(
      failures.reduce<Record<string, number>>((acc, f) => {
        const key = `${f.op} · ${f.code ?? "error"}`;
        acc[key] = (acc[key] ?? 0) + 1;
        return acc;
      }, {}),
    )
      .map(([what, count]) => ({ what, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20),
  };
}

/** One page of people, with usage counted only for that page. Search matches name, email or id. */
export async function adminUsers(db: Db, opts: { search?: string; offset?: number; limit?: number }) {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
  const offset = Math.max(opts.offset ?? 0, 0);
  const q = opts.search?.trim().toLowerCase() ?? "";
  const [settings, moderation, sites] = await Promise.all([db.listAll("settings", SCAN), db.listAll("moderation", SCAN), db.listAll("sites", SCAN)]);
  const standing = new Map(moderation.map((m) => [m.ownerId, m]));
  const matches = settings
    .filter((s) => !isOrgNamespace(s.ownerId) && accountOf(s.ownerId) === s.ownerId)
    .filter((s) => !q || s.ownerId.toLowerCase() === q || (s.email ?? "").toLowerCase().includes(q) || (s.displayName ?? "").toLowerCase().includes(q))
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const invited = new Map<string, number>();
  for (const s of settings) if (s.invitedBy) invited.set(s.invitedBy, (invited.get(s.invitedBy) ?? 0) + 1);
  const users = [];
  for (const s of matches.slice(offset, offset + limit)) {
    // Every workspace of the account counts: the main one and any extra ones.
    const owners = [s.ownerId, ...(s.workspaces ?? []).map((w) => ownerFor(s.ownerId, w.id))];
    const [pageLists, shareLists, memberships] = await Promise.all([Promise.all(owners.map((o) => db.list("pages", o))), Promise.all(owners.map((o) => db.list("shares", o))), db.findBy("orgMembers", "accountId", s.ownerId)]);
    const pages = pageLists.flat().filter((p) => !p.isTemplate);
    const live = pages.filter((p) => !p.archivedAt);
    const lastActive = Math.max(s.updatedAt ?? 0, ...pages.map((p) => p.updatedAt));
    users.push({
      id: s.ownerId,
      name: s.displayName ?? null,
      email: s.email ?? null,
      joinedAt: s.joinedAt ?? null,
      lastActive: lastActive > 0 ? lastActive : null,
      pages: live.filter((p) => p.kind === "page" && !p.databaseId).length,
      databases: live.filter((p) => p.kind === "database").length,
      rows: live.filter((p) => p.databaseId).length,
      trashed: pages.length - live.length,
      workspaces: owners.length,
      organizations: memberships.length,
      orgsOn: (await organizationCreationAccess(db, s.ownerId)).canCreate,
      onboarding: s.onboarding ? { audience: s.onboarding.audience ?? null, uses: s.onboarding.uses ?? [], role: s.onboarding.role ?? null, teamSize: s.onboarding.teamSize ?? null, done: !!s.onboarding.completedAt, skipped: !!s.onboarding.skipped } : null,
      sites: sites.filter((x) => accountOf(x.ownerId) === s.ownerId).length,
      invited: invited.get(s.ownerId) ?? 0,
      shares: shareLists.flat().length,
      status: standing.get(s.ownerId)?.status ?? "active",
      reason: standing.get(s.ownerId)?.reason ?? null,
    });
  }
  return { users, total: matches.length, offset, limit };
}

/** One person: their organizations and roles, workspaces, standing and the admin actions about them. */
export async function adminUser(db: Db, userId: string) {
  const s = (await db.list("settings", userId))[0];
  if (!s || isOrgNamespace(userId)) throw notFound("account");
  const memberships = await db.findBy("orgMembers", "accountId", userId);
  const organizations = [];
  for (const m of memberships) {
    const org = await getOrg(db, m.ownerId);
    if (org) organizations.push({ id: org.ownerId, name: org.name, icon: org.icon, role: m.role, status: m.status, joinedAt: m.joinedAt });
  }
  const invites = s.email ? (await db.findBy("orgInvites", "email", s.email.toLowerCase())).sort((a, b) => b.createdAt - a.createdAt).slice(0, 50) : [];
  const orgNames = new Map<string, string>();
  for (const i of invites) if (!orgNames.has(i.ownerId)) orgNames.set(i.ownerId, (await getOrg(db, i.ownerId))?.name ?? "Deleted organization");
  const moderation = (await db.list("moderation", userId))[0] ?? null;
  const events = (await db.listAll("orgEvents", 2000)).filter((e) => e.targetId === userId || e.actorId === userId).sort((a, b) => b.at - a.at).slice(0, 50);
  return {
    user: { id: userId, name: s.displayName ?? null, email: s.email ?? null, joinedAt: s.joinedAt ?? null, updatedAt: s.updatedAt ?? null, workspaces: [{ name: s.workspaceName?.trim() || "Personal" }, ...(s.workspaces ?? []).map((w) => ({ name: w.name }))], status: moderation?.status ?? "active", reason: moderation?.reason ?? null },
    organizations,
    invitations: invites.map((i) => ({ id: i._id, orgId: i.ownerId, orgName: orgNames.get(i.ownerId) ?? null, role: i.role, status: i.status, createdAt: i.createdAt, invitedByName: i.invitedByName })),
    events,
  };
}

/** Every organization with its owner, size and standing. */
export async function adminOrganizations(db: Db, opts: { search?: string; offset?: number; limit?: number; status?: "active" | "suspended" | "banned"; sort?: "newest" | "oldest" | "largest" | "recent" }, now: number) {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
  const offset = Math.max(opts.offset ?? 0, 0);
  const q = opts.search?.trim().toLowerCase() ?? "";
  const [rows, moderation] = await Promise.all([db.listAll("orgs", SCAN), db.listAll("moderation", SCAN)]);
  const standing = new Map(moderation.map((m) => [m.ownerId, m]));
  let matches = rows.filter((o) => (!q || o.ownerId === q || o.name.toLowerCase().includes(q) || o.slug.includes(q)) && (!opts.status || (standing.get(o.ownerId)?.status ?? "active") === opts.status));
  if (opts.sort === "largest") {
    const size = new Map(await Promise.all(matches.map(async (o) => [o.ownerId, (await db.list("orgMembers", o.ownerId)).length] as const)));
    matches = matches.sort((a, b) => (size.get(b.ownerId) ?? 0) - (size.get(a.ownerId) ?? 0));
  } else matches = matches.sort((a, b) => (opts.sort === "oldest" ? a.createdAt - b.createdAt : opts.sort === "recent" ? b.updatedAt - a.updatedAt : b.createdAt - a.createdAt));
  const organizations = [];
  for (const o of matches.slice(offset, offset + limit)) {
    const [members, invites] = await Promise.all([db.list("orgMembers", o.ownerId), db.list("orgInvites", o.ownerId)]);
    const owner = members.find((m) => m.role === "owner");
    organizations.push({
      id: o.ownerId,
      name: o.name,
      slug: o.slug,
      icon: o.icon,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
      owner: owner ? { id: owner.accountId, name: owner.name, email: owner.email } : null,
      members: members.filter((m) => m.status === "active").length,
      admins: members.filter((m) => m.role === "admin").length,
      guests: members.filter((m) => m.role === "guest").length,
      pendingInvites: invites.filter((i) => i.status === "pending" && i.expiresAt > now).length,
      maxMembers: o.maxMembers,
      status: standing.get(o.ownerId)?.status ?? "active",
      reason: standing.get(o.ownerId)?.reason ?? null,
    });
  }
  return { organizations, total: matches.length, offset, limit };
}

/**
 * One organization in full: members and their teams, invitation history, audit trail and usage.
 * Teamspace names are shown (they are the organization's structure); page contents never are.
 */
export async function adminOrganization(db: Db, ns: string, now: number) {
  const org = await getOrg(db, ns);
  if (!org) throw notFound("organization");
  const [members, invites, teams, events, pages, assets, moderation, sitesRows] = await Promise.all([
    db.list("orgMembers", ns),
    db.list("orgInvites", ns),
    db.list("orgTeams", ns),
    db.list("orgEvents", ns),
    db.list("pages", ns),
    db.list("assets", ns),
    db.list("moderation", ns),
    db.list("sites", ns),
  ]);
  const live = pages.filter((p) => !p.archivedAt && !p.isTemplate);
  return {
    org: { id: ns, name: org.name, slug: org.slug, icon: org.icon, description: org.description, createdAt: org.createdAt, updatedAt: org.updatedAt, createdBy: org.createdBy, policies: org.policies, maxMembers: org.maxMembers, maxPages: org.maxPages ?? null, maxStorageMb: org.maxStorageBytes ? Math.round(org.maxStorageBytes / 1_048_576) : null, status: moderation[0]?.status ?? "active", reason: moderation[0]?.reason ?? null },
    members: members
      .map((m) => ({ accountId: m.accountId, name: m.name, email: m.email, role: m.role, status: m.status, joinedAt: m.joinedAt, invitedBy: m.invitedBy, teams: teams.filter((t) => t.memberIds.includes(m.accountId)).map((t) => t.name) }))
      .sort((a, b) => a.joinedAt - b.joinedAt),
    teams: teams.map((t) => ({ id: t._id, name: t.name, members: t.memberIds.length, archivedAt: t.archivedAt })),
    teamspaces: live.filter((p) => p.teamspace && !p.parentId).map((p) => ({ id: p._id, title: p.title || "Untitled", icon: p.icon })),
    invitations: invites
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 200)
      .map((i) => ({ id: i._id, email: i.email, role: i.role, status: i.status === "pending" && i.expiresAt <= now ? "expired" : i.status, invitedByName: i.invitedByName, createdAt: i.createdAt, resolvedAt: i.resolvedAt })),
    events: events.sort((a, b) => b.at - a.at).slice(0, 200),
    stats: {
      pages: live.filter((p) => p.kind === "page" && !p.databaseId).length,
      databases: live.filter((p) => p.kind === "database").length,
      rows: live.filter((p) => p.databaseId).length,
      trashed: pages.length - live.length,
      files: assets.length,
      storageBytes: assets.filter((a) => !a.borrowed).reduce((n, a) => n + a.size, 0),
      sites: sitesRows.length,
      shares: (await db.list("shares", ns)).length,
    },
  };
}

/** Suspends (read-only), locks (no access, sites offline) or restores an organization. */
export async function setOrgModeration(db: Db, admin: { id: string; name?: string | null }, ns: string, status: ModerationRow["status"] | "active", reason: string, now: number) {
  const org = await getOrg(db, ns);
  if (!org) throw notFound("organization");
  const why = reason.trim().slice(0, 300);
  if (status !== "active" && !why) throw new MaxError("VALIDATION", "Give a reason. The organization's members will see it.");
  for (const m of await db.list("moderation", ns)) await db.delete("moderation", m._id);
  if (status !== "active") await db.insert("moderation", { ownerId: ns, status, reason: why, by: admin.id, updatedAt: now });
  await logEvent(db, PLATFORM, admin, `org.${status === "active" ? "restored" : status}`, ns, `${org.name}${why ? `: ${why}` : ""}`, now);
  await logEvent(db, ns, { id: admin.id, name: "Max admin" }, `org.${status === "active" ? "restored" : status}`, ns, why || null, now);
  return { status };
}

/** Ownership recovery: hands the organization to one of its active members, with a recorded reason. */
export async function recoverOrgOwnership(db: Db, admin: { id: string; name?: string | null }, ns: string, nextOwnerId: string, reason: string, now: number) {
  const org = await getOrg(db, ns);
  if (!org) throw notFound("organization");
  const why = reason.trim().slice(0, 300);
  if (!why) throw new MaxError("VALIDATION", "Give a reason for the recovery.");
  const owner = (await db.list("orgMembers", ns)).find((m) => m.role === "owner") ?? null;
  await handOver(db, { id: admin.id, name: "Max admin" }, org, owner, nextOwnerId, now, "owner.recovered_by_admin", why);
  // The new owner sets their own security phrase; the old one may be why recovery was needed.
  await db.patch("orgs", org._id, { phraseHash: null, phraseSalt: null, phraseFailures: 0, phraseLockedUntil: null });
  await logEvent(db, PLATFORM, admin, "org.ownership_recovered", ns, `${org.name} → ${nextOwnerId}: ${why}`, now);
  return { ok: true };
}

/** Operational limits for one organization: members, pages and storage (null: Max's defaults). */
export async function setOrgLimits(db: Db, admin: { id: string; name?: string | null }, ns: string, limits: { maxMembers?: number | null; maxPages?: number | null; maxStorageMb?: number | null }, now: number) {
  const org = await getOrg(db, ns);
  if (!org) throw notFound("organization");
  const check = (v: number | null | undefined, hi: number, what: string) => {
    if (v !== null && v !== undefined && (!Number.isInteger(v) || v < 1 || v > hi)) throw new MaxError("VALIDATION", `${what}: use a whole number from 1 to ${hi.toLocaleString("en")}, or no limit.`);
  };
  check(limits.maxMembers, 100_000, "Members");
  check(limits.maxPages, 1_000_000, "Pages");
  check(limits.maxStorageMb, 10_000_000, "Storage (MB)");
  const patch: Partial<typeof org> = { updatedAt: now };
  if (limits.maxMembers !== undefined) patch.maxMembers = limits.maxMembers;
  if (limits.maxPages !== undefined) patch.maxPages = limits.maxPages;
  if (limits.maxStorageMb !== undefined) patch.maxStorageBytes = limits.maxStorageMb === null ? null : limits.maxStorageMb * 1_048_576;
  await db.patch("orgs", org._id, patch);
  const show = (v: number | null | undefined) => (v === null || v === undefined ? "default" : v.toLocaleString("en"));
  await logEvent(db, PLATFORM, admin, "org.limits", ns, `${org.name}: members ${show(org.maxMembers)} → ${show(patch.maxMembers ?? org.maxMembers)}, pages ${show(org.maxPages)} → ${show(patch.maxPages !== undefined ? patch.maxPages : org.maxPages)}, storage MB ${show(org.maxStorageBytes ? org.maxStorageBytes / 1_048_576 : null)} → ${show(limits.maxStorageMb !== undefined ? limits.maxStorageMb : org.maxStorageBytes ? org.maxStorageBytes / 1_048_576 : null)}`, now);
  return { ok: true };
}

/** Removes one member (e.g. an abusive account) from an organization. The owner can't be removed. */
export async function adminRemoveOrgMember(db: Db, admin: { id: string; name?: string | null }, ns: string, accountId: string, reason: string, now: number) {
  const org = await getOrg(db, ns);
  const member = org ? (await db.list("orgMembers", ns, { field: "accountId", value: accountId }))[0] : null;
  if (!org || !member) throw notFound("member");
  if (member.role === "owner") throw new MaxError("FORBIDDEN", "Recover ownership to someone else first.");
  const why = reason.trim().slice(0, 300);
  if (!why) throw new MaxError("VALIDATION", "Give a reason.");
  await offboardConnections(db, ns, accountId, now);
  await db.delete("orgMembers", member._id);
  for (const share of await db.findBy("shares", "granteeId", accountId)) if (share.ownerId === ns) await db.delete("shares", share._id);
  for (const team of await db.list("orgTeams", ns)) if (team.memberIds.includes(accountId)) await db.patch("orgTeams", team._id, { memberIds: team.memberIds.filter((id) => id !== accountId), updatedAt: now });
  await logEvent(db, ns, { id: admin.id, name: "Max admin" }, "member.removed_by_admin", accountId, why, now);
  await logEvent(db, PLATFORM, admin, "org.member_removed", ns, `${org.name}: ${member.email ?? accountId} (${why})`, now);
  return { ok: true };
}

export async function adminDeleteOrg(db: Db, admin: { id: string; name?: string | null }, ns: string, confirmName: string, reason: string, purge: (ns: string) => Promise<number>, now: number) {
  const org = await getOrg(db, ns);
  if (!org) throw notFound("organization");
  if (confirmName.trim() !== org.name) throw new MaxError("VALIDATION", "Type the organization's name exactly to confirm.");
  const why = reason.trim().slice(0, 300);
  if (!why) throw new MaxError("VALIDATION", "Give a reason for deleting it.");
  return deleteOrganization(db, admin, org, purge, now, "platform", why);
}

/** The audit trail across Max: organization events and platform actions, newest first. */
export async function adminAudit(db: Db, filter: { scope?: string; action?: string; actor?: string; before?: number; limit?: number }) {
  const rows = filter.scope ? await db.list("orgEvents", filter.scope) : await db.listAll("orgEvents", SCAN);
  const events = filterEvents(rows, filter);
  const names = new Map<string, string>();
  for (const e of events) if (isOrgNamespace(e.ownerId) && !names.has(e.ownerId)) names.set(e.ownerId, (await getOrg(db, e.ownerId))?.name ?? "Deleted organization");
  return { events: events.map((e) => ({ ...e, scopeName: e.ownerId === PLATFORM ? "Platform" : (names.get(e.ownerId) ?? e.ownerId) })) };
}

/** Suspends (read-only), bans (no access), or restores an account. */
export async function setModeration(db: Db, adminId: string, userId: string, status: ModerationRow["status"] | "active", reason: string, now: number) {
  if (userId === adminId) throw new MaxError("VALIDATION", "You can't suspend or ban your own account.");
  if (isOrgNamespace(userId) || !(await db.list("settings", userId)).length) throw notFound("account");
  for (const m of await db.list("moderation", userId)) await db.delete("moderation", m._id);
  if (status !== "active") await db.insert("moderation", { ownerId: userId, status, reason: reason.trim().slice(0, 300), by: adminId, updatedAt: now });
  await logEvent(db, PLATFORM, { id: adminId }, `user.${status === "active" ? "restored" : status}`, userId, reason.trim().slice(0, 300) || null, now);
  return { status };
}

export async function listReports(db: Db) {
  return { reports: (await db.list("reports", REPORTS)).sort((a, b) => b.createdAt - a.createdAt) };
}

export async function setReportStatus(db: Db, id: string, status: ReportRow["status"], now: number) {
  const r = await db.get("reports", id);
  if (!r || r.ownerId !== REPORTS) throw notFound("report");
  await db.patch("reports", id, { status, resolvedAt: status === "resolved" ? now : null });
  return { ok: true };
}

/**
 * Anyone can report a problem: signed-in people from the app, visitors from a published page or
 * site. Short, and limited to ten an hour per person, so the inbox stays useful.
 */
export async function submitReport(
  db: Db,
  reporter: { id: string; name: string | null; email: string | null } | null,
  input: { kind: ReportRow["kind"]; message: string; url?: string | null; pageId?: string | null; siteSlug?: string | null },
  now: number,
) {
  const message = input.message.trim();
  if (message.length < 3) throw new MaxError("VALIDATION", "Tell us a little about the problem.");
  if (message.length > 2000) throw new MaxError("VALIDATION", "Keep it under 2,000 characters.");
  if (!["bug", "content", "other"].includes(input.kind)) throw new MaxError("VALIDATION", "Pick what kind of problem it is.");
  const recent = (await db.list("reports", REPORTS)).filter((r) => r.createdAt > now - 3600_000 && (reporter ? r.reporterId === reporter.id : r.reporterId === null));
  if (recent.length >= (reporter ? 10 : 30)) throw new MaxError("LIMIT", "You've sent a lot of reports in the last hour. Try again later.");
  const url = input.url && /^https?:\/\//.test(input.url) ? input.url.slice(0, 500) : null;
  await db.insert("reports", {
    ownerId: REPORTS,
    reporterId: reporter?.id ?? null,
    reporterName: reporter?.name?.slice(0, 120) ?? null,
    reporterEmail: reporter?.email?.slice(0, 320) ?? null,
    kind: input.kind,
    message,
    url,
    pageId: input.pageId?.slice(0, 64) ?? null,
    siteSlug: input.siteSlug?.slice(0, 40) ?? null,
    status: "open",
    createdAt: now,
    resolvedAt: null,
  });
  return { ok: true };
}

/** Dedicated platform growth dashboard: 12-week trends, WoW rates, activation, and top growing organizations. */
export async function adminGrowth(db: Db, now: number) {
  const [settings, orgRows, sites] = await Promise.all([
    db.listAll("settings", SCAN),
    db.listAll("orgs", SCAN),
    db.listAll("sites", SCAN),
  ]);
  const people = settings.filter((s) => !isOrgNamespace(s.ownerId));
  const owners = [
    ...people.slice(0, 200).flatMap((s) => [s.ownerId, ...(s.workspaces ?? []).map((w) => ownerFor(s.ownerId, w.id))]),
    ...orgRows.slice(0, 100).map((o) => o.ownerId),
  ];
  const pageLists = await Promise.all(owners.map((o) => db.list("pages", o)));
  const livePages = pageLists.flat().filter((p) => !p.archivedAt && !p.isTemplate);
  const signups12 = weekly(people.map((p) => p.joinedAt ?? 0), now, 12);
  const orgs12 = weekly(orgRows.map((o) => o.createdAt), now, 12);
  const pages12 = weekly(livePages.map((p) => p.createdAt), now, 12);
  const sites12 = weekly(sites.map((s) => s.createdAt), now, 12);

  const wow = (series: { count: number }[]) => {
    const cur = series.at(-1)?.count ?? 0;
    const prev = series.at(-2)?.count ?? 0;
    if (prev === 0) return cur > 0 ? 100 : 0;
    return Math.round(((cur - prev) / prev) * 100);
  };

  // Activation: how many users have created at least 1 page and at least 3 pages.
  const pagesPerUser = new Map<string, number>();
  for (const p of livePages) {
    if (!isOrgNamespace(p.ownerId)) {
      const acc = accountOf(p.ownerId);
      pagesPerUser.set(acc, (pagesPerUser.get(acc) ?? 0) + 1);
    }
  }
  const with1 = people.filter((u) => (pagesPerUser.get(u.ownerId) ?? 0) >= 1).length;
  const with3 = people.filter((u) => (pagesPerUser.get(u.ownerId) ?? 0) >= 3).length;
  const active30d = people.filter((u) => (u.updatedAt ?? 0) >= now - 30 * 86_400_000).length;

  // Top growing organizations (members joined in last 30 days + total members).
  const monthAgo = now - 30 * 86_400_000;
  const topOrgs = [];
  for (const o of orgRows.slice(0, 100)) {
    const members = (await db.list("orgMembers", o.ownerId)).filter((m) => m.status === "active");
    const added30d = members.filter((m) => m.joinedAt >= monthAgo).length;
    topOrgs.push({ id: o.ownerId, name: o.name, members: members.length, added30d, createdAt: o.createdAt });
  }
  topOrgs.sort((a, b) => b.added30d - a.added30d || b.members - a.members);

  return {
    kpis: {
      totalUsers: people.length,
      signupsWowPct: wow(signups12),
      orgsWowPct: wow(orgs12),
      pagesWowPct: wow(pages12),
      active30d,
      activation1Pct: people.length ? Math.round((with1 / people.length) * 100) : 0,
      activation3Pct: people.length ? Math.round((with3 / people.length) * 100) : 0,
      totalOrgs: orgRows.length,
      totalPages: livePages.length,
      totalSites: sites.length,
    },
    series: {
      signups: signups12,
      organizations: orgs12,
      pages: pages12,
      sites: sites12,
    },
    topOrgs: topOrgs.slice(0, 12),
  };
}

const ACCESS_LABEL = { none: "No access", view: "Can view", comment: "Can comment", full: "Can edit" } as const;

/**
 * Platform-admin access investigation: explains why a person has (or doesn't have) access
 * to an organization or a specific page inside it. Metadata and rules only — never page content.
 */
export async function adminInvestigateAccess(db: Db, input: { orgId: string; userId?: string | null; pageId?: string | null }) {
  const org = await getOrg(db, input.orgId);
  if (!org) throw notFound("organization");
  const [members, teams, rules, shares, pages] = await Promise.all([
    db.list("orgMembers", input.orgId),
    db.list("orgTeams", input.orgId),
    db.list("orgPageAccess", input.orgId),
    db.list("shares", input.orgId),
    db.list("pages", input.orgId),
  ]);
  const livePages = pages.filter((p) => !p.archivedAt && !p.isTemplate);
  const ruleMap = new Map(rules.map((r) => [r.pageId, r]));
  const teamMap = new Map(teams.filter((t) => !t.archivedAt).map((t) => [t._id, t]));
  const pageMap = new Map(pages.map((p) => [p._id, p]));

  const explainPage = async (page: PageRow, accountId: string) => {
    const m = members.find((x) => x.accountId === accountId);
    const directShare = shares.find((s) => s.pageId === page._id && s.granteeId === accountId);
    if (!m) {
      return directShare
        ? { level: directShare.level, label: `Guest · ${directShare.level}`, why: `Directly shared as guest by ${directShare.invitedBy}` }
        : { level: "none", label: "No access", why: "Not a member of this organization and no direct share" };
    }
    if (m.status !== "active") {
      return { level: "none", label: "No access", why: `Organization membership is ${m.status}` };
    }
    if (m.role === "guest") {
      return directShare
        ? { level: directShare.level, label: `Guest · ${directShare.level}`, why: "Organization guest with direct page share" }
        : { level: "none", label: "No access", why: "Organization guest without a direct share on this page" };
    }
    if (atLeastRole(m.role, "admin")) {
      return { level: "full", label: "Can edit", why: m.role === "owner" ? "Owner of the organization" : "Admin of the organization" };
    }
    const level = await memberLevel(db, input.orgId, accountId, m.role, page._id);
    const chain: { page: PageRow; rule: NonNullable<ReturnType<typeof ruleMap.get>> }[] = [];
    let cur: PageRow | null = page;
    for (let i = 0; cur && i < 60; i++) {
      const r = ruleMap.get(cur._id);
      if (r) chain.push({ page: cur, rule: r });
      const up: string | null = cur.parentId ?? cur.databaseId;
      cur = up ? (pageMap.get(up) ?? null) : null;
    }
    if (!chain.length) return { level, label: ACCESS_LABEL[level], why: "Open to all active members of the organization" };
    const reasons = chain.map(({ page: p, rule }) => {
      const where = p._id === page._id ? "this page" : `“${p.title || "Untitled"}”`;
      if (rule.memberIds.includes(accountId)) return `Listed directly on ${where}`;
      const team = rule.teamIds.map((t) => teamMap.get(t)).find((t) => t?.memberIds.includes(accountId));
      if (team) return `In team “${team.name}”, granted access on ${where}`;
      return `Everyone else on ${where}: ${ACCESS_LABEL[rule.othersLevel ?? "none"].toLowerCase()}`;
    });
    return { level, label: ACCESS_LABEL[level], why: reasons.join(" · ") };
  };

  if (input.pageId) {
    const page = pageMap.get(input.pageId);
    if (!page) throw notFound("page");
    const targetAccounts = input.userId ? [input.userId] : [...new Set([...members.map((m) => m.accountId), ...shares.filter((s) => s.pageId === page._id).map((s) => s.granteeId)])];
    const entries = [];
    for (const acc of targetAccounts.slice(0, 100)) {
      const m = members.find((x) => x.accountId === acc);
      const s = shares.find((x) => x.pageId === page._id && x.granteeId === acc);
      const res = await explainPage(page, acc);
      entries.push({ accountId: acc, name: m?.name ?? s?.name ?? null, email: m?.email ?? s?.email ?? null, role: m?.role ?? "guest", ...res });
    }
    return {
      org: { id: org.ownerId, name: org.name },
      page: { id: page._id, title: page.title || "Untitled", restricted: ruleMap.has(page._id) },
      entries,
    };
  }

  // Otherwise summarize a person's access across the org's restricted pages & teamspaces.
  const restrictedPages = livePages.filter((p) => ruleMap.has(p._id) || p.teamspace).slice(0, 60);
  if (input.userId) {
    const m = members.find((x) => x.accountId === input.userId);
    const results = [];
    for (const p of restrictedPages) {
      results.push({ pageId: p._id, title: p.title || "Untitled", teamspace: !!p.teamspace, ...(await explainPage(p, input.userId)) });
    }
    return {
      org: { id: org.ownerId, name: org.name },
      user: { accountId: input.userId, name: m?.name ?? null, email: m?.email ?? null, role: m?.role ?? "none", status: m?.status ?? "not_member", teams: teams.filter((t) => !t.archivedAt && t.memberIds.includes(input.userId!)).map((t) => t.name) },
      pages: results,
    };
  }

  return {
    org: { id: org.ownerId, name: org.name },
    pages: restrictedPages.map((p) => ({ pageId: p._id, title: p.title || "Untitled", teamspace: !!p.teamspace, restricted: ruleMap.has(p._id) })),
    members: members.map((m) => ({ accountId: m.accountId, name: m.name, email: m.email, role: m.role, status: m.status })),
  };
}

/* ── Platform notices (What's new, product updates & login popups) ─────────── */

const PLATFORM_NOTICE_OWNER = "platform";

function safeNoticeUrl(raw: string | null | undefined): string | null {
  const s = raw?.trim() ?? "";
  if (!s) return null;
  if (s.startsWith("/") && !s.startsWith("//")) return s.slice(0, 400);
  try {
    const u = new URL(s);
    if (u.protocol === "https:" || u.protocol === "http:") return u.toString().slice(0, 400);
  } catch {
    // invalid URL
  }
  throw new MaxError("VALIDATION", "Link must be an internal path (like /home?settings=connections) or an https:// URL.");
}

export async function listPlatformNotices(db: Db) {
  const rows = await db.list("platformNotices", PLATFORM_NOTICE_OWNER);
  return { notices: rows.sort((a, b) => b.createdAt - a.createdAt) };
}

export async function activePlatformNotices(db: Db, opts: { inOrg: boolean }, now = Date.now()) {
  const rows = await db.list("platformNotices", PLATFORM_NOTICE_OWNER);
  const notices = rows
    .filter((n) => {
      if (!n.active) return false;
      if (n.expiresAt && n.expiresAt <= now) return false;
      if (n.audience === "org_only" && !opts.inOrg) return false;
      if (n.audience === "personal_only" && opts.inOrg) return false;
      return true;
    })
    .sort((a, b) => b.createdAt - a.createdAt);
  return { notices };
}

export async function createPlatformNotice(
  db: Db,
  actor: { id: string; name: string },
  input: {
    kind: "whats_new" | "update" | "popup" | "maintenance";
    title: string;
    body: string;
    ctaLabel?: string | null;
    ctaUrl?: string | null;
    audience?: "all" | "org_only" | "personal_only";
    showAsPopup?: boolean;
    expiresInDays?: number | null;
  },
  now = Date.now(),
) {
  const title = input.title.trim();
  const body = input.body.trim();
  if (!title || title.length > 120) throw new MaxError("VALIDATION", "Title must be 1–120 characters.");
  if (!body || body.length > 2000) throw new MaxError("VALIDATION", "Message must be 1–2000 characters.");
  const ctaUrl = safeNoticeUrl(input.ctaUrl);
  const ctaLabel = ctaUrl ? (input.ctaLabel?.trim().slice(0, 60) || "Learn more") : null;
  const days = input.expiresInDays && input.expiresInDays > 0 ? Math.min(365, Math.floor(input.expiresInDays)) : null;
  const id = await db.insert("platformNotices", {
    ownerId: PLATFORM_NOTICE_OWNER,
    kind: input.kind,
    title,
    body,
    ctaLabel,
    ctaUrl,
    audience: input.audience ?? "all",
    showAsPopup: input.showAsPopup !== false,
    active: true,
    createdBy: actor.id,
    createdByName: actor.name,
    createdAt: now,
    expiresAt: days ? now + days * 86_400_000 : null,
  });
  return { id };
}

export async function updatePlatformNotice(
  db: Db,
  id: string,
  patch: { active?: boolean; showAsPopup?: boolean; title?: string; body?: string },
) {
  const row = await db.get("platformNotices", id);
  if (!row || row.ownerId !== PLATFORM_NOTICE_OWNER) throw new MaxError("NOT_FOUND", "Notice not found.");
  const next: Partial<typeof row> = {};
  if (patch.active !== undefined) next.active = patch.active;
  if (patch.showAsPopup !== undefined) next.showAsPopup = patch.showAsPopup;
  if (patch.title !== undefined) {
    const t = patch.title.trim();
    if (!t || t.length > 120) throw new MaxError("VALIDATION", "Title must be 1–120 characters.");
    next.title = t;
  }
  if (patch.body !== undefined) {
    const b = patch.body.trim();
    if (!b || b.length > 2000) throw new MaxError("VALIDATION", "Message must be 1–2000 characters.");
    next.body = b;
  }
  await db.patch("platformNotices", id, next);
  return { ok: true };
}

export async function deletePlatformNotice(db: Db, id: string) {
  const row = await db.get("platformNotices", id);
  if (!row || row.ownerId !== PLATFORM_NOTICE_OWNER) throw new MaxError("NOT_FOUND", "Notice not found.");
  await db.delete("platformNotices", id);
  return { ok: true };
}
