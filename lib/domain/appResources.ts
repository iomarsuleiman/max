/**
 * A connected app limited to some pages: it sees and changes only those pages and what's inside
 * them (sub-pages, database rows, comments, files). Built on the same database wrapper that hides
 * an organization's private pages, so every operation is covered without its own checks.
 */
import { MaxError } from "./errors";
import type { Db, NewRow } from "./db";
import type { PageRow, TableName } from "./types";
import { restrictedDb, type Level, type Visibility } from "./orgPageAccess";

export function resourceDb(inner: Db, resources: readonly string[]): Db {
  const roots = new Set(resources);
  const memo = new Map<string, Promise<Level>>();
  const walk = async (pageId: string, depth: number): Promise<Level> => {
    if (roots.has(pageId)) return "full";
    if (depth > 60) return "none";
    const page = (await inner.get("pages", pageId)) as PageRow | null;
    const up = page?.databaseId ?? page?.parentId;
    return up ? level(up, depth + 1) : "none";
  };
  const level = (pageId: string, depth = 0) => {
    if (!memo.has(pageId)) memo.set(pageId, walk(pageId, depth));
    return memo.get(pageId)!;
  };
  const v: Visibility = { level: (id) => level(id), hidden: async (id) => (await level(id)) === "none" };
  const db = restrictedDb(inner, v);
  return {
    ...db,
    async insert<T extends TableName>(table: T, row: NewRow<T>) {
      const r = row as Record<string, unknown>;
      if (table === "pages" && !r.parentId && !r.databaseId) throw new MaxError("FORBIDDEN", "This app can only add pages inside the pages it was given.");
      return db.insert(table, row);
    },
  };
}
