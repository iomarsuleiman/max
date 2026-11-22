/**
 * Provider connections and sync (Max → GitHub, Google, Plain, Slack, Teams).
 *
 *  - A connection is one signed-in provider account, in one workspace or organization. Its tokens
 *    are sealed (crypto.ts) and never leave the server. In an organization a connection is either
 *    a member's own or shared (managed by its admins). Offboarding can hand a shared connection
 *    to another active admin. Otherwise the credentials are revoked.
 *  - A sync links one provider object (a repository's issues, a calendar…) to one Max database:
 *    import, export or two-way, with a field map, a schedule, and a rule for conflicts. Each
 *    synced row has an external link (id, url, and hashes of both sides at the last sync), so
 *    nothing is duplicated and changes on either side are noticed. Provider deletions never
 *    delete Max rows; they're marked "removed in <provider>".
 *  - The work is split into database steps (this file, run in mutations) and network flows
 *    (flows.ts, run in actions), so a slow provider never holds a transaction open.
 *  - Rows are written through execute() as the person who set up the sync, so permissions,
 *    private pages, automations and webhooks behave exactly as if they'd typed it.
 */
import { MaxError, notFound } from "../errors";
import type { Db } from "../db";
import type { OrgRole, PageRow, PropertyDef, PropertyValue } from "../types";
import { execute as exec } from "../ops";

const execute = <T = unknown,>(op: string, args: Record<string, unknown>, ctx: Parameters<typeof exec>[2]) => exec(op, args, ctx) as Promise<T>;
import { accountOf, ownerFor } from "../workspaces";
import { atLeastRole, can, isOrgNamespace, logEvent, memberOf, orgAccess, PLATFORM } from "../organizations";
import { hiddenFor } from "../orgPageAccess";
import { notify } from "../notifications";
import { hashValues, randomToken, sha256 } from "./crypto";
import { objectDef, provider, providers, syncPresets, type Direction, type ExternalItem, type FieldDef, type ProviderDef } from "./providers";
import { fireExternalEvent } from "../ops/recordHooks";
import type { ConnectionRow, ExternalLinkRow, SyncRow } from "../types";

export const LIMITS = { connectionsPerWorkspace: 30, syncsPerWorkspace: 40, linksPerSync: 5000, pushesPerRun: 25, postsPerRun: 25 };
const STATE_TTL = 10 * 60_000;
const LEASE = 10 * 60_000;
export const POST_RETRY_MS = [60_000, 10 * 60_000, 60 * 60_000];

export interface Actor {
  id: string;
  name?: string | null;
}

/* ── Where, and who may ──────────────────────────────────────────────────── */

/** The namespace a workspace id names for this person: their own workspace, or an organization they belong to. */
export async function namespaceFor(db: Db, actor: Actor, workspace: string | null): Promise<{ ns: string; role: OrgRole | null }> {
  if (workspace && isOrgNamespace(workspace)) {
    const m = await memberOf(db, workspace, actor.id);
    if (!m || m.status !== "active" || m.role === "guest") throw new MaxError("FORBIDDEN", "Only an organization's members can connect apps to it.");
    return { ns: workspace, role: m.role };
  }
  if (!workspace) return { ns: actor.id, role: null };
  const row = (await db.list("settings", actor.id))[0];
  if (!row?.workspaces?.some((w) => w.id === workspace)) throw notFound("workspace");
  return { ns: ownerFor(actor.id, workspace), role: null };
}

/** May this person change (pause, edit, disconnect) a connection? Owner, or an org admin. */
async function canManage(db: Db, actor: Actor, c: ConnectionRow): Promise<boolean> {
  if (!isOrgNamespace(c.ownerId)) return c.ownerAccountId === actor.id;
  const m = await memberOf(db, c.ownerId, actor.id);
  return !!m && m.status === "active" && m.role !== "guest" && (c.ownerAccountId === actor.id || atLeastRole(m.role, "admin"));
}

/** May this person use a connection in a sync? Its owner, or anyone in the org for shared ones. */
async function canUse(db: Db, actor: Actor, c: ConnectionRow): Promise<boolean> {
  if (!isOrgNamespace(c.ownerId)) return c.ownerAccountId === actor.id;
  const m = await memberOf(db, c.ownerId, actor.id);
  return !!m && m.status === "active" && m.role !== "guest" && (c.ownerAccountId === actor.id || c.shared);
}

async function ownConnection(db: Db, actor: Actor, id: string, need: "manage" | "use" | "see" = "manage") {
  const c = await db.get("connections", id);
  if (!c || c.status === "disconnected" || c.status === "pending") throw notFound("connection");
  const ok = need === "manage" ? await canManage(db, actor, c) : need === "use" ? await canUse(db, actor, c) : (await canUse(db, actor, c)) || (await canManage(db, actor, c));
  if (!ok) throw notFound("connection");
  return c;
}

/* ── Organization app policy ─────────────────────────────────────────────── */

/** "github", "slack"… for connectors; "app:<id>" for marketplace apps. */
export type PolicyKey = string;

export async function appPolicy(db: Db, ns: string, now = Date.now()) {
  const row = (await db.list("appPolicies", ns))[0];
  const minWin = Math.floor(now / 60_000);
  const dayWin = Math.floor(now / 86_400_000);
  return {
    mode: row?.mode ?? "open",
    allowed: row?.allowed ?? [],
    blocked: row?.blocked ?? [],
    approval: row?.approval ?? [],
    orgRatePerMinute: row?.orgRatePerMinute ?? null,
    orgDailyQuota: row?.orgDailyQuota ?? null,
    usedThisMinute: row?.rateWindow === minWin ? (row.rateCount ?? 0) : 0,
    usedToday: row?.dayWindow === dayWin ? (row.dayCount ?? 0) : 0,
  };
}

/** Throws unless this person may connect `key` here. Admins may connect anything that isn't blocked. */
export async function checkPolicy(db: Db, ns: string, actor: Actor, role: OrgRole | null, key: PolicyKey) {
  if (!isOrgNamespace(ns)) return;
  const p = await appPolicy(db, ns);
  if (p.blocked.includes(key)) throw new MaxError("FORBIDDEN", "Your organization doesn't allow this app.");
  if (role && atLeastRole(role, "admin")) return;
  const needsApproval = p.approval.includes(key) || (p.mode === "approved" && !p.allowed.includes(key));
  if (!needsApproval) return;
  const approved = (await db.list("appRequests", ns)).some((r) => r.key === key && r.requestedBy === actor.id && r.status === "approved");
  if (!approved) throw new MaxError("FORBIDDEN", "Your organization's admins need to approve this app first. Ask for approval from its page.", { needsApproval: true });
}

export async function setAppPolicy(
  db: Db,
  actor: Actor,
  ns: string,
  patch: { mode?: "open" | "approved"; allowed?: string[]; blocked?: string[]; approval?: string[]; orgRatePerMinute?: number | null; orgDailyQuota?: number | null },
  now: number,
) {
  await requireOrgAdmin(db, ns, actor);
  const clean = (xs?: string[]) => (xs ? [...new Set(xs.map((x) => x.trim()).filter((x) => /^(app:[A-Za-z0-9_-]{4,64}|[a-z_]{2,30})$/.test(x)))].slice(0, 200) : undefined);
  const checkQuota = (v: number | null | undefined, hi: number, label: string) => {
    if (v !== undefined && v !== null && (!Number.isInteger(v) || v < 1 || v > hi)) throw new MaxError("VALIDATION", `${label}: use a whole number from 1 to ${hi.toLocaleString("en")}, or default.`);
  };
  checkQuota(patch.orgRatePerMinute, 100_000, "Per-minute limit");
  checkQuota(patch.orgDailyQuota, 10_000_000, "Daily quota");
  const row = (await db.list("appPolicies", ns))[0];
  const next = {
    mode: patch.mode ?? row?.mode ?? "open",
    allowed: clean(patch.allowed) ?? row?.allowed ?? [],
    blocked: clean(patch.blocked) ?? row?.blocked ?? [],
    approval: clean(patch.approval) ?? row?.approval ?? [],
    orgRatePerMinute: patch.orgRatePerMinute !== undefined ? patch.orgRatePerMinute : (row?.orgRatePerMinute ?? null),
    orgDailyQuota: patch.orgDailyQuota !== undefined ? patch.orgDailyQuota : (row?.orgDailyQuota ?? null),
    updatedAt: now,
    updatedBy: actor.id,
  };
  if (row) await db.patch("appPolicies", row._id, next);
  else await db.insert("appPolicies", { ownerId: ns, ...next });
  await logEvent(db, ns, actor, "apps.policy", null, `${next.mode}; blocked ${next.blocked.length}, approval ${next.approval.length}`, now);
  return next;
}

