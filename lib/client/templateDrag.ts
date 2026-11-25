import { useSyncExternalStore } from "react";
import { pageTitle } from "./format";
import { childrenMap } from "./tree";
import type { PageSummary } from "./types";

/**
 * Coordinates template destination resolution and smooth pointer-driven dragging of templates
 * onto the sidebar page tree (4px activation threshold, matching PageTree's PointerSensor).
 * Keeps TemplatesPage, PageTree and Sidebar cleanly decoupled.
 */

export type TemplateDestination = "top_level" | "subpage" | "sibling";
export type TemplateDestinationSetting = TemplateDestination | "ask";

export type TemplateDragPayload =
  | { kind: "user"; id: string; title: string; icon: string | null }
  | { kind: "gallery"; key: string; title: string; icon: string };

export type TemplateDropTarget =
  | { mode: "before" | "inside" | "after"; pageId: string; parentId: string | null; index?: number; label: string }
  | { mode: "root"; parentId: null; index?: number; label: string };

/** Computes `{ parentId, index }` for inserting a sibling right after `pageId`. */
export function siblingPlacementFor(pages: readonly PageSummary[], pageId: string): { parentId: string | null; index: number } | null {
  const current = pages.find((p) => p._id === pageId);
  if (!current) return null;
  const map = childrenMap([...pages]);
  const parentId = current.parentId ?? null;
  const siblings = map.get(parentId) ?? [];
  const at = siblings.findIndex((p) => p._id === pageId);
  return { parentId, index: at >= 0 ? at + 1 : siblings.length };
}

/** Resolves a destination choice into concrete `{ parentId, index, label }` arguments for apply/install. */
export function resolveDestinationPlacement(
  destination: TemplateDestination,
  currentPage: PageSummary | null,
  pages: readonly PageSummary[],
): { parentId: string | null; index?: number; label: string } {
  if (destination === "subpage" && currentPage && currentPage.kind !== "database") {
    return { parentId: currentPage._id, label: `inside “${pageTitle(currentPage.title)}”` };
  }
  if (destination === "sibling" && currentPage) {
    const sibling = siblingPlacementFor(pages, currentPage._id);
    if (sibling) {
      return {
        parentId: sibling.parentId,
        index: sibling.index,
        label: `alongside “${pageTitle(currentPage.title)}”`,
      };
    }
  }
  return { parentId: null, label: "at the top level" };
}

/** Projects a sidebar row hit into `before` (top 25%), `inside` (middle 50% on pages), or `after` (bottom 25%). */
export function projectSidebarRowDrop(
  pages: readonly PageSummary[],
  rowId: string,
  ratioY: number,
): TemplateDropTarget | null {
  const row = pages.find((p) => p._id === rowId);
  if (!row) return null;
  const map = childrenMap([...pages]);
  const parentId = row.parentId ?? null;
  const siblings = map.get(parentId) ?? [];
  const rowIndex = Math.max(0, siblings.findIndex((p) => p._id === rowId));
  const name = pageTitle(row.title);

  if (ratioY < 0.25) {
    return { mode: "before", pageId: row._id, parentId, index: rowIndex, label: `Above “${name}”` };
  }
  if (ratioY > 0.75 || row.kind === "database") {
    return { mode: "after", pageId: row._id, parentId, index: rowIndex + 1, label: `Below “${name}”` };
  }
  return { mode: "inside", pageId: row._id, parentId: row._id, label: `Inside “${name}”` };
}

/* ── Lightweight reactive store for sidebar drop feedback ─────────────────── */

let currentTarget: TemplateDropTarget | null = null;
const listeners = new Set<() => void>();

