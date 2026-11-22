import "server-only";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import { MemoryDb } from "@/lib/domain/memoryDb";
import { execute } from "@/lib/domain/ops";
import type { Storage } from "@/lib/domain/db";
import type { Source } from "@/lib/domain/types";

/**
 * Local mode: one private workspace stored as JSON on this machine (MAX_DATA_DIR, default .max-data).
 * Used for development and self-hosting without accounts. Never enabled in production unless
 * MAX_LOCAL_MODE=true is set explicitly.
 */
export const LOCAL_OWNER = "local";
const DIR = path.resolve(/*turbopackIgnore: true*/ process.env.MAX_DATA_DIR || ".max-data");
const FILE = path.join(DIR, "db.json");
const FILES = path.join(DIR, "files");

class FileDb extends MemoryDb {
  private loaded = false;
  private queue: Promise<void> = Promise.resolve();
  async load() {
    if (this.loaded) return;
    this.loaded = true;
    if (existsSync(FILE)) this.restore(await readFile(FILE, "utf8"));
  }
  persist() {
    const data = this.snapshot();
    this.queue = this.queue.then(async () => {
      await mkdir(DIR, { recursive: true });
      const tmp = `${FILE}.${process.pid}.tmp`;
      await writeFile(tmp, data);
      await rename(tmp, FILE);
    });
    return this.queue;
  }
}

const g = globalThis as unknown as { __maxLocal?: { db: FileDb; events: EventEmitter; lock: Promise<unknown> } };
function state() {
  if (!g.__maxLocal) {
    const events = new EventEmitter();
    events.setMaxListeners(200);
    g.__maxLocal = { db: new FileDb(), events, lock: Promise.resolve() };
  }
  return g.__maxLocal;
}

export const localEvents = () => state().events;

/** The local database, loaded, for read-only public lookups (invite pages, link previews). */
export async function localDb() {
  const s = state();
  await s.db.load();
  return s.db;
}

const SAFE_ID = /^[a-z0-9]{8,40}$/;
export const localStorageAdapter: Storage = {
  async createUploadUrl() {
    const token = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (b) => (b % 36).toString(36)).join("");
    return `/api/local/upload?t=${token}`;
  },
  async getUrl(storageId) {
    return SAFE_ID.test(storageId) && existsSync(path.join(FILES, storageId)) ? `/api/local/files/${storageId}` : null;
  },
  async remove(storageId) {
    if (SAFE_ID.test(storageId)) await rm(path.join(FILES, storageId), { force: true });
  },
};

export async function saveLocalFile(body: ArrayBuffer, type: string): Promise<string> {
  const id = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(20)), (b) => (b % 36).toString(36)).join("");
  await mkdir(FILES, { recursive: true });
  await writeFile(path.join(FILES, id), Buffer.from(body));
  await writeFile(path.join(FILES, `${id}.type`), type.slice(0, 100));
  return id;
}

export async function readLocalFile(id: string): Promise<{ body: Buffer; type: string } | null> {
  if (!SAFE_ID.test(id)) return null;
  const file = path.join(FILES, id);
  if (!existsSync(file)) return null;
  const type = existsSync(`${file}.type`) ? await readFile(`${file}.type`, "utf8") : "application/octet-stream";
  return { body: await readFile(file), type };
}

/** Runs an operation against the local store. Writes are serialized and atomic. */
export async function runLocal(op: string, args: unknown, source: Source, account = LOCAL_OWNER, kind?: "query" | "mutation", workspace?: string, actorName?: string) {
  const s = state();
  await s.db.load();
  const scope = await (await import("@/lib/domain/workspaces")).resolveScope(s.db, account, workspace);
  const ownerId = scope.ownerId;
  const org = scope.org ? { org: { role: scope.org.role }, actor: { id: account, name: actorName ?? scope.org.name ?? account, image: null } } : {};
  const outbox = { queued: 0 };
  // Local mode: whoever runs this server (the local owner) is its admin.
  const ctx = { db: s.db, storage: localStorageAdapter, ownerId, now: Date.now(), source, outbox, platformAdmin: account === LOCAL_OWNER, ...org };
  const { registry } = await import("@/lib/domain/ops");
  const def = registry.get(op);
  // Local mode has no background jobs: recurring automations catch up when the sidebar loads.
  if (op === "pages.tree" && (await s.db.listAll("schedules", 5000)).some((x) => x.nextAt <= Date.now())) {
    const { runDueSchedules } = await import("@/lib/domain/ops/automations");
    await localWriter("schedules")(() => runDueSchedules(s.db, localStorageAdapter, Date.now())).catch(() => undefined);
  }
  if (op === "pages.tree") {
    maybeTickConnections();
    maybeTickAnnouncements();
  }
  if (def?.kind === "query") return execute(op, args, ctx, kind);
  const run = s.lock.then(async () => {
    try {
      const result = await s.db.transaction(() => execute(op, args, ctx, kind));
      await s.db.persist();
      s.events.emit("change", { op, source });
      if (outbox.queued) void localDeliver();
      return result;
    } catch (err) {
      // The failed write rolled back; record the attempt for assistant activity (names and codes only).
      if (source === "mcp" && def) {
        const a = (args ?? {}) as Record<string, unknown>;
        const target = a.id ?? a.pageId ?? a.databaseId ?? null;
        await s.db.insert("audit", { ownerId, op, source, targetId: typeof target === "string" ? target : null, ok: false, code: (err as { code?: string }).code ?? "INTERNAL", at: Date.now() });
        await s.db.persist();
      }
      throw err;
    }
  });
  s.lock = run.catch(() => undefined);
  return run;
}

