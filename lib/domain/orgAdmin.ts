/**
 * Running an organization beyond the basics: custom roles, the company directory, explaining
 * who can open a page and why, scheduled access reviews, moving personal pages in, and starter
 * templates. Everything checks membership and role here; page content is never returned.
 */
import { MaxError, notFound } from "./errors";
import type { Db, Storage } from "./db";
import type { OrgCapability, OrgCustomRole, OrgMemberRow, OrgRow, PageRow, TableName } from "./types";
import { atLeastRole, CAPABILITIES, getOrg, isOrgNamespace, logEvent, memberOf, orgAccess, type OrgActor } from "./organizations";
import { memberLevel, setPageAccess } from "./orgPageAccess";
import { createTeam } from "./organizations";
import { PRODUCT_COMPANY_SECTIONS } from "./gallery";
import { galleryMetrics, installNode } from "./ops/templates";
import { allPages, pageLimit, LIMITS } from "./ops/helpers";
import { notify } from "./notifications";
import { accountOf, ownerFor } from "./workspaces";
import { execute } from "./ops";
import { shortId } from "./ops/databaseDefaults";

const DAY = 86_400_000;

async function admin(db: Db, actor: { id: string }, ns: string) {
  const access = await orgAccess(db, actor.id, ns);
  if (!access) throw notFound("organization");
  if (!atLeastRole(access.member.role, "admin")) throw new MaxError("FORBIDDEN", "Only the organization's admins can do that.");
  return access;
}
async function member(db: Db, actor: { id: string }, ns: string) {
  const access = await orgAccess(db, actor.id, ns);
  if (!access) throw notFound("organization");
  return access;
}

/* ── Custom roles ────────────────────────────────────────────────────────── */

export function rolesOf(org: OrgRow) {
  return { roles: org.roles ?? [], capabilities: CAPABILITIES };
}

/** Replaces the organization's custom roles. Members whose role was removed go back to plain members. */
export async function setCustomRoles(db: Db, actor: OrgActor, ns: string, input: { id?: string; name: string; description?: string; caps: string[] }[], now: number) {
  const { org } = await admin(db, actor, ns);
  if (input.length > 20) throw new MaxError("LIMIT", "Up to 20 custom roles.");
  const valid = new Set(CAPABILITIES.map((c) => c.cap));
  const seen = new Set<string>();
  const roles: OrgCustomRole[] = input.map((r) => {
    const name = r.name.replace(/\s+/g, " ").trim().slice(0, 40);
    if (!name) throw new MaxError("VALIDATION", "Give each role a name.");
    if (["owner", "admin", "member", "guest"].includes(name.toLowerCase())) throw new MaxError("VALIDATION", `"${name}" is a built-in role.`);
    if (seen.has(name.toLowerCase())) throw new MaxError("VALIDATION", `There are two roles named "${name}".`);
    seen.add(name.toLowerCase());
    return { id: r.id && /^[a-z0-9]{8}$/.test(r.id) ? r.id : shortId(), name, description: (r.description ?? "").trim().slice(0, 200), caps: [...new Set(r.caps)].filter((c): c is OrgCapability => valid.has(c as OrgCapability)) };
  });
  await db.patch("orgs", org._id, { roles, updatedAt: now });
  const ids = new Set(roles.map((r) => r.id));
  for (const m of await db.list("orgMembers", ns)) if (m.customRoleId && !ids.has(m.customRoleId)) await db.patch("orgMembers", m._id, { customRoleId: null, updatedAt: now });
  await logEvent(db, ns, actor, "roles.updated", null, roles.map((r) => `${r.name} (${r.caps.join(", ") || "nothing extra"})`).join("; ") || "none", now);
  return { roles };
}

/**
 * A member's custom role (admins), and their directory details: title, department and manager
 * (admins, or the person themselves for title and department).
 */
