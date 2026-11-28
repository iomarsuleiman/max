import type { CrossField, CrossTable, Db, IndexedField, ListAllTable, NewRow } from "./db";
import type { TableName, Tables } from "./types";

const TABLE_NAMES: TableName[] = [
  "forms",
  "formVersions",
  "formResponses",
  "formRate",
  "formAttempts",
  "formUploads",
  "platformNotices",
  "pageReferences",
  "pageViews",
  "mcpSkills",
  "mcpTasks",
  "mcpConfirmations",
  "accountFeatures",
  "schedules",
  "integrations",
  "connections",
  "syncs",
  "externalLinks",
  "syncConflicts",
  "syncRuns",
  "connectionPosts",
  "emails",
  "announcements",
  "announcementReceipts",
  "appPolicies",
  "appRequests",
  "installations",
  "webhookDeliveries",
  "approvals",
  "notifications",
  "orgPageAccess",
  "orgs",
  "orgMembers",
  "orgInvites",
  "orgTeams",
  "orgEvents",
  "pages",
  "documents",
  "settings",
  "assets",
  "assetUploads",
  "tokens",
  "audit",
  "idempotency",
  "versions",
  "comments",
  "shares",
  "pageInvitations",
  "shareLinks",
  "presence",
  "sites",
  "reports",
  "moderation",
  "usernames",
  "collabRooms",
  "collabUpdates",
  "collabAwareness",
];

const TABLE_KEY_PREFIX: Record<TableName, string> = Object.fromEntries(
  TABLE_NAMES.map((t) => [t, `${JSON.stringify(t)}:`]),
) as Record<TableName, string>;

const EMPTY_TABLE_ENTRY: Record<TableName, string> = Object.fromEntries(
  TABLE_NAMES.map((t) => [t, `${JSON.stringify(t)}:[]`]),
) as Record<TableName, string>;

const OWNER_INDEXED_FIELDS: Partial<Record<TableName, readonly string[]>> = {
  forms: ["pageId"],
  formVersions: ["pageId"],
  formResponses: ["pageId", "submissionKey", "respondentKey", "resultKey"],
  formRate: ["pageId"],
  formAttempts: ["pageId", "participantKey"],
  formUploads: ["pageId", "holder"],
  externalLinks: ["syncId"],
  syncConflicts: ["syncId"],
  syncRuns: ["syncId"],
  orgMembers: ["accountId"],
  orgPageAccess: ["pageId"],
  approvals: ["pageId"],
  pages: ["parentId", "databaseId"],
  pageReferences: ["sourcePageId", "targetPageId"],
  documents: ["pageId"],
  assets: ["pageId"],
  idempotency: ["key"],
  versions: ["pageId"],
  comments: ["pageId"],
  shares: ["pageId"],
  pageInvitations: ["pageId"],
  shareLinks: ["pageId"],
  presence: ["pageId"],
  collabRooms: ["pageId"],
  collabAwareness: ["pageId"],
  sites: ["pageId"],
  pageViews: ["pageId"],
  mcpSkills: ["slug"],
  mcpTasks: ["status", "idempotencyKey"],
  mcpConfirmations: ["tokenHash"],
};

const CROSS_INDEXED_FIELDS: Partial<Record<TableName, readonly string[]>> = {
  forms: ["publicToken", "noticeState", "linkKey"],
  formAttempts: ["status"],
  formUploads: ["storageId", "status"],
  assets: ["storageId"],
  assetUploads: ["token", "storageId"],
  connections: ["stateHash"],
  syncs: ["status"],
  connectionPosts: ["status"],
  emails: ["status"],
  integrations: ["status"],
  installations: ["tokenHash", "codeHash", "integrationId", "refreshHash"],
  webhookDeliveries: ["status", "integrationId"],
  orgs: ["slug", "joinDomain"],
  orgMembers: ["accountId"],
  orgInvites: ["email"],
  shares: ["granteeId", "pageId"],
  pageInvitations: ["granteeId", "pageId"],
  shareLinks: ["token", "pageId"],
  presence: ["pageId"],
  collabRooms: ["pageId"],
  collabUpdates: ["roomId"],
  collabAwareness: ["pageId"],
  sites: ["slug", "pageId"],
  usernames: ["username"],
};