/** Admins, or members whose custom role includes "Manage apps". */
async function requireOrgAdmin(db: Db, ns: string, actor: Actor) {
  if (!isOrgNamespace(ns)) throw new MaxError("VALIDATION", "App policies are for organizations.");
  const access = await orgAccess(db, actor.id, ns);
  if (!access || !can(access.org, access.member, "manage_apps")) throw new MaxError("FORBIDDEN", "Only the organization's admins can do that.");
  return access.member;
}

export async function requestApproval(db: Db, actor: Actor, workspace: string, key: PolicyKey, reason: string, now: number) {
  const { ns } = await namespaceFor(db, actor, workspace);
  if (!isOrgNamespace(ns)) throw new MaxError("VALIDATION", "Approvals are for organizations.");
  const open = (await db.list("appRequests", ns)).find((r) => r.key === key && r.requestedBy === actor.id && r.status === "pending");
  if (open) return { id: open._id, status: open.status };
  const id = await db.insert("appRequests", { ownerId: ns, key, requestedBy: actor.id, requestedByName: actor.name ?? null, reason: reason.trim().slice(0, 300), status: "pending", decidedBy: null, decidedAt: null, createdAt: now });
  await logEvent(db, ns, actor, "apps.requested", key, reason.slice(0, 120) || null, now);
  const admins = (await db.list("orgMembers", ns)).filter((m) => m.status === "active" && atLeastRole(m.role, "admin")).map((m) => m.accountId);
  await notify(db, admins, { kind: "apps", ownerId: ns, pageId: null, actor, title: `${actor.name ?? "Someone"} asked to connect ${appKeyName(key)}`, body: reason.slice(0, 200) || null, key: `app-request:${key}:${actor.id}` }, now);
  return { id, status: "pending" };
}

export async function decideApproval(db: Db, actor: Actor, id: string, decision: "approved" | "denied", now: number) {
  const r = await db.get("appRequests", id);
  if (!r) throw notFound("request");
  await requireOrgAdmin(db, r.ownerId, actor);
  await db.patch("appRequests", r._id, { status: decision, decidedBy: actor.id, decidedAt: now });
  await logEvent(db, r.ownerId, actor, `apps.${decision}`, r.key, r.requestedByName, now);
  return { status: decision };
}

export async function appRequests(db: Db, actor: Actor, workspace: string) {
  await requireOrgAdmin(db, workspace, actor);
  return { requests: (await db.list("appRequests", workspace)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 200).map((r) => ({ id: r._id, key: r.key, name: appKeyName(r.key), requestedBy: r.requestedBy, requestedByName: r.requestedByName, reason: r.reason, status: r.status, createdAt: r.createdAt, decidedAt: r.decidedAt })) };
}

function appKeyName(key: string) {
  return providers().find((p) => p.id === key)?.name ?? (key.startsWith("app:") ? "An app" : key);
}

/* ── Connecting ──────────────────────────────────────────────────────────── */

const view = (c: ConnectionRow) => ({
  id: c._id,
  provider: c.provider,
  account: c.account,
  status: c.status,
  shared: c.shared,
  ownerAccountId: c.ownerAccountId,
  ownerName: c.ownerName,
  authKind: c.authKind,
  scopes: c.scopes,
  notify: c.notify ?? null,
  lastError: c.lastError,
  lastUsedAt: c.lastUsedAt,
  createdAt: c.createdAt,
});
export type ConnectionView = ReturnType<typeof view>;

async function roomFor(db: Db, ns: string) {
  if ((await db.list("connections", ns)).filter((c) => c.status !== "disconnected" && c.status !== "pending").length >= LIMITS.connectionsPerWorkspace) throw new MaxError("LIMIT", `Up to ${LIMITS.connectionsPerWorkspace} connections per workspace.`);
}

/** Step 1 of OAuth: a pending connection holding the state and the PKCE verifier (sealed). */
export async function beginOAuth(db: Db, actor: Actor, input: { provider: string; workspace: string | null; shared?: boolean; state: string; browserBindingHash: string; verifierSealed: string; reconnect?: string | null }, now: number) {
  const p = provider(input.provider);
  if (p.auth.kind !== "oauth") throw new MaxError("VALIDATION", `${p.name} connects with a key, not a sign-in.`);
  const { ns, role } = await namespaceFor(db, actor, input.workspace);
  await checkPolicy(db, ns, actor, role, p.id);
  if (input.shared && (!isOrgNamespace(ns) || !role || !atLeastRole(role, "admin"))) throw new MaxError("FORBIDDEN", "Only organization admins can make shared connections.");
  if (input.reconnect) {
    const old = await ownConnection(db, actor, input.reconnect);
    if (old.ownerId !== ns || old.provider !== p.id) throw notFound("connection");
  }
  else await roomFor(db, ns);
  // Old abandoned attempts are cleared as new ones begin.
  for (const old of await db.list("connections", ns)) if (old.status === "pending" && (old.stateExpiresAt ?? 0) < now) await db.delete("connections", old._id);
  const id = await db.insert("connections", {
    ownerId: ns,
    provider: p.id,
    account: "",
    status: "pending",
    shared: !!input.shared,
    ownerAccountId: actor.id,
    ownerName: actor.name ?? null,
    authKind: "oauth",
    secret: null,
    expiresAt: null,
    scopes: [],
    meta: {},
    notify: null,
    stateHash: await sha256(input.state),
    browserBindingHash: input.browserBindingHash,
    verifier: input.verifierSealed,
    stateExpiresAt: now + STATE_TTL,
    reconnectOf: input.reconnect ?? null,
    lastError: null,
    lastUsedAt: null,
    failures: 0,
    createdAt: now,
    updatedAt: now,
  });
  return { id };
}

async function authorizePending(db: Db, c: ConnectionRow) {
  const actor = { id: c.ownerAccountId, name: c.ownerName };
  if (isOrgNamespace(c.ownerId)) {
    const access = await orgAccess(db, actor.id, c.ownerId);
    if (!access || (c.shared && !atLeastRole(access.member.role, "admin"))) throw notFound("connection");
    await checkPolicy(db, c.ownerId, actor, access.member.role, c.provider);
  }
  if (!c.reconnectOf) return null;
  const old = await ownConnection(db, actor, c.reconnectOf);
  if (old.ownerId !== c.ownerId || old.provider !== c.provider) throw notFound("connection");
  return old;
}

/** Step 2 (callback): the pending attempt this state belongs to, once. */
export async function takePending(db: Db, state: string, accountId: string, browserBindingHash: string, now: number) {
  const c = (await db.findBy("connections", "stateHash", await sha256(state)))[0];
  if (!c || c.status !== "pending" || c.ownerAccountId !== accountId || c.browserBindingHash !== browserBindingHash || !c.verifier || (c.stateExpiresAt ?? 0) < now) throw new MaxError("VALIDATION", "That sign-in expired or was already used. Try connecting again.");
  await authorizePending(db, c);
  await db.patch("connections", c._id, { stateHash: null });
  return { id: c._id, provider: c.provider, verifier: c.verifier, ownerId: c.ownerId };
}

/** Step 3: store the provider's tokens. A reconnect replaces the old connection's credentials in place. */
export async function finishOAuth(db: Db, input: { id: string; secret: string; expiresAt: number | null; scopes: string[]; account: string; meta: Record<string, string> }, now: number) {
  const c = await db.get("connections", input.id);
  if (!c || c.status !== "pending" || c.stateHash || (c.stateExpiresAt ?? 0) < now) throw notFound("connection");
  const patch = { secret: input.secret, expiresAt: input.expiresAt, scopes: input.scopes.slice(0, 30), account: input.account.slice(0, 120), meta: input.meta, status: "connected" as const, verifier: null, stateExpiresAt: null, lastError: null, failures: 0, updatedAt: now };
  const old = await authorizePending(db, c);
  if (old) {
    await db.delete("connections", c._id);
    await db.patch("connections", old._id, patch);
    await audit(db, old, { id: c.ownerAccountId, name: c.ownerName }, "connection.reconnected", now);
    return { id: old._id, provider: old.provider, ownerId: old.ownerId };
  }
  await db.patch("connections", c._id, patch);
  await audit(db, c, { id: c.ownerAccountId, name: c.ownerName }, "connection.added", now);
  return { id: c._id, provider: c.provider, ownerId: c.ownerId };
}

