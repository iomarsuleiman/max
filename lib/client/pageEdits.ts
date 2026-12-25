"use client";

import { useCallback, useSyncExternalStore } from "react";

/** A title or icon as you're changing it, before it has been saved. */
export interface PageEdit {
  title?: string;
  icon?: string | null;
}

const edits = new Map<string, PageEdit>();
const watchers = new Map<string, Set<() => void>>();

/** The change in progress for a page, if any. */
export const peekEdit = (id: string): PageEdit | undefined => edits.get(id);

function publish(id: string, next: PageEdit | undefined) {
  if (next && Object.keys(next).length) edits.set(id, next);
  else edits.delete(id);
  watchers.get(id)?.forEach((notify) => notify());
}

/** Shows a change everywhere the page is listed, right away. Call `settleEdit` once the server has answered. */
export function showEdit(id: string, edit: PageEdit) {
  publish(id, { ...edits.get(id), ...edit });
}

/**
 * The server's own copy takes over again: with the change if it was saved, without it if it wasn't.
 * A field changed again since then stays as it is on screen.
 */
export function settleEdit(id: string, saved: PageEdit) {
  const now = edits.get(id);
  if (!now) return;
  const left = Object.fromEntries(Object.entries(now).filter(([k, v]) => !(k in saved) || saved[k as keyof PageEdit] !== v));
  if (Object.keys(left).length !== Object.keys(now).length) publish(id, left);
}

/**
 * A page's title and icon to show, with any change in progress. Each place watches only its own page,
 * so typing a title redraws the rows that show it and not the whole sidebar. For display only: links
 * keep the saved title, so their address doesn't change with every letter.
 */
export function useLivePage(page: { _id: string; title: string; icon: string | null }): { title: string; icon: string | null } {
  const id = page._id;
  const subscribe = useCallback(
    (notify: () => void) => {
      const set = watchers.get(id) ?? new Set();
      watchers.set(id, set.add(notify));
      return () => {
        set.delete(notify);
        if (!set.size && watchers.get(id) === set) watchers.delete(id);
      };
    },
    [id],
  );
  const edit = useSyncExternalStore(subscribe, () => peekEdit(id), () => undefined);
  return { title: edit?.title ?? page.title, icon: edit?.icon === undefined ? page.icon : edit.icon };
}