type State = { [K in TableName]: Map<string, Tables[K]> };
type RowJsonState = { [K in TableName]: Map<string, string> };
type AnyRow = Record<string, unknown> & { _id: string; ownerId?: string };

/**
 * Fast recursive clone for plain JSON domain rows (5-10x faster than V8 structuredClone
 * on small plain objects/arrays while preserving exact value-isolation semantics).
 */
function fastClone<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const len = value.length;
    const out = new Array(len);
    for (let i = 0; i < len; i++) out[i] = fastClone(value[i]);
    return out as unknown as T;
  }
  const src = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k in src) {
    if (Object.prototype.hasOwnProperty.call(src, k)) {
      out[k] = fastClone(src[k]);
    }
  }
  return out as T;
}

function emptyState(): State {
  const s = {} as Record<string, Map<string, unknown>>;
  for (const t of TABLE_NAMES) s[t] = new Map();
  return s as State;
}

function emptyRowJson(): RowJsonState {
  const s = {} as Record<string, Map<string, string>>;
  for (const t of TABLE_NAMES) s[t] = new Map();
  return s as RowJsonState;
}

function newId(): string {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 20);
}

function fieldKey(v: unknown): string {
  return v === null || v === undefined ? "\0null" : String(v);
}

interface SecondaryIndexes {
  /** table -> ownerId -> Set<rowId> */
  byOwner: Map<TableName, Map<string, Set<string>>>;
  /** `${table}:${field}` -> `${ownerId}\0${fieldKey(val)}` -> Set<rowId> */
  byOwnerField: Map<string, Map<string, Set<string>>>;
  /** `${table}:${field}` -> value -> Set<rowId> */
  byCross: Map<string, Map<string, Set<string>>>;
  /** token hash -> rowId */
  byTokenHash: Map<string, string>;
}

function emptyIndexes(): SecondaryIndexes {
  const byOwner = new Map<TableName, Map<string, Set<string>>>();
  for (const t of TABLE_NAMES) byOwner.set(t, new Map());

  const byOwnerField = new Map<string, Map<string, Set<string>>>();
  for (const [t, fields] of Object.entries(OWNER_INDEXED_FIELDS)) {
    for (const f of fields ?? []) byOwnerField.set(`${t}:${f}`, new Map());
  }

  const byCross = new Map<string, Map<string, Set<string>>>();
  for (const [t, fields] of Object.entries(CROSS_INDEXED_FIELDS)) {
    for (const f of fields ?? []) byCross.set(`${t}:${f}`, new Map());
  }

  return { byOwner, byOwnerField, byCross, byTokenHash: new Map() };
}

interface UndoEntry {
  table: TableName;
  id: string;
  prev: AnyRow | undefined;
  prevJson: string | undefined;
}

/**
 * In-memory implementation of the `Db` contract for tests and local mode.
 *
 * Maintains O(1) secondary indexes mirroring Convex's schema indexes, lazy copy-on-write
 * forks, incremental per-row JSON serialization caches, row-level undo-log transactions,
 * and a zero-clone read-only facade for query operations.
 */
export class MemoryDb implements Db {
  private state: State = emptyState();
  private idx: SecondaryIndexes = emptyIndexes();
  private rowJson: RowJsonState = emptyRowJson();
  private tableJson = new Map<TableName, string>();
  /** Tables whose `state[t]` and `rowJson[t]` Maps are currently shared with a parent snapshot. */
  private cowTables = new Set<TableName>();
  /** When true, any index Map or bucket Set not in `ownedMaps`/`ownedSets` is shared with the parent snapshot and cloned lazily on write. */
  private isFork = false;
  private ownedMaps = new WeakSet<Map<string, unknown>>();
  private ownedSets = new WeakSet<Set<string>>();
  private cowTokenHash = false;
  private mutated = false;
  private undoLog: UndoEntry[] | null = null;
  private readOnlyView: Db | null = null;

  private ensureMutableTable(table: TableName): { map: Map<string, AnyRow>; jsonMap: Map<string, string> } {
    if (this.cowTables.has(table)) {
      this.state[table] = new Map(this.state[table] as unknown as Map<string, unknown>) as never;
      this.rowJson[table] = new Map(this.rowJson[table]);
      this.cowTables.delete(table);
    }
    return {
      map: this.state[table] as unknown as Map<string, AnyRow>,
      jsonMap: this.rowJson[table],
    };
  }