export async function setMemberProfile(db: Db, actor: OrgActor, ns: string, accountId: string, patch: { customRoleId?: string | null; title?: string | null; department?: string | null; managerId?: string | null }, now: number) {
  const { org, member: me } = await member(db, actor, ns);
  const isAdmin = atLeastRole(me.role, "admin");
  const target = await memberOf(db, ns, accountId);
  if (!target) throw notFound("member");
  if (!isAdmin && (accountId !== actor.id || patch.customRoleId !== undefined || patch.managerId !== undefined)) throw new MaxError("FORBIDDEN", "Only admins can change roles and reporting lines.");
  const next: Partial<OrgMemberRow> = { updatedAt: now };
  if (patch.customRoleId !== undefined) {
    if (patch.customRoleId && !org.roles?.some((r) => r.id === patch.customRoleId)) throw new MaxError("VALIDATION", "That role doesn't exist.");
    if (patch.customRoleId && target.role !== "member") throw new MaxError("VALIDATION", "Custom roles are for members (admins can already do everything).");
    next.customRoleId = patch.customRoleId;
  }
  if (patch.title !== undefined) next.title = patch.title?.trim().slice(0, 80) || null;
  if (patch.department !== undefined) next.department = patch.department?.trim().slice(0, 60) || null;
  if (patch.managerId !== undefined) {
    if (patch.managerId) {
      if (patch.managerId === accountId) throw new MaxError("VALIDATION", "Someone can't report to themselves.");
      const members = await db.list("orgMembers", ns);
      if (!members.some((m) => m.accountId === patch.managerId && m.status === "active")) throw new MaxError("VALIDATION", "The manager must be an active member.");
      // No loops: walk up from the new manager.
      const up = new Map(members.map((m) => [m.accountId, m.managerId ?? null]));
      for (let cur: string | null = patch.managerId, i = 0; cur && i < 100; cur = up.get(cur) ?? null, i++) if (cur === accountId) throw new MaxError("VALIDATION", "That would make a reporting loop.");
    }
    next.managerId = patch.managerId || null;
  }
  await db.patch("orgMembers", target._id, next);
  await logEvent(db, ns, actor, "member.profile", accountId, Object.keys(next).filter((k) => k !== "updatedAt").join(", "), now);
  return { ok: true };
}

/** The company directory: people by department, with titles, managers, reporting lines and department home pages. */
export async function directory(db: Db, actor: { id: string }, ns: string) {
  const { org } = await member(db, actor, ns);
  const members = (await db.list("orgMembers", ns)).filter((m) => m.status === "active" && m.role !== "guest");
  const teams = (await db.list("orgTeams", ns)).filter((t) => !t.archivedAt);
  const roleName = new Map((org.roles ?? []).map((r) => [r.id, r.name]));
  const rawHomes = org.departmentHomes ?? {};
  const departmentHomes: Record<string, { pageId: string; title: string }> = {};
  for (const [dept, pageId] of Object.entries(rawHomes)) {
    const page = await db.get("pages", pageId);
    if (page && page.ownerId === ns && !page.archivedAt) departmentHomes[dept] = { pageId: page._id, title: page.title || dept };
  }
  return {
    people: members
      .map((m) => ({
        accountId: m.accountId,
        name: m.name,
        email: m.email,
        image: m.image,
        role: m.role,
        customRole: m.customRoleId ? (roleName.get(m.customRoleId) ?? null) : null,
        customRoleId: m.customRoleId ?? null,
        title: m.title ?? null,
        department: m.department ?? null,
        managerId: m.managerId ?? null,
        reports: members.filter((x) => x.managerId === m.accountId).map((x) => x.accountId),
        teams: teams.filter((t) => t.memberIds.includes(m.accountId)).map((t) => t.name),
      }))
      .sort((a, b) => (a.department ?? "~").localeCompare(b.department ?? "~") || (a.name ?? "").localeCompare(b.name ?? "")),
    departments: [...new Set(members.map((m) => m.department).filter(Boolean))].sort() as string[],
    departmentHomes,
  };
}