/** Key, token or webhook-address connections (checked against the provider before this is called). */
export async function addKeyConnection(db: Db, actor: Actor, input: { provider: string; workspace: string | null; shared?: boolean; secret: string; account: string; meta: Record<string, string>; authKind: "token" | "webhook" }, now: number) {
  const p = provider(input.provider);
  const { ns, role } = await namespaceFor(db, actor, input.workspace);
  await checkPolicy(db, ns, actor, role, p.id);
  if (input.shared && (!isOrgNamespace(ns) || !role || !atLeastRole(role, "admin"))) throw new MaxError("FORBIDDEN", "Only organization admins can make shared connections.");
  await roomFor(db, ns);
  const row = { ownerId: ns, provider: p.id, account: input.account.slice(0, 120), status: "connected" as const, shared: !!input.shared, ownerAccountId: actor.id, ownerName: actor.name ?? null, authKind: input.authKind, secret: input.secret, expiresAt: null, scopes: [], meta: input.meta, notify: p.notify ? { events: ["record.created", "comment.created", "approval.requested"], databaseIds: null } : null, stateHash: null, verifier: null, stateExpiresAt: null, reconnectOf: null, lastError: null, lastUsedAt: null, failures: 0, createdAt: now, updatedAt: now };
  const id = await db.insert("connections", row);
  await audit(db, { ...row, _id: id }, actor, "connection.added", now);
  return { connection: view({ ...row, _id: id }) };
}

async function audit(db: Db, c: Pick<ConnectionRow, "ownerId" | "provider" | "account"> & { _id: string }, actor: Actor, action: string, now: number, detail?: string) {
  await logEvent(db, isOrgNamespace(c.ownerId) ? c.ownerId : PLATFORM, actor, action, c._id, `${provider(c.provider).name}${c.account ? ` (${c.account})` : ""}${detail ? `: ${detail}` : ""}`, now);
}

/** What's connected here. Organization admins see everyone's; members see shared ones and their own. */
export async function listConnections(db: Db, actor: Actor, workspace: string | null) {
  const { ns, role } = await namespaceFor(db, actor, workspace);
  const admin = !!role && atLeastRole(role, "admin");
  const rows = (await db.list("connections", ns)).filter((c) => c.status !== "pending" && c.status !== "disconnected" && (admin || c.shared || c.ownerAccountId === actor.id));
  const syncs = await db.list("syncs", ns);
  return {
    workspace: ns,
    admin: admin || !isOrgNamespace(ns),
    connections: rows.map((c) => ({ ...view(c), mine: c.ownerAccountId === actor.id, syncs: syncs.filter((s) => s.connectionId === c._id).length })),
  };
}

export async function updateConnection(db: Db, actor: Actor, id: string, patch: { paused?: boolean; shared?: boolean; transferTo?: string; notify?: { events: string[]; databaseIds: string[] | null } | null }, now: number) {
  const c = await ownConnection(db, actor, id);
  const next: Partial<ConnectionRow> = { updatedAt: now };
  if (patch.paused !== undefined) {
    if (c.status === "expired" && !patch.paused) throw new MaxError("CONFLICT", "This connection needs to be reconnected first.");
    next.status = patch.paused ? "paused" : "connected";
    await audit(db, c, actor, patch.paused ? "connection.paused" : "connection.resumed", now);
  }
  if (patch.shared !== undefined || patch.transferTo) {
    if (!isOrgNamespace(c.ownerId)) throw new MaxError("VALIDATION", "Only organization connections can be shared or handed over.");
    await requireOrgAdmin(db, c.ownerId, actor);
    if (patch.shared !== undefined) next.shared = patch.shared;
    if (patch.transferTo) {
      const m = await memberOf(db, c.ownerId, patch.transferTo);
      if (!m || m.status !== "active" || !atLeastRole(m.role, "admin")) throw new MaxError("VALIDATION", "Hand a connection only to one of the organization's admins.");
      next.ownerAccountId = patch.transferTo;
      next.ownerName = m.name ?? null;
      next.shared = true;
      await audit(db, c, actor, "connection.transferred", now, m.name ?? patch.transferTo);
    }
  }
  if (patch.notify !== undefined) {
    if (!provider(c.provider).notify) throw new MaxError("VALIDATION", "This connection doesn't post messages.");
    const events = [...new Set(patch.notify?.events ?? [])].filter((e) => NOTIFY_EVENTS.includes(e as NotifyEvent));
    next.notify = patch.notify ? { events, databaseIds: patch.notify.databaseIds?.slice(0, 50) ?? null } : null;
  }
  await db.patch("connections", c._id, next);
  return { connection: view({ ...c, ...next }) };
}

/**
 * Disconnects: the credentials are erased at once, every sync using it stops, and queued posts
 * are dropped. Rows already synced stay in Max (with their links), unless `removeRows` is set
 * (moves them to trash now) or `retentionDays` is set (moves them to trash after N days).
 */
export async function disconnect(db: Db, actor: Actor, id: string, removeRows: boolean, now: number, retentionDays?: number | null) {
  const c = await ownConnection(db, actor, id);
  let trashed = 0;
  const scheduledIds: string[] = [];
  const days = retentionDays && Number.isInteger(retentionDays) && retentionDays >= 1 && retentionDays <= 365 ? retentionDays : null;
  for (const s of (await db.list("syncs", c.ownerId)).filter((s) => s.connectionId === c._id)) {
    if (removeRows) {
      const ctx = await runAs(db, s, now);
      for (const l of await db.list("externalLinks", s.ownerId, { field: "syncId", value: s._id })) {
        const r = await db.get("pages", l.recordId);
        if (r && !r.archivedAt) {
          await execute("pages.archive", { id: r._id }, ctx).catch(() => undefined);
          trashed++;
        }
      }
    } else if (days) {
      for (const l of await db.list("externalLinks", s.ownerId, { field: "syncId", value: s._id })) {
        scheduledIds.push(l.recordId);
      }
    }
    await removeSyncRows(db, s);
  }
  for (const m of (await db.list("connectionPosts", c.ownerId)).filter((m) => m.connectionId === c._id)) await db.delete("connectionPosts", m._id);
  const retentionUntil = !removeRows && days && scheduledIds.length ? now + days * 86_400_000 : null;
  await db.patch("connections", c._id, {
    status: "disconnected",
    secret: null,
    verifier: null,
    retentionUntil,
    cleanupRecordIds: retentionUntil ? [...new Set(scheduledIds)].slice(0, 5000) : [],
    updatedAt: now,
  });
  await audit(
    db,
    c,
    actor,
    "connection.removed",
    now,
    removeRows ? `${trashed} rows to trash` : retentionUntil ? `${scheduledIds.length} rows scheduled for trash in ${days}d` : "rows kept",
  );
  return { ok: true, trashed, scheduledForCleanup: retentionUntil ? scheduledIds.length : 0, retentionUntil };
}

async function removeSyncRows(db: Db, s: SyncRow) {
  for (const l of await db.list("externalLinks", s.ownerId, { field: "syncId", value: s._id })) await db.delete("externalLinks", l._id);
  for (const x of await db.list("syncConflicts", s.ownerId, { field: "syncId", value: s._id })) await db.delete("syncConflicts", x._id);
  for (const r of await db.list("syncRuns", s.ownerId, { field: "syncId", value: s._id })) await db.delete("syncRuns", r._id);
  await db.delete("syncs", s._id);
}