  private ensureMutableOwnerMap(table: TableName): Map<string, Set<string>> {
    let map = this.idx.byOwner.get(table)!;
    if (this.isFork && !this.ownedMaps.has(map)) {
      map = new Map(map);
      this.ownedMaps.add(map);
      this.idx.byOwner.set(table, map);
    }
    return map;
  }

  private ensureMutableFieldMap(container: Map<string, Map<string, Set<string>>>, key: string): Map<string, Set<string>> | undefined {
    let map = container.get(key);
    if (map && this.isFork && !this.ownedMaps.has(map)) {
      map = new Map(map);
      this.ownedMaps.add(map);
      container.set(key, map);
    }
    return map;
  }

  private addToBucket(map: Map<string, Set<string>>, key: string, id: string) {
    let bucket = map.get(key);
    if (!bucket) {
      bucket = new Set();
      if (this.isFork) this.ownedSets.add(bucket);
      map.set(key, bucket);
    } else if (this.isFork && !this.ownedSets.has(bucket)) {
      bucket = new Set(bucket);
      this.ownedSets.add(bucket);
      map.set(key, bucket);
    }
    bucket.add(id);
  }

  private removeFromBucket(map: Map<string, Set<string>>, key: string, id: string) {
    let bucket = map.get(key);
    if (!bucket) return;
    if (this.isFork && !this.ownedSets.has(bucket)) {
      bucket = new Set(bucket);
      this.ownedSets.add(bucket);
      map.set(key, bucket);
    }
    bucket.delete(id);
    if (bucket.size === 0) map.delete(key);
  }

  private indexRow(table: TableName, row: AnyRow) {
    const owner = row.ownerId;
    if (typeof owner === "string") {
      this.addToBucket(this.ensureMutableOwnerMap(table), owner, row._id);
      const ofields = OWNER_INDEXED_FIELDS[table];
      if (ofields) {
        for (const f of ofields) {
          const fmap = this.ensureMutableFieldMap(this.idx.byOwnerField, `${table}:${f}`);
          if (fmap) this.addToBucket(fmap, `${owner}\0${fieldKey(row[f])}`, row._id);
        }
      }
    }

    const cfields = CROSS_INDEXED_FIELDS[table];
    if (cfields) {
      for (const f of cfields) {
        const val = row[f];
        if (val === null || val === undefined) continue;
        const cmap = this.ensureMutableFieldMap(this.idx.byCross, `${table}:${f}`);
        if (cmap) this.addToBucket(cmap, String(val), row._id);
      }
    }

    if (table === "tokens" && typeof row.hash === "string") {
      if (this.cowTokenHash) {
        this.idx.byTokenHash = new Map(this.idx.byTokenHash);
        this.cowTokenHash = false;
      }
      this.idx.byTokenHash.set(row.hash, row._id);
    }
  }

  private unindexRow(table: TableName, row: AnyRow) {
    const owner = row.ownerId;
    if (typeof owner === "string") {
      this.removeFromBucket(this.ensureMutableOwnerMap(table), owner, row._id);
      const ofields = OWNER_INDEXED_FIELDS[table];
      if (ofields) {
        for (const f of ofields) {
          const fmap = this.ensureMutableFieldMap(this.idx.byOwnerField, `${table}:${f}`);
          if (fmap) this.removeFromBucket(fmap, `${owner}\0${fieldKey(row[f])}`, row._id);
        }
      }
    }

    const cfields = CROSS_INDEXED_FIELDS[table];
    if (cfields) {
      for (const f of cfields) {
        const val = row[f];
        if (val === null || val === undefined) continue;
        const cmap = this.ensureMutableFieldMap(this.idx.byCross, `${table}:${f}`);
        if (cmap) this.removeFromBucket(cmap, String(val), row._id);
      }
    }

    if (table === "tokens" && typeof row.hash === "string") {
      if (this.idx.byTokenHash.get(row.hash) === row._id) {
        if (this.cowTokenHash) {
          this.idx.byTokenHash = new Map(this.idx.byTokenHash);
          this.cowTokenHash = false;
        }
        this.idx.byTokenHash.delete(row.hash);
      }
    }
  }

