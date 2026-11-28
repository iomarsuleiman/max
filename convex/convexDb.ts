import type { UploadReceipts } from "./assetUploads";
import type { GenericDatabaseReader, GenericDatabaseWriter, GenericDataModel, StorageReader, StorageWriter } from "convex/server";
import { newObjectKey, presign, R2_PREFIX, r2ConfigFromEnv } from "../lib/domain/r2";
import { accountOf } from "../lib/domain/workspaces";
import type { CrossField, CrossTable, Db, IndexedField, ListAllTable, NewRow, Storage } from "../lib/domain/db";
import type { TableName, Tables } from "../lib/domain/types";

type Reader = GenericDatabaseReader<GenericDataModel>;
type Writer = GenericDatabaseWriter<GenericDataModel>;

const OWNER_INDEXES: Partial<Record<TableName, Readonly<Record<string, string>>>> = {
  forms: { pageId: "by_owner_pageId" },
  formVersions: { pageId: "by_owner_pageId" },
  formResponses: { pageId: "by_owner_pageId", submissionKey: "by_owner_submissionKey", respondentKey: "by_owner_respondentKey", resultKey: "by_owner_resultKey" },
  formRate: { pageId: "by_owner_pageId" },
  formAttempts: { pageId: "by_owner_pageId", participantKey: "by_owner_participantKey" },
  formUploads: { pageId: "by_owner_pageId", holder: "by_owner_holder" },
  externalLinks: { syncId: "by_owner_syncId" },
  syncConflicts: { syncId: "by_owner_syncId" },
  syncRuns: { syncId: "by_owner_syncId" },
  orgMembers: { accountId: "by_owner_accountId" },
  orgPageAccess: { pageId: "by_owner_pageId" },
  approvals: { pageId: "by_owner_pageId" },
  pages: { parentId: "by_owner_parentId", databaseId: "by_owner_databaseId" },
  pageReferences: { sourcePageId: "by_owner_sourcePageId", targetPageId: "by_owner_targetPageId" },
  pageViews: { pageId: "by_owner_pageId" },
  documents: { pageId: "by_owner_pageId" },
  assets: { pageId: "by_owner_pageId" },
  idempotency: { key: "by_owner_key" },
  versions: { pageId: "by_owner_pageId" },
  comments: { pageId: "by_owner_pageId" },
  shares: { pageId: "by_owner_pageId" },
  pageInvitations: { pageId: "by_owner_pageId" },
  shareLinks: { pageId: "by_owner_pageId" },
  presence: { pageId: "by_owner_pageId" },
  collabRooms: { pageId: "by_owner_pageId" },
  collabAwareness: { pageId: "by_owner_pageId" },
  sites: { pageId: "by_owner_pageId" },
  mcpSkills: { slug: "by_owner_slug" },
  mcpTasks: { status: "by_owner_status", idempotencyKey: "by_owner_idempotencyKey" },
  mcpConfirmations: { tokenHash: "by_owner_tokenHash" },
};

const CROSS_INDEXES: Record<CrossTable, Readonly<Record<string, string>>> = {
  forms: { publicToken: "by_publicToken", noticeState: "by_noticeState", linkKey: "by_linkKey" },
  formAttempts: { status: "by_status" },
  formUploads: { storageId: "by_storageId", status: "by_status" },
  assets: { storageId: "by_storageId" },
  assetUploads: { token: "by_token", storageId: "by_storageId" },
  emails: { status: "by_status" },
  connections: { stateHash: "by_stateHash" },
  syncs: { status: "by_status" },
  connectionPosts: { status: "by_status" },
  integrations: { status: "by_status" },
  installations: { tokenHash: "by_tokenHash", codeHash: "by_codeHash", integrationId: "by_integrationId", refreshHash: "by_refreshHash" },
  webhookDeliveries: { status: "by_status", integrationId: "by_integrationId" },
  shares: { granteeId: "by_granteeId", pageId: "by_pageId" },
  pageInvitations: { granteeId: "by_granteeId", pageId: "by_pageId" },
  shareLinks: { token: "by_token", pageId: "by_pageId" },
  presence: { pageId: "by_pageId" },
  collabRooms: { pageId: "by_pageId" },
  collabUpdates: { roomId: "by_roomId" },
  collabAwareness: { pageId: "by_pageId" },
  sites: { slug: "by_slug", pageId: "by_pageId" },
  usernames: { username: "by_username" },
  orgs: { slug: "by_slug", joinDomain: "by_joinDomain" },
  orgMembers: { accountId: "by_accountId" },
  orgInvites: { email: "by_email" },
};

