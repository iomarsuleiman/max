"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useOp, useWatchOp } from "@/lib/client/data";
import { toOpError } from "@/lib/client/errors";
import type { DatabaseView, PageRow, PropertyDef } from "@/lib/domain/types";
import type { RecordView } from "@/lib/client/types";
import { notifyError, useWorkspace } from "@/components/workspace/context";

export function orderedProperties(properties: PropertyDef[], view: DatabaseView | undefined, includeHidden = false): PropertyDef[] {
  const order = view?.propertyOrder ?? [];
  const sorted = [...properties].sort((a, b) => {
    if (a.type === "title") return -1;
    if (b.type === "title") return 1;
    const ia = order.indexOf(a.id), ib = order.indexOf(b.id);
    return (ia < 0 ? 1e6 : ia) - (ib < 0 ? 1e6 : ib);
  });
  return includeHidden ? sorted : sorted.filter((p) => p.type === "title" || !view?.hiddenPropertyIds.includes(p.id));
}

type DatabasePage = {
  records: RecordView[];
  total: number;
  unfilteredTotal: number;
  nextCursor: number | null;
  calculations?: Record<string, string | number | null>;
};

export const DATABASE_PAGE_SIZE = 100;

export function databaseQueryKey(databaseId: string, view: DatabaseView | undefined, search: string) {
  return JSON.stringify([databaseId, view?.id, search, view?.filters, view?.sorts]);
}

export function combineDatabasePages(first: DatabasePage, pages: ReadonlyMap<number, DatabasePage>): DatabasePage {
  if (first.nextCursor === null || !pages.has(first.nextCursor)) return first;
  const records = new Map(first.records.map((row) => [row._id, row]));
  let cursor = first.nextCursor;
  for (let visited = 0; visited < pages.size; visited++) {
    const page = pages.get(cursor);
    if (!page) break;
    for (const row of page.records) {
      if (!records.has(row._id)) records.set(row._id, row);
    }
    if (page.nextCursor === null) return { ...first, records: [...records.values()], nextCursor: null };
    cursor = page.nextCursor;
  }
  return { ...first, records: [...records.values()], nextCursor: cursor };
}

interface Pagination {
  query: object;
  pages: Map<number, DatabasePage>;
  pending: number | null;
  error: { cursor: number; message: string } | null;
}

/** Data and actions for one database view. */
export function useDatabase(database: PageRow, viewId: string | undefined, search: string) {
  const ws = useWorkspace();
  const watch = useWatchOp();
  const views = database.views ?? [];
  const view = views.find((v) => v.id === viewId) ?? views[0];
  const properties = useMemo(() => database.properties ?? [], [database.properties]);
  const args = {
    databaseId: database._id,
    viewId: view?.id,
    search: search || undefined,
    limit: DATABASE_PAGE_SIZE,
  };
  const first = useOp<DatabasePage>("databases.query", args);
  const key = databaseQueryKey(database._id, view, search);
  const query = useMemo(() => ({ key }), [key, watch]);
  const [pagination, setPagination] = useState<Pagination>(() => ({ query, pages: new Map(), pending: null, error: null }));
  const active = pagination.query === query ? pagination : { query, pages: new Map<number, DatabasePage>(), pending: null, error: null };
  if (active !== pagination) setPagination(active);
  const subscriptions = useMemo(() => new Map<number, () => void>(), [query]);
  const request = useRef<{ query: object } | null>(null);
  useEffect(() => () => {
    for (const unsubscribe of subscriptions.values()) unsubscribe();
    subscriptions.clear();
    if (request.current?.query === query) request.current = null;
  }, [query, subscriptions]);
  const data = useMemo(() => first.data && combineDatabasePages(first.data, active.pages), [first.data, active.pages]);

  const loadMore = () => {
    const cursor = data?.nextCursor;
    if (cursor == null || active.pending !== null || request.current?.query === query) return;
    const token = { query };
    request.current = token;
    setPagination((current) => current.query === query ? { ...current, pending: cursor, error: null } : current);
    const fail = (message: string) => {
      if (request.current === token) request.current = null;
      setPagination((current) => current.query === query && current.pending === cursor
        ? { ...current, pending: null, error: { cursor, message } }
        : current);
    };
    try {
      subscriptions.get(cursor)?.();
      subscriptions.set(cursor, watch<DatabasePage>("databases.query", { ...args, cursor }, ({ data: page, error }) => {
        if (error) {
          fail(error.message);
          return;
        }
        if (!page) return;
        if (request.current === token) request.current = null;
        setPagination((current) => {
          if (current.query !== query) return current;
          const pages = new Map(current.pages).set(cursor, page);
          return {
            ...current,
            pages,
            pending: current.pending === cursor ? null : current.pending,
            error: current.error?.cursor === cursor ? null : current.error,
          };
        });
      }));
    } catch (err) {
      fail(toOpError(err).message);
    }
  };

  const updateView = useCallback(
    async (patch: Partial<DatabaseView>) => {
      if (!view) return;
      try {
        await ws.call("views.update", { databaseId: database._id, viewId: view.id, patch });
      } catch (err) {
        notifyError(err, "Couldn't update the view.");
      }
    },
    [database._id, view, ws],
  );

  const createRecord = useCallback(
    async (values: Record<string, unknown> = {}, opts: { index?: number; open?: boolean; templateId?: string } = {}) => {
      try {
        if (opts.templateId) {
          const { id } = await ws.call<{ id: string }>("templates.apply", { templateId: opts.templateId });
          if (Object.keys(values).length) await ws.call("records.update", { id, values });
          return id;
        }
        const { record } = await ws.call<{ record: RecordView }>("records.create", { databaseId: database._id, values, index: opts.index });
        return record._id;
      } catch (err) {
        notifyError(err, "Couldn't add the row.");
        return null;
      }
    },
    [database._id, ws],
  );

  const updateRecord = useCallback(
    async (id: string, values: Record<string, unknown>) => {
      try {
        await ws.call("records.update", { id, values });
      } catch (err) {
        notifyError(err, "Couldn't save that value.");
      }
    },
    [ws],
  );

  const deleteRecords = useCallback(
    async (ids: string[]) => {
      try {
        await ws.call("records.delete", { ids });
        toast(`Moved ${ids.length} row${ids.length === 1 ? "" : "s"} to trash`, {
          action: { label: "Undo", onClick: () => Promise.all(ids.map((id) => ws.call("pages.restore", { id }))).then(() => toast.success("Restored")) },
        });
      } catch (err) {
        notifyError(err, "Couldn't delete the rows.");
      }
    },
    [ws],
  );

  const loadMoreError = active.error && active.error.cursor === data?.nextCursor ? active.error.message : null;
  return { view, views, properties, query: { ...first, data }, loadMore, loadingMore: active.pending !== null, loadMoreError, updateView, createRecord, updateRecord, deleteRecords };
}