  private setRaw(table: TableName, id: string, next: AnyRow | undefined, precomputedJson?: string, recordUndo = true) {
    const { map, jsonMap } = this.ensureMutableTable(table);
    const prev = map.get(id);
    const prevJson = jsonMap.get(id);
    if (recordUndo && this.undoLog) {
      this.undoLog.push({ table, id, prev, prevJson });
    }
    if (prev) this.unindexRow(table, prev);
    if (next) {
      map.set(id, next);
      jsonMap.set(id, precomputedJson ?? JSON.stringify(next));
      this.indexRow(table, next);
    } else {
      map.delete(id);
      jsonMap.delete(id);
    }
    this.tableJson.delete(table);
  }

  tableSize(table: TableName): number {
    return this.state[table].size;
  }

  /**
   * Zero-clone read-only `Db` facade for pure query operations (`def.kind === "query"`).
   * Eliminates deep row cloning on read-only scans while forbidding accidental writes.
   */
  readOnly(): Db {
    if (this.readOnlyView) return this.readOnlyView;
    const rejectWrite = (): never => {
      throw new Error("Attempted write through read-only database view.");
    };
    this.readOnlyView = {
      get: async <T extends TableName>(table: T, id: string) => (this.state[table].get(id) as Tables[T] | undefined) ?? null,
      list: async <T extends TableName>(table: T, ownerId: string, where?: { field: IndexedField<T>; value: string | null }) => {
        const tableMap = this.state[table] as Map<string, Tables[T]>;
        const ids = where
          ? this.idx.byOwnerField.get(`${table}:${String(where.field)}`)?.get(`${ownerId}\0${fieldKey(where.value)}`)
          : this.idx.byOwner.get(table)?.get(ownerId);
        if (!ids || ids.size === 0) return [];
        const out: Tables[T][] = [];
        for (const id of ids) {
          const row = tableMap.get(id);
          if (row) out.push(row);
        }
        return out;
      },
      insert: rejectWrite,
      patch: rejectWrite,
      delete: rejectWrite,
      findTokenByHash: async (hash: string) => {
        const id = this.idx.byTokenHash.get(hash);
        return id ? (this.state.tokens.get(id) ?? null) : null;
      },
      memberNumber: (ownerId) => this.memberNumber(ownerId),
      listAll: async <T extends ListAllTable>(table: T, limit: number) => {
        const vals = [...this.state[table].values()] as Tables[T][];
        const start = Math.max(0, vals.length - limit);
        const out: Tables[T][] = [];
        for (let i = vals.length - 1; i >= start; i--) out.push(vals[i]!);
        return out;
      },
      invitedCount: (account) => this.invitedCount(account),
      memberByNumber: (n) => this.memberByNumber(n),
      updatesAfter: async (roomId: string, afterSeq: number, limit: number) => {
        const ids = this.idx.byCross.get("collabUpdates:roomId")?.get(roomId);
        if (!ids || ids.size === 0) return [];
        const out: Tables["collabUpdates"][] = [];
        for (const id of ids) {
          const row = this.state.collabUpdates.get(id);
          if (row && row.seq > afterSeq) out.push(row);
        }
        return out.sort((a, b) => a.seq - b.seq).slice(0, limit);
      },
      findBy: async <T extends CrossTable>(table: T, field: CrossField<T>, value: string) => {
        const ids = this.idx.byCross.get(`${table}:${String(field)}`)?.get(value);
        if (!ids || ids.size === 0) return [];
        const tableMap = this.state[table] as Map<string, Tables[T]>;
        const out: Tables[T][] = [];
        for (const id of ids) {
          const row = tableMap.get(id);
          if (row) out.push(row);
        }
        return out;
      },
      searchDocuments: (ownerId: string, query: string, limit: number) => this.searchDocuments(ownerId, query, limit),
    };
    return this.readOnlyView;
  }

  async get<T extends TableName>(table: T, id: string) {
    const row = this.state[table].get(id) as Tables[T] | undefined;
    return row ? fastClone(row) : null;
  }

