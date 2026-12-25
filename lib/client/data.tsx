"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useConvex, useQueries } from "convex/react";
import { anyApi } from "convex/server";
import { activeWorkspace, onWorkspaceChange, wsArgs } from "./workspace";
import { CLOUD } from "@/lib/config";
import { OpError, toOpError } from "./errors";

export interface QueryState<T> {
  data: T | undefined;
  error: OpError | null;
  isLoading: boolean;
}

type Args = Record<string, unknown>;

/**
 * Inside a page someone shared with you, every operation goes through the sharing endpoint,
 * scoped to that page (the server checks your level on each call). Outside, nothing changes.
 */
export interface ShareScopeValue {
  pageId: string;
  linkToken: string | null;
  /** A page published to the web, read by a visitor without an account. */
  anonymous?: boolean;
  /** A page on a published website (the site's address); read without an account. */
  site?: string;
}
const ShareScopeContext = createContext<ShareScopeValue | null>(null);
export function ShareScope({ value, children }: { value: ShareScopeValue | null; children: ReactNode }) {
  return <ShareScopeContext.Provider value={value}>{children}</ShareScopeContext.Provider>;
}
export const useShareScope = () => useContext(ShareScopeContext);

const RequestScopeContext = createContext<{ accountId: string; workspaceId: string | null } | null>(null);
export const RequestScope = RequestScopeContext.Provider;
export const useRequestScope = () => useContext(RequestScopeContext);

const keyOf = (op: string, args: Args, scope?: ShareScopeValue | null) => `${scope ? (scope.site ? `site:${scope.site}:` : `shared:${scope.anonymous ? "web:" : ""}${scope.pageId}:${scope.linkToken ?? ""}:`) : ""}${op}:${JSON.stringify(args)}`;

/* ── Local mode: a small subscription cache over /api/local/ops ───────────── */

interface Entry {
  op: string;
  args: Args;
  scope: ShareScopeValue | null;
  workspaceId?: string | null;
  /** Overrides the default fetch (sharing endpoints that aren't page operations). */
  fetcher?: () => Promise<unknown>;
  data: unknown;
  error: OpError | null;
  loading: boolean;
  inflight: Promise<void> | null;
  dirty: boolean;
  invalidated: boolean;
  subs: Set<() => void>;
  snapshot: QueryState<unknown>;
}
const cache = new Map<string, Entry>();
// Another workspace: nothing cached from the previous one may show.
if (typeof window !== "undefined") onWorkspaceChange(() => cache.clear());

/** Names this tab, so the live stream doesn't make it refetch what its own edits already refreshed. */
const TAB = typeof window === "undefined" ? "" : Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

async function post(op: string, args: Args, kind: "query" | "mutation", scope?: ShareScopeValue | null, workspaceId?: string | null) {
  const headers = { "Content-Type": "application/json", ...(kind === "mutation" && TAB ? { "X-Max-Tab": TAB } : {}) };
  const res = scope?.site
    ? await fetch("/api/local/sites", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fn: "read", slug: scope.site, op, args }) })
    : scope?.anonymous
    ? await fetch("/api/local/sharing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fn: "public", token: scope.linkToken, scopePageId: scope.pageId, op, args }) })
    : scope
    ? await fetch("/api/local/sharing", { method: "POST", headers, body: JSON.stringify({ fn: kind, scopePageId: scope.pageId, linkToken: scope.linkToken, op, args }) })
    : await fetch("/api/local/ops", { method: "POST", headers, body: JSON.stringify({ op, args, kind, ...wsArgs(workspaceId) }) });
  let body: { result?: unknown; error?: { code: string; message: string } };
  try {
    body = await res.json();
  } catch {
    throw new OpError({ code: "INTERNAL", message: "Max's server returned an unexpected response. Try again." });
  }
  if (!res.ok || body.error) throw new OpError(body.error as never);
  return body.result;
}

function publish(e: Entry) {
  e.snapshot = { data: e.data, error: e.error, isLoading: e.loading && e.data === undefined };
  e.subs.forEach((fn) => fn());
}