/** For network flows: the connection's sealed secret and what it needs. Never sent to browsers. */
export async function loadConnection(db: Db, id: string) {
  const c = await db.get("connections", id);
  if (!c || c.status === "disconnected" || c.status === "pending") throw notFound("connection");
  return { id: c._id, provider: c.provider, secret: c.secret, expiresAt: c.expiresAt, meta: c.meta, status: c.status, ownerId: c.ownerId };
}
export async function loadConnectionFor(db: Db, actor: Actor, id: string) {
  await ownConnection(db, actor, id, "see");
  return loadConnection(db, id);
}

export async function saveTokens(db: Db, input: { id: string; secret: string; expiresAt: number | null }, now: number) {
  const connection = await db.get("connections", input.id);
  if (!connection || connection.status === "disconnected") return;
  await db.patch("connections", input.id, { secret: input.secret, expiresAt: input.expiresAt, updatedAt: now });
}

/** A provider call failed: auth problems mean "reconnect"; others count toward "needs attention". */
export async function markConnection(db: Db, input: { id: string; ok: boolean; kind?: "auth" | "rate" | "gone" | "failed"; error?: string | null }, now: number) {
  const c = await db.get("connections", input.id);
  if (!c || c.status === "disconnected") return;
  if (input.ok) {
    await db.patch("connections", c._id, { lastUsedAt: now, lastError: null, failures: 0, ...(c.status === "needs_attention" ? { status: "connected" as const } : {}) });
    return;
  }
  const failures = (c.failures ?? 0) + 1;
  const status = input.kind === "auth" ? "expired" : failures >= 5 && c.status !== "paused" ? "needs_attention" : c.status;
  await db.patch("connections", c._id, { lastError: (input.error ?? "Failed").slice(0, 300), failures, status, updatedAt: now });
  if (status === "expired" && c.status !== "expired") await notifyOwner(db, c, `${provider(c.provider).name} needs to be reconnected`, now);
}

async function notifyOwner(db: Db, c: ConnectionRow, title: string, now: number) {
  await notify(db, [c.ownerAccountId], { kind: "apps", ownerId: c.ownerId, pageId: null, actor: { id: `provider:${c.provider}`, name: provider(c.provider).name }, title, body: c.lastError ?? null, key: `connection:${c._id}` }, now);
}

/* ── Syncs ───────────────────────────────────────────────────────────────── */

export interface SyncInput {
  connectionId: string;
  object: string;
  direction: Direction;
  config: Record<string, string>;
  /** An existing database, or null to make one. */
  databaseId?: string | null;
  parentId?: string | null;
  name?: string;
  /** Fields to sync (default: all). */
  fields?: string[];
  /** Explicit field → column mapping when syncing into an existing database ("new" creates a new column). */
  customFieldMap?: { field: string; propertyId: string }[];
  conflictPolicy?: "external" | "max" | "ask";
  intervalMinutes?: number;
  /** Send inbox notifications when new items arrive from this provider (default true). */
  notifyInbox?: boolean;
}

/** The execute() context for a sync: the person who set it up, in its namespace. */
async function runAs(db: Db, s: Pick<SyncRow, "ownerId" | "createdBy" | "provider">, now: number, person?: Actor) {
  const name = `${provider(s.provider).name} sync`;
  // Setting a sync up is the person's own action; runs act as the connector, with content scopes only.
  const base = person
    ? { db, storage: null, ownerId: s.ownerId, now, source: "ui" as const, actor: { id: person.id, name: person.name ?? person.id, image: null }, outbox: { queued: 0 } }
    : { db, storage: null, ownerId: s.ownerId, now, source: "app" as const, appScopes: ["read_content", "write_content"], actor: { id: s.createdBy, name, image: null }, outbox: { queued: 0 } };
  if (isOrgNamespace(s.ownerId)) {
    const m = await memberOf(db, s.ownerId, s.createdBy);
    if (!m || m.status !== "active" || m.role === "guest") throw new MaxError("FORBIDDEN", "The person who set up this sync is no longer a member.");
    return { ...base, org: { role: m.role } };
  }
  if (accountOf(s.ownerId) !== s.createdBy) throw new MaxError("FORBIDDEN", "This sync belongs to someone else.");
  return base;
}

const cleanConfig = (o: ReturnType<typeof objectDef>, raw: Record<string, string>) => {
  const out: Record<string, string> = {};
  for (const c of o.config) {
    const v = String(raw[c.key] ?? "").trim().slice(0, 300);
    if (c.required && !v) throw new MaxError("VALIDATION", `${c.label} is required.`);
    if (v) out[c.key] = v;
  }
  return out;
};

export async function createSync(db: Db, actor: Actor, input: SyncInput, now: number) {
  const c = await ownConnection(db, actor, input.connectionId, "use");
  if (c.status !== "connected") throw new MaxError("CONFLICT", "Reconnect this connection before syncing.");
  const p = provider(c.provider);
  const o = objectDef(p, input.object);
  if (!o.directions.includes(input.direction)) throw new MaxError("VALIDATION", `${p.name} ${o.name.toLowerCase()} can't sync that way.`);
  if ((await db.list("syncs", c.ownerId)).length >= LIMITS.syncsPerWorkspace) throw new MaxError("LIMIT", `Up to ${LIMITS.syncsPerWorkspace} syncs per workspace.`);
  const config = cleanConfig(o, input.config ?? {});
  const fields = input.fields?.length ? o.fields.filter((f) => f.title || input.fields!.includes(f.key)) : o.fields;
  const ctx = await runAs(db, { ownerId: c.ownerId, createdBy: actor.id, provider: p.id }, now, actor);
  let databaseId = input.databaseId ?? null;
  let fieldMap: SyncRow["fieldMap"];
  if (databaseId) {
    const target = await db.get("pages", databaseId);
    if (!target || target.kind !== "database" || target.ownerId !== c.ownerId || target.archivedAt) throw notFound("database");
    await execute("databases.get", { databaseId }, ctx); // can this person see it?
    const custom = new Map((input.customFieldMap ?? []).map((m) => [m.field, m.propertyId]));
    fieldMap = [];
    for (const f of fields) {
      const picked = custom.get(f.key);
      let existing: PropertyDef | undefined;
      if (picked && picked !== "new") {
        existing = target.properties?.find((x) => x.id === picked);
        if (!existing) throw new MaxError("VALIDATION", `Column "${picked}" doesn't exist in this database.`);
      } else if (!picked) {
        existing = f.title ? target.properties?.find((x) => x.type === "title") : target.properties?.find((x) => x.name.toLowerCase() === f.label.toLowerCase() && compatible(f, x));
      }
      const prop = existing ?? (await execute<{ property: PropertyDef }>("properties.add", { databaseId, name: uniqueName(target.properties ?? [], f.label), type: maxType(f), ...(f.options ? { options: f.options.map((name) => ({ name })) } : {}) }, ctx)).property;
      fieldMap.push({ field: f.key, propertyId: prop.id });
    }
  } else {
    const title = (input.name?.trim() || `${p.name} · ${Object.values(config)[0] ?? o.name}`).slice(0, 120);
    const { database } = await execute<{ database: PageRow }>("databases.create", { title, parentId: input.parentId ?? null }, ctx);
    databaseId = database._id;
    const props = database.properties ?? [];
    for (const extra of props.filter((x) => x.type !== "title")) await execute("properties.delete", { databaseId, propertyId: extra.id, confirm: true }, ctx);
    fieldMap = [];
    for (const f of fields) {
      if (f.title) {
        await execute("properties.update", { databaseId, propertyId: "title", name: f.label }, ctx);
        fieldMap.push({ field: f.key, propertyId: "title" });
        continue;
      }
      const { property } = await execute<{ property: PropertyDef }>("properties.add", { databaseId, name: f.label, type: maxType(f), ...(f.options ? { options: f.options.map((name) => ({ name })) } : {}) }, ctx);
      fieldMap.push({ field: f.key, propertyId: property.id });
    }
  }
  const interval = Math.min(Math.max(Math.round(input.intervalMinutes ?? 15), 5), 1440);
  const row = {
    ownerId: c.ownerId,
    connectionId: c._id,
    provider: p.id,
    object: o.id,
    name: (input.name?.trim() || `${o.name}${config[o.config[0]?.key ?? ""] ? ` · ${config[o.config[0].key]}` : ""}`).slice(0, 120),
    databaseId,
    direction: input.direction,
    config,
    fieldMap,
    conflictPolicy: input.direction === "two_way" ? (input.conflictPolicy ?? "ask") : input.direction === "import" ? ("external" as const) : ("max" as const),
    notifyInbox: input.notifyInbox !== false,
    status: "active" as const,
    intervalMinutes: interval,
    cursor: null,
    nextRunAt: now,
    lastRunAt: null,
    lastSuccessAt: null,
    lastError: null,
    running: null,
    failures: 0,
    hookSecret: randomToken(24),
    stats: { created: 0, updated: 0, pushed: 0, conflicts: 0 },
    createdBy: actor.id,
    createdAt: now,
    updatedAt: now,
  };
  const id = await db.insert("syncs", { ...row, databaseId: databaseId! });
  await audit(db, c, actor, "sync.created", now, `${row.name} (${row.direction})`);
  return { sync: syncView({ ...row, databaseId: databaseId!, _id: id }), databaseId };
}

