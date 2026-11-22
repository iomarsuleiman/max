"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCall, useRequestScope } from "@/lib/client/data";
import { OpError } from "@/lib/client/errors";
import { localKeys, readLocal, writeLocal } from "@/lib/client/storage";
import { activeWorkspace } from "@/lib/client/workspace";

export type SaveState = "saved" | "unsaved" | "saving" | "retrying" | "offline" | "error" | "conflict";

interface Draft {
  baseRevision: number;
  blocks: unknown[];
  at: number;
}

export interface RecoveryDraft extends Draft {
  key: string;
}

export const draftPrefix = (accountId: string, workspaceId: string | null, pageId: string) =>
  `draft:v2:${JSON.stringify([accountId, workspaceId, pageId])}:`;

export function latestDraft(prefix: string): RecoveryDraft | null {
  let latest: RecoveryDraft | null = null;
  for (const key of localKeys(prefix)) {
    const draft = readLocal<Partial<Draft> | null>(key, null);
    if (!draft || typeof draft.at !== "number" || typeof draft.baseRevision !== "number" || !Array.isArray(draft.blocks)) continue;
    if (!latest || draft.at > latest.at) {
      latest = { key, at: draft.at, baseRevision: draft.baseRevision, blocks: draft.blocks };
    }
  }
  return latest;
}

const DEBOUNCE_MS = 650;
const TERMINAL_ERRORS = new Set(["VALIDATION", "LIMIT", "READ_ONLY", "NOT_FOUND", "FORBIDDEN"]);

/**
 * Autosave with truthful status: a change is "Saved" only after the server acknowledges it.
 * Unsent edits are mirrored to this device when local storage is available.
 * Revisions guard against overwriting edits made in another tab or by an assistant.
 */
