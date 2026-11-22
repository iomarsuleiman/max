import type { CrossField, CrossTable, Db, IndexedField, ListAllTable, NewRow } from "./db";
import type { TableName, Tables } from "./types";

type State = { [T in TableName]: Map<string, Tables[T]> };

const emptyState = (): State => ({
  orgs: new Map(),
  accountFeatures: new Map(),
  schedules: new Map(),
  integrations: new Map(),
  connections: new Map(),
  syncs: new Map(),
  externalLinks: new Map(),
  syncConflicts: new Map(),
  syncRuns: new Map(),
  connectionPosts: new Map(),
  emails: new Map(),
  announcements: new Map(),
  announcementReceipts: new Map(),
  appPolicies: new Map(),
  appRequests: new Map(),
  installations: new Map(),
  webhookDeliveries: new Map(),
  approvals: new Map(),
  notifications: new Map(),
  orgPageAccess: new Map(),
  orgMembers: new Map(),
  orgInvites: new Map(),
  orgTeams: new Map(),
  orgEvents: new Map(),
  pages: new Map(),
  pageReferences: new Map(),
  documents: new Map(),
  settings: new Map(),
  assets: new Map(),
  assetUploads: new Map(),
  tokens: new Map(),
  audit: new Map(),
  idempotency: new Map(),
  versions: new Map(),
  comments: new Map(),
  shares: new Map(),
  shareLinks: new Map(),
  presence: new Map(),
  collabRooms: new Map(),
  collabUpdates: new Map(),
  collabAwareness: new Map(),
  sites: new Map(),
  reports: new Map(),
  platformNotices: new Map(),
  moderation: new Map(),
  usernames: new Map(),
});

let counter = 0;
function newId(): string {
  const bytes = new Uint8Array(10);
  globalThis.crypto.getRandomValues(bytes);
  counter = (counter + 1) % 1296;
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("") + counter.toString(36).padStart(2, "0");
}

const clone = <T>(v: T): T => structuredClone(v);

/** An in-memory implementation of Db with snapshot transactions. */
export class MemoryDb implements Db {
  protected state: State = emptyState();

  async get<T extends TableName>(table: T, id: string) {
    const row = this.state[table].get(id) as Tables[T] | undefined;
    return row ? clone(row) : null;
  }

  async list<T extends TableName>(table: T, ownerId: string, where?: { field: IndexedField<T>; value: string | null }) {
    const out: Tables[T][] = [];
    for (const row of this.state[table].values() as IterableIterator<Tables[T]>) {
      if (row.ownerId !== ownerId) continue;
      if (where && (row as unknown as Record<string, unknown>)[where.field as string] !== where.value) continue;
      out.push(clone(row));
    }
    return out;
  }

  async insert<T extends TableName>(table: T, row: NewRow<T>) {
    const _id = newId();
    (this.state[table] as Map<string, Tables[T]>).set(_id, clone({ ...row, _id } as Tables[T]));
    return _id;
  }

  async patch<T extends TableName>(table: T, id: string, patch: Partial<NewRow<T>>) {
    const row = this.state[table].get(id);
    if (!row) throw new Error(`patch: ${table}/${id} missing`);
    const next = { ...row } as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) next[k] = clone(v);
    (this.state[table] as Map<string, unknown>).set(id, next);
  }

  async delete(table: TableName, id: string) {
    this.state[table].delete(id);
  }

  async findTokenByHash(hash: string) {
    for (const t of this.state.tokens.values()) if (t.hash === hash) return clone(t);
    return null;
  }

  async memberNumber(ownerId: string) {
    const rows = [...this.state.settings.values()].sort((a, b) => (a.joinedAt ?? 0) - (b.joinedAt ?? 0));
    const at = rows.findIndex((r) => r.ownerId === ownerId);
    return at < 0 ? null : at + 1;
  }

  async listAll<T extends ListAllTable>(table: T, limit: number) {
    return ([...this.state[table].values()] as Tables[T][]).map((r) => clone(r)).reverse().slice(0, limit);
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
    const out: Tables["collabUpdates"][] = [];
    for (const row of this.state.collabUpdates.values()) if (row.roomId === roomId && row.seq > afterSeq) out.push(clone(row));
    return out.sort((a, b) => a.seq - b.seq).slice(0, limit);
  }

  async findBy<T extends CrossTable>(table: T, field: CrossField<T>, value: string) {
    const out: Tables[T][] = [];
    for (const row of this.state[table].values() as IterableIterator<Tables[T]>) {
      if ((row as unknown as Record<string, unknown>)[field as string] === value) out.push(clone(row));
    }
    return out;
  }

  /** Runs `fn`; on error, restores the state from before it started. */
  async transaction<R>(fn: () => Promise<R>): Promise<R> {
    const snapshot = this.snapshot();
    try {
      return await fn();
    } catch (err) {
      this.restore(snapshot);
      throw err;
    }
  }

  snapshot(): string {
    const plain: Record<string, unknown[]> = {};
    for (const [table, rows] of Object.entries(this.state)) plain[table] = [...rows.values()];
    return JSON.stringify(plain);
  }

  restore(serialized: string) {
    const plain = JSON.parse(serialized) as Record<string, { _id: string }[]>;
    const next = emptyState();
    for (const table of Object.keys(next) as TableName[]) {
      for (const row of plain[table] ?? []) (next[table] as Map<string, unknown>).set(row._id, row);
    }
    this.state = next;
  }
}