/** Creates (or links) a dedicated Department Home Page with its people, goals, docs and links. */
export async function createDepartmentHome(db: Db, storage: Storage | null, actor: OrgActor, ns: string, department: string, now: number) {
  const { org, member: me } = await member(db, actor, ns);
  const dept = department.trim().slice(0, 60);
  if (!dept || dept === "No department") throw new MaxError("VALIDATION", "Pick a department name first.");
  const existingId = org.departmentHomes?.[dept];
  if (existingId) {
    const existing = await db.get("pages", existingId);
    if (existing && existing.ownerId === ns && !existing.archivedAt) return { pageId: existing._id, created: false };
  }
  const members = (await db.list("orgMembers", ns)).filter((m) => m.status === "active" && m.department?.toLowerCase() === dept.toLowerCase());
  const roster = members.length
    ? members.map((m) => `- **${m.name || m.email || "Member"}**${m.title ? ` — ${m.title}` : ""}`).join("\n")
    : "- Add team members from Organization → Directory.";
  const markdown = [
    `# ${dept}`,
    "",
    `Welcome to the **${dept}** home page.`,
    "",
    "## Team",
    roster,
    "",
    "## Priorities & Goals",
    "- ",
    "",
    "## Key Docs & Runbooks",
    "- ",
    "",
    "## How to Reach Us",
    `- Ask in the ${dept} channel or tag a team member above.`,
    "",
  ].join("\n");
  const ctx = { db, storage, ownerId: ns, now, source: "ui" as const, org: { role: me.role }, actor: { id: actor.id, name: actor.name ?? "Someone", image: actor.image ?? null } };
  const { page } = (await execute("pages.create", { title: `${dept} Home`, icon: "🏢", teamspace: true, markdown }, ctx, "mutation")) as { page: PageRow };
  const departmentHomes = { ...(org.departmentHomes ?? {}), [dept]: page._id };
  await db.patch("orgs", org._id, { departmentHomes, updatedAt: now });
  await logEvent(db, ns, actor, "department.home_created", page._id, dept, now);
  return { pageId: page._id, created: true };
}

/** Offboarding checklist: everything a departing member owns, is assigned to, or has access to. */
export async function offboardingChecklist(db: Db, actor: OrgActor, ns: string, accountId: string) {
  await admin(db, actor, ns);
  const target = await memberOf(db, ns, accountId);
  if (!target) throw notFound("member");
  const [pages, teams, rules, shares, approvals, connections] = await Promise.all([
    db.list("pages", ns),
    db.list("orgTeams", ns),
    db.list("orgPageAccess", ns),
    db.list("shares", ns),
    db.list("approvals", ns),
    db.list("connections", ns),
  ]);
  const live = pages.filter((p) => !p.archivedAt && !p.isTemplate);
  const dbs = new Map(live.filter((p) => p.kind === "database").map((d) => [d._id, d.properties ?? []]));
  let assignedTasks = 0;
  for (const r of live) {
    if (!r.databaseId) continue;
    const props = dbs.get(r.databaseId) ?? [];
    if (props.some((p) => p.type === "person" && Array.isArray(r.values?.[p.id]) && (r.values![p.id] as string[]).includes(accountId))) assignedTasks++;
  }
  const ownedDocs = live.filter((p) => p.verification?.ownerId === accountId || (!p.verification?.ownerId && p.verification?.by === accountId)).map((p) => ({ id: p._id, title: p.title || "Untitled" }));
  const reviewerDocs = live.filter((p) => p.verification?.reviewerId === accountId).map((p) => ({ id: p._id, title: p.title || "Untitled" }));
  const memberConnections = connections.filter((c) => c.ownerAccountId === accountId && c.status !== "disconnected" && c.status !== "pending").map((c) => ({ id: c._id, provider: c.provider, account: c.account, shared: c.shared }));
  const pendingApprovals = approvals.filter((a) => a.status === "pending" && a.reviewers.includes(accountId)).length;
  const memberTeams = teams.filter((t) => !t.archivedAt && t.memberIds.includes(accountId)).map((t) => t.name);
  const privatePages = rules.filter((r) => r.memberIds.includes(accountId)).length;
  const directShares = shares.filter((s) => s.granteeId === accountId).length;
  return {
    member: { accountId: target.accountId, name: target.name, email: target.email, role: target.role, department: target.department ?? null },
    assignedTasks,
    ownedDocs,
    reviewerDocs,
    connections: memberConnections,
    pendingApprovals,
    teams: memberTeams,
    privatePages,
    directShares,
  };
}

/* ── Who can open a page, and why ────────────────────────────────────────── */

const LEVEL_LABEL = { none: "No access", view: "Can view", comment: "Can comment", full: "Can edit" } as const;

/**
 * Every member's access to one page, with the reason: their role, a private page's list (by
 * name or team, and from which page it's inherited), "everyone else" on that page, or open to
 * the organization. Guests appear through their page shares.
 */
