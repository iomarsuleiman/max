"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { prefetchOp, useShareScope } from "./data";

/** Long enough that sweeping the pointer down the sidebar fetches nothing, short enough to beat the click. */
const DWELL_MS = 45;

/**
 * Tells when someone is about to open a page (the pointer rests on its link, a finger or button goes
 * down, or it takes keyboard focus) and loads its details, content and comments then. `likely` is for the link's
 * own `prefetch`, so the route is ready too and the click waits for nothing.
 */
export function useOpenIntent(id: string, kind?: string) {
  // Inside someone else's page, reads go through the share and are fetched when the page opens.
  const shared = !!useShareScope();
  const [likely, setLikely] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const handlers = useMemo(() => {
    const warm = () => {
      clearTimeout(timer.current);
      setLikely(true);
      if (shared) return;
      prefetchOp("pages.get", { id });
      if (kind !== "page") return;
      prefetchOp("documents.get", { pageId: id });
      // The editor waits for these too, so the page doesn't move when they arrive.
      prefetchOp("comments.list", { pageId: id, includeResolved: true });
    };
    return {
      onPointerEnter: (e: PointerEvent) => {
        clearTimeout(timer.current);
        // Something is being dragged across the link (a page, a selection): it isn't about to open.
        if (e.buttons) return;
        timer.current = setTimeout(warm, DWELL_MS);
      },
      onPointerLeave: () => clearTimeout(timer.current),
      onPointerDown: warm,
      onFocus: warm,
    };
  }, [id, kind, shared]);
  return { likely, handlers };
}