/**
 * Who is calling in local mode. Always the single local owner, unless MAX_LOCAL_MULTIUSER=true
 * (tests and demos only), where a `max-dev-user` cookie picks a pretend account so sharing can
 * be exercised between two people on one machine.
 */
export function localActor(request: Request): { id: string; name: string; image: null } {
  if (process.env.MAX_LOCAL_MULTIUSER === "true") {
    const m = /(?:^|;\s*)max-dev-user=([a-z0-9_]{1,40})/.exec(request.headers.get("cookie") ?? "");
    if (m && m[1] !== LOCAL_OWNER) return { id: m[1], name: m[1].charAt(0).toUpperCase() + m[1].slice(1), image: null };
  }
  return { id: LOCAL_OWNER, name: "You", image: null };
}

type SharingCall =
  | { fn: "query" | "mutation"; scopePageId: string; op: string; args?: unknown; linkToken?: string | null }
  | { fn: "access"; pageId: string; linkToken?: string | null }
  | { fn: "withMe" }
  | { fn: "ping"; pageId: string; linkToken?: string | null }
  | { fn: "here"; pageId: string; linkToken?: string | null; at: number }
  | { fn: "public"; token: string; scopePageId: string; op: string; args?: unknown }
  | { fn: "duplicate"; pageId: string; linkToken?: string | null; ws?: string }
  | { fn: "join"; pageId: string; linkToken?: string | null }
  | { fn: "leave"; pageId: string }
  | { fn: "collab"; call: "join" | "pull" | "push" | "awareness" | "commit" | "leave"; args: Record<string, unknown>; linkToken?: string | null };

/** The local twin of convex/sharing.ts. */
export async function runLocalSharing(call: SharingCall, actor: { id: string; name: string; image: null }) {
  const s = state();
  await s.db.load();
  const sharing = await import("@/lib/domain/sharing");
  const now = Date.now();
  if (call.fn === "access") return sharing.accessInfo(s.db, actor.id, call.pageId, call.linkToken);
  if (call.fn === "withMe") return sharing.sharedWithMe(s.db, actor.id);
  if (call.fn === "here") return sharing.present(s.db, actor.id, call.pageId, call.at, call.linkToken);
  if (call.fn === "public") {
    const visitor = { id: sharing.ANONYMOUS, name: "Visitor", image: null };
    return sharing.executeShared(call.op, call.args, { db: s.db, storage: localStorageAdapter, actor: visitor, now, scopePageId: call.scopePageId, linkToken: call.token }, "query");
  }
  const write = async (fn: () => Promise<unknown>) => {
    const run = s.lock.then(async () => {
      const result = await s.db.transaction(fn);
      await s.db.persist();
      s.events.emit("change", { op: call.fn, source: "ui" });
      return result;
    });
    s.lock = run.catch(() => undefined);
    return run;
  };
  if (call.fn === "ping") return write(() => sharing.heartbeat(s.db, actor, call.pageId, now, call.linkToken));
  if (call.fn === "duplicate") return write(async () => sharing.duplicateShared(s.db, actor, call.pageId, now, call.linkToken, await (await import("@/lib/domain/workspaces")).resolveOwner(s.db, actor.id, call.ws?.startsWith("org_") ? undefined : call.ws)));
  if (call.fn === "join") return write(() => sharing.joinByLink(s.db, actor, call.pageId, now, call.linkToken));
  if (call.fn === "leave") return write(() => sharing.leaveShare(s.db, actor, call.pageId));
  if (call.fn === "collab") {
    const collab = await import("@/lib/domain/collab");
    const c = { db: s.db, actor, now, linkToken: call.linkToken };
    const a = call.args as never as { pageId: string; roomId: string; clientId: string; afterSeq: number; epoch: number; data: string; seedRevision?: number; blocks: unknown[]; state?: string; upTo?: number };
    if (call.call === "pull") return collab.pullRoom(c, String(a.roomId), Number(a.afterSeq));
    return write(() => {
      if (call.call === "join") return collab.joinRoom(c, String(a.pageId), String(a.clientId));
      if (call.call === "push") return collab.pushRoom(c, a);
      if (call.call === "awareness") return collab.setAwareness(c, a);
      if (call.call === "commit") return collab.commitRoom({ ...c, storage: localStorageAdapter }, a);
      return collab.leaveRoom(c, String(a.roomId), String(a.clientId));
    });
  }
  const ctx = { db: s.db, storage: localStorageAdapter, actor, now, scopePageId: call.scopePageId, linkToken: call.linkToken };
  if (call.fn === "query") return sharing.executeShared(call.op, call.args, ctx, "query");
  return write(() => sharing.executeShared(call.op, call.args, ctx, "mutation"));
}

