"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, MessageSquare, MoreHorizontal, Pencil, RotateCcw, SmilePlus, Trash2, X } from "@/components/icons";
import { toast } from "sonner";
import { Button, IconButton, Menu, MenuContent, MenuItem, MenuTrigger, Skeleton, Textarea, cn, confirmAction } from "@/components/ui";
import { useOp } from "@/lib/client/data";
import { dateTime, timeAgo } from "@/lib/client/format";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { Avatar } from "@/components/workspace/Sidebar";
import { useWorkspaces } from "@/components/workspace/Workspaces";
import { can, usePageAccess } from "@/components/share/access";

export interface CommentView {
  _id: string;
  pageId: string;
  blockId: string | null;
  body: string;
  resolvedAt: number | null;
  createdAt: number;
  updatedAt: number;
  source: "ui" | "mcp";
  blockExcerpt: string | null;
  blockMissing: boolean;
  authorId?: string | null;
  authorName?: string | null;
  authorImage?: string | null;
  parentId?: string | null;
  reactions?: Record<string, string[]>;
  mentions?: string[];
}

const QUICK_REACTIONS = ["👍", "❤️", "🎉", "👀", "✅", "😄"];
type Person = { id: string; name: string; image: string | null };

export interface CommentsData {
  comments: CommentView[];
  openCount: number;
  resolvedCount: number;
}

/** Ask the open page to show comments, optionally starting a comment on a block. */
export function requestComment(pageId: string, blockId: string | null = null) {
  document.dispatchEvent(new CustomEvent("max:comment", { detail: { pageId, blockId } }));
}

/** Reveal and focus the Notion-style inline page comment bar right under the page title. */
export function requestInlineComment(pageId: string) {
  document.dispatchEvent(new CustomEvent("max:inline-comment", { detail: { pageId } }));
}

export function useCommentCount(pageId: string, skip = false) {
  const q = useOp<{ openCount: number }>("comments.list", skip ? "skip" : { pageId });
  return q.data?.openCount ?? 0;
}

/** Shared author resolution & reaction strip used by both InlinePageComments and CommentsPanel. */
function useCommentHelpers() {
  const ws = useWorkspace();
  const access = usePageAccess();
  const canComment = can(access, "comment");
  const isMine = (c: CommentView) => (c.authorId ? c.authorId === access.you : !access.shared);
  const authorOf = (c: CommentView) =>
    isMine(c) ? (ws.settings?.displayName || ws.identity.name || "You") : c.authorName || (c.authorId ? "Someone" : access.ownerName || "Page owner");
  const avatarOf = (c: CommentView) => (isMine(c) ? (ws.identity.imageUrl ?? null) : (c.authorImage ?? null));
  const myName = ws.settings?.displayName || ws.identity.name || "You";
  const myImage = ws.identity.imageUrl ?? null;
  const react = (c: CommentView, emoji: string) => ws.call("comments.react", { id: c._id, emoji }).catch((e) => notifyError(e));
  return { ws, access, canComment, isMine, authorOf, avatarOf, myName, myImage, react };
}

function CommentReactions({ c, canComment, me, onReact }: { c: CommentView; canComment: boolean; me?: string; onReact: (c: CommentView, emoji: string) => void }) {
  const entries = Object.entries(c.reactions ?? {});
  if (!entries.length && !canComment) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      {entries.map(([emoji, who]) => (
        <button
          key={emoji}
          type="button"
          disabled={!canComment}
          aria-pressed={!!me && who.includes(me)}
          onClick={() => onReact(c, emoji)}
          className={cn(
            "inline-flex h-6 items-center gap-1 rounded-full px-1.5 text-[12px] shadow-[inset_0_0_0_1px_var(--line)] hover:bg-hover",
            me && who.includes(me) && "bg-accent-soft shadow-[inset_0_0_0_1px_var(--accent)]",
          )}
        >
          <span aria-hidden>{emoji}</span>
          <span className="tabular-nums">{who.length}</span>
          <span className="sr-only">reacted with {emoji}</span>
        </button>
      ))}
      {canComment && (
        <Menu>
          <MenuTrigger asChild>
            <IconButton label="Add reaction" size="xs">
              <SmilePlus className="size-3.5" />
            </IconButton>
          </MenuTrigger>
          <MenuContent align="start">
            <div className="flex gap-0.5 p-1">
              {QUICK_REACTIONS.map((e) => (
                <button key={e} type="button" aria-label={`React with ${e}`} onClick={() => onReact(c, e)} className="grid size-8 place-items-center rounded-md text-[16px] hover:bg-hover">
                  {e}
                </button>
              ))}
            </div>
          </MenuContent>
        </Menu>
      )}
    </div>
  );
}