export async function effectiveAccess(db: Db, actor: { id: string }, ns: string, pageId: string) {
  const { member: me } = await member(db, actor, ns);
  const page = await db.get("pages", pageId);
  if (!page || page.ownerId !== ns) throw notFound("page");
  if ((await memberLevel(db, ns, actor.id, me.role, pageId)) === "none") throw notFound("page");
  const rules = new Map((await db.list("orgPageAccess", ns)).map((r) => [r.pageId, r]));
  const teams = new Map((await db.list("orgTeams", ns)).filter((t) => !t.archivedAt).map((t) => [t._id, t]));
  // The private-page rules on this page's chain, nearest first.
  const chain: { page: PageRow; rule: NonNullable<ReturnType<typeof rules.get>> }[] = [];
  let cur: PageRow | null = page;
  for (let i = 0; cur && i < 60; i++) {
    const r = rules.get(cur._id);
    if (r) chain.push({ page: cur, rule: r });
    const up: string | null = cur.parentId ?? cur.databaseId;
    cur = up ? await db.get("pages", up) : null;
  }
  const members = (await db.list("orgMembers", ns)).filter((m) => m.status === "active");
  const people = [];
  for (const m of members) {
    if (m.role === "guest") continue;
    const level = await memberLevel(db, ns, m.accountId, m.role, pageId);
    let why: string;
    if (atLeastRole(m.role, "admin")) why = m.role === "owner" ? "Owner of the organization" : "Admin of the organization";
    else if (!chain.length) why = "Open to everyone in the organization";
    else {
      const reasons: string[] = [];
      for (const { page: p, rule } of chain) {
        const where = p._id === page._id ? "this page" : `“${p.title || "Untitled"}”`;
        if (rule.memberIds.includes(m.accountId)) reasons.push(`On ${where}'s list`);
        else {
          const team = rule.teamIds.map((t) => teams.get(t)).find((t) => t?.memberIds.includes(m.accountId));
          reasons.push(team ? `In team ${team.name}, on ${where}'s list` : `Everyone else on ${where}: ${LEVEL_LABEL[rule.othersLevel ?? "none"].toLowerCase()}`);
        }
      }
      why = reasons.join(" · ");
    }
    people.push({ accountId: m.accountId, name: m.name, email: m.email, role: m.role, level, levelLabel: LEVEL_LABEL[level], why });
  }
  const guests = (await db.list("shares", ns, { field: "pageId", value: pageId })).map((s) => ({ accountId: s.granteeId, name: s.name, email: s.email, level: s.level, why: "Shared with them directly (guest)" }));
  return { page: { id: page._id, title: page.title }, restricted: chain.length > 0, inheritedFrom: chain[0] && chain[0].page._id !== page._id ? { id: chain[0].page._id, title: chain[0].page.title } : null, people: people.sort((a, b) => ["full", "comment", "view", "none"].indexOf(a.level) - ["full", "comment", "view", "none"].indexOf(b.level)), guests };
}

/* ── Access reviews ──────────────────────────────────────────────────────── */

/**
 * What to look at in a review: private pages and who's on them, people outside the organization
 * with access, admins, connected apps and services. Names only, never page content.
 */
export async function accessReview(db: Db, actor: OrgActor, ns: string, now: number) {
  const { org } = await admin(db, actor, ns);
  const members = await db.list("orgMembers", ns);
  const name = new Map(members.map((m) => [m.accountId, m.name ?? m.email ?? m.accountId]));
  const teams = new Map((await db.list("orgTeams", ns)).map((t) => [t._id, t]));
  const pages = new Map((await db.list("pages", ns)).map((p) => [p._id, p]));
  const rules = (await db.list("orgPageAccess", ns)).filter((r) => pages.get(r.pageId) && !pages.get(r.pageId)!.archivedAt);
  const shares = await db.list("shares", ns);
  const memberIds = new Set(members.map((m) => m.accountId));
  const installs = (await db.list("installations", ns)).filter((i) => !i.revokedAt);
  const connections = (await db.list("connections", ns)).filter((c) => c.status !== "disconnected" && c.status !== "pending");
  const every = org.reviewEveryDays ?? null;
  return {
    lastReviewAt: org.lastReviewAt ?? null,
    lastReviewBy: org.lastReviewBy ? (name.get(org.lastReviewBy) ?? null) : null,
    reviewEveryDays: every,
    dueAt: every ? (org.lastReviewAt ?? org.createdAt) + every * DAY : null,
    overdue: !!every && (org.lastReviewAt ?? org.createdAt) + every * DAY < now,
    privatePages: rules.map((r) => ({ pageId: r.pageId, title: pages.get(r.pageId)!.title || "Untitled", teamspace: !!pages.get(r.pageId)!.teamspace, people: r.memberIds.map((id) => name.get(id) ?? "Former member"), teams: r.teamIds.map((id) => teams.get(id)?.name ?? "Deleted team"), others: r.othersLevel ?? "none", formerMembers: r.memberIds.filter((id) => !memberIds.has(id)).length })),
    guests: shares.filter((s) => !memberIds.has(s.granteeId)).map((s) => ({ name: s.name ?? s.email ?? "Someone", email: s.email, page: pages.get(s.pageId)?.title || "Untitled", pageId: s.pageId, level: s.level, since: s.createdAt })),
    admins: members.filter((m) => atLeastRole(m.role, "admin") && m.status === "active").map((m) => ({ name: name.get(m.accountId)!, role: m.role })),
    customRoles: (org.roles ?? []).map((r) => ({ name: r.name, caps: r.caps, people: members.filter((m) => m.customRoleId === r.id).length })),
    apps: installs.length,
    connections: connections.map((c) => ({ provider: c.provider, account: c.account, shared: c.shared, owner: name.get(c.ownerAccountId) ?? "Former member", lastUsedAt: c.lastUsedAt })),
  };
}