function load(e: Entry): Promise<void> {
  if (e.inflight) {
    e.dirty = true;
    return e.inflight.then(() => e.inflight ?? undefined);
  }
  e.loading = true;
  e.dirty = false;
  e.inflight = (e.fetcher ? e.fetcher() : post(e.op, e.args, "query", e.scope, e.workspaceId))
    .then((data) => {
      if (e.dirty) return;
      e.data = data;
      e.error = null;
    })
    .catch((err) => {
      if (e.dirty) return;
      e.data = undefined;
      e.error = toOpError(err);
    })
    .finally(() => {
      e.loading = false;
      e.inflight = null;
      if (e.dirty) {
        if (e.subs.size) return load(e);
        clearEntry(e);
        return;
      }
      e.invalidated = false;
      publish(e);
      if (!e.subs.size) trimInactiveQueries();
    });
  return e.inflight;
}

export interface InvalidateHint {
  op?: string;
  targetId?: string | null;
}

function entryTargetId(e: Pick<Entry, "args">): string | null {
  const raw = e.args.id ?? e.args.pageId ?? e.args.databaseId ?? null;
  return typeof raw === "string" ? raw : null;
}

export function shouldInvalidateEntry(e: Pick<Entry, "op" | "args">, hint?: InvalidateHint): boolean {
  if (!hint?.op) return true;
  const op = hint.op;
  const target = hint.targetId ?? null;
  const eTarget = entryTargetId(e);
  const matchesPage = !target || !eTarget || eTarget === target;
  if (op === "ping") return e.op === "sharing:here" || e.op === "presence.here";
  if (op.startsWith("documents.")) {
    if (e.op.startsWith("documents.")) return !target || !eTarget || eTarget === target;
    if (e.op === "pages.get") return !target || !eTarget || eTarget === target;
    return e.op === "pages.backlinks" || e.op === "graph.get" || e.op === "search.query";
  }
  if (op.startsWith("comments.")) {
    // Only creation takes a page ID. Other comment operations take a comment ID.
    return e.op.startsWith("comments.") && (op !== "comments.create" || matchesPage);
  }
  if (op.startsWith("settings.")) {
    return e.op.startsWith("settings.") || e.op === "workspaces.list";
  }
  if (op.startsWith("reviews.")) {
    return e.op.startsWith("reviews.") || e.op === "pages.get";
  }
  if (op.startsWith("shares.")) {
    return e.op.startsWith("shares.") || e.op.startsWith("sharing:") || e.op === "pages.get";
  }
  // Opening a page only moves it in Recents, counts a view and remembers where you were.
  if (op === "pages.touch" || op === "pages.forgetRecent") {
    return e.op === "pages.recents" || (op === "pages.touch" && (e.op === "settings.get" || (e.op === "pages.insights" && matchesPage)));
  }
  // Official announcements only ever land in the inbox and What's new.
  if (op === "communications") return e.op.startsWith("inbox.") || e.op === "settings.get";
  if (op === "pages.setFavorite" || op === "pages.moveFavorite") {
    return e.op === "pages.favorites" || e.op === "pages.tree" || e.op === "pages.recents" || (e.op === "pages.get" && matchesPage);
  }
  if (op === "pages.update" && warmPageQueries.has(e.op) && e.op !== "pages.get") return matchesPage;
  return true;
}

let invalidatePromise: Promise<void> | null = null;
let invalidateDirty = false;
let pendingFullInvalidate = false;
let pendingHints: InvalidateHint[] = [];

const warmPageQueries = new Set(["pages.get", "documents.get", "comments.list"]);
const maxInactiveQueries = 180;

function trimInactiveQueries() {
  let inactive = [...cache.values()].filter((e) => !e.subs.size && !e.inflight).length;
  for (const [key, e] of cache) {
    if (inactive <= maxInactiveQueries) break;
    if (e.subs.size || e.inflight) continue;
    clearEntry(e);
    cache.delete(key);
    inactive--;
  }
}

function clearEntry(e: Entry) {
  e.data = undefined;
  e.error = null;
  e.snapshot = { data: undefined, error: null, isLoading: true };
}

function unsubscribeEntry(e: Entry, fn: () => void) {
  e.subs.delete(fn);
  if (e.subs.size) return;
  // An active query can keep its current snapshot during a refresh. Once it
  // unmounts, a subsequent visit must wait for the mutation's fresh result.
  if (e.invalidated) clearEntry(e);
  trimInactiveQueries();
}

