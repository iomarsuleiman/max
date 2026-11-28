import { getNodeById } from "@blocknote/core";
import type { MaxEditorType } from "./blocks";
import { announce } from "./announce";

/**
 * Smooth pointer-driven block drag-and-drop (matching the sidebar PageTree's feel) plus shared
 * GPU-positioned drop indicators reused by both block moves and external image/file drops.
 *
 * Everything during drag is pure local DOM state (portal overlay, indicator line, style sheet,
 * scroll position). Zero ProseMirror transactions fire until drop, so dragging never triggers
 * saves or collaboration churn. Committing happens in one undoable `editor.transact(...)`.
 */

export type DropPlacement = "before" | "after" | "firstChild" | "nest";

export interface BlockDropTarget {
  id: string;
  placement: DropPlacement;
  pos: number;
  indicator?: { top: number; left: number; width: number; nested?: boolean };
}

interface ActiveDrag {
  ids: string[];
  root: HTMLElement;
  scroller: HTMLElement;
  selection: MaxEditorType["prosemirrorView"]["state"]["selection"];
  stopScroll: () => void;
}

const DRAG_ACTIVATION_PX = 4;
const NEST_OFFSET_PX = 28;
const NEST_INDENT_PX = 26;
const SETTLE_MS = 160;

const NESTABLE_TYPES = new Set([
  "paragraph",
  "heading",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
  "quote",
  "callout",
]);

let active: ActiveDrag | undefined;

/** Pixels per frame to scroll for a pointer `y` inside a scroll area spanning `top`..`bottom`. */
export function autoScrollVelocity(y: number, top: number, bottom: number, edge = 80, max = 22): number {
  const zone = Math.min(edge, (bottom - top) / 4);
  if (zone <= 0) return 0;
  if (y < top + zone) return -Math.ceil(max * ((top + zone - Math.max(y, top)) / zone) ** 2);
  if (y > bottom - zone) return Math.ceil(max * ((Math.min(y, bottom) - (bottom - zone)) / zone) ** 2);
  return 0;
}

function scrollParent(element: HTMLElement): HTMLElement {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

function createAutoScroller(scroller: HTMLElement) {
  let pointerY: number | undefined;
  let frame = 0;
  const isPage = scroller === document.scrollingElement || scroller === document.documentElement;
  const tick = () => {
    frame = 0;
    if (pointerY === undefined) return;
    const rect = isPage ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
    const velocity = autoScrollVelocity(pointerY, rect.top, rect.bottom);
    if (!velocity) return;
    scroller.scrollTop += velocity;
    frame = requestAnimationFrame(tick);
  };
  return {
    update(y: number) {
      pointerY = y;
      if (!frame) frame = requestAnimationFrame(tick);
    },
    stop() {
      pointerY = undefined;
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    },
  };
}

function startDocumentDragAutoScroll(scroller: HTMLElement): () => void {
  const auto = createAutoScroller(scroller);
  const onDragOver = (event: DragEvent) => auto.update(event.clientY);
  document.addEventListener("dragover", onDragOver);
  return () => {
    document.removeEventListener("dragover", onDragOver);
    auto.stop();
  };
}

/* ── Shared GPU-positioned drop indicator & empty-image highlight ─────────── */

let indicatorEl: HTMLDivElement | null = null;
let highlightedImageOuter: HTMLElement | null = null;

/** Positions a crisp Notion-style horizontal insertion bar with leading dot in viewport coords. */
export function showDropIndicator(rect: { top: number; left: number; width: number; nested?: boolean; rtl?: boolean }) {
  if (typeof document === "undefined") return;
  if (!indicatorEl?.isConnected) {
    indicatorEl = document.createElement("div");
    indicatorEl.className = "lx-drop-indicator";
    indicatorEl.setAttribute("aria-hidden", "true");
    document.body.appendChild(indicatorEl);
  }
  const width = Math.max(48, Math.round(rect.width));
  indicatorEl.style.width = `${width}px`;
  indicatorEl.style.transform = `translate3d(${Math.round(rect.left)}px, ${Math.round(rect.top)}px, 0)`;
  indicatorEl.dataset.visible = "true";
  if (rect.nested) indicatorEl.dataset.nested = "true";
  else delete indicatorEl.dataset.nested;
  if (rect.rtl) indicatorEl.dataset.rtl = "true";
  else delete indicatorEl.dataset.rtl;
}

export function hideDropIndicator() {
  if (!indicatorEl) return;
  delete indicatorEl.dataset.visible;
}

/** Highlights an empty image block when an image file is dragged over the editor. */
export function highlightImageDropBlock(root: Element, blockId: string | null) {
  if (highlightedImageOuter && highlightedImageOuter.dataset.id !== blockId) {
    delete highlightedImageOuter.dataset.lxImageDrop;
    highlightedImageOuter = null;
  }
  if (!blockId) return;
  const el = root.querySelector<HTMLElement>(`.bn-block-outer[data-id="${CSS.escape(blockId)}"]`);
  if (!el) return;
  el.dataset.lxImageDrop = "true";
  highlightedImageOuter = el;
}

export function clearImageDropHighlight() {
  if (!highlightedImageOuter) return;
  delete highlightedImageOuter.dataset.lxImageDrop;
  highlightedImageOuter = null;
}

/* ── Per-block CSS rules (ProseMirror owns block DOM attributes) ──────────── */

function selectedBlockIds(editor: MaxEditorType): string[] {
  const { state } = editor.prosemirrorView;
  const { from, to } = state.selection;
  const ids: string[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name !== "blockContainer" || pos < from || pos + node.nodeSize > to) return true;
    if (typeof node.attrs.id === "string") ids.push(node.attrs.id);
    return false;
  });
  return ids;
}