export async function completeReview(db: Db, actor: OrgActor, ns: string, note: string, now: number) {
  const { org } = await admin(db, actor, ns);
  await db.patch("orgs", org._id, { lastReviewAt: now, lastReviewBy: actor.id, updatedAt: now });
  await logEvent(db, ns, actor, "access.reviewed", null, note.trim().slice(0, 300) || null, now);
  return { lastReviewAt: now };
}

export async function setReviewSchedule(db: Db, actor: OrgActor, ns: string, days: number | null, now: number) {
  const { org } = await admin(db, actor, ns);
  if (days !== null && ![30, 60, 90, 180, 365].includes(days)) throw new MaxError("VALIDATION", "Pick every 30, 60, 90, 180 or 365 days, or never.");
  await db.patch("orgs", org._id, { reviewEveryDays: days, updatedAt: now });
  await logEvent(db, ns, actor, "access.review_schedule", null, days ? `every ${days} days` : "off", now);
  return { reviewEveryDays: days };
}

/** Reminds admins of overdue reviews (once a week at most). Called by the hourly sweep. */
export async function remindReviews(db: Db, now: number) {
  let sent = 0;
  for (const org of await db.listAll("orgs", 2000)) {
    if (!org.reviewEveryDays) continue;
    const due = (org.lastReviewAt ?? org.createdAt) + org.reviewEveryDays * DAY;
    if (due > now) continue;
    const admins = (await db.list("orgMembers", org.ownerId)).filter((m) => m.status === "active" && atLeastRole(m.role, "admin")).map((m) => m.accountId);
    const week = Math.floor(now / (7 * DAY));
    sent += await notify(db, admins, { kind: "access", ownerId: org.ownerId, pageId: null, actor: null, title: `Time for ${org.name}'s access review`, body: "Check who can see private pages, guests, admins and connected apps, then mark it reviewed (Organization → Access).", key: `review:${org.ownerId}:${week}` }, now);
  }
  return sent;
}

/* ── Bringing personal pages in ──────────────────────────────────────────── */

/** Every page under (and including) `root`: sub-pages and database rows. */
async function subtree(db: Db, owner: string, root: PageRow) {
  const all = await db.list("pages", owner);
  const kids = new Map<string, PageRow[]>();
  for (const p of all) {
    const up = p.parentId ?? p.databaseId;
    if (up) kids.set(up, [...(kids.get(up) ?? []), p]);
  }
  const out: PageRow[] = [];
  const walk = (p: PageRow, depth: number) => {
    if (depth > 60 || out.length > 5000) return;
    out.push(p);
    for (const k of kids.get(p._id) ?? []) walk(k, depth + 1);
  };
  walk(root, 0);
  return out;
}

const PAGE_TABLES: TableName[] = ["documents", "assets", "versions", "comments", "approvals"];
const DROP_TABLES: TableName[] = ["shares", "shareLinks", "sites", "presence", "collabRooms", "collabAwareness"];

/**
 * Moves (or copies) a page from your workspace into an organization, with everything inside it:
 * sub-pages, database rows, files, comments and history keep their ids, so links between them
 * still work. Shares, public links and sites are removed (the organization's policies apply
 * now), and links to pages left behind are reported. `preview` says what would happen first.
 */