function setDropTarget(next: TemplateDropTarget | null) {
  if (
    currentTarget === next ||
    (currentTarget &&
      next &&
      currentTarget.mode === next.mode &&
      currentTarget.parentId === next.parentId &&
      currentTarget.index === next.index &&
      ("pageId" in currentTarget ? currentTarget.pageId : null) === ("pageId" in next ? next.pageId : null))
  ) {
    return;
  }
  currentTarget = next;
  for (const fn of listeners) fn();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function useTemplateDropTarget(): TemplateDropTarget | null {
  return useSyncExternalStore(subscribe, () => currentTarget, () => null);
}

/* ── Pointer-driven template drag onto sidebar ────────────────────────────── */

const ACTIVATION_PX = 4;

function hitTestSidebar(x: number, y: number, pages: readonly PageSummary[]): TemplateDropTarget | null {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  if (!el) return null;
  const sidebar = el.closest("[data-sidebar]");
  if (!sidebar) return null;

  const row = el.closest<HTMLElement>("[data-page-id]");
  if (row?.dataset.pageId) {
    const rect = row.getBoundingClientRect();
    const ratio = rect.height > 0 ? Math.max(0, Math.min(1, (y - rect.top) / rect.height)) : 0.5;
    return projectSidebarRowDrop(pages, row.dataset.pageId, ratio);
  }
  return { mode: "root", parentId: null, label: "Top level in sidebar" };
}

function createOverlay(payload: TemplateDragPayload): { el: HTMLDivElement; badge: HTMLSpanElement } {
  const el = document.createElement("div");
  el.className = "pointer-events-none fixed left-0 top-0 z-[85] flex max-w-[300px] items-center gap-2 rounded-lg bg-overlay px-2.5 py-1.5 text-[13px] font-medium text-fg shadow-pop ring-1 ring-line";
  el.style.willChange = "transform";

  if (payload.icon && !/^(lucide:|max-asset:|https:)/.test(payload.icon)) {
    const icon = document.createElement("span");
    icon.className = "shrink-0 text-[15px] leading-none";
    icon.textContent = payload.icon;
    el.appendChild(icon);
  }
  const title = document.createElement("span");
  title.className = "min-w-0 truncate";
  title.textContent = payload.title;

  const badge = document.createElement("span");
  badge.className = "shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-fg-3";
  badge.textContent = "Drag to sidebar";

  el.append(title, badge);
  document.body.appendChild(el);
  return { el, badge };
}

export function startTemplatePointerDrag(
  payload: TemplateDragPayload,
  pages: readonly PageSummary[],
  downEvent: React.PointerEvent,
  onDrop: (target: TemplateDropTarget) => void,
) {
  if (downEvent.button !== 0) return;
  const startX = downEvent.clientX;
  const startY = downEvent.clientY;
  const pointerId = downEvent.pointerId;
  let dragging = false;
  let overlay: { el: HTMLDivElement; badge: HTMLSpanElement } | null = null;
  let raf = 0;
  let lastX = startX;
  let lastY = startY;
  let target: TemplateDropTarget | null = null;

  const frame = () => {
    raf = 0;
    if (!dragging || !overlay) return;
    overlay.el.style.transform = `translate3d(${Math.round(lastX + 14)}px, ${Math.round(lastY - 18)}px, 0)`;
    target = hitTestSidebar(lastX, lastY, pages);
    setDropTarget(target);
    if (target) {
      overlay.badge.textContent = target.label;
      overlay.badge.className = "shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-text";
    } else {
      overlay.badge.textContent = "Drag to sidebar";
      overlay.badge.className = "shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-fg-3";
    }
  };

  const cleanup = () => {
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onCancel, true);
    window.removeEventListener("keydown", onKeyDown, true);
    if (raf) cancelAnimationFrame(raf);
    overlay?.el.remove();
    overlay = null;
    setDropTarget(null);
    if (dragging) {
      document.body.style.removeProperty("cursor");
      document.body.style.removeProperty("user-select");
    }
  };

  const onMove = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    lastX = event.clientX;
    lastY = event.clientY;
    if (!dragging) {
      if (Math.hypot(lastX - startX, lastY - startY) < ACTIVATION_PX) return;
      dragging = true;
      document.body.style.setProperty("cursor", "grabbing");
      document.body.style.setProperty("user-select", "none");
      overlay = createOverlay(payload);
    }
    event.preventDefault();
    if (!raf) raf = requestAnimationFrame(frame);
  };

  const onUp = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    const dropped = dragging ? target : null;
    cleanup();
    if (dropped) onDrop(dropped);
  };

  const onCancel = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    cleanup();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cleanup();
    }
  };

  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onCancel, true);
  window.addEventListener("keydown", onKeyDown, true);
}
