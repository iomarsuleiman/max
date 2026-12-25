"use client";

import { useLayoutEffect, useState, type RefObject } from "react";

/** Lists up to this long are simply drawn whole. */
export const WHOLE = 80;
/** Rows drawn beyond the edge, so a flick of the wheel doesn't outrun them. */
const BEYOND = 12;
/** The window moves in steps, so scrolling redraws the list every few rows rather than every pixel. */
const STEP = 8;

export interface RowWindow {
  start: number;
  end: number;
  /** One row's height; every row has the same. */
  row: number;
}

/** The rows to draw when `top` pixels of the list are above a view `height` pixels tall. */
export function windowAt(top: number, height: number, row: number, count: number): RowWindow {
  const start = Math.floor((Math.floor(top / row) - BEYOND) / STEP) * STEP;
  const end = Math.ceil((Math.ceil((top + height) / row) + BEYOND) / STEP) * STEP;
  const first = Math.min(Math.max(0, start), count);
  return { start: first, end: Math.min(count, Math.max(first, end)), row };
}

/**
 * The window as runs of rows, with any `keep` rows outside it (being dragged, renamed or focused) as
 * runs of their own. The gaps between are drawn as empty space.
 */
export function rowRuns(count: number, { start, end }: Pick<RowWindow, "start" | "end">, keep: readonly number[]): { from: number; to: number }[] {
  const runs = [{ from: Math.min(start, count), to: Math.min(end, count) }, ...keep.filter((i) => i >= 0 && i < count).map((i) => ({ from: i, to: i + 1 }))].filter((r) => r.to > r.from).sort((a, b) => a.from - b.from);
  const out: { from: number; to: number }[] = [];
  for (const run of runs) {
    const last = out.at(-1);
    if (last && run.from <= last.to) last.to = Math.max(last.to, run.to);
    else out.push({ ...run });
  }
  return out;
}

export function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let up = el?.parentElement ?? null; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  return null;
}

const rowHeight = (list: HTMLElement) => list.querySelector<HTMLElement>("[data-row]")?.offsetHeight || 28;

/** Which rows of a long list are in view, following its scroll container. Null while it's short enough to draw whole. */
export function useRowWindow(ref: RefObject<HTMLElement | null>, count: number): RowWindow | null {
  const long = count > WHOLE;
  const [at, setAt] = useState<RowWindow>({ start: 0, end: 56, row: 28 });
  useLayoutEffect(() => {
    const list = ref.current;
    const scroller = scrollParent(list);
    if (!long || !list || !scroller) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const top = scroller.getBoundingClientRect().top - list.getBoundingClientRect().top;
      const next = windowAt(top, scroller.clientHeight, rowHeight(list), count);
      setAt((now) => (now.start === next.start && now.end === next.end && now.row === next.row ? now : next));
    };
    const soon = () => (frame ||= requestAnimationFrame(read));
    read();
    scroller.addEventListener("scroll", soon, { passive: true });
    // Sections above growing or folding move the list without a scroll.
    const sizes = new ResizeObserver(soon);
    sizes.observe(scroller);
    for (const child of scroller.children) sizes.observe(child);
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", soon);
      sizes.disconnect();
    };
  }, [ref, long, count]);
  return long ? at : null;
}

/** Scrolls just enough to show row `index`, whether or not it's drawn. */
export function revealRow(list: HTMLElement | null, index: number) {
  const scroller = scrollParent(list);
  if (!list || !scroller) return;
  const row = rowHeight(list);
  const view = scroller.getBoundingClientRect();
  const top = list.getBoundingClientRect().top + index * row;
  if (top < view.top) scroller.scrollTop -= view.top - top;
  else if (top + row > view.bottom) scroller.scrollTop += top + row - view.bottom;
}