export async function moveIntoOrganization(db: Db, storage: Storage | null, actor: OrgActor, input: { pageId: string; fromWorkspace: string | null; orgId: string; mode: "move" | "copy"; preview?: boolean }, now: number) {
  const access = await orgAccess(db, actor.id, input.orgId);
  if (!access) throw notFound("organization");
  const from = input.fromWorkspace ? ownerFor(actor.id, input.fromWorkspace) : actor.id;
  if (isOrgNamespace(from) || accountOf(from) !== actor.id) throw new MaxError("FORBIDDEN", "Only pages from your own workspaces can be brought in.");
  if (input.fromWorkspace) {
    const settings = (await db.list("settings", actor.id))[0];
    if (!settings?.workspaces?.some((w) => w.id === input.fromWorkspace)) throw notFound("workspace");
  }
  let root = await db.get("pages", input.pageId);
  if (!root || root.ownerId !== from || root.archivedAt || root.isTemplate) throw notFound("page");
  if (root.databaseId) throw new MaxError("VALIDATION", "Move the whole database, not one row.");
  let pages = await subtree(db, from, root);
  const ids = new Set(pages.map((p) => p._id));
  const outsideRelations = pages.reduce((n, p) => n + Object.values(p.values ?? {}).flat().filter((v) => typeof v === "string" && v.length > 20 && !ids.has(v) && /^[a-z0-9]{20,}$/i.test(v)).length, 0);
  const shares = (await Promise.all(pages.map((p) => db.list("shares", from, { field: "pageId", value: p._id })))).flat().length;
  const sites = (await Promise.all(pages.map((p) => db.list("sites", from, { field: "pageId", value: p._id })))).flat().length;
  const summary = { pages: pages.filter((p) => !p.databaseId).length, rows: pages.filter((p) => p.databaseId).length, shares, sites, outsideRelations };
  if (input.preview) return { preview: summary };
  const limit = access.org.maxPages ?? 20_000;
  if ((await db.list("pages", input.orgId)).length + pages.length > limit) throw new MaxError("LIMIT", "This would take the organization past its page limit.");

  if (input.mode === "copy") {
    // Copy in your workspace first (new ids, same structure), then move the copy.
    const ctx = { db, storage, ownerId: from, now, source: "ui" as const };
    const r = (await execute("pages.duplicate", { id: root._id }, ctx, "mutation")) as { page: PageRow };
    root = (await db.get("pages", r.page._id))!;
    await db.patch("pages", root._id, { title: root.title.replace(/ \(copy\)$/, "") });
    pages = await subtree(db, from, root);
  }
  const moving = new Set(pages.map((p) => p._id));
  for (const p of pages) {
    await db.patch("pages", p._id, { ownerId: input.orgId, favoriteRank: null, lastOpenedAt: null, updatedAt: now, updatedBy: actor.id, ...(p._id === root._id ? { parentId: null, teamspace: false } : {}) });
    for (const t of PAGE_TABLES) for (const row of await db.list(t, from, { field: "pageId" as never, value: p._id } as never)) await db.patch(t, (row as { _id: string })._id, { ownerId: input.orgId } as never);
    for (const t of DROP_TABLES) for (const row of await db.list(t, from, { field: "pageId" as never, value: p._id } as never)) await db.delete(t, (row as { _id: string })._id);
  }
  await logEvent(db, input.orgId, actor, input.mode === "move" ? "page.moved_in" : "page.copied_in", root._id, `${root.title || "Untitled"}: ${moving.size} pages and rows`, now);
  return { pageId: root._id, ...summary };
}

/* ── Starter templates ───────────────────────────────────────────────────── */

export const ORG_TEMPLATES = [
  { key: "product-company", name: "Product company", description: "Empty product and department teamspaces, teams, trackers, and scoped access. For organization admins." },
  { key: "company-wiki", name: "Company wiki", description: "About us, how we work, policies and tools, in a teamspace everyone can read." },
  { key: "departments", name: "Departments", description: "A home for each department: its people, projects, docs and announcements." },
  { key: "onboarding", name: "Onboarding", description: "A checklist for new people and a tracker for everyone joining." },
  { key: "projects", name: "Projects and tasks", description: "Projects with owners, status and due dates, and the tasks inside them." },
  { key: "meetings", name: "Meeting notes", description: "Agendas, notes and decisions, one row per meeting." },
  { key: "sop", name: "SOPs and policies", description: "Templates for procedures, policies, project briefs and incident notes, with owners and review dates." },
] as const;