/** Refetches watched queries affected by a local change. Resolves once fresh data is in. */
export function invalidateLocal(hint?: InvalidateHint): Promise<void> {
  for (const [key, e] of cache) {
    if (!shouldInvalidateEntry(e, hint)) continue;
    e.invalidated = true;
    if (e.inflight) e.dirty = true;
    if (!e.subs.size) {
      clearEntry(e);
      // Hook instances can retain the entry across a hidden route's unsubscribe.
      if (!warmPageQueries.has(e.op) && !e.fetcher) cache.delete(key);
    }
  }
  if (!hint?.op) pendingFullInvalidate = true;
  else pendingHints.push(hint);
  if (invalidatePromise) {
    invalidateDirty = true;
    return invalidatePromise;
  }
  const run = async (): Promise<void> => {
    do {
      invalidateDirty = false;
      await new Promise<void>((r) => setTimeout(r, 15));
      const full = pendingFullInvalidate;
      const hints = pendingHints;
      pendingFullInvalidate = false;
      pendingHints = [];
      const loads: Promise<void>[] = [];
      for (const e of cache.values()) {
        if (e.subs.size && (full || hints.some((h) => shouldInvalidateEntry(e, h)))) loads.push(load(e));
      }
      await Promise.all(loads);
    } while (invalidateDirty);
  };
  invalidatePromise = run().finally(() => {
    invalidatePromise = null;
  });
  return invalidatePromise;
}

function entry(op: string, args: Args, scope: ShareScopeValue | null = null, workspaceId = activeWorkspace(), fetcher?: Entry["fetcher"]): Entry {
  const key = `${workspaceId ?? ""}:${keyOf(op, args, scope)}`;
  let e = cache.get(key);
  if (!e) {
    e = { op, args, scope, workspaceId, fetcher, data: undefined, error: null, loading: false, inflight: null, dirty: false, invalidated: false, subs: new Set(), snapshot: { data: undefined, error: null, isLoading: true } };
  }
  // Keep the most recently visited queries at the end of the retention order.
  cache.delete(key);
  cache.set(key, e);
  return e;
}

const SKIPPED: QueryState<never> = { data: undefined, error: null, isLoading: false };