const blockSelector = (ids: string[]) => ids.map((id) => `.lx-editor .bn-block-outer[data-id="${CSS.escape(id)}"]`).join(", ");

let sheet: HTMLStyleElement | undefined;
let settleTimer = 0;

function setBlockStyles(rules: { source?: string[]; settle?: string[] }) {
  if (!sheet?.isConnected) {
    sheet = document.createElement("style");
    sheet.dataset.lxBlockDrag = "";
    document.head.appendChild(sheet);
  }
  const css: string[] = [];
  if (rules.source?.length) {
    css.push(`${blockSelector(rules.source)} { opacity: 0.32; transition: opacity 120ms ease; }`);
  }
  if (rules.settle?.length) {
    css.push(
      `${blockSelector(rules.settle)} { animation: lx-settle 170ms cubic-bezier(.2, .8, .2, 1); }`,
      `${rules.settle.map((id) => `.lx-editor .bn-block-outer[data-id="${CSS.escape(id)}"] > .bn-block > .bn-block-content`).join(", ")} { animation: lx-settle-tint 540ms ease-out; border-radius: 5px; }`,
    );
  }
  sheet.textContent = css.join("\n");
}

function playSettle(ids: string[]) {
  if (!ids.length) return;
  setBlockStyles({ settle: ids });
  window.clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => setBlockStyles({}), SETTLE_MS + 480);
}

/* ── Floating drag preview overlay (matches PageTree's DragOverlay) ───────── */

const BLOCK_TYPE_LABELS: Record<string, string> = {
  paragraph: "Text",
  heading: "Heading",
  bulletListItem: "List item",
  numberedListItem: "Numbered item",
  checkListItem: "To-do",
  toggleListItem: "Toggle",
  quote: "Quote",
  callout: "Callout",
  codeBlock: "Code block",
  table: "Table",
  image: "Image",
  video: "Video",
  audio: "Audio",
  file: "File",
  youtube: "YouTube",
  bookmark: "Bookmark",
  embed: "Embed",
  equation: "Equation",
  diagram: "Diagram",
  divider: "Divider",
  pageLink: "Page link",
  toc: "Table of contents",
  databaseView: "Database",
  chart: "Chart",
  question: "Question",
  syncedPage: "Synced page",
  formEmbed: "Form",
};

function blockPreviewText(editor: MaxEditorType, id: string): { label: string; kind: string } {
  const block = editor.getBlock(id);
  const type = block?.type ?? "paragraph";
  const kind = BLOCK_TYPE_LABELS[type] ?? "Block";
  const outer = (editor.prosemirrorView.dom as HTMLElement).querySelector<HTMLElement>(`.bn-block-outer[data-id="${CSS.escape(id)}"]`);
  const raw = outer?.querySelector(":scope > .bn-block > .bn-block-content")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const label = raw ? raw.slice(0, 72) : kind;
  return { label, kind };
}

function createDragOverlay(editor: MaxEditorType, ids: string[], rtl: boolean): HTMLDivElement {
  const el = document.createElement("div");
  el.className = "lx-drag-overlay";
  el.dir = rtl ? "rtl" : "ltr";
  const { label, kind } = blockPreviewText(editor, ids[0]);
  const text = document.createElement("span");
  text.className = "lx-drag-overlay__text";
  text.textContent = label;
  const badge = document.createElement("span");
  badge.className = "lx-drag-overlay__badge";
  badge.textContent = ids.length > 1 ? `${ids.length} blocks` : kind;
  el.append(text, badge);
  document.body.appendChild(el);
  return el;
}