export async function resolveLocalToken(hash: string) {
  const s = state();
  await s.db.load();
  const row = await s.db.findTokenByHash(hash);
  if (!row || row.revokedAt) return null;
  await s.db.patch("tokens", row._id, { lastUsedAt: Date.now() });
  await s.db.persist();
  // Tokens belong to the account; the assistant picks a workspace per call.
  return (await import("@/lib/domain/workspaces")).accountOf(row.ownerId);
}

export function localModeAllowed(): boolean {
  return process.env.NODE_ENV !== "production" || process.env.MAX_LOCAL_MODE === "true";
}

/** Local mode's published websites: read by anyone, no account (the twin of convex/sites.ts). */
export async function runLocalSites(call: { fn: "nav" | "read" | "search"; slug: string; op?: string; args?: unknown; q?: string }) {
  const s = state();
  await s.db.load();
  const sites = await import("@/lib/domain/sites");
  if (call.fn === "nav") return sites.siteNav(s.db, call.slug);
  if (call.fn === "search") return sites.siteSearch(s.db, call.slug, call.q ?? "");
  return sites.siteRead(s.db, localStorageAdapter, call.slug, String(call.op), call.args, Date.now());
}

type AdminCall =
  | { fn: "check" }
  | { fn: "verifyApp"; appId: string; verified: boolean }
  | { fn: "connections" }
  | { fn: "overview" }
  | { fn: "growth" }
  | { fn: "investigateAccess"; orgId: string; userId?: string | null; pageId?: string | null }
  | { fn: "reports" }
  | { fn: "users"; search?: string; offset?: number; limit?: number }
  | { fn: "user"; userId: string }
  | { fn: "organizations"; search?: string; offset?: number; limit?: number; status?: "active" | "suspended" | "banned"; sort?: "newest" | "oldest" | "largest" | "recent" }
  | { fn: "organization"; orgId: string }
  | { fn: "audit"; scope?: string; action?: string; actor?: string; before?: number; limit?: number }
  | { fn: "orgAction"; orgId: string; action: "moderate" | "recover" | "limits" | "removeMember" | "delete"; status?: "active" | "suspended" | "banned"; reason?: string; accountId?: string; maxMembers?: number | null; maxPages?: number | null; maxStorageMb?: number | null; confirmName?: string }
  | { fn: "apps" }
  | { fn: "setOrganizations"; userId: string; on: boolean }
  | { fn: "reviewApp"; appId: string; decision: "published" | "rejected" | "suspended"; note?: string }
  | { fn: "setStatus"; userId: string; status: "active" | "suspended" | "banned"; reason: string }
  | { fn: "setReport"; id: string; status: "open" | "resolved" }
  | { fn: "report"; kind: "bug" | "content" | "other"; message: string; url?: string | null; pageId?: string | null; siteSlug?: string | null };

export const LOCAL_ADMIN_FNS = ["setOrganizations", "connections", "verifyApp", "apps", "reviewApp", "check", "overview", "growth", "investigateAccess", "reports", "users", "user", "organizations", "organization", "audit", "orgAction", "setStatus", "setReport", "report"];

function localWriter(op: string) {
  const s = state();
  return async <T,>(fn: () => Promise<T>): Promise<T> => {
    const run = s.lock.then(async () => {
      const result = await s.db.transaction(fn);
      await s.db.persist();
      s.events.emit("change", { op, source: "ui" });
      return result;
    });
    s.lock = run.catch(() => undefined);
    return run as Promise<T>;
  };
}

/** Deletes an organization's content in local mode (the account-deletion routine, on its namespace). */
async function localPurge(ns: string) {
  const { accountDeleteAllData } = await import("@/lib/domain/ops/account");
  return (await accountDeleteAllData.run({ db: state().db, storage: localStorageAdapter, ownerId: ns, now: Date.now(), source: "ui" }, { confirm: true })).removed;
}