const WIKI = {
  "About us": "# About us\n\n## What we do\n\n## Who we serve\n\n## Our values\n\n- \n",
  "How we work": "# How we work\n\n## Working hours and time off\n\n## Meetings\n\n## Writing things down\n\nDecisions and plans live in Max, so everyone can find them later.\n",
  Policies: "# Policies\n\nEach policy is a page with an owner and a review date. Verify it from the page menu when it's been checked.\n",
  Tools: "# Tools\n\n| Tool | What for | Who to ask |\n| --- | --- | --- |\n|  |  |  |\n",
};
const SOP_TEMPLATES = {
  "Standard operating procedure": "# {{title}}\n\n**Owner:** \n**Review by:** \n\n## Purpose\n\n## When to use it\n\n## Steps\n\n1. \n\n## Who to ask\n",
  Policy: "# {{title}}\n\n**Owner:** \n**Applies to:** \n**Effective:** {{today}}\n\n## Policy\n\n## Why\n\n## Exceptions\n",
  "Project brief": "# {{title}}\n\n## Problem\n\n## Goal and success measures\n\n## Scope\n\n## Timeline and milestones\n\n## Team\n",
  "Incident note": "# {{title}}\n\n**Date:** {{today}}\n**Severity:** \n\n## What happened\n\n## Impact\n\n## Timeline\n\n## Root cause\n\n## Follow-ups\n\n- [ ] \n",
};

/** Adds a starter structure to an organization, as the person adding it (admins and members alike). */
export async function applyOrgTemplate(db: Db, storage: Storage | null, actor: OrgActor, ns: string, key: string, now: number) {
  const { member: me } = await member(db, actor, ns);
  const ctx = { db, storage, ownerId: ns, now, source: "ui" as const, org: { role: me.role }, actor: { id: actor.id, name: actor.name ?? "Someone", image: actor.image ?? null } };
  const run = <T,>(op: string, args: Record<string, unknown>) => execute(op, args, ctx, "mutation") as Promise<T>;
  const page = async (title: string, args: Record<string, unknown> = {}) => (await run<{ page: PageRow }>("pages.create", { title, ...args })).page;
  let rootId: string;
  switch (key) {
    case "product-company": {
      if (!atLeastRole(me.role, "admin")) throw new MaxError("FORBIDDEN", "Only the organization's admins can install this template.");
      const [pages, teams] = await Promise.all([allPages(ctx), db.list("orgTeams", ns)]);
      const names = new Set(PRODUCT_COMPANY_SECTIONS.map(s => s.title.toLowerCase()));
      if (pages.some(p => !p.archivedAt && !p.parentId && !p.databaseId && !p.isTemplate && names.has(p.title.toLowerCase())) ||
          teams.some(t => !t.archivedAt && names.has(t.name.toLowerCase()))) {
        throw new MaxError("CONFLICT", "A team or top-level page already uses a starter name. Existing content was not changed.");
      }
      const metrics = PRODUCT_COMPANY_SECTIONS.map(galleryMetrics);
      if (pages.length + metrics.reduce((n, m) => n + m.count, 0) > await pageLimit(ctx)) throw new MaxError("LIMIT", "Adding this template would go past your page limit.");
      if (metrics.some(m => m.depth + 1 > LIMITS.depth)) throw new MaxError("LIMIT", "The template exceeds the page nesting limit.");
      rootId = "";
      for (const section of PRODUCT_COMPANY_SECTIONS) {
        const team = await createTeam(db, actor, ns, { name: section.title, memberIds: [actor.id] }, now);
        const root = await page(section.title, { icon: section.icon, teamspace: true });
        for (const child of section.children ?? []) await installNode(ctx, child, root._id);
        await setPageAccess(db, actor, ns, root._id, {
          memberIds: [], teamIds: [team.id],
          othersLevel: ["Customers", "Business", "Operations"].includes(section.title) ? "none" : "view",
        }, now);
        if (!rootId) rootId = root._id;
      }
      break;
    }
    case "company-wiki": {
      const root = await page("Company wiki", { icon: "📚", teamspace: true });
      for (const [title, markdown] of Object.entries(WIKI)) await page(title, { parentId: root._id, markdown });
      rootId = root._id;
      break;
    }
    case "departments": {
      const root = await page("Departments", { icon: "🏢", teamspace: true });
      for (const dept of ["Engineering", "Sales", "Operations", "People"]) await page(dept, { parentId: root._id, markdown: `# ${dept}\n\n## Who we are\n\n## What we're working on\n\n## How to ask us for help\n\n## Docs\n` });
      rootId = root._id;
      break;
    }
    case "onboarding": {
      const root = await page("Onboarding", { icon: "👋", teamspace: true });
      await page("New hire checklist", { parentId: root._id, markdown: "# New hire checklist\n\n## Before day one\n\n- [ ] Accounts and equipment ready\n- [ ] Buddy assigned\n\n## First week\n\n- [ ] Read the company wiki\n- [ ] Meet the team\n- [ ] First small task done\n\n## First month\n\n- [ ] Check-in with your manager\n" });
      const { database } = await run<{ database: PageRow }>("databases.create", { title: "Joining", parentId: root._id });
      await run("properties.add", { databaseId: database._id, name: "Person", type: "person" });
      await run("properties.add", { databaseId: database._id, name: "Buddy", type: "person" });
      await run("properties.add", { databaseId: database._id, name: "Starts", type: "date" });
      rootId = root._id;
      break;
    }
    case "projects":
      rootId = (await run<{ id: string }>("gallery.install", { key: "projects-tasks" })).id ?? "";
      break;
    case "meetings":
      rootId = (await run<{ id: string }>("gallery.install", { key: "meeting-notes" })).id ?? "";
      break;
    case "sop": {
      const root = await page("SOPs and policies", { icon: "🧭", markdown: "Create a new procedure, policy, brief or incident note from the templates (New page → template). Verify each page when it's been checked; Organization → Insights lists the ones due for review." });
      for (const [title, markdown] of Object.entries(SOP_TEMPLATES)) await run("templates.create", { title, markdown });
      rootId = root._id;
      break;
    }
    default:
      throw new MaxError("VALIDATION", "Unknown template.");
  }
  await logEvent(db, ns, actor, "template.applied", rootId || null, ORG_TEMPLATES.find((t) => t.key === key)?.name ?? key, now);
  return { pageId: rootId };
}