const compatible = (f: FieldDef, p: PropertyDef) => p.type === maxType(f) || (f.type === "select" && p.type === "status") || (f.type === "text" && p.type === "text");
const maxType = (f: FieldDef) => (f.type === "title" ? "text" : f.type) as PropertyDef["type"];
const uniqueName = (props: PropertyDef[], name: string) => {
  let n = name;
  for (let i = 2; props.some((p) => p.name.toLowerCase() === n.toLowerCase()); i++) n = `${name} ${i}`;
  return n;
};

function syncView(s: SyncRow) {
  return { id: s._id, connectionId: s.connectionId, provider: s.provider, object: s.object, name: s.name, databaseId: s.databaseId, direction: s.direction, config: s.config, fields: s.fieldMap.map((f) => f.field), fieldMap: s.fieldMap, conflictPolicy: s.conflictPolicy, notifyInbox: s.notifyInbox !== false, status: s.status, intervalMinutes: s.intervalMinutes, nextRunAt: s.nextRunAt, lastRunAt: s.lastRunAt, lastSuccessAt: s.lastSuccessAt, lastError: s.lastError, stats: s.stats, running: !!s.running, createdBy: s.createdBy, createdAt: s.createdAt };
}

async function ownSync(db: Db, actor: Actor, id: string) {
  const s = await db.get("syncs", id);
  if (!s) throw notFound("sync");
  const c = await db.get("connections", s.connectionId);
  if (isOrgNamespace(s.ownerId)) await namespaceFor(db, actor, s.ownerId);
  if (s.createdBy !== actor.id && !(c && (await canManage(db, actor, c)))) throw notFound("sync");
  return s;
}

export async function listSyncs(db: Db, actor: Actor, workspace: string | null) {
  const { ns, role } = await namespaceFor(db, actor, workspace);
  const admin = !!role && atLeastRole(role, "admin");
  const conns = new Map((await db.list("connections", ns)).map((c) => [c._id, c]));
  const rows = (await db.list("syncs", ns)).filter((s) => admin || s.createdBy === actor.id || conns.get(s.connectionId)?.shared);
  const conflicts = await db.list("syncConflicts", ns);
  return { syncs: rows.map((s) => ({ ...syncView(s), openConflicts: conflicts.filter((x) => x.syncId === s._id && x.status === "open").length, hookUrl: provider(s.provider).objects.find((o) => o.id === s.object)?.hooks ? `/api/connections/hooks/${s._id}` : null })) };
}

/** The webhook secret, shown to the person who manages the sync (to paste into GitHub). */
export async function syncHookSecret(db: Db, actor: Actor, id: string) {
  const s = await ownSync(db, actor, id);
  return { secret: s.hookSecret, path: `/api/connections/hooks/${s._id}` };
}

export async function updateSync(db: Db, actor: Actor, id: string, patch: { paused?: boolean; intervalMinutes?: number; conflictPolicy?: "external" | "max" | "ask"; name?: string; runNow?: boolean; notifyInbox?: boolean; fieldMap?: { field: string; propertyId: string }[] }, now: number) {
  const s = await ownSync(db, actor, id);
  const next: Partial<SyncRow> = { updatedAt: now };
  if (patch.paused !== undefined) next.status = patch.paused ? "paused" : "active";
  if (patch.paused === false) {
    next.failures = 0;
    next.nextRunAt = now;
  }
  if (patch.intervalMinutes !== undefined) next.intervalMinutes = Math.min(Math.max(Math.round(patch.intervalMinutes), 5), 1440);
  if (patch.conflictPolicy && s.direction === "two_way") next.conflictPolicy = patch.conflictPolicy;
  if (patch.name?.trim()) next.name = patch.name.trim().slice(0, 120);
  if (patch.notifyInbox !== undefined) next.notifyInbox = patch.notifyInbox;
  if (patch.fieldMap?.length) next.fieldMap = patch.fieldMap;
  if (patch.runNow) {
    if (s.status === "paused" && patch.paused !== false) throw new MaxError("CONFLICT", "Resume this sync to run it.");
    next.nextRunAt = now;
  }
  await db.patch("syncs", s._id, next);
  return { sync: syncView({ ...s, ...next }) };
}

/** Stops a sync. Its rows stay in Max as ordinary rows; their external links are forgotten. */
export async function deleteSync(db: Db, actor: Actor, id: string, now: number) {
  const s = await ownSync(db, actor, id);
  const c = await db.get("connections", s.connectionId);
  await removeSyncRows(db, s);
  if (c) await audit(db, c, actor, "sync.deleted", now, s.name);
  return { ok: true };
}

export async function syncHistory(db: Db, actor: Actor, id: string) {
  const s = await ownSync(db, actor, id);
  const runs = (await db.list("syncRuns", s.ownerId, { field: "syncId", value: s._id })).sort((a, b) => b.startedAt - a.startedAt).slice(0, 30);
  const conflicts = (await db.list("syncConflicts", s.ownerId, { field: "syncId", value: s._id })).filter((x) => x.status === "open").slice(0, 100);
  const links = await db.list("externalLinks", s.ownerId, { field: "syncId", value: s._id });
  return {
    sync: syncView(s),
    runs: runs.map((r) => ({ id: r._id, trigger: r.trigger, startedAt: r.startedAt, finishedAt: r.finishedAt, created: r.created, updated: r.updated, pushed: r.pushed, conflicts: r.conflicts, error: r.error })),
    conflicts: conflicts.map((x) => ({ id: x._id, recordId: x.recordId, title: x.title, fields: x.fields, createdAt: x.createdAt })),
    linked: links.length,
    removedExternally: links.filter((l) => l.deletedExternally).length,
  };
}

/** The sync status of one row: shown on the row's page. */
export async function recordLink(db: Db, ownerId: string, recordId: string) {
  for (const s of await db.list("syncs", ownerId)) {
    const link = (await db.list("externalLinks", ownerId, { field: "syncId", value: s._id })).find((l) => l.recordId === recordId);
    if (link) return { provider: s.provider, providerName: provider(s.provider).name, syncName: s.name, url: link.url, syncedAt: link.syncedAt, removedExternally: link.deletedExternally, status: s.status, lastError: s.lastError };
  }
  return null;
}

/* ── Running a sync (steps called by flows.ts) ───────────────────────────── */

/** Takes the sync's lease. null when it's paused, already running, or its connection can't work. */
export async function leaseRun(db: Db, syncId: string, now: number) {
  const s = await db.get("syncs", syncId);
  if (!s || s.status === "paused" || (s.running && now - s.running < LEASE)) return null;
  const c = await db.get("connections", s.connectionId);
  if (!c || c.status !== "connected" || !c.secret || !(await canUse(db, { id: s.createdBy }, c))) {
    await db.patch("syncs", s._id, { nextRunAt: now + s.intervalMinutes * 60_000, lastError: c?.status === "expired" ? "The connection needs to be reconnected." : c?.status === "paused" ? "The connection is paused." : "The connection is gone." });
    return null;
  }
  await db.patch("syncs", s._id, { running: now });
  return { sync: { id: s._id, provider: s.provider, object: s.object, config: s.config, cursor: s.cursor, direction: s.direction }, connection: { id: c._id, secret: c.secret, expiresAt: c.expiresAt, meta: c.meta } };
}