/** Local mode's admin dashboard: the person who runs this server (the local owner) is the admin. */
export async function runLocalAdmin(call: AdminCall, actor: { id: string; name: string }) {
  const s = state();
  await s.db.load();
  const admin = await import("@/lib/domain/admin");
  const isAdmin = actor.id === LOCAL_OWNER;
  const write = localWriter("admin");
  const now = Date.now();
  if (call.fn === "check") return { admin: isAdmin, role: isAdmin ? "admin" : null };
  if (call.fn === "report") return write(() => admin.submitReport(s.db, { id: actor.id, name: actor.name, email: null }, call, now));
  if (!isAdmin) throw new (await import("@/lib/domain/errors")).MaxError("FORBIDDEN", "This page is for Max's admins.");
  if (call.fn === "overview") return admin.adminOverview(s.db, now);
  if (call.fn === "growth") return admin.adminGrowth(s.db, now);
  if (call.fn === "investigateAccess") return admin.adminInvestigateAccess(s.db, { orgId: call.orgId, userId: call.userId ?? null, pageId: call.pageId ?? null });
  if (call.fn === "verifyApp") return write(async () => (await import("@/lib/domain/integrations")).setVerified(s.db, actor, call.appId, !!call.verified, now));
  if (call.fn === "connections") return (await import("@/lib/domain/connections")).connectionsHealth(s.db, { ...process.env, MAX_CONNECTIONS_KEY: "local" });
  if (call.fn === "reports") return admin.listReports(s.db);
  if (call.fn === "users") return admin.adminUsers(s.db, call);
  if (call.fn === "user") return admin.adminUser(s.db, call.userId);
  if (call.fn === "organizations") return admin.adminOrganizations(s.db, call, now);
  if (call.fn === "organization") return admin.adminOrganization(s.db, call.orgId, now);
  if (call.fn === "audit") return admin.adminAudit(s.db, call);
  if (call.fn === "setOrganizations") {
    const { setAccountOrganizations } = await import("@/lib/domain/organizations");
    return write(() => setAccountOrganizations(s.db, actor, call.userId, !!call.on, now));
  }
  if (call.fn === "apps") return (await import("@/lib/domain/integrations")).reviewQueue(s.db);
  if (call.fn === "reviewApp") {
    const { reviewIntegration } = await import("@/lib/domain/integrations");
    return write(() => reviewIntegration(s.db, actor, call.appId, call.decision, call.note ?? "", now));
  }
  if (call.fn === "setStatus") return write(() => admin.setModeration(s.db, actor.id, call.userId, call.status, call.reason ?? "", now));
  if (call.fn === "orgAction") {
    const reason = call.reason ?? "";
    return write(async () => {
      if (call.action === "moderate") return admin.setOrgModeration(s.db, actor, call.orgId, call.status ?? "active", reason, now);
      if (call.action === "recover") return admin.recoverOrgOwnership(s.db, actor, call.orgId, call.accountId ?? "", reason, now);
      if (call.action === "limits") return admin.setOrgLimits(s.db, actor, call.orgId, { maxMembers: call.maxMembers, maxPages: call.maxPages, maxStorageMb: call.maxStorageMb }, now);
      if (call.action === "removeMember") return admin.adminRemoveOrgMember(s.db, actor, call.orgId, call.accountId ?? "", reason, now);
      return admin.adminDeleteOrg(s.db, actor, call.orgId, call.confirmName ?? "", reason, localPurge, now);
    });
  }
  return write(() => admin.setReportStatus(s.db, call.id, call.status, now));
}

type OrgCall = { fn: string; [key: string]: unknown };
export const LOCAL_ORG_FNS = ["myWorkQuery", "orgQuery", "orgAct", "mine", "details", "audit", "create", "update", "setPolicies", "invite", "answerInvite", "member", "leave", "joinDomain", "transfer", "setPhrase", "team", "remove"];

/**
 * Local mode's organizations (the twin of convex/organizations.ts). Local accounts have a pretend,
 * verified email `<id>@local.max`, so invitations can be tried between MAX_LOCAL_MULTIUSER accounts.
 */
