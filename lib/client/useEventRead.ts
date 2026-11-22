"use client";

import { useCallback, useEffect, useState } from "react";
import type { OpError } from "./errors";

export function useEventRead<T>(
  read: <R>(fn: string, args: Record<string, unknown>) => Promise<R>,
  fn: string,
  args: Record<string, unknown> | "skip",
  eventName: string,
  pollMs = 0,
) {
  const key = args === "skip" ? "skip" : JSON.stringify(args);
  const [state, setState] = useState<{ data?: T; error: OpError | null }>({ error: null });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (key === "skip") return;
    let live = true;
    read<T>(fn, JSON.parse(key)).then(
      (data) => live && setState({ data, error: null }),
      (error: OpError) => live && setState((s) => ({ data: s.data, error })),
    );
    return () => {
      live = false;
    };
  }, [read, fn, key, tick]);

  useEffect(() => {
    window.addEventListener(eventName, reload);
    const timer = pollMs > 0 ? window.setInterval(() => document.visibilityState === "visible" && reload(), pollMs) : 0;
    return () => {
      window.removeEventListener(eventName, reload);
      if (timer) window.clearInterval(timer);
    };
  }, [eventName, reload, pollMs]);

  return { ...state, reload };
}
