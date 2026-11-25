"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog as D } from "radix-ui";
import { ChevronDown, ChevronUp, ChevronsRight, Columns2, Maximize2, PanelRight, RectangleHorizontal } from "@/components/icons";
import { IconButton, Tooltip, cn } from "@/components/ui";
import { readLocal, writeLocal } from "@/lib/client/storage";
import { pageTitle } from "@/lib/client/format";
import { PageView, PageTopbarActions } from "@/components/page/PageView";
import { useWorkspace } from "./context";
import { PageIcon } from "./PageIcon";

/**
 * Side peek and center peek, like Notion: a database row (or any page) opens beside or over the
 * current page. Esc closes, ⌘/Ctrl+Enter opens it as a full page, ⌥↑/⌥↓ moves through the rows.
 */
export function PeekHost() {
  const ws = useWorkspace();
  const [lastPeek, setLastPeek] = useState(ws.peek);
  if (ws.peek && ws.peek !== lastPeek) setLastPeek(ws.peek);
  const peek = ws.peek ?? lastPeek;
  const open = ws.peek !== null;
  const [width, setWidth] = useState(() => readLocal("peek-width", 640));
  const [resizing, setResizing] = useState(false);
  const start = useRef<{ x: number; w: number } | null>(null);
  const list = ws.peekList;
  const index = peek ? list.indexOf(peek.id) : -1;
  const go = useCallback(
    (delta: number) => {
      if (!peek || index < 0) return;
      const next = list[index + delta];
      if (next) ws.openPage(next, { mode: peek.mode, list });
    },
    [peek, index, list, ws],
  );

  useEffect(() => {
    if (!open || !peek) return;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === "Enter") {
        e.preventDefault();
        ws.openPage(peek.id, { mode: "full" });
      } else if (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        go(e.key === "ArrowDown" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, peek, go, ws]);

  // Split view: the page sits beside the current one as a second pane, and the main page makes room.
  const split = peek?.mode === "split";
  useEffect(() => {
    const root = document.documentElement;
    if (open && split) root.style.setProperty("--max-split", `${Math.round(width)}px`);
    else root.style.removeProperty("--max-split");
    return () => void root.style.removeProperty("--max-split");
  }, [open, split, width]);

  if (!peek) return null;
  const center = peek.mode === "center";

  const header = (data: Parameters<NonNullable<Parameters<typeof PageView>[0]["renderHeader"]>>[0]) => (
    <header className="flex h-11 shrink-0 items-center gap-1 border-b border-line px-2">
      <Tooltip label="Close" shortcut="Esc">
        <D.Close asChild>
          <IconButton label="Close peek" size="md" tooltip={false}>
            <ChevronsRight className={cn("size-4 flip-rtl", center && "rotate-90")} />
          </IconButton>
        </D.Close>
      </Tooltip>
      <IconButton label="Open as full page" shortcut="⌘↵" size="md" onClick={() => ws.openPage(peek.id, { mode: "full" })}>
        <Maximize2 className="size-3.5" />
      </IconButton>
      <IconButton label={center ? "Switch to side peek" : "Switch to center peek"} size="md" onClick={() => ws.openPage(peek.id, { mode: center ? "side" : "center", list })}>
        {center ? <PanelRight className="size-4" /> : <RectangleHorizontal className="size-4" />}
      </IconButton>
      <IconButton label={split ? "Back to side peek" : "Open in split view"} size="md" aria-pressed={split} onClick={() => ws.openPage(peek.id, { mode: split ? "side" : "split", list })}>
        <Columns2 className="size-4" />
      </IconButton>
      {list.length > 1 && index >= 0 && (
        <>
          <IconButton label="Previous" shortcut="⌥↑" size="md" disabled={index <= 0} onClick={() => go(-1)}>
            <ChevronUp className="size-4" />
          </IconButton>
          <IconButton label="Next" shortcut="⌥↓" size="md" disabled={index >= list.length - 1} onClick={() => go(1)}>
            <ChevronDown className="size-4" />
          </IconButton>
        </>
      )}
      <span className="ms-1 flex min-w-0 items-center gap-1.5 truncate text-[13px] text-fg-2">
        <PageIcon icon={data.page.icon} kind={data.page.kind} size={14} />
        <span className="truncate">{pageTitle(data.page.title)}</span>
      </span>
      <div className="ms-auto flex shrink-0 items-center gap-1">
        <PageTopbarActions page={data.page} saveSlotId={`save-${data.page._id}`} />
      </div>
    </header>
  );

  return (
    <D.Root open={open} onOpenChange={(o) => !o && ws.closePeek()} modal={center}>
      <D.Portal>
        {center && <D.Overlay className="fixed inset-0 z-[50] bg-[var(--scrim)] max-motion-scrim" />}
        <D.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }}
          onInteractOutside={(e) => {
            // Split view stays open while you work in the other pane; close it with its button or Esc.
            if (split) return e.preventDefault();
            // In side peek, clicks on menus/toasts opened from the peek shouldn't close it.
            const t = e.target as HTMLElement;
            if (t.closest("[data-radix-popper-content-wrapper], [data-sonner-toaster], [role=dialog]")) e.preventDefault();
          }}
          tabIndex={-1}
          className={cn(
            "fixed z-[51] flex flex-col overflow-hidden bg-canvas outline-none",
            center
              ? "start-1/2 top-1/2 h-[min(92dvh,1000px)] w-[min(980px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-xl shadow-dialog max-motion-dialog rtl:translate-x-1/2"
              : split
                ? "inset-y-0 end-0 max-w-[100vw] border-s border-line max-motion-slide-end max-md:!w-full"
                : "inset-y-0 end-0 max-w-[100vw] border-s border-line shadow-dialog max-motion-slide-end max-md:!w-full",
          )}
          style={center ? undefined : { width }}
        >
          <D.Title className="sr-only">{center ? "Center peek" : split ? "Split view" : "Side peek"}</D.Title>
          {!center && (
            <div
              role="separator"
              data-peek-resizing={resizing || undefined}
              aria-orientation="vertical"
              aria-label="Resize side peek"
              aria-valuemin={420}
              aria-valuemax={1600}
              aria-valuenow={Math.round(width)}
              tabIndex={0}
              className="absolute inset-y-0 -start-1 z-10 w-2 cursor-col-resize hover:bg-accent/20 max-md:hidden"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                start.current = { x: e.clientX, w: width };
                setResizing(true);
              }}
              onPointerMove={(e) => {
                if (!start.current) return;
                const dx = (start.current.x - e.clientX) * (document.documentElement.dir === "rtl" ? -1 : 1);
                setWidth(Math.max(420, Math.min(window.innerWidth - 120, start.current.w + dx)));
              }}
              onPointerUp={() => {
                start.current = null;
                writeLocal("peek-width", width);
              }}
              onLostPointerCapture={() => {
                start.current = null;
                setResizing(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                  const w = Math.max(420, Math.min(window.innerWidth - 120, width + (e.key === "ArrowLeft" ? 40 : -40)));
                  setWidth(w);
                  writeLocal("peek-width", w);
                }
              }}
            />
          )}
          <div className="flex min-h-0 flex-1 flex-col">
            <PageView key={peek.id} pageId={peek.id} renderHeader={header} />
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