export async function runLocalOrganizations(call: OrgCall, who: { id: string; name: string }) {
  const s = state();
  await s.db.load();
  const orgs = await import("@/lib/domain/organizations");
  const { MaxError } = await import("@/lib/domain/errors");
  if (call.fn === "myWorkQuery") return (await import("@/lib/domain/myWork")).myWork(s.db, localStorageAdapter, who, Date.now(), call.from && call.to ? { from: String(call.from), to: String(call.to) } : undefined);
  if (!orgs.organizationsEnabled()) {
    if (call.fn === "mine") return { enabled: false, organizations: [], invitations: [] };
    throw new MaxError("NOT_FOUND", "Organizations aren't available on this server.");
  }
  const actor = { id: who.id, name: who.name, image: null, email: `${who.id}@local.max`, emailVerified: true };
  const now = Date.now();
  const str = (k: string) => String(call[k] ?? "");
  const write = localWriter("organizations");
  switch (call.fn) {
    case "orgQuery":
      return (await import("@/lib/domain/orgAdmin")).orgAdminRead(s.db, actor, { orgId: str("orgId"), fn: str("what"), pageId: call.pageId as string | undefined, accountId: call.accountId as string | undefined, at: now });
    case "orgAct": {
      const { orgAdminWrite } = await import("@/lib/domain/orgAdmin");
      return write(() => orgAdminWrite(s.db, localStorageAdapter, actor, str("orgId"), str("what"), (call.args as Record<string, unknown>) ?? {}, now));
    }
    case "mine":
      return { enabled: true, ...(await orgs.myOrganizations(s.db, actor, now)) };
    case "details": {
      // Local mode has no daily job: apply this organization's retention when its settings open.
      const { applyRetention } = await import("@/lib/domain/retention");
      await write(() => applyRetention(s.db, localStorageAdapter, now, str("orgId"))).catch(() => undefined);
      return orgs.organizationDetails(s.db, actor, str("orgId"), now);
    }
    case "audit":
      return orgs.orgAuditLog(s.db, actor, str("orgId"), { before: call.before as number | undefined, action: call.action as string | undefined, limit: call.limit as number | undefined });
    case "create":
      return write(async () => {
        const org = await orgs.createOrganization(s.db, actor, { name: str("name"), icon: (call.icon as string | null) ?? null, description: call.description as string | undefined }, now);
        const { seedOrganization } = await import("@/lib/domain/orgSeed");
        return { ...org, ...(await seedOrganization(s.db, localStorageAdapter, org.id, actor, now)) };
      });
    case "update":
      return write(() => orgs.updateOrganization(s.db, actor, str("orgId"), { name: call.name as string | undefined, icon: call.icon as string | null | undefined, description: call.description as string | undefined, slug: call.slug as string | undefined }, now));
    case "setPolicies":
      return write(() => orgs.setPolicies(s.db, actor, str("orgId"), call as never, now));
    case "invite":
      return write(() => orgs.inviteMembers(s.db, actor, str("orgId"), (call.emails as string[]) ?? [], call.role as "member", now));
    case "answerInvite": {
      const fn = { accept: orgs.acceptInvite, decline: orgs.declineInvite, revoke: orgs.revokeInvite, resend: orgs.resendInvite }[str("action") as "accept"];
      if (!fn) throw new MaxError("VALIDATION", "Invalid request.");
      return write(() => (fn as (...a: unknown[]) => Promise<unknown>)(s.db, actor, str("inviteId"), now));
    }
    case "member":
      return write((): Promise<unknown> => {
        if (call.action === "role") return orgs.setMemberRole(s.db, actor, str("orgId"), str("accountId"), call.role as "member", now);
        if (call.action === "status") return orgs.setMemberStatus(s.db, actor, str("orgId"), str("accountId"), call.status as "active", now);
        return orgs.removeMember(s.db, actor, str("orgId"), str("accountId"), now, call.reassignTo as string | null | undefined);
      });
    case "leave":
      return write(() => orgs.leaveOrganization(s.db, actor, str("orgId"), now));
    case "joinDomain":
      return write(() => orgs.joinByDomain(s.db, actor, str("orgId"), now));
    case "transfer":
      return write(() => orgs.transferOwnership(s.db, actor, str("orgId"), str("nextOwnerId"), str("phrase"), now));
    case "setPhrase":
      return write(() => orgs.setSecurityPhrase(s.db, actor, str("orgId"), { current: call.current as string | undefined, next: str("next") }, now));
    case "team":
      return write((): Promise<unknown> =>
        call.teamId
          ? orgs.updateTeam(s.db, actor, str("orgId"), str("teamId"), { name: call.name as string | undefined, description: call.description as string | undefined, memberIds: call.memberIds as string[] | undefined, archived: call.archived as boolean | undefined }, now)
          : orgs.createTeam(s.db, actor, str("orgId"), { name: str("name"), description: call.description as string | undefined, memberIds: call.memberIds as string[] | undefined }, now),
      );
    case "remove":
      return write(() => orgs.deleteOwnOrganization(s.db, actor, str("orgId"), str("phrase"), localPurge, now));
    default:
      throw new MaxError("VALIDATION", "Invalid request.");
  }
}

/* ── Connected apps in local mode (the twin of convex/integrations.ts) ──────── */

/** Runs one operation for an app token, then delivers any webhooks right away. */
export async function runLocalApp(token: string, op: string, args: unknown) {
  const s = state();
  await s.db.load();
  const { runAsApp, recordFailedAppCall } = await import("@/lib/domain/appRunner");
  const run = s.lock.then(async () => {
    try {
      const r = await s.db.transaction(() => runAsApp(s.db, localStorageAdapter, token, op, args, Date.now()));
      await s.db.persist();
      s.events.emit("change", { op, source: "app" });
      return r.result;
    } catch (err) {
      await s.db.transaction(() => recordFailedAppCall(s.db, token, op.slice(0, 80), Date.now())).catch(() => undefined);
      await s.db.persist();
      throw err;
    }
  });
  s.lock = run.catch(() => undefined);
  const result = await run;
  void localDeliver();
  return result;
}