function fieldDefs(s: SyncRow) {
  const o = objectDef(provider(s.provider), s.object);
  return s.fieldMap.map((m) => ({ ...m, def: o.fields.find((f) => f.key === m.field)! })).filter((m) => m.def);
}

/** Normalizes a value the same way on both sides, so hashes compare like with like. */
export function normalize(def: FieldDef, v: unknown): unknown {
  if (v === undefined || v === null || v === "") return def.type === "multi_select" ? [] : def.title ? "" : null;
  switch (def.type) {
    case "title":
      return String(v).slice(0, 2000);
    case "text":
    case "select":
    case "status":
    case "url":
      return String(v).slice(0, 10_000);
    case "number":
      return Number.isFinite(Number(v)) ? Number(v) : null;
    case "multi_select":
      return (Array.isArray(v) ? v : String(v).split(",")).map((x) => String(x).trim()).filter(Boolean).sort();
    case "date": {
      const s = String(v);
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
      const t = Date.parse(s);
      return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 16) : null;
    }
    default:
      return v;
  }
}

/** A row's synced fields as plain values (option names, not ids). */
function readRow(record: PageRow, database: PageRow, defs: ReturnType<typeof fieldDefs>) {
  const out: Record<string, unknown> = {};
  for (const m of defs) {
    if (m.propertyId === "title" || m.def.title) {
      out[m.field] = normalize(m.def, record.title);
      continue;
    }
    const prop = database.properties?.find((p) => p.id === m.propertyId);
    const raw = record.values?.[m.propertyId] as PropertyValue | undefined;
    const name = (id: unknown) => prop?.options?.find((o) => o.id === id)?.name ?? String(id);
    out[m.field] = normalize(m.def, Array.isArray(raw) && prop?.options ? raw.map(name) : typeof raw === "string" && prop?.options ? name(raw) : raw);
  }
  return out;
}

function toValues(values: Record<string, unknown>, defs: ReturnType<typeof fieldDefs>) {
  const out: Record<string, unknown> = {};
  let title: string | undefined;
  for (const m of defs) {
    const v = values[m.field];
    if (m.propertyId === "title" || m.def.title) title = String(v ?? "") || "Untitled";
    else out[m.propertyId] = Array.isArray(v) && !v.length ? [] : v;
  }
  return { title, values: out };
}

async function targetDb(db: Db, s: SyncRow) {
  const d = await db.get("pages", s.databaseId);
  if (!d || d.kind !== "database" || d.archivedAt || d.ownerId !== s.ownerId) throw new MaxError("NOT_FOUND", "The sync's database was deleted.");
  return d;
}

/** Applies one page of provider changes. Returns counts; queued webhooks in `outbox`. */
export async function applyPull(db: Db, input: { syncId: string; items: ExternalItem[]; cursor: string | null }, now: number) {
  const s = await db.get("syncs", input.syncId);
  if (!s) throw notFound("sync");
  const ctx = await runAs(db, s, now);
  const database = await targetDb(db, s);
  const defs = fieldDefs(s);
  const links = new Map((await db.list("externalLinks", s.ownerId, { field: "syncId", value: s._id })).map((l) => [l.externalId, l]));
  const openConflicts = new Set((await db.list("syncConflicts", s.ownerId, { field: "syncId", value: s._id })).filter((x) => x.status === "open").map((x) => x.linkId));
  const stats = { created: 0, updated: 0, conflicts: 0, skipped: 0 };
  const createdRecords: { id: string; title: string }[] = [];
  for (const item of input.items.slice(0, 500)) {
    const ext: Record<string, unknown> = {};
    for (const m of defs) ext[m.field] = normalize(m.def, item.values[m.field]);
    const extHash = await hashValues(ext);
    const link = links.get(item.externalId);
    if (item.deleted) {
      if (link && !link.deletedExternally) {
        await db.patch("externalLinks", link._id, { deletedExternally: true, syncedAt: now });
        const deletedRecord = await db.get("pages", link.recordId);
        if (deletedRecord && !deletedRecord.archivedAt) {
          await fireExternalEvent(ctx, (await db.get("pages", database._id)) ?? database, s.provider, "deleted", s._id, deletedRecord);
        }
      }
      continue;
    }
    if (!link) {
      if (s.direction === "export") continue;
      if (links.size >= LIMITS.linksPerSync) {
        stats.skipped++;
        continue;
      }
      const { title, values } = toValues(ext, defs);
      const { record } = await execute<{ record: PageRow }>("records.create", { databaseId: database._id, title, values }, ctx);
      const fresh = (await db.get("pages", record._id))!;
      const latestDb = (await db.get("pages", database._id)) ?? database;
      await fireExternalEvent(ctx, latestDb, s.provider, "created", s._id, fresh);
      const finalFresh = (await db.get("pages", record._id)) ?? fresh;
      const row = { ownerId: s.ownerId, syncId: s._id, externalId: item.externalId, recordId: record._id, url: item.url, extHash, maxHash: await hashValues(readRow(finalFresh, (await db.get("pages", database._id))!, defs)), syncedAt: now, deletedExternally: false, needsPush: false };
      const id = await db.insert("externalLinks", row);
      links.set(item.externalId, { ...row, _id: id });
      stats.created++;
      createdRecords.push({ id: record._id, title: finalFresh.title || "Untitled" });
      continue;
    }
    if (link.extHash === extHash && !link.deletedExternally) continue;
    const record = await db.get("pages", link.recordId);
    if (!record || record.archivedAt) {
      stats.skipped++;
      continue;
    }
    const current = readRow(record, database, defs);
    const maxChanged = (await hashValues(current)) !== link.maxHash;
    const keepMax = maxChanged && s.direction !== "import" && s.conflictPolicy !== "external";
    if (keepMax && s.conflictPolicy === "ask") {
      if (!openConflicts.has(link._id)) {
        const fields = defs.filter((m) => JSON.stringify(current[m.field]) !== JSON.stringify(ext[m.field])).map((m) => ({ field: m.field, label: m.def.label, max: current[m.field] ?? null, external: ext[m.field] ?? null }));
        await db.insert("syncConflicts", { ownerId: s.ownerId, syncId: s._id, linkId: link._id, recordId: record._id, title: record.title, fields, external: JSON.stringify(ext), extHash, status: "open", resolution: null, resolvedBy: null, createdAt: now, resolvedAt: null });
        openConflicts.add(link._id);
        stats.conflicts++;
      }
      continue;
    }
    if (keepMax) {
      // Max wins: the next push sends Max's values; remember the provider's state we overrode.
      await db.patch("externalLinks", link._id, { extHash, needsPush: true, deletedExternally: false, url: item.url ?? link.url });
      continue;
    }
    const { title, values } = toValues(ext, defs);
    await execute("records.update", { id: record._id, values: { ...values, ...(title !== undefined ? { title } : {}) } }, ctx).catch(async (e) => {
      if (title === undefined) throw e;
      // A database whose title property was renamed: set the title separately.
      await execute("records.update", { id: record._id, values }, ctx);
      await execute("pages.update", { id: record._id, title }, ctx);
    });
    const after = (await db.get("pages", record._id))!;
    const latestDb = (await db.get("pages", database._id)) ?? database;
    await fireExternalEvent(ctx, latestDb, s.provider, "updated", s._id, after);
    const finalAfter = (await db.get("pages", record._id)) ?? after;
    await db.patch("externalLinks", link._id, { extHash, maxHash: await hashValues(readRow(finalAfter, (await db.get("pages", database._id))!, defs)), syncedAt: now, deletedExternally: false, url: item.url ?? link.url });
    stats.updated++;
  }
  // Provider events in the inbox: tell the sync owner when new items arrive (batched cleanly).
  if (createdRecords.length > 0 && s.notifyInbox !== false) {
    const pDef = provider(s.provider);
    const oDef = objectDef(pDef, s.object);
    const first = createdRecords[0];
    const title =
      createdRecords.length === 1
        ? `New ${pDef.name} ${oDef.one}: “${first.title}”`
        : `${createdRecords.length} new ${pDef.name} ${oDef.name.toLowerCase()} in ${s.name}`;
    const body =
      createdRecords.length === 1
        ? `Synced into ${database.title || "Untitled"}`
        : `${createdRecords.slice(0, 3).map((r) => `“${r.title}”`).join(", ")}${createdRecords.length > 3 ? ` and ${createdRecords.length - 3} more` : ""}`;
    await notify(
      db,
      [s.createdBy],
      {
        kind: "apps",
        ownerId: s.ownerId,
        pageId: createdRecords.length === 1 ? first.id : database._id,
        actor: { id: `provider:${s.provider}`, name: pDef.name },
        title,
        body,
        key: `provider-event:${s._id}:${first.id}`,
      },
      now,
    );
  }
  await db.patch("syncs", s._id, { cursor: input.cursor });
  return { ...stats, queued: ctx.outbox.queued };
}