/* ── Drop target calculation (zero dead zones + optional nesting) ─────────── */

function isInsideDragged(outer: HTMLElement, root: Element, dragged: Set<string>): boolean {
  for (let el: HTMLElement | null = outer; el && root.contains(el); el = el.parentElement?.closest<HTMLElement>(".bn-block-outer") ?? null) {
    if (el.dataset.id && dragged.has(el.dataset.id)) return true;
  }
  return false;
}

function blockOuterAt(root: Element, x: number, y: number): HTMLElement | undefined {
  const hit = (px: number) =>
    document.elementsFromPoint(px, y).find((el) => root.contains(el) && el.closest(".bn-block-outer"))?.closest<HTMLElement>(".bn-block-outer") ?? undefined;
  const group = root.querySelector(".bn-block-group")?.getBoundingClientRect();
  return hit(x) ?? (group ? hit(Math.min(Math.max(x, group.left + 48), group.right - 48)) : undefined);
}

/**
 * Nearest non-dragged block outer across the full vertical span of the editor (no dead zones
 * in inter-block gaps, gutters, or above/below the first/last block).
 */
function nearestBlockOuter(root: Element, x: number, y: number, dragged: Set<string>): HTMLElement | undefined {
  const direct = blockOuterAt(root, x, y);
  if (direct && !isInsideDragged(direct, root, dragged)) return direct;
  const outers = Array.from(root.querySelectorAll<HTMLElement>(".bn-block-outer[data-id]"));
  let best: HTMLElement | undefined;
  let bestDist = Infinity;
  for (const el of outers) {
    if (isInsideDragged(el, root, dragged)) continue;
    const content = el.querySelector(":scope > .bn-block > .bn-block-content") ?? el;
    const rect = content.getBoundingClientRect();
    if (!rect.height && !rect.width) continue;
    const dist = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
    // Prefer the most specific (deepest) block when y is inside its content box.
    if (dist < bestDist || (dist === 0 && bestDist === 0 && best && best.contains(el))) {
      bestDist = dist;
      best = el;
    }
  }
  return best;
}

/**
 * Computes the exact drop target and visual indicator geometry for a dragged block set.
 * Returns `null` when dropping onto a dragged block itself, `undefined` when not applicable.
 */
export function blockDropTarget(
  editor: MaxEditorType,
  clientX: number,
  clientY: number,
  dragged = active?.ids ?? [],
  options?: { allowNest?: boolean; dragStartX?: number; rtl?: boolean; fallbackNearest?: boolean },
): BlockDropTarget | null | undefined {
  if (!dragged.length) return undefined;
  const root = editor.prosemirrorView.dom as HTMLElement;
  const draggedSet = new Set(dragged);
  const direct = blockOuterAt(root, clientX, clientY);
  if (direct && isInsideDragged(direct, root, draggedSet)) return null;
  const outer = direct ?? (options?.fallbackNearest ? nearestBlockOuter(root, clientX, clientY, draggedSet) : undefined);
  const id = outer?.dataset.id;
  if (!outer || !id) return undefined;
  if (isInsideDragged(outer, root, draggedSet)) return null;

  const contentEl = outer.querySelector<HTMLElement>(":scope > .bn-block > .bn-block-content") ?? outer;
  const content = contentEl.getBoundingClientRect();
  const upper = !content.height || clientY < content.top + content.height / 2;
  const block = editor.getBlock(id);
  if (!block) return undefined;

  const isCollapsedToggle = !!outer.querySelector(":scope > .bn-block > .bn-block-content .bn-toggle-button[aria-expanded='false']");
  const firstChild = !upper && block.children.length && !isCollapsedToggle ? block.children[0] : undefined;

  const rtl = options?.rtl ?? false;
  const deltaInward = options?.dragStartX !== undefined ? (rtl ? options.dragStartX - clientX : clientX - options.dragStartX) : 0;
  const canNest =
    !!options?.allowNest &&
    !upper &&
    !firstChild &&
    !isCollapsedToggle &&
    NESTABLE_TYPES.has(block.type) &&
    deltaInward >= NEST_OFFSET_PX;

  let placement: DropPlacement;
  let targetId = id;
  if (firstChild && !draggedSet.has(firstChild.id)) {
    placement = "firstChild";
    targetId = firstChild.id;
  } else if (canNest) {
    placement = "nest";
  } else {
    placement = upper ? "before" : "after";
  }

  const info = getNodeById(targetId, editor.prosemirrorView.state.doc);
  if (!info) return undefined;
  const pos = placement === "after" ? info.posBeforeNode + info.node.nodeSize : info.posBeforeNode;

  // Compute pixel-accurate indicator bar geometry.
  let indicatorLeft = content.left;
  let indicatorWidth = content.width;
  let indicatorTop = upper ? content.top - 1.5 : content.bottom - 1.5;
  let nested = false;

  if (placement === "firstChild") {
    const childOuter = root.querySelector<HTMLElement>(`.bn-block-outer[data-id="${CSS.escape(targetId)}"] > .bn-block > .bn-block-content`);
    if (childOuter) {
      const cr = childOuter.getBoundingClientRect();
      indicatorLeft = cr.left;
      indicatorWidth = cr.width;
      indicatorTop = cr.top - 1.5;
      nested = true;
    }
  } else if (placement === "nest") {
    indicatorWidth = Math.max(48, content.width - NEST_INDENT_PX);
    indicatorLeft = rtl ? content.left : content.left + NEST_INDENT_PX;
    indicatorTop = content.bottom - 1.5;
    nested = true;
  } else if (placement === "after" && block.children.length && !isCollapsedToggle) {
    const outerRect = outer.getBoundingClientRect();
    indicatorTop = outerRect.bottom - 1.5;
  }

  return {
    id: targetId,
    placement,
    pos,
    indicator: { top: indicatorTop, left: indicatorLeft, width: indicatorWidth, nested },
  };
}