function useOpLocal<T>(op: string, args: Args | "skip"): QueryState<T> {
  const scope = useShareScope();
  const workspaceId = useRequestScope()?.workspaceId;
  const key = args === "skip" ? null : keyOf(op, args, scope);
  const e = useMemo(() => (args === "skip" ? null : entry(op, args, scope, workspaceId)), [key, workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps
  const subscribe = useCallback(
    (fn: () => void) => {
      if (!e) return () => {};
      e.subs.add(fn);
      if (!e.inflight && (e.data === undefined || warmPageQueries.has(e.op))) void load(e);
      return () => unsubscribeEntry(e, fn);
    },
    [e],
  );
  return useSyncExternalStore(subscribe, () => (e ? e.snapshot : SKIPPED), () => (e ? e.snapshot : SKIPPED)) as QueryState<T>;
}

let cloudClient: ReturnType<typeof useConvex> | null = null;

/** Warms a query (e.g. on hover) so navigation shows content immediately. */
export function prefetchOp(op: string, args: Args, workspaceId?: string | null) {
  if (CLOUD) {
    try {
      const ws = workspaceId === undefined ? wsArgs() : wsArgs(workspaceId);
      cloudClient?.prewarmQuery({ query: anyApi.ops.query, args: { op, args, ...ws }, extendSubscriptionFor: 10_000 });
    } catch {
      // Best-effort prewarm; ignore if client isn't ready.
    }
    return;
  }
  if (workspaceId !== undefined && workspaceId !== activeWorkspace()) return;
  const e = entry(op, args);
  if (e.data === undefined && !e.inflight) void load(e);
}

function useCallLocal() {
  const scope = useShareScope();
  const workspaceId = useRequestScope()?.workspaceId;
  return useCallback(
    async <T,>(op: string, args: Args = {}): Promise<T> => {
      const rawTarget = args.id ?? args.pageId ?? args.databaseId ?? null;
      const hint = { op, targetId: typeof rawTarget === "string" ? rawTarget : null };
      try {
        const result = (await post(op, args, "mutation", scope, workspaceId)) as T;
        await invalidateLocal(hint);
        return result;
      } catch (err) {
        const error = toOpError(err);
        // No clear answer: the write may have been saved, and this tab skips its own live events.
        if (error.code === "INTERNAL") void invalidateLocal(hint);
        throw error;
      }
    },
    [scope, workspaceId],
  );
}

/** Reads a query once without subscribing (used for exports and lookups). */
function useReadLocal() {
  const scope = useShareScope();
  const workspaceId = useRequestScope()?.workspaceId;
  return useCallback(
    async <T,>(op: string, args: Args = {}): Promise<T> => {
      try {
        return (await post(op, args, "query", scope, workspaceId)) as T;
      } catch (err) {
        throw toOpError(err);
      }
    },
    [scope, workspaceId],
  );
}

/* ── Cloud mode: Convex reactive queries ─────────────────────────────────── */

function useOpCloud<T>(op: string, args: Args | "skip"): QueryState<T> {
  const convex = useConvex();
  useEffect(() => {
    cloudClient = convex;
  }, [convex]);
  const scope = useShareScope();
  const workspaceId = useRequestScope()?.workspaceId;
  const argKey = args === "skip" ? "skip" : JSON.stringify(args);
  const scopeKey = scope ? (scope.site ? `site:${scope.site}:` : `${scope.anonymous ? "web" : "in"}:${scope.pageId}:${scope.linkToken ?? ""}`) : "";
  const queries = useMemo(() => {
    if (argKey === "skip") return {};
    const parsed = JSON.parse(argKey);
    if (!scopeKey) return { q: { query: anyApi.ops.query, args: { op, args: parsed, ...wsArgs(workspaceId) } } };
    const [mode, scopePageId, linkToken] = scopeKey.split(":");
    if (mode === "site") return { q: { query: anyApi.sites.read, args: { slug: scopePageId, op, args: parsed } } };
    if (mode === "web") return { q: { query: anyApi.sharing.publicQuery, args: { token: linkToken, scopePageId, op, args: parsed } } };
    return { q: { query: anyApi.sharing.query, args: { scopePageId, op, args: parsed, linkToken: linkToken || null } } };
  }, [op, argKey, scopeKey, workspaceId]);
  const result = useQueries(queries as never) as { q?: unknown };
  const raw = argKey === "skip" ? undefined : result.q;
  return useMemo(() => {
    if (argKey === "skip") return SKIPPED;
    if (raw instanceof Error) return { data: undefined, error: toOpError(raw), isLoading: false };
    if (raw === undefined) return { data: undefined, error: null, isLoading: true };
    return { data: raw as T, error: null, isLoading: false };
  }, [argKey, raw]);
}

function useCallCloud() {
  const convex = useConvex();
  const scope = useShareScope();
  const workspaceId = useRequestScope()?.workspaceId;
  return useCallback(
    async <T,>(op: string, args: Args = {}): Promise<T> => {
      try {
        if (scope) return (await convex.mutation(anyApi.sharing.mutation, { scopePageId: scope.pageId, linkToken: scope.linkToken, op, args })) as T;
        return (await convex.mutation(anyApi.ops.mutation, { op, args, ...wsArgs(workspaceId) })) as T;
      } catch (err) {
        throw toOpError(err);
      }
    },
    [convex, scope, workspaceId],
  );
}

function useReadCloud() {
  const convex = useConvex();
  const scope = useShareScope();
  const workspaceId = useRequestScope()?.workspaceId;
  return useCallback(
    async <T,>(op: string, args: Args = {}): Promise<T> => {
      try {
        if (scope?.site) return (await convex.query(anyApi.sites.read, { slug: scope.site, op, args })) as T;
        if (scope?.anonymous) return (await convex.query(anyApi.sharing.publicQuery, { token: scope.linkToken, scopePageId: scope.pageId, op, args })) as T;
        if (scope) return (await convex.query(anyApi.sharing.query, { scopePageId: scope.pageId, linkToken: scope.linkToken, op, args })) as T;
        return (await convex.query(anyApi.ops.query, { op, args, ...wsArgs(workspaceId) })) as T;
      } catch (err) {
        throw toOpError(err);
      }
    },
    [convex, scope, workspaceId],
  );
}

/** Starts a reactive query on demand and returns its unsubscribe function. */
function useWatchOpLocal() {
  const scope = useShareScope();
  const workspaceId = useRequestScope()?.workspaceId;
  return useCallback(<T,>(op: string, args: Args, onResult: (result: QueryState<T>) => void) => {
    const e = entry(op, args, scope, workspaceId);
    const publishResult = () => onResult(e.snapshot as QueryState<T>);
    e.subs.add(publishResult);
    if (e.data !== undefined) publishResult();
    if ((e.data === undefined || e.error) && !e.inflight) void load(e);
    return () => unsubscribeEntry(e, publishResult);
  }, [scope, workspaceId]);
}

function useWatchOpCloud() {
  const convex = useConvex();
  const scope = useShareScope();
  const workspaceId = useRequestScope()?.workspaceId;
  return useCallback(<T,>(op: string, args: Args, onResult: (result: QueryState<T>) => void) => {
    const watch = scope?.site
      ? convex.watchQuery(anyApi.sites.read, { slug: scope.site, op, args })
      : scope?.anonymous
        ? convex.watchQuery(anyApi.sharing.publicQuery, { scopePageId: scope.pageId, token: scope.linkToken, op, args })
        : scope
          ? convex.watchQuery(anyApi.sharing.query, { scopePageId: scope.pageId, linkToken: scope.linkToken, op, args })
          : convex.watchQuery(anyApi.ops.query, { ...wsArgs(workspaceId), op, args });
    const publishResult = () => {
      let data: T | undefined;
      try {
        data = watch.localQueryResult() as T | undefined;
      } catch (err) {
        onResult({ data: undefined, error: toOpError(err), isLoading: false });
        return;
      }
      if (data !== undefined) onResult({ data, error: null, isLoading: false });
    };
    const unsubscribe = watch.onUpdate(publishResult);
    publishResult();
    return unsubscribe;
  }, [convex, scope, workspaceId]);
}

export const useWatchOp = CLOUD ? useWatchOpCloud : useWatchOpLocal;

/* ── Sharing endpoints that aren't page operations (access, shared-with-me, presence) ── */

type SharingFn = "access" | "withMe" | "here";

async function postSharing(body: Record<string, unknown>) {
  const res = await fetch("/api/local/sharing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as { result?: unknown; error?: { code: string; message: string } };
  if (!res.ok || json.error) throw new OpError((json.error ?? { code: "INTERNAL", message: "Max's server returned an unexpected response." }) as never);
  return json.result;
}

function useSharingLocal<T>(fn: SharingFn, args: Args | "skip"): QueryState<T> {
  const workspaceId = useRequestScope()?.workspaceId;
  const op = `sharing:${fn}`;
  const key = args === "skip" ? null : keyOf(op, args);
  const e = useMemo(() => {
    if (args === "skip") return null;
    return entry(op, args, null, workspaceId, () => postSharing({ fn, ...args }));
  }, [key, workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps
  const subscribe = useCallback(
    (cb: () => void) => {
      if (!e) return () => {};
      e.subs.add(cb);
      if (e.data === undefined && !e.inflight) void load(e);
      return () => unsubscribeEntry(e, cb);
    },
    [e],
  );
  return useSyncExternalStore(subscribe, () => (e ? e.snapshot : SKIPPED), () => (e ? e.snapshot : SKIPPED)) as QueryState<T>;
}

function useSharingCloud<T>(fn: SharingFn, args: Args | "skip"): QueryState<T> {
  const argKey = args === "skip" ? "skip" : JSON.stringify(args);
  const queries = useMemo(() => (argKey === "skip" ? {} : { q: { query: anyApi.sharing[fn === "withMe" ? "withMe" : fn], args: JSON.parse(argKey) } }), [fn, argKey]);
  const result = useQueries(queries as never) as { q?: unknown };
  if (args === "skip") return SKIPPED;
  const raw = result.q;
  if (raw instanceof Error) return { data: undefined, error: toOpError(raw), isLoading: false };
  if (raw === undefined) return { data: undefined, error: null, isLoading: true };
  return { data: raw as T, error: null, isLoading: false };
}

/** Reads a sharing endpoint: "access" (your level on a page), "withMe" (pages shared with you), "here" (who's on a page). */
export const useSharing: <T = unknown>(fn: SharingFn, args: Args | "skip") => QueryState<T> = CLOUD ? useSharingCloud : useSharingLocal;

function usePresencePingCloud() {
  const convex = useConvex();
  return useCallback(
    async (pageId: string, linkToken: string | null) => {
      try {
        await convex.mutation(anyApi.sharing.ping, { pageId, linkToken });
      } catch {
        // Presence is best effort.
      }
    },
    [convex],
  );
}

function usePresencePingLocal() {
  return useCallback(async (pageId: string, linkToken: string | null) => {
    try {
      await postSharing({ fn: "ping", pageId, linkToken });
    } catch {
      // Presence is best effort.
    }
  }, []);
}

function useDuplicateSharedCloud() {
  const convex = useConvex();
  return useCallback(
    async (pageId: string, linkToken: string | null, site?: string) => {
      try {
        return (await convex.mutation(anyApi.sharing.duplicate, { pageId, linkToken, ...(site ? { site } : {}), ...wsArgs() })) as { id: string; title: string; copied: number };
      } catch (err) {
        throw toOpError(err);
      }
    },
    [convex],
  );
}

function useDuplicateSharedLocal() {
  return useCallback(async (pageId: string, linkToken: string | null, site?: string) => {
    const result = (await postSharing({ fn: "duplicate", pageId, linkToken, ...(site ? { site } : {}), ...wsArgs() })) as { id: string; title: string; copied: number };
    await invalidateLocal();
    return result;
  }, []);
}

function useJoinSharedCloud() {
  const convex = useConvex();
  return useCallback(
    async (pageId: string, linkToken: string | null) => {
      try {
        return (await convex.mutation(anyApi.sharing.join, { pageId, linkToken })) as { pageId: string; title: string; teamspace: boolean; joined: boolean };
      } catch (err) {
        throw toOpError(err);
      }
    },
    [convex],
  );
}

function useJoinSharedLocal() {
  return useCallback(async (pageId: string, linkToken: string | null) => {
    const result = (await postSharing({ fn: "join", pageId, linkToken })) as { pageId: string; title: string; teamspace: boolean; joined: boolean };
    await invalidateLocal();
    return result;
  }, []);
}

/** Accepts a link as an invitation: the page or teamspace joins your sidebar. */
export const useJoinShared: () => (pageId: string, linkToken: string | null) => Promise<{ pageId: string; title: string; teamspace: boolean; joined: boolean }> = CLOUD ? useJoinSharedCloud : useJoinSharedLocal;

function useLeaveSharedCloud() {
  const convex = useConvex();
  return useCallback(
    async (pageId: string) => {
      try {
        await convex.mutation(anyApi.sharing.leave, { pageId });
      } catch (err) {
        throw toOpError(err);
      }
    },
    [convex],
  );
}

function useLeaveSharedLocal() {
  return useCallback(async (pageId: string) => {
    await postSharing({ fn: "leave", pageId });
    await invalidateLocal();
  }, []);
}

/** Leaves a page or teamspace someone shared with you. */
export const useLeaveShared: () => (pageId: string) => Promise<void> = CLOUD ? useLeaveSharedCloud : useLeaveSharedLocal;

/** Copies a page shared with you (or published) into your own workspace. */
export const useDuplicateShared: () => (pageId: string, linkToken: string | null, site?: string) => Promise<{ id: string; title: string; copied: number }> = CLOUD ? useDuplicateSharedCloud : useDuplicateSharedLocal;

/** Tells everyone else on the page you're here (heartbeat). */
export const usePresencePing: () => (pageId: string, linkToken: string | null) => Promise<void> = CLOUD ? usePresencePingCloud : usePresencePingLocal;

/* ── Public hooks (mode is fixed per build, so hook order is stable) ───────── */

export const useOp: <T = unknown>(op: string, args: Args | "skip") => QueryState<T> = CLOUD ? useOpCloud : useOpLocal;
export const useCall: () => <T = unknown>(op: string, args?: Args) => Promise<T> = CLOUD ? useCallCloud : useCallLocal;
export const useRead: () => <T = unknown>(op: string, args?: Args) => Promise<T> = CLOUD ? useReadCloud : useReadLocal;

/** Local mode: refresh when another tab or a connected assistant changes something. */
export function useLocalLiveUpdates() {
  useEffect(() => {
    if (CLOUD) return;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout>;
    const connect = () => {
      source = new EventSource("/api/local/events");
      source.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as { op?: string; targetId?: string | null; tab?: string };
          if (msg.op !== "hello" && (!msg.tab || msg.tab !== TAB)) void invalidateLocal(msg.op ? { op: msg.op, targetId: msg.targetId ?? null } : undefined);
        } catch {}
      };
      source.onerror = () => {
        source?.close();
        retry = setTimeout(connect, 3000);
      };
    };
    connect();
    const onFocus = () => void invalidateLocal();
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onFocus);
    return () => {
      source?.close();
      clearTimeout(retry);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onFocus);
    };
  }, []);
}

/* ── Live co-editing transport (lib/domain/collab.ts) ───────────────────────── */

export interface CollabJoin {
  roomId: string;
  epoch: number;
  ready: boolean;
  seed: boolean;
  revision: number;
  canEdit: boolean;
}
export interface CollabPull {
  epoch: number;
  ready: boolean;
  head: number;
  updates: { seq: number; data: string }[];
  awareness: { clientId: string; data: string; at: number }[];
}
export interface CollabTransport {
  join(a: { pageId: string; clientId: string }): Promise<CollabJoin>;
  pull(a: { roomId: string; afterSeq: number }): Promise<CollabPull>;
  push(a: { roomId: string; epoch: number; clientId: string; data: string; seedRevision?: number }): Promise<{ seq: number }>;
  awareness(a: { roomId: string; epoch: number; clientId: string; data: string }): Promise<unknown>;
  commit(a: { roomId: string; epoch: number; clientId: string; blocks: unknown[]; state?: string; upTo?: number }): Promise<{ revision: number; compacted: boolean }>;
  leave(a: { roomId: string; clientId: string }): Promise<unknown>;
  /** Calls `onData` whenever the room has updates after `afterSeq()` or cursors change. */
  watch(roomId: string, afterSeq: () => number, onData: (r: CollabPull) => void, onError: (e: OpError) => void): () => void;
}

function useCollabTransportCloud(linkToken: string | null): CollabTransport {
  const convex = useConvex();
  return useMemo(() => {
    const m = <T,>(fn: string, a: Record<string, unknown>) => convex.mutation(anyApi.collab[fn], { ...a, linkToken }).catch((e) => Promise.reject(toOpError(e))) as Promise<T>;
    return {
      join: (a) => m("join", a),
      pull: (a) => convex.query(anyApi.collab.pull, { ...a, linkToken }).catch((e) => Promise.reject(toOpError(e))) as Promise<CollabPull>,
      push: (a) => m("push", a),
      awareness: (a) => m("awareness", a),
      commit: (a) => m("commit", a),
      leave: (a) => m("leave", a),
      watch(roomId, afterSeq, onData, onError) {
        // Subscribe to document updates and cursor awareness separately so cursor moves don't re-run document pulls.
        let stopPull = () => {};
        let closed = false;
        let at = -1;
        let latestDoc: Omit<CollabPull, "awareness"> | null = null;
        let latestAwareness: CollabPull["awareness"] = [];

        const awarenessWatch = convex.watchQuery(anyApi.collab.awarenessList, { roomId, linkToken });
        const deliverAwareness = () => {
          if (closed) return;
          try {
            const a = awarenessWatch.localQueryResult() as { epoch: number; awareness: CollabPull["awareness"] } | undefined;
            if (!a) return;
            latestAwareness = a.awareness;
            if (latestDoc) {
              onData({ ...latestDoc, epoch: a.epoch, updates: [], awareness: latestAwareness });
            }
          } catch (err) {
            onError(toOpError(err));
          }
        };
        const stopAwareness = awarenessWatch.onUpdate(deliverAwareness);
        deliverAwareness();

        const subscribe = () => {
          if (closed) return;
          at = afterSeq();
          const watch = convex.watchQuery(anyApi.collab.pull, { roomId, afterSeq: at, includeAwareness: false, linkToken });
          const deliver = () => {
            let r: CollabPull | undefined;
            try {
              r = watch.localQueryResult() as CollabPull | undefined;
            } catch (err) {
              onError(toOpError(err));
              return;
            }
            if (!r) return;
            latestDoc = { epoch: r.epoch, ready: r.ready, head: r.head, updates: r.updates };
            onData({ ...r, awareness: latestAwareness });
            if (afterSeq() !== at) {
              stopPull();
              subscribe();
            }
          };
          stopPull = watch.onUpdate(deliver);
          deliver();
        };
        subscribe();
        return () => {
          closed = true;
          stopPull();
          stopAwareness();
        };
      },
    };
  }, [convex, linkToken]);
}

function useCollabTransportLocal(linkToken: string | null): CollabTransport {
  return useMemo(() => {
    const call = <T,>(c: string, args: Record<string, unknown>) => postSharing({ fn: "collab", call: c, args, linkToken }) as Promise<T>;
    return {
      join: (a) => call("join", a),
      pull: (a) => call("pull", a),
      push: (a) => call("push", a),
      awareness: (a) => call("awareness", a),
      commit: (a) => call("commit", a),
      leave: (a) => call("leave", a),
      watch(roomId, afterSeq, onData, onError) {
        // Local mode polls; back off when the tab is hidden and wake immediately when visible.
        let closed = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const nextDelay = () => (typeof document !== "undefined" && document.visibilityState === "hidden" ? 2500 : 250);
        const tick = async () => {
          clearTimeout(timer);
          timer = undefined;
          try {
            const r = await call<CollabPull>("pull", { roomId, afterSeq: afterSeq() });
            if (!closed) onData(r);
          } catch (err) {
            if (!closed) onError(err as OpError);
          }
          if (!closed) timer = setTimeout(tick, nextDelay());
        };
        const onVisibility = () => {
          if (!closed && document.visibilityState === "visible") {
            clearTimeout(timer);
            void tick();
          }
        };
        if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
        void tick();
        return () => {
          closed = true;
          clearTimeout(timer);
          if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
        };
      },
    };
  }, [linkToken]);
}

/** Talks to a shared page's live room. */
export const useCollabTransport: (linkToken: string | null) => CollabTransport = CLOUD ? useCollabTransportCloud : useCollabTransportLocal;

/* ── Published websites (lib/domain/sites.ts) ─────────────────────────────── */

export interface SiteNav {
  site: { slug: string; name: string; icon: string | null; description: string; search: boolean; rootId: string };
  nav: { _id: string; title: string; icon: string | null; kind: "page" | "database"; parentId: string | null }[];
}

function useSiteNavCloud(slug: string): QueryState<SiteNav> {
  const queries = useMemo(() => ({ q: { query: anyApi.sites.nav, args: { slug } } }), [slug]);
  const raw = (useQueries(queries as never) as { q?: unknown }).q;
  if (raw instanceof Error) return { data: undefined, error: toOpError(raw), isLoading: false };
  if (raw === undefined) return { data: undefined, error: null, isLoading: true };
  return { data: raw as SiteNav, error: null, isLoading: false };
}

async function postSite(body: Record<string, unknown>) {
  const res = await fetch("/api/local/sites", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as { result?: unknown; error?: { code: string; message: string } };
  if (!res.ok || json.error) throw new OpError((json.error ?? { code: "INTERNAL", message: "Max's server returned an unexpected response." }) as never);
  return json.result;
}

function useSiteNavLocal(slug: string): QueryState<SiteNav> {
  const [state, setState] = useState<QueryState<SiteNav>>({ data: undefined, error: null, isLoading: true });
  useEffect(() => {
    let live = true;
    postSite({ fn: "nav", slug })
      .then((data) => live && setState({ data: data as SiteNav, error: null, isLoading: false }))
      .catch((error) => live && setState({ data: undefined, error, isLoading: false }));
    return () => {
      live = false;
    };
  }, [slug]);
  return state;
}

/** A website's details and navigation, for visitors. */
export const useSiteNav: (slug: string) => QueryState<SiteNav> = CLOUD ? useSiteNavCloud : useSiteNavLocal;

function useSiteSearchCloud() {
  const convex = useConvex();
  return useCallback((slug: string, q: string) => convex.query(anyApi.sites.search, { slug, q }) as Promise<{ results: { _id: string; title: string; icon: string | null; excerpt: string }[] }>, [convex]);
}
function useSiteSearchLocal() {
  return useCallback((slug: string, q: string) => postSite({ fn: "search", slug, q }) as Promise<{ results: { _id: string; title: string; icon: string | null; excerpt: string }[] }>, []);
}
/** Searches a website's pages. */
export const useSiteSearch: () => (slug: string, q: string) => Promise<{ results: { _id: string; title: string; icon: string | null; excerpt: string }[] }> = CLOUD ? useSiteSearchCloud : useSiteSearchLocal;