/** Max rows to send to the provider: changed linked rows, and new rows (export: every unlinked row). */
export async function pendingPushes(db: Db, syncId: string, _now: number) {
  const s = await db.get("syncs", syncId);
  if (!s || s.direction === "import") return [];
  const database = await targetDb(db, s);
  const defs = fieldDefs(s);
  const writable = defs.filter((m) => m.def.writable);
  if (!writable.length) return [];
  const links = await db.list("externalLinks", s.ownerId, { field: "syncId", value: s._id });
  const byRecord = new Map(links.map((l) => [l.recordId, l]));
  const conflicted = new Set((await db.list("syncConflicts", s.ownerId, { field: "syncId", value: s._id })).filter((x) => x.status === "open").map((x) => x.recordId));
  const rows = (await db.list("pages", s.ownerId, { field: "databaseId", value: database._id })).filter((r) => !r.archivedAt && !r.isTemplate);
  const out: { recordId: string; linkId: string | null; externalId: string | null; values: Record<string, unknown>; maxHash: string }[] = [];
  const canCreate = provider(s.provider).objects.find((o) => o.id === s.object)?.directions.includes("export");
  for (const r of rows) {
    if (out.length >= LIMITS.pushesPerRun) break;
    if (conflicted.has(r._id)) continue;
    const link = byRecord.get(r._id);
    if (link?.deletedExternally) continue;
    const all = readRow(r, database, defs);
    const maxHash = await hashValues(all);
    if (link) {
      if (!link.needsPush && maxHash === link.maxHash) continue;
    } else if (!canCreate || (s.direction === "two_way" && r.createdAt < s.createdAt)) continue;
    const values: Record<string, unknown> = {};
    for (const m of writable) values[m.field] = all[m.field];
    out.push({ recordId: r._id, linkId: link?._id ?? null, externalId: link?.externalId ?? null, values, maxHash });
  }
  return out;
}

/** After a push: the row and the provider agree (as far as Max can tell) until either changes. */
export async function recordPush(db: Db, input: { syncId: string; recordId: string; linkId: string | null; externalId: string; url: string | null; maxHash: string; values: Record<string, unknown> }, now: number) {
  const s = await db.get("syncs", input.syncId);
  if (!s) return;
  if (input.linkId) {
    const link = await db.get("externalLinks", input.linkId);
    if (link) await db.patch("externalLinks", link._id, { maxHash: input.maxHash, needsPush: false, syncedAt: now, url: input.url ?? link.url });
    return;
  }
  // A new provider record; its read-only fields (number, link) arrive with the next pull.
  await db.insert("externalLinks", { ownerId: s.ownerId, syncId: s._id, externalId: input.externalId, recordId: input.recordId, url: input.url, extHash: "", maxHash: input.maxHash, syncedAt: now, deletedExternally: false, needsPush: false });
}

/** Ends a run: history, stats, next run (sooner when there's more to fetch), and errors. */
export async function finishRun(db: Db, input: { syncId: string; startedAt: number; trigger: "schedule" | "manual" | "hook"; created: number; updated: number; pushed: number; conflicts: number; error: string | null; errorKind?: "auth" | "rate" | "gone" | "failed" | null; more: boolean }, now: number) {
  const s = await db.get("syncs", input.syncId);
  if (!s) return;
  const failures = input.error ? (s.failures ?? 0) + 1 : 0;
  const wait = input.error ? (input.errorKind === "rate" ? 15 : Math.min(s.intervalMinutes * 2 ** Math.min(failures - 1, 4), 1440)) : input.more ? 0 : s.intervalMinutes;
  await db.patch("syncs", s._id, {
    running: null,
    lastRunAt: now,
    ...(input.error ? {} : { lastSuccessAt: now }),
    lastError: input.error?.slice(0, 300) ?? null,
    failures,
    status: failures >= 6 ? "error" : s.status === "error" && !input.error ? "active" : s.status,
    nextRunAt: now + wait * 60_000,
    stats: { created: s.stats.created + input.created, updated: s.stats.updated + input.updated, pushed: s.stats.pushed + input.pushed, conflicts: s.stats.conflicts + input.conflicts },
    updatedAt: now,
  });
  if (input.created || input.updated || input.pushed || input.conflicts || input.error) {
    await db.insert("syncRuns", { ownerId: s.ownerId, syncId: s._id, trigger: input.trigger, startedAt: input.startedAt, finishedAt: now, created: input.created, updated: input.updated, pushed: input.pushed, conflicts: input.conflicts, error: input.error?.slice(0, 300) ?? null });
    const old = (await db.list("syncRuns", s.ownerId, { field: "syncId", value: s._id })).sort((a, b) => b.startedAt - a.startedAt).slice(50);
    for (const r of old) await db.delete("syncRuns", r._id);
  }
  if (input.conflicts) {
    await notify(db, [s.createdBy], { kind: "apps", ownerId: s.ownerId, pageId: s.databaseId, actor: { id: `provider:${s.provider}`, name: provider(s.provider).name }, title: `Changes to review in ${s.name}`, body: "Both sides changed. Choose which to keep in Settings → Connections.", key: `conflicts:${s._id}` }, now);
  }
}

/** Syncs whose turn it is (the cron and local mode call this). */
export async function dueSyncs(db: Db, now: number, limit = 5) {
  return (await db.findBy("syncs", "status", "active"))
    .filter((s) => s.nextRunAt <= now && !(s.running && now - s.running < LEASE))
    .sort((a, b) => a.nextRunAt - b.nextRunAt)
    .slice(0, limit)
    .map((s) => s._id);
}

/** A provider change notice (GitHub webhook): runs the sync now. The signature is checked by the caller. */
export async function hookTarget(db: Db, syncId: string) {
  const s = await db.get("syncs", syncId);
  return s ? { secret: s.hookSecret, provider: s.provider } : null;
}
export async function markDue(db: Db, syncId: string, now: number) {
  const s = await db.get("syncs", syncId);
  if (s && s.status === "active") await db.patch("syncs", s._id, { nextRunAt: now });
}

export async function resolveConflict(db: Db, actor: Actor, id: string, keep: "max" | "external", now: number) {
  const x = await db.get("syncConflicts", id);
  if (!x || x.status !== "open") throw notFound("conflict");
  const s = await ownSync(db, actor, x.syncId);
  const link = await db.get("externalLinks", x.linkId);
  if (!link) throw notFound("row");
  if (keep === "external") {
    const ctx = await runAs(db, s, now);
    const defs = fieldDefs(s);
    const { title, values } = toValues(JSON.parse(x.external) as Record<string, unknown>, defs);
    await execute("records.update", { id: x.recordId, values: { ...values, ...(title !== undefined ? { title } : {}) } }, ctx);
    const after = (await db.get("pages", x.recordId))!;
    await db.patch("externalLinks", link._id, { extHash: x.extHash, maxHash: await hashValues(readRow(after, await targetDb(db, s), defs)), syncedAt: now, needsPush: false });
  } else {
    await db.patch("externalLinks", link._id, { extHash: x.extHash, needsPush: true });
    await db.patch("syncs", s._id, { nextRunAt: now });
  }
  await db.patch("syncConflicts", x._id, { status: "resolved", resolution: keep, resolvedBy: actor.id, resolvedAt: now });
  return { ok: true };
}

/* ── Posting to Slack and Teams ──────────────────────────────────────────── */

export const NOTIFY_EVENTS = ["page.created", "record.created", "record.updated", "comment.created", "approval.requested", "approval.decided"] as const;
export type NotifyEvent = (typeof NOTIFY_EVENTS)[number];