/**
 * Notion-style inline page comments sitting directly below the page title.
 * Shows automatically when the page has open page-level comments, or on demand via "Add comment".
 */
export function InlinePageComments({
  pageId,
  data,
  onOpenPanel,
}: {
  pageId: string;
  data?: CommentsData;
  onOpenPanel: () => void;
}) {
  const { ws, access, canComment, isMine, authorOf, avatarOf, myName, myImage, react } = useCommentHelpers();
  const [composerOpen, setComposerOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [replyFor, setReplyFor] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const replyRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onInline = (e: Event) => {
      const d = (e as CustomEvent<{ pageId: string }>).detail;
      if (d.pageId !== pageId) return;
      setComposerOpen(true);
      requestAnimationFrame(() => inputRef.current?.focus());
    };
    document.addEventListener("max:inline-comment", onInline);
    return () => document.removeEventListener("max:inline-comment", onInline);
  }, [pageId]);

  const all = data?.comments ?? [];
  const topLevel = all.filter((c) => !c.blockId && !c.parentId && !c.resolvedAt);
  const blockCount = all.filter((c) => !!c.blockId && !c.parentId && !c.resolvedAt).length;
  const resolvedCount = data?.resolvedCount ?? 0;
  const repliesTo = (id: string) => all.filter((c) => c.parentId === id);

  if (!composerOpen && topLevel.length === 0) return null;

  const submitTopLevel = async () => {
    const body = draft.trim();
    if (!body || busy) return;
    setBusy(true);
    try {
      await ws.call("comments.add", { pageId, blockId: null, body });
      setDraft("");
    } catch (err) {
      notifyError(err, "Couldn't add the comment.");
    } finally {
      setBusy(false);
    }
  };

  const submitReply = async (parentId: string) => {
    const body = replyText.trim();
    if (!body || busy) return;
    setBusy(true);
    try {
      await ws.call("comments.add", { pageId, blockId: null, parentId, body });
      setReplyText("");
      setReplyFor(null);
    } catch (err) {
      notifyError(err, "Couldn't add the reply.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Page comments" className="mt-2 border-b border-line pb-3">
      {topLevel.length > 0 && (
        <ul className="mb-2 grid gap-2.5">
          {topLevel.map((c) => {
            const replies = repliesTo(c._id);
            return (
              <li key={c._id} className="group/comment rounded-lg px-1 py-1 transition-colors hover:bg-hover/40">
                <div className="flex items-start gap-2.5">
                  <Avatar name={authorOf(c)} url={avatarOf(c)} size={22} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-medium text-fg">{authorOf(c)}</span>
                      <span className="text-[11.5px] text-fg-3" title={dateTime(c.createdAt)}>
                        {timeAgo(c.createdAt)}
                        {c.updatedAt > c.createdAt + 1000 ? " · edited" : ""}
                      </span>
                      <div className="ms-auto flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/comment:opacity-100">
                        {canComment && (
                          <IconButton
                            label="Resolve comment"
                            size="xs"
                            onClick={() => ws.call("comments.resolve", { id: c._id, resolved: true }).catch((e) => notifyError(e))}
                          >
                            <Check className="size-3.5" />
                          </IconButton>
                        )}
                        {(isMine(c) || can(access, "full_access")) && (
                          <Menu>
                            <MenuTrigger asChild>
                              <IconButton label="Comment actions" size="xs">
                                <MoreHorizontal className="size-3.5" />
                              </IconButton>
                            </MenuTrigger>
                            <MenuContent align="end">
                              {isMine(c) && (
                                <MenuItem icon={<Pencil />} onSelect={() => (setEditing(c._id), setEditText(c.body))}>
                                  Edit
                                </MenuItem>
                              )}
                              <MenuItem
                                icon={<Trash2 />}
                                danger
                                onSelect={async () => {
                                  if (!(await confirmAction({ title: "Delete this comment?", body: <p>It&apos;s removed for good. Resolve it instead to keep it out of the way.</p>, confirmLabel: "Delete comment", tone: "danger" }))) return;
                                  ws.call("comments.delete", { id: c._id, confirm: true }).then(() => toast.success("Comment deleted")).catch((e) => notifyError(e));
                                }}
                              >
                                Delete
                              </MenuItem>
                            </MenuContent>
                          </Menu>
                        )}
                      </div>
                    </div>

                    {editing === c._id ? (
                      <form
                        className="mt-1 grid gap-1.5"
                        onSubmit={async (e) => {
                          e.preventDefault();
                          try {
                            await ws.call("comments.update", { id: c._id, body: editText });
                            setEditing(null);
                          } catch (err) {
                            notifyError(err);
                          }
                        }}
                      >
                        <Textarea autoFocus rows={2} value={editText} onChange={(e) => setEditText(e.target.value)} aria-label="Edit comment" onKeyDown={(e) => e.key === "Escape" && setEditing(null)} />
                        <div className="flex justify-end gap-1.5">
                          <Button size="xs" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                          <Button size="xs" variant="primary" type="submit">Save</Button>
                        </div>
                      </form>
                    ) : (
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-fg">{c.body}</p>
                    )}

                    <CommentReactions c={c} canComment={canComment} me={access.you} onReact={react} />

                    {replies.length > 0 && (
                      <div className="mt-2 grid gap-2 border-s-2 border-line ps-3">
                        {replies.map((r) => (
                          <div key={r._id} className="group/reply">
                            <div className="flex items-center gap-1.5">
                              <Avatar name={authorOf(r)} url={avatarOf(r)} size={18} />
                              <span className="truncate text-[12.5px] font-medium text-fg">{authorOf(r)}</span>
                              <span className="text-[11.5px] text-fg-3" title={dateTime(r.createdAt)}>
                                {timeAgo(r.createdAt)}
                              </span>
                              {(isMine(r) || can(access, "full_access")) && (
                                <IconButton
                                  label="Delete reply"
                                  size="xs"
                                  className="ms-auto opacity-0 group-hover/reply:opacity-100"
                                  onClick={() => ws.call("comments.delete", { id: r._id, confirm: true }).catch((e) => notifyError(e))}
                                >
                                  <Trash2 className="size-3" />
                                </IconButton>
                              )}
                            </div>
                            <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-fg">{r.body}</p>
                            <CommentReactions c={r} canComment={canComment} me={access.you} onReact={react} />
                          </div>
                        ))}
                      </div>
                    )}

                    {canComment && (
                      replyFor === c._id ? (
                        <form
                          className="mt-2 flex items-center gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void submitReply(c._id);
                          }}
                        >
                          <Avatar name={myName} url={myImage} size={18} />
                          <input
                            ref={replyRef}
                            autoFocus
                            value={replyText}
                            onChange={(e) => setReplyText(e.target.value)}
                            placeholder="Reply…"
                            aria-label="Reply to comment"
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                setReplyFor(null);
                                setReplyText("");
                              }
                            }}
                            className="h-7 min-w-0 flex-1 rounded-md bg-surface-2/80 px-2 text-[13px] text-fg outline-none shadow-[inset_0_0_0_1px_var(--line)] focus:shadow-[inset_0_0_0_1px_var(--accent)] placeholder:text-fg-3"
                          />
                          <button
                            type="submit"
                            disabled={busy || !replyText.trim()}
                            aria-label="Send reply"
                            className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-white disabled:opacity-35"
                          >
                            <ArrowUp className="size-3.5" />
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setReplyFor(c._id);
                            setReplyText("");
                            requestAnimationFrame(() => replyRef.current?.focus());
                          }}
                          className="mt-1 text-[12px] text-fg-3 hover:text-fg-2"
                        >
                          Reply{replies.length ? ` · ${replies.length}` : ""}
                        </button>
                      )
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {canComment && (
        <form
          className="flex items-start gap-2.5 pt-0.5"
          onSubmit={(e) => {
            e.preventDefault();
            void submitTopLevel();
          }}
        >
          <span className="mt-0.5 shrink-0">
            <Avatar name={myName} url={myImage} size={22} />
          </span>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Add a comment…"
              aria-label="Add a comment"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void submitTopLevel();
                } else if (e.key === "Escape" && !draft.trim()) {
                  setComposerOpen(false);
                }
              }}
              className="max-h-32 min-h-[26px] min-w-0 flex-1 resize-none bg-transparent py-0.5 text-[13.5px] leading-relaxed text-fg outline-none placeholder:text-fg-3"
            />
            {draft.trim() ? (
              <button
                type="submit"
                disabled={busy}
                aria-label="Post comment"
                className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-white transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                <ArrowUp className="size-3.5" />
              </button>
            ) : (blockCount > 0 || resolvedCount > 0) ? (
              <button
                type="button"
                onClick={onOpenPanel}
                className="shrink-0 rounded px-1.5 py-0.5 text-[12px] text-fg-3 hover:bg-hover hover:text-fg-2"
              >
                {blockCount > 0 ? `${blockCount} on blocks` : `${resolvedCount} resolved`}
              </button>
            ) : composerOpen && topLevel.length === 0 ? (
              <IconButton label="Hide comment box" size="xs" onClick={() => setComposerOpen(false)}>
                <X className="size-3.5" />
              </IconButton>
            ) : null}
          </div>
        </form>
      )}
    </section>
  );
}