export async function runLocalExchange(input: ExchangeInput) {
  const s = state();
  await s.db.load();
  const apps = await import("@/lib/domain/integrations");
  const now = Date.now();
  return localWriter("apps")(() => (input.grantType === "refresh_token" ? apps.refreshAppToken(s.db, { clientId: input.clientId, clientSecret: input.clientSecret, refreshToken: input.refreshToken ?? "" }, now) : apps.exchangeCode(s.db, { ...input, code: input.code ?? "" }, now)));
}

export interface ExchangeInput {
  grantType?: string;
  clientId: string;
  clientSecret?: string | null;
  code?: string;
  refreshToken?: string;
  codeVerifier?: string | null;
  redirectUri?: string | null;
}

/** Sends due webhooks (local mode has no background jobs: called after changes). */
export async function localDeliver() {
  const s = state();
  const apps = await import("@/lib/domain/integrations");
  await localWriter("webhooks")(() => apps.deliverDue(s.db, Date.now())).catch(() => undefined);
  const email = await import("@/lib/domain/email");
  if (email.emailConfigured()) {
    for (const e of await email.dueEmails(s.db, Date.now())) {
      const r = await email.sendEmail(e, localSite());
      await localWriter("email")(() => email.markEmail(s.db, e.id, r.ok, r.error, Date.now())).catch(() => undefined);
    }
  }
  if ((await s.db.findBy("connectionPosts", "status", "pending")).length) {
    const flows = await import("@/lib/domain/connections/flows");
    await flows.deliverPosts(await localConnectionsHost(localSite())).catch(() => undefined);
  }
}

type AppCall = { fn: string; [key: string]: unknown };
export const LOCAL_APP_FNS = ["marketplace", "info", "mine", "installed", "manage", "install", "revoke", "updateInstall", "topPages", "deliveries", "replay", "testEvent", "stats"];

export async function runLocalApps(call: AppCall, who: { id: string; name: string }) {
  const s = state();
  await s.db.load();
  const apps = await import("@/lib/domain/integrations");
  const now = Date.now();
  const write = localWriter("apps");
  const str = (k: string) => String(call[k] ?? "");
  switch (call.fn) {
    case "marketplace":
      return apps.marketplace(s.db, who.id);
    case "info":
      return apps.appInfo(s.db, str("appId"), who.id);
    case "mine":
      return apps.myIntegrations(s.db, who.id);
    case "installed":
      return apps.installedApps(s.db, await apps.installTarget(s.db, who.id, (call.ws as string | null) ?? null));
    case "manage": {
      const input = call.app as Parameters<typeof apps.createIntegration>[2];
      return write((): Promise<unknown> => {
        if (call.action === "create") return apps.createIntegration(s.db, who.id, input, now);
        if (call.action === "update") return apps.updateIntegration(s.db, who.id, str("appId"), input, now);
        if (call.action === "rotate") return apps.rotateSecrets(s.db, who.id, str("appId"), now);
        if (call.action === "submit") return apps.submitIntegration(s.db, who.id, str("appId"), now);
        return apps.deleteIntegration(s.db, who.id, str("appId"), now);
      });
    }
    case "install":
      return write(() => apps.install(s.db, who, { appId: str("appId"), workspace: (call.ws as string | null) ?? null, scopes: (call.scopes as string[]) ?? [], redirectUri: (call.redirectUri as string | null) ?? null, state: (call.state as string | null) ?? null, resources: (call.resources as string[] | null) ?? null, codeChallenge: (call.codeChallenge as string | null) ?? null }, now));
    case "stats":
      return apps.developerStats(s.db, who.id, str("appId"));
    case "deliveries":
      return apps.appDeliveries(s.db, who.id, str("appId"), { status: call.status as never, event: (call.event as string | undefined) ?? undefined });
    case "replay": {
      const r = await write(() => apps.replayDelivery(s.db, who.id, str("deliveryId"), now));
      void localDeliver();
      return r;
    }
    case "testEvent": {
      const r = await write(() => apps.sendTestEvent(s.db, who.id, str("appId"), now));
      void localDeliver();
      return r;
    }
    case "topPages":
      return apps.topPages(s.db, who.id, (call.ws as string | null) ?? null);
    case "updateInstall":
      return write(() => apps.updateInstallation(s.db, who, str("installationId"), { scopes: call.scopes as string[] | undefined, resources: call.resources as string[] | null | undefined }, now));
    case "revoke":
      return write(() => apps.revokeInstallation(s.db, who, str("installationId"), now));
    default:
      throw new (await import("@/lib/domain/errors")).MaxError("VALIDATION", "Invalid request.");
  }
}