/** Moves the dragged blocks to `target` as one undoable change, keeping ids, children and props. */
export function moveBlocksTo(editor: MaxEditorType, ids: string[], target: BlockDropTarget) {
  const blocks = ids.map((blockId) => editor.getBlock(blockId)).filter((b): b is NonNullable<typeof b> => !!b);
  if (!blocks.length) return;
  // Guard against no-op drops right next to self.
  if (ids.includes(target.id)) return;
  if (target.placement === "nest") {
    const parent = editor.getBlock(target.id);
    if (!parent) return;
    editor.transact(() => {
      editor.removeBlocks(blocks.map((b) => b.id));
      editor.updateBlock(target.id, { children: [...blocks, ...(parent.children ?? [])] } as never);
    });
    return;
  }
  editor.transact(() => {
    editor.removeBlocks(blocks.map((b) => b.id));
    editor.insertBlocks(blocks as never, target.id, target.placement === "after" ? "after" : "before");
  });
}

/* ── Silky pointer-driven drag lifecycle (used by SideMenu DragHandle) ─────── */

export interface PointerBlockDragCallbacks {
  onClick: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  movedLabel?: string;
}

/**
 * Initiates a pointer-driven block drag from the ⋮⋮ handle (4px activation distance, identical
 * to the sidebar PageTree). Releasing before 4px triggers `onClick` to open the block menu.
 */
