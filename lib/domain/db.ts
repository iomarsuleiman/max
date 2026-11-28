import type { TableName, Tables } from "./types";

export type NewRow<T extends TableName> = Omit<Tables[T], "_id">;

/**
 * The minimal persistence contract used by every operation. Implemented by the
 * Convex adapter (production) and the file/memory adapter (local development, tests).
 * Ownership is enforced by the operations, never by callers.
 */
export interface Db {
  get<T extends TableName>(table: T, id: string): Promise<Tables[T] | null>;
  /** Rows owned by `ownerId`, optionally narrowed by one indexed equality. */
  list<T extends TableName>(
    table: T,
    ownerId: string,
    where?: { field: IndexedField<T>; value: string | null },
  ): Promise<Tables[T][]>;
  insert<T extends TableName>(table: T, row: NewRow<T>): Promise<string>;
  patch<T extends TableName>(table: T, id: string, patch: Partial<NewRow<T>>): Promise<void>;
  delete(table: TableName, id: string): Promise<void>;
  /** Unscoped lookup used only for credential resolution (token hash). */
  findTokenByHash(hash: string): Promise<Tables["tokens"] | null>;
  /**
   * Cross-account lookup for sharing only: shares by grantee or page, links by token or page,
   * presence by page. Callers must check access before returning anything to a user.
   */
  findBy<T extends CrossTable>(table: T, field: CrossField<T>, value: string): Promise<Tables[T][]>;
  /** A live room's updates after `afterSeq`, oldest first (lib/domain/collab.ts). */
  updatesAfter(roomId: string, afterSeq: number, limit: number): Promise<Tables["collabUpdates"][]>;
  /** Your place in line among everyone who joined Max (1 = first), or null before you've joined. */
  memberNumber(ownerId: string): Promise<number | null>;
  /** The account with this member number, or null. */
  memberByNumber(n: number): Promise<string | null>;
  /** How many accounts joined Max through this account's invite link. A count only: never who. */
  invitedCount(account: string): Promise<number>;
  /** Admins only (lib/domain/admin.ts): every row of a table across all accounts, newest first. */
  listAll<T extends ListAllTable>(table: T, limit: number): Promise<Tables[T][]>;
  /**
   * Optional indexed text search over an owner's documents returning lean `{ pageId, text }`
   * projections without loading full BlockNote JSON `content` blobs.
   */
  searchDocuments?(ownerId: string, query: string, limit: number): Promise<{ pageId: string; text: string }[]>;
}

export type ListAllTable = "settings" | "moderation" | "sites" | "orgs" | "orgEvents" | "audit" | "schedules";
export type CrossTable = "forms" | "formAttempts" | "formUploads" | "assetUploads" | "assets" | "emails" | "connections" | "syncs" | "connectionPosts" | "integrations" | "installations" | "webhookDeliveries" | "shares" | "pageInvitations" | "shareLinks" | "presence" | "collabRooms" | "collabUpdates" | "collabAwareness" | "sites" | "usernames" | "orgs" | "orgMembers" | "orgInvites";
export type CrossField<T extends CrossTable> = T extends "forms"
  ? "publicToken" | "noticeState" | "linkKey"
  : T extends "formAttempts"
  ? "status"
  : T extends "formUploads"
  ? "storageId" | "status"
  : T extends "assets"
  ? "storageId"
  : T extends "assetUploads"
  ? "token" | "storageId"
  : T extends "connections"
  ? "stateHash"
  : T extends "syncs" | "connectionPosts" | "emails"
  ? "status"
  : T extends "integrations"
  ? "status"
  : T extends "installations"
    ? "tokenHash" | "codeHash" | "integrationId" | "refreshHash"
    : T extends "webhookDeliveries"
      ? "status" | "integrationId"
      : T extends "orgs"
  ? "slug" | "joinDomain"
  : T extends "orgMembers"
    ? "accountId"
    : T extends "orgInvites"
      ? "email"
      : T extends "shares" | "pageInvitations"
  ? "granteeId" | "pageId"
  : T extends "shareLinks"
    ? "token" | "pageId"
    : T extends "collabUpdates"
      ? "roomId"
      : T extends "sites"
        ? "slug" | "pageId"
        : T extends "usernames"
          ? "username"
          : "pageId";

export type IndexedField<T extends TableName> = T extends "forms" | "formVersions" | "formRate"
  ? "pageId"
  : T extends "formResponses"
    ? "pageId" | "submissionKey" | "respondentKey" | "resultKey"
  : T extends "formAttempts"
    ? "pageId" | "participantKey"
  : T extends "formUploads"
    ? "pageId" | "holder"
  : T extends "externalLinks" | "syncConflicts" | "syncRuns"
  ? "syncId"
  : T extends "mcpSkills"
    ? "slug"
    : T extends "mcpTasks"
      ? "status" | "idempotencyKey"
      : T extends "mcpConfirmations"
        ? "tokenHash"
        : T extends "orgMembers"
  ? "accountId"
  : T extends "orgPageAccess" | "approvals"
    ? "pageId"
  : T extends "pages"
  ? "parentId" | "databaseId"
  : T extends "pageReferences"
    ? "sourcePageId" | "targetPageId"
  : T extends "documents"
    ? "pageId"
    : T extends "assets"
      ? "pageId"
      : T extends "idempotency"
        ? "key"
        : T extends "versions"
          ? "pageId"
          : T extends "comments"
            ? "pageId"
            : T extends "shares" | "pageInvitations" | "shareLinks" | "presence" | "collabRooms" | "collabAwareness" | "sites" | "pageViews"
              ? "pageId"
              : never;

export interface Storage {
  /** URL the browser can POST a file body to. */
  createUploadUrl(file: { ownerId: string; accountId: string }): Promise<string>;
  claimUpload?(file: { ownerId: string; accountId: string; storageId: string; type: string; size: number }): Promise<boolean>;
  /**
   * Optional direct upload (Cloudflare R2): a signed URL to PUT the file to, with the headers to
   * send, and the storage id it will have. When absent, uploads use createUploadUrl.
   */
  createUpload?(file: { type: string; size: number; ownerId: string; accountId: string }): Promise<{ url: string; method: "PUT"; headers: Record<string, string>; storageId: string } | null>;
  getUrl(storageId: string): Promise<string | null>;
  remove(storageId: string): Promise<void>;
}