function ownerIndexName(table: TableName, field: string): string {
  const name = OWNER_INDEXES[table]?.[field];
  if (!name) throw new Error(`Unsupported owner index ${table}.${field}`);
  return name;
}

function crossIndexName(table: CrossTable, field: string): string {
  const name = CROSS_INDEXES[table]?.[field];
  if (!name) throw new Error(`Unsupported cross index ${table}.${field}`);
  return name;
}

/** Adapts Convex's database to the domain Db contract. Writes throw inside queries (read-only). */
export function convexDb(db: Reader | Writer): Db {
  const writer = () => {
    if (!("insert" in db)) throw new Error("This operation needs a mutation.");
    return db as Writer;
  };
  const normalize = (table: TableName, id: string) => db.normalizeId(table, id);
  return {
    async get<T extends TableName>(table: T, id: string) {
      const nid = normalize(table, id);
      if (!nid) return null;
      const row = await db.get(nid);
      return row ? (strip(row, table) as unknown as Tables[T]) : null;
    },
    async list<T extends TableName>(table: T, ownerId: string, where?: { field: IndexedField<T>; value: string | null }) {
      const rows = where
        ? await db
            .query(table)
            .withIndex(ownerIndexName(table, String(where.field)), (q) => (q.eq("ownerId", ownerId) as unknown as { eq(f: string, v: unknown): never }).eq(where.field as string, where.value))
            .collect()
        : await db
            .query(table)
            .withIndex("by_owner", (q) => q.eq("ownerId", ownerId))
            .collect();
      return rows.map((r) => strip(r, table) as unknown as Tables[T]);
    },
    async insert<T extends TableName>(table: T, row: NewRow<T>) {
      return (await writer().insert(table, row as never)) as string;
    },
    async patch<T extends TableName>(table: T, id: string, patch: Partial<NewRow<T>>) {
      const nid = normalize(table, id);
      if (!nid) throw new Error("Invalid id");
      const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
      await writer().patch(nid, clean as never);
    },
    async delete(table: TableName, id: string) {
      const nid = normalize(table, id);
      if (nid) await writer().delete(nid);
    },
    async findTokenByHash(hash: string) {
      const row = await db
        .query("tokens")
        .withIndex("by_hash", (q) => q.eq("hash", hash))
        .first();
      return row ? (strip(row) as unknown as Tables["tokens"]) : null;
    },
    async memberNumber(ownerId: string) {
      const mine = await db
        .query("settings")
        .withIndex("by_owner", (q) => q.eq("ownerId", ownerId))
        .first();
      if (!mine) return null;
      // Everyone whose settings row (created when they joined) is older than yours.
      const earlier = await db
        .query("settings")
        .withIndex("by_creation_time", (q) => (q as unknown as { lt(f: string, v: number): typeof q }).lt("_creationTime", Number(mine._creationTime)))
        .collect();
      return earlier.length + 1;
    },
    async listAll<T extends ListAllTable>(table: T, limit: number) {
      const rows = await db.query(table).order("desc").take(limit);
      return rows.map((r) => strip(r, table) as unknown as Tables[T]);
    },
    async invitedCount(account: string) {
      const rows = await db
        .query("settings")
        .withIndex("by_invitedBy", (q) => q.eq("invitedBy", account))
        .take(10_000);
      return rows.length;
    },
    async memberByNumber(n: number) {
      // Settings rows in the order people joined; the nth is member n.
      const rows = await db.query("settings").withIndex("by_creation_time").order("asc").take(n);
      return rows.length === n ? String((rows[n - 1] as { ownerId: string }).ownerId) : null;
    },
    async updatesAfter(roomId: string, afterSeq: number, limit: number) {
      const rows = await db
        .query("collabUpdates")
        // The adapter's db isn't typed by the schema, so the range builder is typed loosely.
        .withIndex("by_roomId", (q) => (q.eq("roomId", roomId) as unknown as { gt(f: string, v: number): typeof q }).gt("seq", afterSeq))
        .take(limit);
      return rows.map((r) => strip(r) as unknown as Tables["collabUpdates"]);
    },
    async findBy<T extends CrossTable>(table: T, field: CrossField<T>, value: string) {
      const rows = await db
        .query(table)
        .withIndex(crossIndexName(table, String(field)), (q) => q.eq(field as string, value))
        .take(500);
      return rows.map((r) => strip(r) as unknown as Tables[T]);
    },
    async searchDocuments(ownerId: string, query: string, limit: number) {
      const q = query.trim();
      if (!q || limit <= 0) return [];
      const rows = await db
        .query("documents")
        .withSearchIndex("search_text", (s) => s.search("text", q).eq("ownerId", ownerId))
        .take(limit);
      return rows.map((r) => ({
        pageId: String((r as { pageId?: unknown }).pageId ?? ""),
        text: String((r as { text?: unknown }).text ?? ""),
      }));
    },
  };
}