export function startPointerBlockDrag(
  editor: MaxEditorType,
  blocks: { id: string }[],
  downEvent: React.PointerEvent,
  callbacks: PointerBlockDragCallbacks,
) {
  if (downEvent.button !== 0 || !blocks.length) return;
  const root = (editor.prosemirrorView.dom as HTMLElement).closest<HTMLElement>(".lx-editor");
  if (!root) return;

  const ids = blocks.map((b) => b.id);
  const startX = downEvent.clientX;
  const startY = downEvent.clientY;
  const pointerId = downEvent.pointerId;
  const rtl = root.dir === "rtl" || getComputedStyle(root).direction === "rtl";

  let dragging = false;
  let overlay: HTMLDivElement | null = null;
  let autoScroller: ReturnType<typeof createAutoScroller> | null = null;
  let lastTarget: BlockDropTarget | null | undefined = undefined;
  let lastX = startX;
  let lastY = startY;
  let rafId = 0;

  const updateFrame = () => {
    rafId = 0;
    if (!dragging) return;
    if (overlay) {
      const offsetX = rtl ? -24 : 14;
      overlay.style.transform = `translate3d(${Math.round(lastX + offsetX)}px, ${Math.round(lastY - 16)}px, 0)`;
    }
    const editorRect = root.getBoundingClientRect();
    const insideX = lastX >= editorRect.left - 80 && lastX <= editorRect.right + 80;
    const insideY = lastY >= editorRect.top - 60 && lastY <= editorRect.bottom + 120;
    if (!insideX || !insideY) {
      lastTarget = undefined;
      hideDropIndicator();
      return;
    }
    lastTarget = blockDropTarget(editor, lastX, lastY, ids, {
      allowNest: true,
      dragStartX: startX,
      rtl,
      fallbackNearest: true,
    });
    if (lastTarget?.indicator) {
      showDropIndicator({ ...lastTarget.indicator, rtl });
    } else {
      hideDropIndicator();
    }
  };

  const cleanup = () => {
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onCancel, true);
    window.removeEventListener("keydown", onKeyDown, true);
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (dragging) {
      autoScroller?.stop();
      overlay?.remove();
      overlay = null;
      hideDropIndicator();
      delete root.dataset.dragging;
      document.body.style.removeProperty("cursor");
      setBlockStyles({});
      callbacks.onDragEnd();
    }
  };

  const onMove = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    lastX = event.clientX;
    lastY = event.clientY;
    if (!dragging) {
      if (Math.hypot(lastX - startX, lastY - startY) < DRAG_ACTIVATION_PX) return;
      dragging = true;
      callbacks.onDragStart();
      root.dataset.dragging = "true";
      document.body.style.setProperty("cursor", "grabbing");
      setBlockStyles({ source: ids });
      overlay = createDragOverlay(editor, ids, rtl);
      autoScroller = createAutoScroller(scrollParent(root));
    }
    event.preventDefault();
    autoScroller?.update(lastY);
    if (!rafId) rafId = requestAnimationFrame(updateFrame);
  };

  const onUp = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    const wasDragging = dragging;
    const target = lastTarget;
    cleanup();
    if (!wasDragging) {
      callbacks.onClick();
      return;
    }
    if (target) {
      moveBlocksTo(editor, ids, target);
      playSettle(ids);
      if (callbacks.movedLabel) announce(callbacks.movedLabel);
    }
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

/* ── Native HTML5 drag hooks (kept for ProseMirror / external fallback) ───── */

/** Call before SideMenuExtension.blockDragStart: it needs the selection as it was. */
export function blockDragStarted(editor: MaxEditorType) {
  const root = (editor.prosemirrorView.dom as HTMLElement).closest<HTMLElement>(".lx-editor");
  if (!root) return;
  finish();
  const previous = editor.prosemirrorView.state.selection;
  const editorWidth = (editor.prosemirrorView.dom as HTMLElement).querySelector(".bn-block-group")?.getBoundingClientRect().width;
  document.body.dataset.lxBlockDrag = root.dir === "rtl" ? "rtl" : "ltr";
  if (editorWidth) document.body.style.setProperty("--lx-drag-width", `${Math.round(editorWidth)}px`);
  root.dataset.dragging = "true";
  const scroller = scrollParent(root);
  active = { ids: [], root, scroller, selection: previous, stopScroll: startDocumentDragAutoScroll(scroller) };
  queueMicrotask(() => {
    if (!active) return;
    active.ids = selectedBlockIds(editor);
    setBlockStyles({ source: active.ids });
  });
}

function finish() {
  if (!active) return;
  active.stopScroll();
  delete active.root.dataset.dragging;
  setBlockStyles({});
  delete document.body.dataset.lxBlockDrag;
  document.body.style.removeProperty("--lx-drag-width");
  active = undefined;
}

/** Call after SideMenuExtension.blockDragEnd. */
export function blockDragEnded(editor: MaxEditorType, event: React.DragEvent, labels: { moved: string } = { moved: "" }) {
  const drag = active;
  finish();
  if (!drag) return;
  const cancelled = event.dataTransfer?.dropEffect === "none";
  if (cancelled) {
    const view = editor.prosemirrorView;
    if (drag.selection.$anchor.doc === view.state.doc) view.dispatch(view.state.tr.setSelection(drag.selection).setMeta("addToHistory", false));
    return;
  }
  if (!drag.ids.length) return;
  playSettle(drag.ids);
  if (labels.moved) announce(labels.moved);
}

/** Capture-phase drop handler for the editor wrapper: performs a native block drop itself. */
export function handleBlockDrop(editor: MaxEditorType, event: React.DragEvent): boolean {
  if (!active?.ids.length || !editor.prosemirrorView.dragging) return false;
  const target = blockDropTarget(editor, event.clientX, event.clientY, active.ids, { fallbackNearest: true });
  if (target === undefined) return false;
  event.preventDefault();
  event.stopPropagation();
  editor.prosemirrorView.dragging = null;
  if (target) moveBlocksTo(editor, active.ids, target);
  return true;
}