  async list<T extends TableName>(table: T, ownerId: string, where?: { field: IndexedField<T>; value: string | null }) {
    const tableMap = this.state[table] as Map<string, Tables[T]>;
    const ids = where
      ? this.idx.byOwnerField.get(`${table}:${String(where.field)}`)?.get(`${ownerId}\0${fieldKey(where.value)}`)
      : this.idx.byOwner.get(table)?.get(ownerId);
    if (!ids || ids.size === 0) return [];
    const out: Tables[T][] = [];
    for (const id of ids) {
      const row = tableMap.get(id);
      if (row) out.push(fastClone(row));
    }
    return out;
  }

  async insert<T extends TableName>(table: T, row: NewRow<T>) {
    const _id = newId();
    const stored = fastClone({ ...row, _id }) as unknown as AnyRow;
    this.setRaw(table, _id, stored);
    this.mutated = true;
    return _id;
  }

  async patch<T extends TableName>(table: T, id: string, patch: Partial<NewRow<T>>) {
    const row = this.state[table].get(id) as AnyRow | undefined;
    if (!row) throw new Error(`patch: ${table}/${id} missing`);
    const next: AnyRow = { ...row };
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) next[k] = fastClone(v);
    }
    this.setRaw(table, id, next);
    this.mutated = true;
  }

  async delete(table: TableName, id: string) {
    if (!this.state[table].has(id)) return;
    this.setRaw(table, id, undefined);
    this.mutated = true;
  }

  async findTokenByHash(hash: string) {
    const id = this.idx.byTokenHash.get(hash);
    if (!id) return null;
    const row = this.state.tokens.get(id);
    return row ? fastClone(row) : null;
  }

  async memberNumber(ownerId: string) {
    const rows = [...this.state.settings.values()].sort((a, b) => (a.joinedAt ?? 0) - (b.joinedAt ?? 0));
    const at = rows.findIndex((r) => r.ownerId === ownerId);
    return at < 0 ? null : at + 1;
  }

  async listAll<T extends ListAllTable>(table: T, limit: number) {
    const vals = [...this.state[table].values()] as Tables[T][];
    const start = Math.max(0, vals.length - limit);
    const out: Tables[T][] = [];
    for (let i = vals.length - 1; i >= start; i--) out.push(fastClone(vals[i]!));
    return out;
  }

  async invitedCount(account: string) {
    let n = 0;
    for (const row of this.state.settings.values()) if (row.invitedBy === account) n++;
    return n;
  }

  async memberByNumber(n: number) {
    const rows = [...this.state.settings.values()].sort((a, b) => (a.joinedAt ?? 0) - (b.joinedAt ?? 0));
    return rows[n - 1]?.ownerId ?? null;
  }

  async updatesAfter(roomId: string, afterSeq: number, limit: number) {
    const ids = this.idx.byCross.get("collabUpdates:roomId")?.get(roomId);
    if (!ids || ids.size === 0) return [];
    const out: Tables["collabUpdates"][] = [];
    for (const id of ids) {
      const row = this.state.collabUpdates.get(id);
      if (row && row.seq > afterSeq) out.push(fastClone(row));
    }
    return out.sort((a, b) => a.seq - b.seq).slice(0, limit);
  }

  async findBy<T extends CrossTable>(table: T, field: CrossField<T>, value: string) {
    const ids = this.idx.byCross.get(`${table}:${String(field)}`)?.get(value);
    if (!ids || ids.size === 0) return [];
    const tableMap = this.state[table] as Map<string, Tables[T]>;
    const out: Tables[T][] = [];
    for (const id of ids) {
      const row = tableMap.get(id);
      if (row) out.push(fastClone(row));
    }
    return out;
  }

  /** Lean zero-clone document text search returning only matching `{ pageId, text }` projections. */
  async searchDocuments(ownerId: string, query: string, limit: number): Promise<{ pageId: string; text: string }[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const ids = this.idx.byOwner.get("documents")?.get(ownerId);
    if (!ids || ids.size === 0) return [];
    const out: { pageId: string; text: string }[] = [];
    for (const id of ids) {
      const row = this.state.documents.get(id);
      if (row && row.text && row.text.toLowerCase().includes(q)) {
        out.push({ pageId: row.pageId, text: row.text });
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  /** Returns whether any write occurred on this instance since creation/reset. */
  hasMutations(): boolean {
    return this.mutated;
  }

  /**
   * Runs `fn` atomically using a row-level undo log (O(touched rows) instead of cloning the full DB).
   * Safe for nested or sequential transactions inside a group commit batch.
   */
  async transaction<R>(fn: () => Promise<R>): Promise<R> {
    const prevLog = this.undoLog;
    const prevMutated = this.mutated;
    const log: UndoEntry[] = [];
    this.undoLog = log;
    try {
      const result = await fn();
      if (prevLog) for (const entry of log) prevLog.push(entry);
      return result;
    } catch (err) {
      for (let i = log.length - 1; i >= 0; i--) {
        const entry = log[i]!;
        this.setRaw(entry.table, entry.id, entry.prev, entry.prevJson, false);
      }
      this.mutated = prevMutated;
      throw err;
    } finally {
      this.undoLog = prevLog;
    }
  }

  /**
   * True O(1) lazy copy-on-write fork: shares all table maps, row JSON maps, and secondary
   * index maps/buckets with the parent without iterating buckets; only touched tables/buckets
   * are cloned on write.
   */
  fork(): MemoryDb {
    const copy = new MemoryDb();
    copy.state = { ...this.state };
    copy.rowJson = { ...this.rowJson };
    copy.tableJson = new Map(this.tableJson);
    copy.cowTables = new Set(TABLE_NAMES);
    copy.idx = {
      byOwner: new Map(this.idx.byOwner),
      byOwnerField: new Map(this.idx.byOwnerField),
      byCross: new Map(this.idx.byCross),
      byTokenHash: this.idx.byTokenHash,
    };
    copy.isFork = true;
    copy.ownedMaps = new WeakSet();
    copy.ownedSets = new WeakSet();
    copy.cowTokenHash = true;
    copy.mutated = false;
    return copy;
  }

  /** Atomically swaps this instance's state, indexes, and serialization caches from a committed fork in O(1). */
  adopt(other: MemoryDb) {
    this.state = other.state;
    this.idx = other.idx;
    this.rowJson = other.rowJson;
    this.tableJson = other.tableJson;
    this.cowTables = new Set();
    this.isFork = false;
    this.ownedMaps = new WeakSet();
    this.ownedSets = new WeakSet();
    this.cowTokenHash = false;
    this.mutated = false;
  }

  /**
   * Serializes to JSON using incremental per-row & per-table caches so untouched tables
   * reuse pre-serialized slices in O(1) instead of re-stringifying the entire database.
   */
  serialize(extra?: Record<string, unknown>): string {
    const parts: string[] = [];
    for (const t of TABLE_NAMES) {
      const jmap = this.rowJson[t];
      if (jmap.size === 0) {
        parts.push(EMPTY_TABLE_ENTRY[t]);
        continue;
      }
      let tableSlice = this.tableJson.get(t);
      if (tableSlice === undefined) {
        tableSlice = `[${[...jmap.values()].join(",")}]`;
        this.tableJson.set(t, tableSlice);
      }
      parts.push(TABLE_KEY_PREFIX[t] + tableSlice);
    }
    if (extra) {
      for (const [k, v] of Object.entries(extra)) {
        if (v !== undefined) parts.push(`${JSON.stringify(k)}:${JSON.stringify(v)}`);
      }
    }
    return `{${parts.join(",")}}`;
  }

  snapshot(): string {
    return this.serialize();
  }

  restore(serialized: string) {
    const plain = JSON.parse(serialized) as Record<string, AnyRow[]>;
    const next = emptyState();
    const nextJson = emptyRowJson();
    this.state = next;
    this.rowJson = nextJson;
    this.tableJson = new Map();
    this.idx = emptyIndexes();
    this.cowTables = new Set();
    this.isFork = false;
    this.ownedMaps = new WeakSet();
    this.ownedSets = new WeakSet();
    this.cowTokenHash = false;
    this.mutated = false;
    for (const table of TABLE_NAMES) {
      const map = next[table] as unknown as Map<string, AnyRow>;
      const jmap = nextJson[table];
      for (const row of plain[table] ?? []) {
        map.set(row._id, row);
        jmap.set(row._id, JSON.stringify(row));
        this.indexRow(table, row);
      }
    }
  }
}