export { getOrg };

/* ── Transport-neutral entry points (convex/organizations.ts and local mode) ── */

export async function orgAdminRead(db: Db, actor: OrgActor, a: { orgId: string; fn: string; pageId?: string; accountId?: string; at?: number }) {
  const now = a.at ?? Date.now();
  if (a.fn === "roles") {
    const { org } = await member(db, actor, a.orgId);
    return { ...rolesOf(org), presets: (await import("./organizations")).ROLE_PRESETS };
  }
  if (a.fn === "directory") return directory(db, actor, a.orgId);
  if (a.fn === "access") return effectiveAccess(db, actor, a.orgId, a.pageId ?? "");
  if (a.fn === "review") return accessReview(db, actor, a.orgId, now);
  if (a.fn === "templates") return { templates: ORG_TEMPLATES };
  if (a.fn === "offboard") return offboardingChecklist(db, actor, a.orgId, a.accountId ?? "");
  throw new MaxError("VALIDATION", "Unknown request.");
}

export async function orgAdminWrite(db: Db, storage: Storage | null, actor: OrgActor, orgId: string, fn: string, args: Record<string, unknown>, now: number) {
  switch (fn) {
    case "setRoles":
      return setCustomRoles(db, actor, orgId, (args.roles as never) ?? [], now);
    case "profile":
      return setMemberProfile(db, actor, orgId, String(args.accountId ?? ""), args.patch as never, now);
    case "completeReview":
      return completeReview(db, actor, orgId, String(args.note ?? ""), now);
    case "reviewSchedule":
      return setReviewSchedule(db, actor, orgId, (args.days as number | null) ?? null, now);
    case "moveIn":
      return moveIntoOrganization(db, storage, actor, { pageId: String(args.pageId ?? ""), fromWorkspace: (args.fromWorkspace as string | null) ?? null, orgId, mode: args.mode === "copy" ? "copy" : "move", preview: !!args.preview }, now);
    case "template":
      return applyOrgTemplate(db, storage, actor, orgId, String(args.key ?? ""), now);
    case "departmentHome":
      return createDepartmentHome(db, storage, actor, orgId, String(args.department ?? ""), now);
    default:
      throw new MaxError("VALIDATION", "Unknown request.");
  }
}