function strip(row: Record<string, unknown>, table?: TableName) {
  const { _creationTime, ...rest } = row;
  // Legacy settings already have the authoritative first-use timestamp in Convex.
  return table === "settings" ? { ...rest, joinedAt: rest.joinedAt ?? _creationTime } : rest;
}

/**
 * Files: Cloudflare R2 when it's configured (R2_* environment variables), Convex storage otherwise.
 * R2 files have storage ids "r2:<key>"; older files stay in Convex and keep working either way.
 * Deleting an R2 file is handed to a background action (`schedule`), as mutations can't fetch.
 */
export function convexStorage(storage: StorageReader | StorageWriter, schedule?: (key: string) => Promise<unknown>, uploads?: UploadReceipts): Storage {
  const r2 = r2ConfigFromEnv(process.env);
  return {
    async createUploadUrl(file) {
      if (!uploads) throw new Error("Uploads need an authenticated mutation.");
      return uploads.createUploadUrl(file);
    },
    async claimUpload(file) {
      return (await uploads?.claimUpload(file)) ?? false;
    },
    async createUpload({ type, size, ownerId, accountId }) {
      if (!r2 || !uploads) return null;
      const key = await newObjectKey(accountOf(ownerId), type);
      const headers = { "Content-Type": type || "application/octet-stream", "Content-Length": String(size) };
      const url = await presign(r2, "PUT", key, { now: Date.now(), expires: 600, headers });
      // The browser sets Content-Length itself; only Content-Type is sent by hand.
      const storageId = `${R2_PREFIX}${key}`;
      await uploads.recordUpload({ ownerId, accountId, storageId, size, type });
      return { url, method: "PUT" as const, headers: { "Content-Type": headers["Content-Type"] }, storageId };
    },
    async getUrl(storageId) {
      if (storageId.startsWith(R2_PREFIX)) {
        if (!r2) return null;
        // A week-long signed link: private files stay private, and the link can't be guessed.
        return presign(r2, "GET", storageId.slice(R2_PREFIX.length), { now: Date.now(), expires: 7 * 86_400 });
      }
      return storage.getUrl(storageId as never);
    },
    async remove(storageId) {
      if (storageId.startsWith(R2_PREFIX)) {
        await schedule?.(storageId.slice(R2_PREFIX.length));
        return;
      }
      if ("delete" in storage) await storage.delete(storageId as never);
    },
  };
}