/* ── Provider connections (the twin of convex/connections.ts) ────────────── */

export const LOCAL_CONNECTION_FNS = ["catalog", "list", "syncs", "history", "hookSecret", "policy", "requests", "recordLink", "update", "disconnect", "createSync", "updateSync", "deleteSync", "resolve", "setPolicy", "request", "decide", "start", "connectKey", "preview"];

/** Local mode keeps its connection key next to its data (created on first use, readable only by you). */
async function localConnectionKey() {
  const { parseKey } = await import("@/lib/domain/connections/crypto");
  if (process.env.MAX_CONNECTIONS_KEY) return parseKey(process.env.MAX_CONNECTIONS_KEY);
  const file = path.join(DIR, "connections.key");
  if (!existsSync(file)) {
    await mkdir(DIR, { recursive: true });
    await writeFile(file, Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64"), { mode: 0o600 });
  }
  return parseKey(await readFile(file, "utf8"));
}

async function localConnectionsHost(site: string) {
  const s = state();
  await s.db.load();
  const { runStep } = await import("@/lib/domain/connections/steps");
  const write = localWriter("connections");
  const host: import("@/lib/domain/connections/flows").Host = {
    step: (name, args) =>
      write(async () => {
        const r = (await runStep(s.db, name, args as never, Date.now())) as { queued?: number } | null;
        if (r && typeof r === "object" && (r.queued ?? 0) > 0) setTimeout(() => void localDeliver(), 0);
        return r as never;
      }),
    env: { ...process.env, MAX_CONNECTIONS_KEY: "local" },
    key: await localConnectionKey(),
    site: process.env.MAX_SITE_URL ?? site,
  };
  return host;
}

const localSite = () => process.env.MAX_SITE_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

/** Flows started by the web server itself (OAuth callback, provider webhooks, the background tick). */
export async function localConnectionsFlow(fn: "complete" | "hook" | "tick", args: Record<string, string>, site = localSite()) {
  const flows = await import("@/lib/domain/connections/flows");
  const host = await localConnectionsHost(site);
  if (fn === "complete") return flows.completeOAuth(host, { state: args.state, code: args.code });
  if (fn === "tick") return flows.tick(host);
  const s = state();
  const conn = await import("@/lib/domain/connections");
  const { hmacHex, safeEqual } = await import("@/lib/domain/connections/crypto");
  const target = await conn.hookTarget(s.db, args.syncId).catch(() => null);
  if (!target || !safeEqual(`sha256=${await hmacHex(target.secret, args.body)}`, args.signature)) return { ok: false };
  await localWriter("connections")(() => conn.markDue(s.db, args.syncId, Date.now()));
  void flows.runSync(host, args.syncId, "hook");
  return { ok: true };
}

/** Local mode has no cron: due syncs run at most once a minute, when the sidebar loads. */
let lastConnectionsTick = 0;
export function maybeTickConnections() {
  if (Date.now() - lastConnectionsTick < 60_000) return;
  lastConnectionsTick = Date.now();
  void localConnectionsFlow("tick", {}).catch(() => undefined);
}

export async function runLocalConnections(call: { fn: string; [key: string]: unknown }, actor: { id: string; name: string }, site: string) {
  const s = state();
  await s.db.load();
  const conn = await import("@/lib/domain/connections");
  const flows = await import("@/lib/domain/connections/flows");
  const write = localWriter("connections");
  const now = Date.now();
  const str = (k: string) => String(call[k] ?? "");
  const wsArg = (call.ws as string | null | undefined) ?? null;
  const host = () => localConnectionsHost(site);
  switch (call.fn) {
    case "catalog":
      return conn.catalog({ ...process.env, MAX_CONNECTIONS_KEY: "local" });
    case "list":
      return conn.listConnections(s.db, actor, wsArg);
    case "syncs":
      return conn.listSyncs(s.db, actor, wsArg);
    case "history":
      return conn.syncHistory(s.db, actor, str("syncId"));
    case "hookSecret":
      return conn.syncHookSecret(s.db, actor, str("syncId"));
    case "policy":
      return conn.appPolicy(s.db, (await conn.namespaceFor(s.db, actor, str("ws"))).ns);
    case "requests":
      return conn.appRequests(s.db, actor, str("ws"));
    case "recordLink": {
      const { resolveScope } = await import("@/lib/domain/workspaces");
      const scope = await resolveScope(s.db, actor.id, wsArg ?? undefined);
      await execute("pages.get", { id: str("recordId") }, { db: s.db, storage: null, ownerId: scope.ownerId, now, source: "ui", ...(scope.org ? { org: { role: scope.org.role }, actor: { id: actor.id, name: actor.name, image: null } } : {}) }, "query");
      return conn.recordLink(s.db, scope.ownerId, str("recordId"));
    }
    case "update":
      return write(() => conn.updateConnection(s.db, actor, str("id"), (call.patch as never) ?? {}, now));
    case "disconnect":
      return write(() => conn.disconnect(s.db, actor, str("id"), !!call.removeRows, now, (call.retentionDays as number | null | undefined) ?? null));
    case "createSync": {
      const r = await write(() => conn.createSync(s.db, actor, call.input as never, now));
      void host().then((h) => flows.runSync(h, r.sync.id, "manual")).catch(() => undefined);
      return r;
    }
    case "updateSync": {
      const patch = (call.patch as Record<string, unknown>) ?? {};
      const r = await write(() => conn.updateSync(s.db, actor, str("id"), patch as never, now));
      if (patch.runNow || patch.paused === false) await flows.runSync(await host(), str("id"), "manual");
      return r;
    }
    case "deleteSync":
      return write(() => conn.deleteSync(s.db, actor, str("id"), now));
    case "resolve":
      return write(() => conn.resolveConflict(s.db, actor, str("id"), call.keep === "max" ? "max" : "external", now));
    case "setPolicy":
      return write(() => conn.setAppPolicy(s.db, actor, str("ws"), (call.patch as never) ?? {}, now));
    case "request":
      return write(() => conn.requestApproval(s.db, actor, str("ws"), str("key"), str("reason"), now));
    case "decide":
      return write(() => conn.decideApproval(s.db, actor, str("id"), call.decision === "approved" ? "approved" : "denied", now));
    case "start":
      return flows.startOAuth(await host(), actor, { provider: str("provider"), workspace: wsArg, shared: !!call.shared, reconnect: (call.reconnect as string | null) ?? null });
    case "connectKey":
      return flows.connectWithKey(await host(), actor, { provider: str("provider"), workspace: wsArg, shared: !!call.shared, key: str("key") });
    case "preview":
      return flows.preview(await host(), actor, { connectionId: str("connectionId"), object: str("object"), config: (call.config as Record<string, string>) ?? {} });
    default:
      throw new (await import("@/lib/domain/errors")).MaxError("VALIDATION", "Invalid request.");
  }
}

/* ── Official Max announcements (the twin of convex/communications.ts) ──── */

export const LOCAL_COMMS_FNS = ["feed", "mark", "staffList", "staffAudience", "staffSave", "staffAct"];

export async function runLocalCommunications(call: { fn: string; [key: string]: unknown }, actor: { id: string; name: string }) {
  const s = state();
  await s.db.load();
  const comms = await import("@/lib/domain/communications");
  const { MaxError } = await import("@/lib/domain/errors");
  const write = localWriter("communications");
  const now = Date.now();
  const lang = call.lang === "ar" || call.lang === "en" ? call.lang : undefined;
  if (call.fn === "feed") return comms.whatsNew(s.db, actor.id, now, lang);
  if (call.fn === "mark") return write(() => comms.markAnnouncement(s.db, actor.id, String(call.id ?? ""), call.what as never, now, lang));
  if (actor.id !== LOCAL_OWNER) throw new MaxError("FORBIDDEN", "This is for Max's staff.");
  switch (call.fn) {
    case "staffList":
      return comms.listAnnouncements(s.db);
    case "staffAudience":
      return comms.audienceSize(s.db, { audience: call.audience as never });
    case "staffSave":
      return write((): Promise<unknown> => (call.id ? comms.updateAnnouncement(s.db, actor, String(call.id), call.input as never, now) : comms.createAnnouncement(s.db, actor, call.input as never, now)));
    case "staffAct":
      return write(async () => {
        const id = String(call.id ?? "");
        if (call.action === "publish") {
          const r = await comms.publishAnnouncement(s.db, actor, id, { confirmTitle: call.confirmTitle as string | undefined }, now);
          await comms.deliverAnnouncements(s.db, now);
          return r;
        }
        if (call.action === "test") {
          const r = await comms.testAnnouncement(s.db, actor, id, now);
          await comms.deliverAnnouncements(s.db, now);
          return r;
        }
        return comms.setAnnouncementStatus(s.db, actor, id, call.action === "pause" ? "paused" : call.action === "withdraw" ? "withdrawn" : call.action === "archive" ? "archived" : "draft", now);
      });
    default:
      throw new MaxError("VALIDATION", "Invalid request.");
  }
}

/** Local mode has no cron: announcements are published, expired and delivered when the sidebar loads. */
let lastCommsTick = 0;
export function maybeTickAnnouncements() {
  if (Date.now() - lastCommsTick < 60_000) return;
  lastCommsTick = Date.now();
  const s = state();
  void import("@/lib/domain/communications").then((c) => localWriter("communications")(() => c.deliverAnnouncements(s.db, Date.now()))).catch(() => undefined);
}
