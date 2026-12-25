"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ImagePlus, MessageSquare, SmilePlus } from "@/components/icons";
import { BadgeCheck } from "@/components/icons";
import { requestInlineComment } from "./CommentsPanel";
import { Skeleton, cn } from "@/components/ui";
import { useUploader } from "@/lib/client/upload";
import { settleEdit, showEdit, useLivePage } from "@/lib/client/pageEdits";
import type { PageRow } from "@/lib/client/types";
import { CoverPicker, IconPicker } from "./pickers";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { PageCover } from "./PageCover";
import { PageIcon } from "@/components/workspace/PageIcon";

const uncoveredPadding = "pt-14 max-sm:pt-8";

export function PageHeaderSkeleton() {
  return (
    <div className={cn("mx-auto w-full max-w-[760px] px-4 sm:px-12", uncoveredPadding)} aria-hidden>
      <div className="h-8 max-md:h-12" />
      <div className="mt-1 flex h-12 items-center max-sm:h-[38.4px]">
        <Skeleton className="h-8 w-2/3" />
      </div>
    </div>
  );
}

export function PageHeader({ page, readOnly, onEnter, widthClass, children }: { page: PageRow; readOnly: boolean; onEnter: () => void; widthClass: string; children?: ReactNode }) {
  const { call } = useWorkspace();
  const upload = useUploader();
  const [title, setTitle] = useState(page.title);
  const editing = useRef(false);
  const pendingTitle = useRef<string | null>(null);
  const savingTitle = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);

  // Follow remote renames unless the title is being edited or a local rename is still saving.
  useEffect(() => {
    if (!editing.current && pendingTitle.current === null) setTitle(page.title);
  }, [page.title]);

  // A page you just made is ready to type in: the cursor starts in its title, or in the page itself
  // if it already has one (made from a search, say).
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current) return;
    arrived.current = true;
    const url = new URL(window.location.href);
    if (readOnly || !url.searchParams.has("new")) return;
    // Taken off the address, so a reload or a copied link doesn't move anyone's cursor. A null state
    // tells Next about the change (it ignores entries carrying its own).
    url.searchParams.delete("new");
    window.history.replaceState(null, "", url);
    if (page.title) onEnter();
    else ref.current?.focus({ preventScroll: true });
  }, [readOnly, page.title, onEnter]);

  const flushTitle = useCallback(
    async (value?: string) => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      const next = value ?? pendingTitle.current;
      if (next === null || savingTitle.current !== null) return;
      savingTitle.current = next;
      try {
        await call("pages.update", { id: page._id, title: next });
      } catch (err) {
        notifyError(err, "Couldn't save the title.");
      } finally {
        savingTitle.current = null;
        settleEdit(page._id, { title: next });
        if (pendingTitle.current === next) pendingTitle.current = null;
        else if (pendingTitle.current !== null && !timer.current) void flushTitle();
      }
    },
    [page._id, call],
  );

  const save = (value: string) => {
    pendingTitle.current = value;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flushTitle(value), 350);
  };

  useEffect(
    () => () => {
      if (pendingTitle.current !== null) void flushTitle();
    },
    [flushTitle],
  );

  const update = (patch: Record<string, unknown>) => call("pages.update", { id: page._id, ...patch }).catch((e) => notifyError(e));
  // The page and every list it's in change at once; if it can't be saved, they go back and say why.
  const { icon } = useLivePage(page);
  const setIcon = (next: string | null) => {
    showEdit(page._id, { icon: next });
    void update({ icon: next }).finally(() => settleEdit(page._id, { icon: next }));
  };
  const cover = page.cover;

  return (
    <div className="max-page-header group/header relative">
      {cover && <PageCover key={cover} page={page} readOnly={readOnly} />}
      <div className={cn("mx-auto px-4 sm:px-12", widthClass, cover ? "pt-0" : uncoveredPadding)}>
        {icon && (
          <div className={cn("relative z-[1]", !readOnly && "min-h-20", cover && "-mt-10")}>
            {readOnly ? (
              <PageIcon icon={icon} size={72} />
            ) : (
              <IconPicker
                trigger={
                  <button type="button" aria-label="Change icon" className="rounded-lg p-1 hover:bg-hover">
                    <PageIcon icon={icon} size={72} />
                  </button>
                }
                pageId={page._id}
                onPick={setIcon}
                onRemove={() => setIcon(null)}
              />
            )}
          </div>
        )}
        {!readOnly && (
          <div className="flex h-8 max-md:h-auto max-md:min-h-12 max-md:flex-wrap items-center gap-1 pt-2 opacity-0 transition-opacity focus-within:opacity-100 group-hover/header:opacity-100 max-md:opacity-100 touch:opacity-100">
            {!icon && (
              <IconPicker
                trigger={
                  <button type="button" className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] text-fg-3 hover:bg-hover hover:text-fg-2">
                    <SmilePlus className="size-4" /> Add icon
                  </button>
                }
                pageId={page._id}
                onPick={setIcon}
              />
            )}
            {page.kind === "page" && !page.isTemplate && (
              <button type="button" onClick={() => requestInlineComment(page._id)} className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] text-fg-3 hover:bg-hover hover:text-fg-2">
                <MessageSquare className="size-4" /> Add comment
              </button>
            )}
            {!cover && (
              <CoverPicker
                trigger={
                  <button type="button" className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] text-fg-3 hover:bg-hover hover:text-fg-2">
                    <ImagePlus className="size-4" /> Add cover
                  </button>
                }
                onPick={(c) => update({ cover: c })}
                onUpload={async (f) => { await update({ cover: await upload(f, page._id) }); }}
              />
            )}
          </div>
        )}
        {/* The box grows with the title through CSS (a hidden copy of the text sizes it), never by
            collapsing and re-measuring, which made iOS jump the page and fight text selection. */}
        <div className="page-title-grow" data-value={`${title || (page.kind === "database" ? "Untitled database" : "Untitled")} `}>
        <textarea
          ref={ref}
          value={title}
          readOnly={readOnly}
          rows={1}
          dir="auto"
          aria-label="Page title"
          placeholder={page.kind === "database" ? "Untitled database" : "Untitled"}
          onFocus={() => (editing.current = true)}
          onBlur={() => {
            editing.current = false;
            if (pendingTitle.current !== null) void flushTitle();
          }}
          onChange={(e) => {
            const v = e.target.value.replace(/\n/g, "");
            setTitle(v);
            showEdit(page._id, { title: v });
            save(v);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.blur();
              onEnter();
            }
          }}
          className="block w-full resize-none overflow-hidden bg-transparent text-fg outline-none placeholder:text-fg-3/60"
        />
        </div>
        {page.verification && <VerifiedBadge v={page.verification} />}
        {children}
      </div>
    </div>
  );
}

/** Wiki verification: who vouches for this page, its document owner & reviewer, and until when. */
function VerifiedBadge({ v }: { v: { byName: string | null; until: number; ownerName?: string | null; reviewerName?: string | null } }) {
  const [openedAt] = useState(() => Date.now());
  const expired = v.until < openedAt;
  const roles = [v.ownerName ? `Owner: ${v.ownerName}` : null, v.reviewerName ? `Reviewer: ${v.reviewerName}` : null].filter(Boolean).join(" · ");
  return (
    <p className={`mt-1 inline-flex flex-wrap items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12.5px] ${expired ? "bg-warning-soft text-fg" : "bg-success-soft text-fg"}`}>
      <BadgeCheck className="size-3.5 shrink-0" aria-hidden />
      <span>{expired ? `Verification expired ${new Date(v.until).toLocaleDateString()}: review this page` : `Verified by ${v.byName ?? "a teammate"} until ${new Date(v.until).toLocaleDateString()}`}</span>
      {roles && <span className="text-fg-2">· {roles}</span>}
    </p>
  );
}
