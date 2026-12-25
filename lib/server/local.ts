import "server-only";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { lookup } from "node:dns/promises";
import { request, type RequestOptions } from "node:https";
import { EventEmitter } from "node:events";
import { MemoryDb } from "@/lib/domain/memoryDb";
import { isPublicAddress, validatePublicHttps } from "./egress";
import type { Db, Storage } from "@/lib/domain/db";
import type { Source } from "@/lib/domain/types";

let cachedOps: typeof import("@/lib/domain/ops") | null = null;
let cachedWorkspaces: typeof import("@/lib/domain/workspaces") | null = null;
const loadOps = () => (cachedOps ? Promise.resolve(cachedOps) : import("@/lib/domain/ops").then((m) => (cachedOps = m)));
const loadWorkspaces = () => (cachedWorkspaces ? Promise.resolve(cachedWorkspaces) : import("@/lib/domain/workspaces").then((m) => (cachedWorkspaces = m)));

/**
 * Local mode: one private workspace stored as JSON on this machine (MAX_DATA_DIR, default .max-data).
 * Used for development and self-hosting without accounts. Never enabled in production unless
 * MAX_LOCAL_MODE=true is set explicitly.
 */
export const LOCAL_OWNER = "local";
const DIR = path.resolve(/*turbopackIgnore: true*/ process.env.MAX_DATA_DIR || ".max-data");
const FILE = path.join(DIR, "db.json");
const FILES = path.join(DIR, "files");

/** The browser tab a request came from: it has already refreshed itself, so its own live event is marked. */
const requestTab = new AsyncLocalStorage<string>();
export function fromTab<T>(request: Request, run: () => Promise<T>): Promise<T> {
  const tab = request.headers.get("x-max-tab");
  return tab && /^[a-f0-9]{24}$/.test(tab) ? requestTab.run(tab, run) : run();
}
function announce(change: { op: string; source: Source; targetId?: string | null }) {
  const tab = requestTab.getStore();
  state().events.emit("change", tab ? { ...change, tab } : change);
}

type FileCommit = AsyncLocalStorage<{ db: MemoryDb; removals: Set<string> }>;
// Shared through the global, like the database it goes with: Next loads this module once for pages and
// once for API routes, and a commit opened by one has to be visible to the other.
const shared = globalThis as unknown as { __maxLocalCommit?: FileCommit };
const fileCommit = (shared.__maxLocalCommit ??= new AsyncLocalStorage());

function fileTransaction() {
  const context = fileCommit.getStore();
  if (!context) throw new Error("Local asset changes require a commit.");
  return context;
}

interface PendingCommit {
  fn: (db: MemoryDb) => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (err: unknown) => void;
}

class FileDb extends MemoryDb {
  private initialization?: Promise<void>;
  ready = false;
  private removals = new Set<string>();
  private dirReady = false;
  private queue: PendingCommit[] = [];
  private flushing = false;

  load() {
    if (this.ready) return Promise.resolve();
    return this.initialization ??= this.read()
      .then(() => {
        this.ready = true;
      })
      .catch((error) => {
        this.initialization = undefined;
        throw error;
      });
  }

  private async read() {
    const data = await readFile(FILE, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (data === null) return;
    const { pendingFileRemovals = [] } = JSON.parse(data) as { pendingFileRemovals?: string[] };
    this.restore(data);
    this.removals = new Set(pendingFileRemovals.filter((id) => SAFE_ID.test(id)));
    await this.cleanup();
  }

  private async cleanup() {
    for (const id of this.removals) {
      try {
        await rm(path.join(FILES, id), { force: true });
        await rm(path.join(FILES, `${id}.type`), { force: true });
        this.removals.delete(id);
      } catch (error) {
        console.error("Local file cleanup failed", { id, error });
      }
    }
  }

  /**
   * ACID Group Commit: concurrent writers execute sequentially with per-transaction rollback
   * against a single copy-on-write fork, then flush once atomically via `tmp` -> `rename`
   * before resolving callers. Readers always see the committed snapshot during disk I/O.
   */
  commit<T>(fn: (db: MemoryDb) => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ fn, resolve: resolve as (v: unknown) => void, reject });
      if (!this.flushing) void this.drain();
    });
  }

  private async drain() {
    this.flushing = true;
    try {
      while (this.queue.length > 0) {
        // Yield one event-loop turn when a single writer starts a flush so concurrent
        // requests arriving in the same I/O poll cycle coalesce into one atomic commit.
        if (this.queue.length === 1) {
          await new Promise<void>((r) => setImmediate(r));
        }
        const batch = this.queue.splice(0, this.queue.length);
        const candidate = this.fork();
        const removals = new Set(this.removals);
        const settled: { item: PendingCommit; ok: boolean; value?: unknown; err?: unknown }[] = [];

        for (const item of batch) {
          const removalsBefore = new Set(removals);
          try {
            const value = await candidate.transaction(() => fileCommit.run({ db: candidate, removals }, () => item.fn(candidate)));
            settled.push({ item, ok: true, value });
          } catch (err) {
            removals.clear();
            for (const id of removalsBefore) removals.add(id);
            settled.push({ item, ok: false, err });
          }
        }

        const removalsChanged = removals.size !== this.removals.size || [...removals].some((id) => !this.removals.has(id));
        const needsDisk = candidate.hasMutations() || removalsChanged;

        if (needsDisk) {
          try {
            const disk = candidate.serialize({ pendingFileRemovals: [...removals] });
            if (!this.dirReady) {
              await mkdir(DIR, { recursive: true });
              this.dirReady = true;
            }
            const tmp = `${FILE}.${process.pid}.tmp`;
            await writeFile(tmp, disk);
            await rename(tmp, FILE);
            this.adopt(candidate);
            this.removals = removals;
            await this.cleanup();
          } catch (diskErr) {
            for (const s of settled) s.item.reject(s.ok ? diskErr : s.err);
            continue;
          }
        }

        for (const s of settled) {
          if (s.ok) s.item.resolve(s.value);
          else s.item.reject(s.err);
        }
      }
    } finally {
      this.flushing = false;
      if (this.queue.length > 0) void this.drain();
    }
  }
}