/** Highlights blocks that have open comments, and lets a click on the marker open them. */
function BlockMarkers({ comments, onOpen }: { comments: CommentView[]; onOpen: (blockId: string) => void }) {
  const ids = [...new Set(comments.filter((c) => c.blockId && !c.resolvedAt).map((c) => c.blockId!))];
  useEffect(() => {
    const style = document.createElement("style");
    style.dataset.maxComments = "";
    style.textContent = ids
      .map((id) => `.lx-editor .bn-block-outer[data-id="${CSS.escape(id)}"] > .bn-block > .bn-block-content { background: color-mix(in oklch, var(--warning) 10%, transparent); box-shadow: inset 2px 0 0 color-mix(in oklch, var(--warning) 70%, transparent); border-radius: 3px; cursor: text; }`)
      .join("\n");
    document.head.appendChild(style);
    const onClick = (e: MouseEvent) => {
      const outer = (e.target as HTMLElement).closest?.(".bn-block-outer") as HTMLElement | null;
      const id = outer?.dataset.id;
      if (id && ids.includes(id) && e.altKey) onOpen(id);
    };
    document.addEventListener("click", onClick);
    return () => {
      style.remove();
      document.removeEventListener("click", onClick);
    };
  }, [ids.join(","), onOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

export function CommentsPanel({ pageId, open, onClose, focusBlock, prefetched }: { pageId: string; open: boolean; onClose: () => void; focusBlock: { blockId: string | null; nonce: number } | null; prefetched?: CommentsData }) {
  const { ws, access, canComment, isMine, authorOf, avatarOf, react } = useCommentHelpers();
  const [showResolved, setShowResolved] = useState(false);
  const q = useOp<CommentsData>("comments.list", prefetched !== undefined ? "skip" : { pageId, includeResolved: true });
  const data = prefetched ?? q.data;
  const [draft, setDraft] = useState("");
  const [target, setTarget] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [busy, setBusy] = useState(false);
  const [replyTo, setReplyTo] = useState<CommentView | null>(null);
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const composer = useRef<HTMLTextAreaElement>(null);
  const inOrg = useWorkspaces().current?.kind === "organization";
  const canMention = inOrg && !access.shared && canComment;
  const people = useOp<{ people: Person[] }>("people.list", open && canMention ? {} : "skip").data?.people ?? [];
  const mentionQuery = /(?:^|\s)@([\p{L}\p{N}._-]{0,24})$/u.exec(draft)?.[1];
  const suggestions = !canMention || mentionQuery === undefined ? [] : people.filter((p) => p.name.toLowerCase().includes(mentionQuery.toLowerCase())).slice(0, 6);
  const pickMention = (p: Person) => {
    setDraft((d) => d.replace(/@([\p{L}\p{N}._-]{0,24})$/u, `@${p.name} `));
    setMentionIds((ids) => [...new Set([...ids, p.id])]);
    composer.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!focusBlock) return;
    setTarget(focusBlock.blockId);
    requestAnimationFrame(() => composer.current?.focus());
  }, [focusBlock]);

  const all = data?.comments ?? [];
  const shown = all.filter((c) => !c.parentId && (showResolved || !c.resolvedAt));
  const repliesTo = (id: string) => all.filter((c) => c.parentId === id);
  const targetExcerpt = target ? (all.find((c) => c.blockId === target)?.blockExcerpt ?? blockText(target)) : null;

  const send = async () => {
    if (!draft.trim()) return;
    setBusy(true);
    try {
      const mentions = canMention ? mentionIds.filter((id) => draft.includes(`@${people.find((p) => p.id === id)?.name ?? "\u0000"}`)) : [];
      await ws.call("comments.add", { pageId, blockId: replyTo ? null : target, body: draft, ...(replyTo ? { parentId: replyTo._id } : {}), ...(mentions.length ? { mentions } : {}) });
      setDraft("");
      setTarget(null);
      setReplyTo(null);
      setMentionIds([]);
    } catch (err) {
      notifyError(err, "Couldn't add the comment. Your text is still here.");
    } finally {
      setBusy(false);
    }
  };
  const scrollToBlock = (blockId: string) => document.querySelector(`.lx-editor [data-id="${CSS.escape(blockId)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });

  return (
    <>
      <BlockMarkers comments={all} onOpen={(id) => (setTarget(id), composer.current?.focus())} />
      {open && (
        <>
        <button type="button" aria-label="Close comments" onClick={onClose} className="fixed inset-0 z-30 bg-[var(--scrim)] lg:hidden" />
        <aside aria-label="Comments" className="flex w-80 shrink-0 flex-col border-s border-line bg-surface max-lg:fixed max-lg:inset-y-0 max-lg:end-0 max-lg:z-40 max-lg:w-[min(360px,100vw)] max-lg:shadow-dialog">
          <div className="flex items-center gap-2 px-3 pb-2 pt-3">
            <MessageSquare className="size-4 text-fg-3" />
            <h2 className="text-[14px] font-semibold">Comments</h2>
            {(data?.resolvedCount ?? 0) > 0 && (
              <button type="button" aria-pressed={showResolved} onClick={() => setShowResolved(!showResolved)} className="ms-auto rounded px-1.5 py-0.5 text-[12px] text-fg-3 hover:bg-hover hover:text-fg-2">
                {showResolved ? "Hide resolved" : `Show resolved (${data!.resolvedCount})`}
              </button>
            )}
            <IconButton label="Close comments" shortcut="⌘⇧M" className={cn(!(data?.resolvedCount ?? 0) && "ms-auto")} onClick={onClose}>
              <X className="size-4" />
            </IconButton>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3">
            {!data ? (
              <Skeleton className="h-16" />
            ) : !shown.length ? (
              <p className="px-1 py-6 text-center text-[13px] leading-relaxed text-fg-3">
                No {showResolved ? "" : "open "}comments. Add a note to the page below, or use a block&apos;s ⋮⋮ menu → Comment.
              </p>
            ) : (
              <ul className="grid gap-2 pb-3">
                {shown.map((c) => (
                  <li key={c._id} className={cn("rounded-lg bg-overlay p-2.5 shadow-[0_0_0_1px_var(--line)]", c.resolvedAt && "opacity-70")}>
                    {c.blockId && (
                      <button type="button" onClick={() => scrollToBlock(c.blockId!)} disabled={c.blockMissing} className="mb-1.5 block w-full truncate border-s-2 border-warning ps-2 text-start text-[12px] text-fg-3 hover:text-fg-2 disabled:line-through">
                        {c.blockMissing ? "Block was deleted" : c.blockExcerpt || "Block"}
                      </button>
                    )}
                    <div className="mb-1 flex items-center gap-1.5">
                      <Avatar name={authorOf(c)} url={avatarOf(c)} size={20} />
                      <span className="truncate text-[12.5px] font-medium text-fg">{authorOf(c)}</span>
                    </div>
                    {editing === c._id ? (
                      <form
                        className="grid gap-1.5"
                        onSubmit={async (e) => {
                          e.preventDefault();
                          try {
                            await ws.call("comments.update", { id: c._id, body: editText });
                            setEditing(null);
                          } catch (err) {
                            notifyError(err);
                          }
                        }}
                      >
                        <Textarea autoFocus rows={3} value={editText} onChange={(e) => setEditText(e.target.value)} aria-label="Edit comment" onKeyDown={(e) => e.key === "Escape" && setEditing(null)} />
                        <div className="flex justify-end gap-1.5">
                          <Button size="xs" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                          <Button size="xs" variant="primary" type="submit">Save</Button>
                        </div>
                      </form>
                    ) : (
                      <p className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-fg">{c.body}</p>
                    )}
                    <div className="mt-1.5 flex items-center gap-1 text-[11.5px] text-fg-3">
                      <span title={dateTime(c.createdAt)}>
                        {c.source === "mcp" ? "From an assistant · " : ""}
                        {timeAgo(c.createdAt)}
                        {c.updatedAt > c.createdAt + 1000 && !c.resolvedAt ? " · edited" : ""}
                        {c.resolvedAt ? " · resolved" : ""}
                      </span>
                      {canComment && (
                        <IconButton
                          label={c.resolvedAt ? "Reopen" : "Resolve"}
                          size="xs"
                          className="ms-auto"
                          onClick={() => ws.call("comments.resolve", { id: c._id, resolved: !c.resolvedAt }).catch((e) => notifyError(e))}
                        >
                          {c.resolvedAt ? <RotateCcw className="size-3.5" /> : <Check className="size-3.5" />}
                        </IconButton>
                      )}
                      {(isMine(c) || can(access, "full_access")) && (
                      <Menu>
                        <MenuTrigger asChild>
                          <IconButton label="Comment actions" size="xs">
                            <MoreHorizontal className="size-3.5" />
                          </IconButton>
                        </MenuTrigger>
                        <MenuContent align="end">
                          {isMine(c) && <MenuItem icon={<Pencil />} onSelect={() => (setEditing(c._id), setEditText(c.body))}>Edit</MenuItem>}
                          <MenuItem
                            icon={<Trash2 />}
                            danger
                            onSelect={async () => {
                              if (!(await confirmAction({ title: "Delete this comment?", body: <p>It&apos;s removed for good. Resolve it instead to keep it out of the way.</p>, confirmLabel: "Delete comment", tone: "danger" }))) return;
                              ws.call("comments.delete", { id: c._id, confirm: true }).then(() => toast.success("Comment deleted")).catch((e) => notifyError(e));
                            }}
                          >
                            Delete
                          </MenuItem>
                        </MenuContent>
                      </Menu>
                      )}
                    </div>
                    <CommentReactions c={c} canComment={canComment} me={access.you} onReact={react} />
                    {repliesTo(c._id).map((r) => (
                      <div key={r._id} className="mt-2 border-s-2 border-line ps-2.5">
                        <div className="mb-0.5 flex items-center gap-1.5">
                          <Avatar name={authorOf(r)} url={avatarOf(r)} size={18} />
                          <span className="truncate text-[12.5px] font-medium text-fg">{authorOf(r)}</span>
                          <span className="text-[11.5px] text-fg-3" title={dateTime(r.createdAt)}>· {timeAgo(r.createdAt)}</span>
                          {(isMine(r) || can(access, "full_access")) && (
                            <IconButton label="Delete reply" size="xs" className="ms-auto" onClick={() => ws.call("comments.delete", { id: r._id, confirm: true }).catch((e) => notifyError(e))}>
                              <Trash2 className="size-3" />
                            </IconButton>
                          )}
                        </div>
                        <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-fg">{r.body}</p>
                        <CommentReactions c={r} canComment={canComment} me={access.you} onReact={react} />
                      </div>
                    ))}
                    {canComment && !c.resolvedAt && (
                      <button type="button" className="mt-1.5 text-[12px] text-fg-3 hover:text-fg-2 hover:underline" onClick={() => (setReplyTo(c), composer.current?.focus())}>
                        Reply{repliesTo(c._id).length ? ` · ${repliesTo(c._id).length}` : ""}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {!canComment ? (
            <p className="border-t border-line p-3 text-[12.5px] text-fg-3">You can read comments here. Ask for “Can comment” access to add your own.</p>
          ) : (
          <form className="grid gap-1.5 border-t border-line p-3" onSubmit={(e) => (e.preventDefault(), void send())}>
            {replyTo && (
              <div className="flex items-center gap-1 text-[12px] text-fg-3">
                <span className="min-w-0 flex-1 truncate border-s-2 border-accent ps-2">Replying to {authorOf(replyTo)}: {replyTo.body}</span>
                <IconButton label="Cancel reply" size="xs" onClick={() => setReplyTo(null)}>
                  <X className="size-3" />
                </IconButton>
              </div>
            )}
            {suggestions.length > 0 && (
              <ul role="listbox" aria-label="Mention someone" className="rounded-md bg-overlay p-1 shadow-[0_0_0_1px_var(--line)]">
                {suggestions.map((p) => (
                  <li key={p.id}>
                    <button type="button" role="option" aria-selected={false} onMouseDown={(e) => (e.preventDefault(), pickMention(p))} className="flex w-full items-center gap-2 rounded px-2 py-1 text-start text-[13px] hover:bg-hover">
                      <Avatar name={p.name} url={p.image} size={18} />
                      {p.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {target && !replyTo && (
              <div className="flex items-center gap-1 text-[12px] text-fg-3">
                <span className="min-w-0 flex-1 truncate border-s-2 border-warning ps-2">On: {targetExcerpt || "this block"}</span>
                <IconButton label="Comment on the page instead" size="xs" onClick={() => setTarget(null)}>
                  <X className="size-3" />
                </IconButton>
              </div>
            )}
            <Textarea
              ref={composer}
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={replyTo ? "Reply…" : `${target ? "Comment on this block…" : "Add a comment…"}${canMention ? " (@ to mention)" : ""}`}
              aria-label="New comment"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (suggestions.length) pickMention(suggestions[0]);
                  else void send();
                }
              }}
            />
            <div className="flex items-center justify-between text-[11.5px] text-fg-3">
              <span>Enter to add · Shift+Enter for a new line</span>
              <Button size="xs" variant="primary" type="submit" pending={busy} disabled={!draft.trim()}>
                Comment
              </Button>
            </div>
          </form>
          )}
        </aside>
        </>
      )}
    </>
  );
}

function blockText(blockId: string): string {
  return document.querySelector(`.lx-editor [data-id="${CSS.escape(blockId)}"] .bn-inline-content`)?.textContent?.slice(0, 120) ?? "";
}
