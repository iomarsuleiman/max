"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useConvex } from "convex/react";
import { anyApi } from "convex/server";
import { CLOUD } from "@/lib/config";
import { OpError, toOpError } from "./errors";

/* Provider connections and sync (lib/domain/connections), client side. Tokens never come here. */

export type Direction = "import" | "export" | "two_way";
export interface SyncPresetInfo {
  id: string;
  name: string;
  description: string;
  provider: string;
  object: string;
  direction: Direction;
  fields: string[];
  configDefaults?: Record<string, string>;
  databaseName: string;
  intervalMinutes: number;
}
export interface ProviderInfo {
  id: string;
  name: string;
  icon: string;
  color: string;
  category: string;
  description: string;
  auth: "oauth" | "token" | "webhook";
  authLabel: string | null;
  authHint: string | null;
  alt: { kind?: "token" | "webhook"; label: string; hint: string } | null;
  ready: boolean;
  notify: boolean;
  status?: { state: "operational" | "degraded" | "maintenance"; message?: string; updatedAt?: string };
  changelog?: { version: string; date: string; summary: string }[];
  objects: { id: string; name: string; one: string; directions: Direction[]; config: { key: string; label: string; placeholder: string; hint?: string; required?: boolean }[]; fields: { key: string; label: string; type: string; writable: boolean; title: boolean }[]; hooks: boolean }[];
  reads: string[];
  writes: string[];
  never: string[];
  docs: string;
}
export interface Connection {
  id: string;
  provider: string;
  account: string;
  status: "connected" | "paused" | "needs_attention" | "expired";
  shared: boolean;
  ownerAccountId: string;
  ownerName: string | null;
  authKind: "oauth" | "token" | "webhook";
  scopes: string[];
  notify: { events: string[]; databaseIds: string[] | null } | null;
  lastError: string | null;
  lastUsedAt: number | null;
  createdAt: number;
  mine: boolean;
  syncs: number;
}
export interface Sync {
  id: string;
  connectionId: string;
  provider: string;
  object: string;
  name: string;
  databaseId: string;
  direction: Direction;
  config: Record<string, string>;
  fields: string[];
  conflictPolicy: "external" | "max" | "ask";
  status: "active" | "paused" | "error";
  intervalMinutes: number;
  nextRunAt: number;
  lastRunAt: number | null;
  lastSuccessAt: number | null;
  lastError: string | null;
  stats: { created: number; updated: number; pushed: number; conflicts: number };
  running: boolean;
  openConflicts: number;
  hookUrl: string | null;
}
export interface SyncHistory {
  sync: Sync;
  runs: { id: string; trigger: string; startedAt: number; finishedAt: number; created: number; updated: number; pushed: number; conflicts: number; error: string | null }[];
  conflicts: { id: string; recordId: string; title: string; fields: { field: string; label: string; max: unknown; external: unknown }[]; createdAt: number }[];
  linked: number;
  removedExternally: number;
}

export const STATUS_LABEL: Record<Connection["status"], string> = { connected: "Connected", paused: "Paused", needs_attention: "Needs attention", expired: "Reconnect needed" };
export const DIRECTION_LABEL: Record<Direction, string> = { import: "Into Max", export: "From Max", two_way: "Both ways" };
export const NOTIFY_LABEL: Record<string, string> = { "page.created": "New pages", "record.created": "New rows", "record.updated": "Changed rows", "comment.created": "Comments", "approval.requested": "Review requests", "approval.decided": "Review decisions" };

const CHANGED = "max:connections-changed";
const ACTIONS = new Set(["start", "connectKey", "preview"]);

async function postLocal<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/local/connections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as { result?: T; error?: { code: string; message: string } };
  if (!res.ok || json.error) throw new OpError((json.error ?? { code: "INTERNAL", message: "Max's server returned an unexpected response." }) as never);
  return json.result as T;
}

const useConvexIfCloud = CLOUD ? useConvex : () => null;

export function useConnectionsApi() {
  const convex = useConvexIfCloud();
  return useMemo(() => {
    const changed = () => window.dispatchEvent(new Event(CHANGED));
    return {
      read: <T,>(fn: string, args: Record<string, unknown> = {}): Promise<T> => (convex ? (convex.query(anyApi.connections[fn], args).catch((e) => Promise.reject(toOpError(e))) as Promise<T>) : postLocal<T>({ fn, ...args })),
      call: async <T,>(fn: string, args: Record<string, unknown>): Promise<T> => {
        const r = convex ? ((await (ACTIONS.has(fn) ? convex.action(anyApi.connections[fn], args) : convex.mutation(anyApi.connections[fn], args)).catch((e) => Promise.reject(toOpError(e)))) as T) : await postLocal<T>({ fn, ...args });
        if (fn !== "preview" && fn !== "start") changed();
        return r;
      },
    };
  }, [convex]);
}

/** A read that refreshes after changes from this tab, and every 20 seconds while a sync may be running. */
export function useConnectionsRead<T>(fn: string, args: Record<string, unknown> | "skip", poll = false) {
  const api = useConnectionsApi();
  const key = args === "skip" ? "skip" : JSON.stringify(args);
  const [state, setState] = useState<{ data?: T; error: OpError | null }>({ error: null });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (key === "skip") return;
    let live = true;
    api.read<T>(fn, JSON.parse(key)).then((data) => live && setState({ data, error: null }), (error: OpError) => live && setState((s) => ({ data: s.data, error })));
    return () => {
      live = false;
    };
  }, [api, fn, key, tick]);
  useEffect(() => {
    window.addEventListener(CHANGED, reload);
    const t = poll ? window.setInterval(() => document.visibilityState === "visible" && reload(), 20_000) : 0;
    return () => {
      window.removeEventListener(CHANGED, reload);
      if (t) window.clearInterval(t);
    };
  }, [reload, poll]);
  return { ...state, reload };
}