type LocalAwareness = Map<string, { epoch: number; expiresAt: number; db: MemoryDb }>;

function withLocalAwareness(db: Db, cursors: MemoryDb): Db {
  return {
    get: db.get.bind(db),
    findBy: db.findBy.bind(db),
    findTokenByHash: db.findTokenByHash.bind(db),
    updatesAfter: db.updatesAfter.bind(db),
    memberNumber: db.memberNumber.bind(db),
    memberByNumber: db.memberByNumber.bind(db),
    invitedCount: db.invitedCount.bind(db),
    listAll: db.listAll.bind(db),
    list: (table, owner, where) => (table === "collabAwareness" ? cursors : db).list(table, owner, where),
    insert: (table, row) => (table === "collabAwareness" ? cursors : db).insert(table, row),
    patch: (table, id, patch) => (table === "collabAwareness" ? cursors : db).patch(table, id, patch),
    delete: (table, id) => (table === "collabAwareness" ? cursors : db).delete(table, id),
  };
}

const g = globalThis as unknown as { __maxLocal?: { db: FileDb; events: EventEmitter; lock: Promise<unknown>; awareness: LocalAwareness; awarenessLock: Promise<void> } };
function state() {
  if (!g.__maxLocal) {
    const events = new EventEmitter();
    events.setMaxListeners(200);
    g.__maxLocal = { db: new FileDb(), events, lock: Promise.resolve(), awareness: new Map(), awarenessLock: Promise.resolve() };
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
  async createUploadUrl({ ownerId, accountId }) {
    const { db, removals } = fileTransaction();
    const now = Date.now();
    for (const ticket of await db.list("assetUploads", ownerId)) {
      if (ticket.expiresAt > now) continue;
      if (ticket.storageId) removals.add(ticket.storageId);
      await db.delete("assetUploads", ticket._id);
    }
    const token = crypto.randomUUID();
    await db.insert("assetUploads", { ownerId, accountId, token, expiresAt: now + 10 * 60_000 });
    return `/api/local/upload?t=${token}`;
  },
  async claimUpload({ ownerId, accountId, storageId, size, type }) {
    const { db } = fileTransaction();
    const [ticket] = await db.findBy("assetUploads", "storageId", storageId);
    if (!ticket || ticket.ownerId !== ownerId || ticket.accountId !== accountId ||
        ticket.expiresAt <= Date.now() || ticket.size !== size || ticket.type !== type) return false;
    await db.delete("assetUploads", ticket._id);
    return true;
  },
  async getUrl(storageId) {
    return SAFE_ID.test(storageId) && existsSync(path.join(FILES, storageId)) ? `/api/local/files/${storageId}` : null;
  },
  async remove(storageId) {
    if (SAFE_ID.test(storageId)) fileTransaction().removals.add(storageId);
  },
};

async function pendingUpload(db: MemoryDb, token: string, accountId: string) {
  const [ticket] = await db.findBy("assetUploads", "token", token);
  // Form respondents' tickets ("form:<page>") are the capability themselves: respondents have no account here.
  return ticket && (ticket.accountId === accountId || ticket.accountId.startsWith("app:") || ticket.accountId.startsWith("form:")) && !ticket.storageId && ticket.expiresAt > Date.now() ? ticket : null;
}

export async function canUploadLocalFile(token: string, accountId: string) {
  return !!(await pendingUpload(await localDb(), token, accountId));
}

export async function saveLocalFile(token: string, accountId: string, body: ArrayBuffer, type: string): Promise<string | null> {
  const id = crypto.randomUUID().replaceAll("-", "");
  let written = false;
  try {
    return await localWriter("assets.upload", false)(async (db) => {
      const ticket = await pendingUpload(db, token, accountId);
      if (!ticket) return null;
      await mkdir(FILES, { recursive: true });
      written = true;
      await writeFile(path.join(FILES, id), Buffer.from(body));
      await writeFile(path.join(FILES, `${id}.type`), type);
      await db.patch("assetUploads", ticket._id, { storageId: id, type, size: body.byteLength });
      return id;
    });
  } catch (error) {
    if (written) {
      await Promise.allSettled([rm(path.join(FILES, id), { force: true }), rm(path.join(FILES, `${id}.type`), { force: true })]);
    }
    throw error;
  }
}

export async function readLocalFile(id: string): Promise<{ body: Buffer; type: string } | null> {
  const db = await localDb();
  // Served only when a page asset, or a file attached to a submitted form response, uses it.
  if (!SAFE_ID.test(id) || (!(await db.findBy("assets", "storageId", id)).length && !(await db.findBy("formUploads", "storageId", id)).some((u) => u.status === "attached"))) return null;
  const file = path.join(FILES, id);
  try {
    const body = await readFile(file);
    const type = await readFile(`${file}.type`, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return "application/octet-stream";
    });
    return { body, type };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Runs an operation against the local store. Writes are atomic and group-committed. */
export async function runLocal(op: string, args: unknown, source: Source, account = LOCAL_OWNER, kind?: "query" | "mutation", workspace?: string, actorName?: string) {
  const s = state();
  if (!s.db.ready) await s.db.load();
  const { execute, registry } = cachedOps ?? (await loadOps());
  const { resolveScope } = cachedWorkspaces ?? (await loadWorkspaces());
  const outbox = { queued: 0 };
  const context = async (db: Db) => {
    const scope = await resolveScope(db, account, workspace);
    const org = scope.org ? { org: { role: scope.org.role }, actor: { id: account, name: actorName ?? scope.org.name ?? account, image: null } } : {};
    return { db, storage: localStorageAdapter, ownerId: scope.ownerId, now: Date.now(), source, outbox, platformAdmin: account === LOCAL_OWNER, ...org };
  };
  const def = registry.get(op);
  // Local mode has no background jobs: recurring automations catch up when the sidebar loads.
  if (op === "pages.tree" && s.db.tableSize("schedules") > 0 && (await s.db.listAll("schedules", 5000)).some((x) => x.nextAt <= Date.now())) {
    const { runDueSchedules } = await import("@/lib/domain/ops/automations");
    await localWriter("schedules")((db) => runDueSchedules(db, localStorageAdapter, Date.now())).catch((error) => console.error("Local scheduled automations failed", { error }));
  }
  if (op === "pages.tree" && source === "ui") {
    maybeTickConnections();
    maybeTickAnnouncements();
  }
  if (def?.kind === "query") return execute(op, args, await context(s.db.readOnly()), kind);
  try {
    const result = await s.db.commit(async (db) => execute(op, args, await context(db), kind));
    const a = (args ?? {}) as Record<string, unknown>;
    const rawTarget = a.id ?? a.pageId ?? a.databaseId ?? null;
    announce({ op, source, targetId: typeof rawTarget === "string" ? rawTarget : null });
    if (outbox.queued) void requestTab.exit(localDeliver);
    return result;
  } catch (err) {
    // The failed write rolled back; record the attempt for assistant activity (names and codes only).
    if (source === "mcp" && def) {
      const a = (args ?? {}) as Record<string, unknown>;
      const target = a.id ?? a.pageId ?? a.databaseId ?? null;
      await s.db.commit(async (db) => {
        const { ownerId } = await context(db);
        await db.insert("audit", { ownerId, op, source, targetId: typeof target === "string" ? target : null, ok: false, code: (err as { code?: string }).code ?? "INTERNAL", at: Date.now() });
      }).catch((error) => console.error("Local audit commit failed", { op, error }));
    }
    throw err;
  }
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
  | { fn: "duplicate"; pageId: string; linkToken?: string | null; site?: string; ws?: string }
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
  const write = localWriter(call.fn);
  if (call.fn === "ping") return write((db) => sharing.heartbeat(db, actor, call.pageId, now, call.linkToken));
  if (call.fn === "duplicate") return write(async (db) => sharing.duplicateShared(db, actor, call.pageId, now, call.linkToken, await (await import("@/lib/domain/workspaces")).resolveOwner(db, actor.id, call.ws?.startsWith("org_") ? undefined : call.ws), typeof call.site === "string" ? call.site : null));
  if (call.fn === "join") return write((db) => sharing.joinByLink(db, actor, call.pageId, now, call.linkToken));
  if (call.fn === "leave") return write((db) => sharing.leaveShare(db, actor, call.pageId));
  if (call.fn === "collab") {
    const collab = await import("@/lib/domain/collab");
    const c = { db: s.db, actor, now, linkToken: call.linkToken };
    const a = call.args as never as { pageId: string; roomId: string; clientId: string; afterSeq: number; epoch: number; data: string; seedRevision?: number; blocks: unknown[]; state?: string; upTo?: number };
    if (call.call === "pull" || call.call === "awareness" || call.call === "leave") {
      const run = async () => {
        const roomId = String(a.roomId);
        const room = await s.db.get("collabRooms", roomId);
        for (const [id, cached] of s.awareness) if (cached.expiresAt <= now) s.awareness.delete(id);
        const existing = s.awareness.get(roomId);
        const bucket = existing && existing.epoch === room?.epoch
          ? existing
          : { epoch: room?.epoch ?? 0, expiresAt: now + collab.AWARENESS_TTL_MS, db: new MemoryDb() };
        const ephemeral = { ...c, db: withLocalAwareness(s.db, bucket.db) };
        if (call.call === "pull") {
          const result = await collab.pullRoom(ephemeral, roomId, Number(a.afterSeq));
          return { ...result, awareness: result.epoch === bucket.epoch ? result.awareness.filter((cursor) => now - cursor.at < collab.AWARENESS_TTL_MS) : [] };
        }
        if (call.call === "leave") return collab.leaveRoom(ephemeral, roomId, String(a.clientId));
        const result = await collab.setAwareness(ephemeral, a);
        bucket.expiresAt = Math.max(bucket.expiresAt, now + collab.AWARENESS_TTL_MS);
        s.awareness.set(roomId, bucket);
        return result;
      };
      if (call.call === "pull") return run();
      // Serialize cursor ownership checks independently of durable writes.
      const pending = s.awarenessLock.then(run);
      s.awarenessLock = pending.then(() => undefined, () => undefined);
      return pending;
    }
    return write(async (db) => {
      const draft = { ...c, db };
      if (call.call === "join") return collab.joinRoom(draft, String(a.pageId), String(a.clientId));
      if (call.call === "push") return collab.pushRoom(draft, a);
      return collab.commitRoom({ ...draft, storage: localStorageAdapter }, a);
    });
  }
  const ctx = { db: s.db, storage: localStorageAdapter, actor, now, scopePageId: call.scopePageId, linkToken: call.linkToken };
  if (call.fn === "query") return sharing.executeShared(call.op, call.args, ctx, "query");
  return write((db) => sharing.executeShared(call.op, call.args, { ...ctx, db }, "mutation"));
}

export type LocalFormCall =
  | { fn: "get"; token: string }
  | { fn: "result"; token: string; resultKey: string }
  | { fn: "submit" | "start" | "save" | "event" | "finish" | "uploadStart" | "uploadFinish"; input: unknown };

/** Local mode's form respondent endpoint (the twin of convex/forms.ts). */
export async function runLocalForms(call: LocalFormCall, respondent: { id: string; name: string; email?: string | null } | null) {
  const s = state();
  await s.db.load();
  const forms = await import("@/lib/domain/formRespond");
  const now = Date.now();
  // Local mode has no scheduler: attempts past their time are finished on every call instead.
  if (call.fn !== "get" && call.fn !== "result") await localWriter("forms.expire", false)((db) => forms.expireDueAttempts(db, localStorageAdapter, now));
  if (call.fn === "get") return forms.loadPublicForm(s.db, call.token, respondent, now);
  if (call.fn === "result") return forms.loadResult(s.db, call.token, call.resultKey, now);
  const write = localWriter(`forms.${call.fn}`);
  if (call.fn === "submit") return write((db) => forms.submitPublicForm(db, localStorageAdapter, call.input, respondent, now));
  if (call.fn === "start") return write((db) => forms.startAttempt(db, localStorageAdapter, call.input, respondent, now));
  if (call.fn === "save") return write((db) => forms.saveAttempt(db, localStorageAdapter, call.input, respondent, now));
  if (call.fn === "event") return write((db) => forms.logAttemptEvent(db, null, call.input, respondent, now));
  if (call.fn === "uploadStart") return write((db) => forms.startPublicUpload(db, localStorageAdapter, call.input, respondent, now));
  if (call.fn === "uploadFinish") return write((db) => forms.finishPublicUpload(db, localStorageAdapter, call.input, respondent, now));
  return write((db) => forms.submitAttempt(db, localStorageAdapter, call.input, respondent, now));
}

const TOKEN_TOUCH_MS = 60_000;

export async function resolveLocalToken(hash: string) {
  const s = state();
  if (!s.db.ready) await s.db.load();
  const existing = await s.db.readOnly().findTokenByHash(hash);
  if (!existing || existing.revokedAt) return null;
  const { accountOf } = cachedWorkspaces ?? (await loadWorkspaces());
  const now = Date.now();
  // Always check live revocation above; throttle lastUsedAt writes to 60s so read-only MCP
  // requests do not trigger full durable commits on every call.
  if (existing.lastUsedAt && now - existing.lastUsedAt < TOKEN_TOUCH_MS) {
    return accountOf(existing.ownerId);
  }
  return localWriter("tokens.use", false)(async (db) => {
    const row = await db.findTokenByHash(hash);
    if (!row || row.revokedAt) return null;
    await db.patch("tokens", row._id, { lastUsedAt: Date.now() });
    return accountOf(row.ownerId);
  });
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
  | { fn: "report"; kind: "bug" | "content" | "other"; message: string; url?: string | null; pageId?: string | null; siteSlug?: string | null }
  | { fn: "notices" }
  | { fn: "activeNotices"; inOrg?: boolean }
  | { fn: "createNotice"; kind: "whats_new" | "update" | "popup" | "maintenance"; title: string; body: string; ctaLabel?: string | null; ctaUrl?: string | null; audience?: "all" | "org_only" | "personal_only"; showAsPopup?: boolean; expiresInDays?: number | null }
  | { fn: "updateNotice"; id: string; active?: boolean; showAsPopup?: boolean; title?: string; body?: string }
  | { fn: "deleteNotice"; id: string };

export const LOCAL_ADMIN_FNS = ["setOrganizations", "connections", "verifyApp", "apps", "reviewApp", "check", "overview", "growth", "investigateAccess", "reports", "users", "user", "organizations", "organization", "audit", "orgAction", "setStatus", "setReport", "report", "notices", "activeNotices", "createNotice", "updateNotice", "deleteNotice"];

function localWriter(op: string, emit = true) {
  const s = state();
  return async <T,>(fn: (db: MemoryDb) => Promise<T>): Promise<T> => {
    let changed = false;
    const result = await s.db.commit(async (db) => {
      const before = db.hasMutations();
      const value = await fn(db);
      changed = before || db.hasMutations();
      return value;
    });
    // A background check that found nothing to do isn't a change: open tabs have nothing to refetch.
    if (emit && changed) announce({ op, source: "ui" });
    return result;
  };
}

/** Deletes an organization's content in local mode (the account-deletion routine, on its namespace). */
async function localPurge(db: MemoryDb, ns: string) {
  const { accountDeleteAllData } = await import("@/lib/domain/ops/account");
  return (await accountDeleteAllData.run({ db, storage: localStorageAdapter, ownerId: ns, now: Date.now(), source: "ui" }, { confirm: true })).removed;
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
  if (call.fn === "activeNotices") return admin.activePlatformNotices(s.db, { inOrg: !!call.inOrg }, now);
  if (call.fn === "report") return write((db) => admin.submitReport(db, { id: actor.id, name: actor.name, email: null }, call, now));
  if (!isAdmin) throw new (await import("@/lib/domain/errors")).MaxError("FORBIDDEN", "This page is for Max's admins.");
  if (call.fn === "notices") return admin.listPlatformNotices(s.db);
  if (call.fn === "createNotice") return write((db) => admin.createPlatformNotice(db, actor, call, now));
  if (call.fn === "updateNotice") return write((db) => admin.updatePlatformNotice(db, call.id, call));
  if (call.fn === "deleteNotice") return write((db) => admin.deletePlatformNotice(db, call.id));
  if (call.fn === "overview") return admin.adminOverview(s.db, now);
  if (call.fn === "growth") return admin.adminGrowth(s.db, now);
  if (call.fn === "investigateAccess") return admin.adminInvestigateAccess(s.db, { orgId: call.orgId, userId: call.userId ?? null, pageId: call.pageId ?? null });
  if (call.fn === "verifyApp") return write(async (db) => (await import("@/lib/domain/integrations")).setVerified(db, actor, call.appId, !!call.verified, now));
  if (call.fn === "connections") return (await import("@/lib/domain/connections")).connectionsHealth(s.db, { ...process.env, MAX_CONNECTIONS_KEY: "local" });
  if (call.fn === "reports") return admin.listReports(s.db);
  if (call.fn === "users") return admin.adminUsers(s.db, call);
  if (call.fn === "user") return admin.adminUser(s.db, call.userId);
  if (call.fn === "organizations") return admin.adminOrganizations(s.db, call, now);
  if (call.fn === "organization") return admin.adminOrganization(s.db, call.orgId, now);
  if (call.fn === "audit") return admin.adminAudit(s.db, call);
  if (call.fn === "setOrganizations") {
    const { setAccountOrganizations } = await import("@/lib/domain/organizations");
    return write((db) => setAccountOrganizations(db, actor, call.userId, !!call.on, now));
  }
  if (call.fn === "apps") return (await import("@/lib/domain/integrations")).reviewQueue(s.db);
  if (call.fn === "reviewApp") {
    const { reviewIntegration } = await import("@/lib/domain/integrations");
    return write((db) => reviewIntegration(db, actor, call.appId, call.decision, call.note ?? "", now));
  }
  if (call.fn === "setStatus") return write((db) => admin.setModeration(db, actor.id, call.userId, call.status, call.reason ?? "", now));
  if (call.fn === "orgAction") {
    const reason = call.reason ?? "";
    return write(async (db) => {
      if (call.action === "moderate") return admin.setOrgModeration(db, actor, call.orgId, call.status ?? "active", reason, now);
      if (call.action === "recover") return admin.recoverOrgOwnership(db, actor, call.orgId, call.accountId ?? "", reason, now);
      if (call.action === "limits") return admin.setOrgLimits(db, actor, call.orgId, { maxMembers: call.maxMembers, maxPages: call.maxPages, maxStorageMb: call.maxStorageMb }, now);
      if (call.action === "removeMember") return admin.adminRemoveOrgMember(db, actor, call.orgId, call.accountId ?? "", reason, now);
      return admin.adminDeleteOrg(db, actor, call.orgId, call.confirmName ?? "", reason, (ns) => localPurge(db, ns), now);
    });
  }
  return write((db) => admin.setReportStatus(db, call.id, call.status, now));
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
      return write((db) => orgAdminWrite(db, localStorageAdapter, actor, str("orgId"), str("what"), (call.args as Record<string, unknown>) ?? {}, now));
    }
    case "mine":
      return { enabled: true, ...(await orgs.myOrganizations(s.db, actor, now)) };
    case "details": {
      // Local mode has no daily job: apply this organization's retention when its settings open.
      const { applyRetention } = await import("@/lib/domain/retention");
      await write((db) => applyRetention(db, localStorageAdapter, now, str("orgId"))).catch(() => undefined);
      return orgs.organizationDetails(s.db, actor, str("orgId"), now);
    }
    case "audit":
      return orgs.orgAuditLog(s.db, actor, str("orgId"), { before: call.before as number | undefined, action: call.action as string | undefined, limit: call.limit as number | undefined });
    case "create":
      return write(async (db) => {
        const org = await orgs.createOrganization(db, actor, { name: str("name"), icon: (call.icon as string | null) ?? null, description: call.description as string | undefined }, now);
        const { seedOrganization } = await import("@/lib/domain/orgSeed");
        return { ...org, ...(await seedOrganization(db, localStorageAdapter, org.id, actor, now)) };
      });
    case "update":
      return write((db) => orgs.updateOrganization(db, actor, str("orgId"), { name: call.name as string | undefined, icon: call.icon as string | null | undefined, description: call.description as string | undefined, slug: call.slug as string | undefined }, now));
    case "setPolicies":
      return write((db) => orgs.setPolicies(db, actor, str("orgId"), call as never, now));
    case "invite":
      return write((db) => orgs.inviteMembers(db, actor, str("orgId"), (call.emails as string[]) ?? [], call.role as "member", now));
    case "answerInvite": {
      const fn = { accept: orgs.acceptInvite, decline: orgs.declineInvite, revoke: orgs.revokeInvite, resend: orgs.resendInvite }[str("action") as "accept"];
      if (!fn) throw new MaxError("VALIDATION", "Invalid request.");
      return write((db) => (fn as (...a: unknown[]) => Promise<unknown>)(db, actor, str("inviteId"), now));
    }
    case "member":
      return write((db): Promise<unknown> => {
        if (call.action === "role") return orgs.setMemberRole(db, actor, str("orgId"), str("accountId"), call.role as "member", now);
        if (call.action === "status") return orgs.setMemberStatus(db, actor, str("orgId"), str("accountId"), call.status as "active", now);
        return orgs.removeMember(db, actor, str("orgId"), str("accountId"), now, call.reassignTo as string | null | undefined);
      });
    case "leave":
      return write((db) => orgs.leaveOrganization(db, actor, str("orgId"), now));
    case "joinDomain":
      return write((db) => orgs.joinByDomain(db, actor, str("orgId"), now));
    case "transfer":
      return write((db) => orgs.transferOwnership(db, actor, str("orgId"), str("nextOwnerId"), str("phrase"), now));
    case "setPhrase":
      return write((db) => orgs.setSecurityPhrase(db, actor, str("orgId"), { current: call.current as string | undefined, next: str("next") }, now));
    case "team":
      return write((db): Promise<unknown> =>
        call.teamId
          ? orgs.updateTeam(db, actor, str("orgId"), str("teamId"), { name: call.name as string | undefined, description: call.description as string | undefined, memberIds: call.memberIds as string[] | undefined, archived: call.archived as boolean | undefined }, now)
          : orgs.createTeam(db, actor, str("orgId"), { name: str("name"), description: call.description as string | undefined, memberIds: call.memberIds as string[] | undefined }, now),
      );
    case "remove":
      return write((db) => orgs.deleteOwnOrganization(db, actor, str("orgId"), str("phrase"), (ns) => localPurge(db, ns), now));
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
      const r = await s.db.commit((db) => runAsApp(db, localStorageAdapter, token, op, args, Date.now()));
      s.events.emit("change", { op, source: "app" });
      return r.result;
    } catch (err) {
      await s.db.commit((db) => recordFailedAppCall(db, token, op.slice(0, 80), Date.now())).catch((error) => console.error("Local app audit commit failed", { op, error }));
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
  return localWriter("apps")((db) => (input.grantType === "refresh_token" ? apps.refreshAppToken(db, { clientId: input.clientId, clientSecret: input.clientSecret, refreshToken: input.refreshToken ?? "" }, now) : apps.exchangeCode(db, { ...input, code: input.code ?? "" }, now)));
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

async function postPublicWebhook(url: URL, headers: Record<string, string>, body: string): Promise<number> {
  const host = validatePublicHttps(url);
  return new Promise((resolve, reject) => {
    const options: RequestOptions & { autoSelectFamily: boolean } = {
      method: "POST",
      agent: false,
      family: 0,
      autoSelectFamily: false,
      signal: AbortSignal.timeout(10_000),
      headers: { ...headers, "Content-Length": String(Buffer.byteLength(body)) },
      lookup: (_hostname, _options, callback) => {
        void lookup(host, { all: true }).then((addresses) => {
          const target = addresses[0];
          if (!target || addresses.some(({ address }) => !isPublicAddress(address))) {
            callback(new Error("Webhook must resolve to a public address."), "", 0);
            return;
          }
          callback(null, target.address, target.family);
        }, (error: NodeJS.ErrnoException) => callback(error, "", 0));
      },
    };
    const req = request(url, options, (response) => {
      resolve(response.statusCode ?? 0);
      response.destroy();
    });
    req.on("error", reject);
    req.end(body);
  });
}

/** Sends due webhooks (local mode has no background jobs: called after changes). */
export async function localDeliver() {
  const s = state();
  const apps = await import("@/lib/domain/integrations");
  await localWriter("webhooks")((db) => apps.deliverDue(db, Date.now(), 25, postPublicWebhook)).catch((error) => console.error("Local webhook delivery failed", { error }));
  const email = await import("@/lib/domain/email");
  if (email.emailConfigured()) {
    for (const e of await email.dueEmails(s.db, Date.now())) {
      const r = await email.sendEmail(e, localSite());
      await localWriter("email")((db) => email.markEmail(db, e.id, r.ok, r.error, Date.now())).catch((error) => console.error("Local email status update failed", { emailId: e.id, error }));
    }
  }
  if ((await s.db.findBy("connectionPosts", "status", "pending")).length) {
    const flows = await import("@/lib/domain/connections/flows");
    await flows.deliverPosts(await localConnectionsHost(localSite())).catch((error) => console.error("Local connection delivery failed", { error }));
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
      return write((db): Promise<unknown> => {
        if (call.action === "create") return apps.createIntegration(db, who.id, input, now);
        if (call.action === "update") return apps.updateIntegration(db, who.id, str("appId"), input, now);
        if (call.action === "rotate") return apps.rotateSecrets(db, who.id, str("appId"), now);
        if (call.action === "submit") return apps.submitIntegration(db, who.id, str("appId"), now);
        return apps.deleteIntegration(db, who.id, str("appId"), now);
      });
    }
    case "install":
      return write((db) => apps.install(db, who, { appId: str("appId"), workspace: (call.ws as string | null) ?? null, scopes: (call.scopes as string[]) ?? [], redirectUri: (call.redirectUri as string | null) ?? null, state: (call.state as string | null) ?? null, resources: (call.resources as string[] | null) ?? null, codeChallenge: (call.codeChallenge as string | null) ?? null }, now));
    case "stats":
      return apps.developerStats(s.db, who.id, str("appId"));
    case "deliveries":
      return apps.appDeliveries(s.db, who.id, str("appId"), { status: call.status as never, event: (call.event as string | undefined) ?? undefined });
    case "replay": {
      const r = await write((db) => apps.replayDelivery(db, who.id, str("deliveryId"), now));
      void localDeliver();
      return r;
    }
    case "testEvent": {
      const r = await write((db) => apps.sendTestEvent(db, who.id, str("appId"), now));
      void localDeliver();
      return r;
    }
    case "topPages":
      return apps.topPages(s.db, who.id, (call.ws as string | null) ?? null);
    case "updateInstall":
      return write((db) => apps.updateInstallation(db, who, str("installationId"), { scopes: call.scopes as string[] | undefined, resources: call.resources as string[] | null | undefined }, now));
    case "revoke":
      return write((db) => apps.revokeInstallation(db, who, str("installationId"), now));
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
      write(async (db) => {
        const r = (await runStep(db, name, args as never, Date.now())) as { queued?: number } | null;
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
  if (fn === "complete") return flows.completeOAuth(host, { state: args.state, code: args.code, accountId: args.accountId, browserBinding: args.browserBinding });
  if (fn === "tick") return flows.tick(host);
  const s = state();
  const conn = await import("@/lib/domain/connections");
  const { hmacHex, safeEqual } = await import("@/lib/domain/connections/crypto");
  const target = await conn.hookTarget(s.db, args.syncId).catch(() => null);
  if (!target || !safeEqual(`sha256=${await hmacHex(target.secret, args.body)}`, args.signature)) return { ok: false };
  await localWriter("connections")((db) => conn.markDue(db, args.syncId, Date.now()));
  void flows.runSync(host, args.syncId, "hook");
  return { ok: true };
}

/** Local mode has no cron: due syncs run at most once a minute, when the sidebar loads. */
let lastConnectionsTick = 0;
export function maybeTickConnections() {
  if (Date.now() - lastConnectionsTick < 60_000) return;
  lastConnectionsTick = Date.now();
  void localConnectionsFlow("tick", {}).catch((error) => console.error("Local connection scheduler failed", { error }));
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
      const [{ execute }, { resolveScope }] = await Promise.all([loadOps(), loadWorkspaces()]);
      const scope = await resolveScope(s.db, actor.id, wsArg ?? undefined);
      await execute("pages.get", { id: str("recordId") }, { db: s.db, storage: null, ownerId: scope.ownerId, now, source: "ui", ...(scope.org ? { org: { role: scope.org.role }, actor: { id: actor.id, name: actor.name, image: null } } : {}) }, "query");
      return conn.recordLink(s.db, scope.ownerId, str("recordId"));
    }
    case "update":
      return write((db) => conn.updateConnection(db, actor, str("id"), (call.patch as never) ?? {}, now));
    case "disconnect":
      return write((db) => conn.disconnect(db, actor, str("id"), !!call.removeRows, now, (call.retentionDays as number | null | undefined) ?? null));
    case "createSync": {
      const r = await write((db) => conn.createSync(db, actor, call.input as never, now));
      void host().then((h) => flows.runSync(h, r.sync.id, "manual")).catch(() => undefined);
      return r;
    }
    case "updateSync": {
      const patch = (call.patch as Record<string, unknown>) ?? {};
      const r = await write((db) => conn.updateSync(db, actor, str("id"), patch as never, now));
      if (patch.runNow || patch.paused === false) await flows.runSync(await host(), str("id"), "manual");
      return r;
    }
    case "deleteSync":
      return write((db) => conn.deleteSync(db, actor, str("id"), now));
    case "resolve":
      return write((db) => conn.resolveConflict(db, actor, str("id"), call.keep === "max" ? "max" : "external", now));
    case "setPolicy":
      return write((db) => conn.setAppPolicy(db, actor, str("ws"), (call.patch as never) ?? {}, now));
    case "request":
      return write((db) => conn.requestApproval(db, actor, str("ws"), str("key"), str("reason"), now));
    case "decide":
      return write((db) => conn.decideApproval(db, actor, str("id"), call.decision === "approved" ? "approved" : "denied", now));
    case "start":
      return flows.startOAuth(await host(), actor, { provider: str("provider"), workspace: wsArg, shared: !!call.shared, reconnect: (call.reconnect as string | null) ?? null, browserBinding: str("browserBinding") });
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
  if (call.fn === "mark") return write((db) => comms.markAnnouncement(db, actor.id, String(call.id ?? ""), call.what as never, now, lang));
  if (actor.id !== LOCAL_OWNER) throw new MaxError("FORBIDDEN", "This is for Max's staff.");
  switch (call.fn) {
    case "staffList":
      return comms.listAnnouncements(s.db);
    case "staffAudience":
      return comms.audienceSize(s.db, { audience: call.audience as never });
    case "staffSave":
      return write((db): Promise<unknown> => (call.id ? comms.updateAnnouncement(db, actor, String(call.id), call.input as never, now) : comms.createAnnouncement(db, actor, call.input as never, now)));
    case "staffAct":
      return write(async (db) => {
        const id = String(call.id ?? "");
        if (call.action === "publish") {
          const r = await comms.publishAnnouncement(db, actor, id, { confirmTitle: call.confirmTitle as string | undefined }, now);
          await comms.deliverAnnouncements(db, now);
          return r;
        }
        if (call.action === "test") {
          const r = await comms.testAnnouncement(db, actor, id, now);
          await comms.deliverAnnouncements(db, now);
          return r;
        }
        return comms.setAnnouncementStatus(db, actor, id, call.action === "pause" ? "paused" : call.action === "withdraw" ? "withdrawn" : call.action === "archive" ? "archived" : "draft", now);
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
  void import("@/lib/domain/communications").then((c) => localWriter("communications")((db) => c.deliverAnnouncements(db, Date.now()))).catch(() => undefined);
}