const NOTIFY_OF: Record<string, { event: NotifyEvent; id: (a: Record<string, unknown>, r: Record<string, unknown>) => unknown; verb: string }> = {
  "pages.create": { event: "page.created", id: (_a, r) => (r.page as { _id?: string } | undefined)?._id, verb: "created" },
  "records.create": { event: "record.created", id: (_a, r) => (r.record as { _id?: string } | undefined)?._id, verb: "added" },
  "records.update": { event: "record.updated", id: (a) => a.id, verb: "updated" },
  "comments.add": { event: "comment.created", id: (a) => a.pageId, verb: "commented on" },
  "approvals.request": { event: "approval.requested", id: (a) => a.pageId, verb: "asked for a review of" },
  "approvals.suggest": { event: "approval.requested", id: (a) => a.pageId, verb: "suggested edits to" },
  "approvals.decide": { event: "approval.decided", id: (_a, r) => (r.approval as { pageId?: string } | undefined)?.pageId, verb: "reviewed" },
};

/** Queues Slack/Teams posts for a change (titles and links only; never private pages). Called from execute(). */
export async function queuePosts(db: Db, ns: string, op: string, args: unknown, result: unknown, now: number, actorName: string | null, source: string) {
  const map = NOTIFY_OF[op];
  if (!map || source === "app") return 0;
  const conns = (await db.list("connections", ns)).filter((c) => c.status === "connected" && c.notify?.events.includes(map.event));
  if (!conns.length) return 0;
  const pageId = map.id((args ?? {}) as Record<string, unknown>, (result ?? {}) as Record<string, unknown>);
  if (typeof pageId !== "string") return 0;
  const page = await db.get("pages", pageId);
  if (!page || page.ownerId !== ns || page.isTemplate) return 0;
  if (isOrgNamespace(ns)) {
    const v = await hiddenFor(db, ns, "notify:channel", "member");
    if (v && (await v.hidden(pageId))) return 0;
  }
  const where = page.databaseId ? (await db.get("pages", page.databaseId))?.title : null;
  let queued = 0;
  for (const c of conns) {
    const dbs = c.notify?.databaseIds;
    if (dbs?.length && !(page.databaseId && dbs.includes(page.databaseId)) && !dbs.includes(page._id)) continue;
    const text = `${actorName ?? "Someone"} ${map.verb} “${page.title || "Untitled"}”${where ? ` in ${where}` : ""}`;
    await db.insert("connectionPosts", { ownerId: ns, connectionId: c._id, text: text.slice(0, 500), pageId, status: "pending", attempts: 0, nextAt: now, lastError: null, createdAt: now });
    queued++;
  }
  return queued;
}

/** An automation's "Post to Slack/Teams" action. */
export async function queueAutomationPost(db: Db, ns: string, connectionId: string, text: string, pageId: string, now: number) {
  const c = await db.get("connections", connectionId);
  if (!c || c.ownerId !== ns || c.status !== "connected" || !provider(c.provider).notify) return 0;
  await db.insert("connectionPosts", { ownerId: ns, connectionId, text: text.slice(0, 500), pageId, kind: "post", status: "pending", attempts: 0, nextAt: now, lastError: null, createdAt: now });
  return 1;
}

/** An automation's outbound provider action (create GitHub issue, add Google Calendar event, mark Plain thread done). */
export async function queueProviderAction(
  db: Db,
  ns: string,
  connectionId: string,
  action: "github_create_issue" | "calendar_create_event" | "plain_mark_done",
  title: string,
  pageId: string,
  payload: Record<string, unknown>,
  now: number,
) {
  const c = await db.get("connections", connectionId);
  if (!c || c.ownerId !== ns || c.status !== "connected") return 0;
  let externalId: string | null = null;
  if (action === "plain_mark_done") {
    for (const s of (await db.list("syncs", ns)).filter((x) => x.connectionId === connectionId)) {
      const link = (await db.list("externalLinks", ns, { field: "syncId", value: s._id })).find((l) => l.recordId === pageId);
      if (link) {
        externalId = link.externalId;
        break;
      }
    }
  }
  await db.insert("connectionPosts", {
    ownerId: ns,
    connectionId,
    text: title.slice(0, 500),
    pageId,
    kind: "action",
    action,
    payload: { ...payload, ...(externalId ? { externalId } : {}) },
    status: "pending",
    attempts: 0,
    nextAt: now,
    lastError: null,
    createdAt: now,
  });
  return 1;
}

export async function duePosts(db: Db, now: number) {
  const due = (await db.findBy("connectionPosts", "status", "pending")).filter((m) => m.nextAt <= now).slice(0, LIMITS.postsPerRun);
  const out = [];
  for (const m of due) {
    const c = await db.get("connections", m.connectionId);
    out.push({
      id: m._id,
      attempts: m.attempts,
      text: m.text,
      pageId: m.pageId,
      kind: m.kind ?? "post",
      action: m.action,
      payload: m.payload,
      connection: c && c.status === "connected" && c.secret ? { id: c._id, provider: c.provider, secret: c.secret, expiresAt: c.expiresAt, meta: c.meta } : null,
    });
  }
  return out;
}

export async function markPost(db: Db, input: { id: string; ok: boolean; error: string | null }, now: number) {
  const m = await db.get("connectionPosts", input.id);
  if (!m) return;
  if (input.ok) return db.delete("connectionPosts", m._id);
  const attempts = m.attempts + 1;
  if (attempts > POST_RETRY_MS.length) await db.patch("connectionPosts", m._id, { status: "failed", attempts, lastError: input.error });
  else await db.patch("connectionPosts", m._id, { attempts, nextAt: now + POST_RETRY_MS[attempts - 1], lastError: input.error });
}

/* ── For admins ──────────────────────────────────────────────────────────── */

/** Platform health: every connection's provider and state, and failing syncs. Never secrets or content. */
export async function connectionsHealth(db: Db, env: Record<string, string | undefined>) {
  const active = await db.findBy("syncs", "status", "active");
  const failing = [...(await db.findBy("syncs", "status", "error")), ...active.filter((s) => s.lastError)];
  const posts = await db.findBy("connectionPosts", "status", "failed");
  return {
    providers: providers().map((p) => ({ id: p.id, name: p.name, ready: p.auth.kind !== "oauth" || !!(env[`MAX_${p.auth.env}_CLIENT_ID`] && env[`MAX_${p.auth.env}_CLIENT_SECRET`]), oauthEnv: p.auth.kind === "oauth" ? p.auth.env : null })),
    keyReady: !!env.MAX_CONNECTIONS_KEY,
    activeSyncs: active.length,
    failing: failing.slice(0, 100).map((s) => ({ id: s._id, ownerId: s.ownerId, provider: s.provider, name: s.name, status: s.status, lastError: s.lastError, lastSuccessAt: s.lastSuccessAt, failures: s.failures ?? 0 })),
    failedPosts: posts.length,
  };
}

/** Catalog for the UI: what each connector does, presets, status notices, changelogs, and server readiness. */
export function catalog(env: Record<string, string | undefined>) {
  return {
    keyReady: !!env.MAX_CONNECTIONS_KEY,
    presets: syncPresets(),
    providers: providers().map((p: ProviderDef) => ({
      id: p.id,
      name: p.name,
      icon: p.icon,
      color: p.color,
      category: p.category,
      description: p.description,
      auth: p.auth.kind,
      authLabel: p.auth.kind === "oauth" ? null : p.auth.label,
      authHint: p.auth.kind === "oauth" ? null : p.auth.hint,
      alt: p.altAuth ? { kind: p.altAuth.kind, label: p.altAuth.label, hint: p.altAuth.hint } : null,
      ready: p.auth.kind !== "oauth" || !!(env[`MAX_${p.auth.env}_CLIENT_ID`] && env[`MAX_${p.auth.env}_CLIENT_SECRET`]),
      notify: !!p.notify,
      status: p.status,
      changelog: p.changelog,
      objects: p.objects.map((o) => ({ id: o.id, name: o.name, one: o.one, directions: o.directions, config: o.config, fields: o.fields.map((f) => ({ key: f.key, label: f.label, type: f.type, writable: !!f.writable, title: !!f.title })), hooks: !!o.hooks })),
      reads: p.reads,
      writes: p.writes,
      never: p.never,
      docs: p.docs,
    })),
  };
}

export type { ExternalLinkRow };