export function useDocumentSync(pageId: string, serverRevision: number | undefined) {
  const call = useCall();
  const scope = useRequestScope();
  const [prefix] = useState(() => draftPrefix(scope?.accountId ?? "local", scope ? scope.workspaceId : activeWorkspace(), pageId));
  const [sessionId] = useState(() => crypto.getRandomValues(new Uint32Array(4)).join("-"));
  const draftVersion = useRef(0);
  const persisted = useRef<RecoveryDraft | null>(null);
  const recovered = useRef<RecoveryDraft | null>(null);
  const [draftFailed, setDraftFailed] = useState(false);
  const [state, setState] = useState<SaveState>("saved");
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const base = useRef<number | null>(serverRevision ?? null);
  const pending = useRef<unknown[] | null>(null);
  const inflight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attempts = useRef(0);
  const terminal = useRef(false);
  const unmounted = useRef(false);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    if (base.current === null && serverRevision !== undefined) base.current = serverRevision;
  }, [serverRevision]);

  const setSaveState = useCallback((next: SaveState) => {
    stateRef.current = next;
    if (!unmounted.current) setState(next);
  }, []);

  const discardDraft = useCallback((draft: RecoveryDraft) => {
    const removed = writeLocal(draft.key, null);
    if (!removed && !unmounted.current) setDraftFailed(true);
    return removed;
  }, []);

  const persistDraft = useCallback(() => {
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = null;
    const blocks = pending.current;
    const baseRevision = base.current;
    if (!blocks || baseRevision === null) return;
    const previous = persisted.current;
    if (previous?.blocks === blocks && previous.baseRevision === baseRevision) return;
    // Immutable keys let another tab acknowledge a recovered version without touching newer edits.
    const key = `${prefix}${sessionId}:${++draftVersion.current}`;
    const draft = { baseRevision, blocks, at: Date.now() };
    const written = writeLocal(key, draft);
    if (!unmounted.current) setDraftFailed(!written);
    if (!written) return;
    persisted.current = { key, ...draft };
    if (previous) discardDraft(previous);
  }, [discardDraft, prefix, sessionId]);

  const flush = useCallback(async (force = false): Promise<void> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (inflight.current || !pending.current || base.current === null) return;
    if (stateRef.current === "conflict" && !force) return;
    persistDraft();
    const blocks = pending.current;
    const acknowledgedDraft = persisted.current;
    const acknowledgedRecovery = recovered.current;
    inflight.current = true;
    terminal.current = false;
    setSaveState(attempts.current ? "retrying" : "saving");
    try {
      const res = await call<{ revision: number }>("documents.save", { pageId, blocks, baseRevision: base.current, force });
      base.current = res.revision;
      attempts.current = 0;
      if (!unmounted.current) {
        setError(null);
        setDraftFailed(false);
      }
      if (acknowledgedDraft) {
        discardDraft(acknowledgedDraft);
        if (persisted.current === acknowledgedDraft) persisted.current = null;
      }
      if (acknowledgedRecovery) {
        discardDraft(acknowledgedRecovery);
        if (recovered.current === acknowledgedRecovery) recovered.current = null;
      }
      if (pending.current === blocks) {
        pending.current = null;
        setSaveState("saved");
        if (!unmounted.current) setLastSavedAt(Date.now());
      } else {
        persistDraft();
        setSaveState("unsaved");
      }
    } catch (err) {
      const e = err instanceof OpError ? err : new OpError({ code: "INTERNAL", message: String(err) });
      if (e.code === "CONFLICT") {
        terminal.current = true;
        setSaveState("conflict");
        if (!unmounted.current) setError(e.message);
      } else if (TERMINAL_ERRORS.has(e.code)) {
        terminal.current = true;
        setSaveState("error");
        if (!unmounted.current) setError(e.message);
      } else {
        attempts.current++;
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        setSaveState(offline ? "offline" : "error");
        if (!unmounted.current) setError(e.message);
        if (!unmounted.current) {
          const delay = Math.min(30_000, 1000 * 2 ** Math.min(attempts.current, 5));
          timer.current = setTimeout(() => void flush(), delay);
        }
      }
    } finally {
      inflight.current = false;
      const dirtyWhileInflight = pending.current !== null && pending.current !== blocks;
      if (dirtyWhileInflight && !terminal.current && stateRef.current !== "conflict" && !timer.current && attempts.current === 0) {
        if (unmounted.current) void flush();
        else timer.current = setTimeout(() => void flush(), DEBOUNCE_MS);
      }
    }
  }, [call, discardDraft, pageId, persistDraft, setSaveState]);

  const change = useCallback(
    (blocks: unknown[], recovery?: RecoveryDraft) => {
      if (recovery) recovered.current = recovery;
      pending.current = blocks;
      terminal.current = false;
      // Coalesce synchronous JSON/localStorage work while the user is typing.
      if (!draftTimer.current) draftTimer.current = setTimeout(persistDraft, 150);
      if (stateRef.current !== "conflict") {
        setState((s) => {
          const next = s === "saving" || s === "retrying" ? s : "unsaved";
          stateRef.current = next;
          return next;
        });
      }
      if (timer.current) clearTimeout(timer.current);
      if (stateRef.current !== "conflict") timer.current = setTimeout(() => void flush(), DEBOUNCE_MS);
    },
    [flush, persistDraft],
  );

  /** Remote content replaced the editor (after "Load latest"): adopt its revision, drop local edits. */
  const adopt = useCallback(
    (revision: number) => {
      base.current = revision;
      pending.current = null;
      terminal.current = false;
      if (draftTimer.current) clearTimeout(draftTimer.current);
      draftTimer.current = null;
      attempts.current = 0;
      setDraftFailed(false);
      if (persisted.current) discardDraft(persisted.current);
      if (recovered.current) discardDraft(recovered.current);
      persisted.current = null;
      recovered.current = null;
      setError(null);
      setSaveState("saved");
    },
    [discardDraft, setSaveState],
  );

  const readDraft = useCallback(() => latestDraft(prefix), [prefix]);
  const hasPending = useCallback(() => !!pending.current, []);
  const baseRevision = useCallback(() => base.current, []);
  const keepMine = useCallback(() => flush(true), [flush]);

  // Retry right away when the connection returns; warn before closing with unsaved work.
  useEffect(() => {
    const online = () => {
      if (pending.current && !terminal.current) {
        attempts.current = 0;
        void flush();
      }
    };
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (pending.current || inflight.current) {
        persistDraft();
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const onVisibility = () => { if (document.visibilityState === "hidden") persistDraft(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", online);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [flush, persistDraft]);

  // Leaving the page: send what's pending (the draft stays on this device until it's acknowledged).
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      persistDraft();
      if (pending.current && !terminal.current && stateRef.current !== "conflict") void flush();
    };
  }, [flush, persistDraft]);

  return useMemo(
    () => ({
      state,
      error,
      draftFailed,
      lastSavedAt,
      change,
      flush,
      adopt,
      readDraft,
      discardDraft,
      hasPending,
      baseRevision,
      keepMine,
    }),
    [state, error, draftFailed, lastSavedAt, change, flush, adopt, readDraft, discardDraft, hasPending, baseRevision, keepMine],
  );
}
