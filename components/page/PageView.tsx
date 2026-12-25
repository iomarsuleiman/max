"use client";

import { pageHref } from "@/lib/pageUrl";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { PageLink } from "@/components/workspace/PageLink";
import { useRouter } from "next/navigation";
import { activeWorkspace, rememberPlace, switchWorkspace } from "@/lib/client/workspace";
import { ArrowUpRight, Database, FileInput, FilePlus, FileQuestion, LayoutTemplate, Link2, Lock, MessageSquare, Star } from "@/components/icons";
import { toast } from "sonner";
import { Button, EmptyState, IconButton, Notice, Skeleton, cn } from "@/components/ui";
import { ShareScope, useOp, useRead, useRequestScope, useSharing } from "@/lib/client/data";
import { isOrgId } from "@/lib/client/organizations";
import { pageTitle, timeAgo } from "@/lib/client/format";
import { useAssetResolver, useUploader } from "@/lib/client/upload";
import type { DocumentGetResult, NavPage, PageGetResult, PageSummary } from "@/lib/client/types";
import { ScopedWorkspace, confirmPermanentDelete, notifyError, useWorkspace, useWorkspaceActions } from "@/components/workspace/context";
import { PageAccessProvider, can, useLinkToken, usePageAccess, type PageAccess } from "@/components/share/access";
import { JoinBanner } from "@/components/share/JoinBanner";
import { ShareMenu } from "@/components/share/ShareMenu";
import { DuplicateShared } from "@/components/share/DuplicateShared";
import { PresenceStack } from "@/components/share/Presence";
import { SHARING_ENABLED } from "@/lib/config";
import type { ShareLevel, SiteRow } from "@/lib/domain/types";
import { Topbar } from "@/components/workspace/Topbar";
import { PageIcon } from "@/components/workspace/PageIcon";
import type { MaxEditorType, PageRef } from "@/components/editor/blocks";
import { EditorCrashBoundary } from "@/components/editor/EditorErrorBoundary";
import { focusEditorStart } from "@/components/editor/focusEnd";
import { PageHeader, PageHeaderSkeleton } from "./PageHeader";
import { PageOptions } from "./PageOptions";
import { SaveStatus } from "./SaveStatus";
import { ImageDetailsDialog } from "./ImageDetailsDialog";
import { useDocumentSync, type RecoveryDraft } from "./useDocumentSync";
import { useLiveRoom } from "./useLiveRoom";
import { ReviewBanner, ReviewMenu, usePageReviews } from "./Reviews";
import { SyncedContent } from "./SyncedContent";
import { CommentsPanel, InlinePageComments, requestComment, type CommentsData } from "./CommentsPanel";
import { PageActivityPopover } from "./PageActivityPopover";
import { requestEditorFocus, takeEditorFocusRequest } from "@/lib/client/editorFocus";
import { registerEditor } from "@/lib/client/saveFlush";
import { DocumentOutline } from "./DocumentOutline";
import { ButterflyLoader } from "@/components/brand/Logo";

const loadMaxEditor = () => import("@/components/editor/MaxEditor");
const MaxEditor = dynamic(loadMaxEditor, {
  ssr: false,
  loading: () => <EditorSkeleton />,
});
const RecordProperties = dynamic(() => import("@/components/database/RecordProperties").then((m) => m.RecordProperties), { ssr: false, loading: () => <div className="mb-4 h-24" aria-hidden /> });
const PageActivityDrawer = dynamic(() => import("./PageActivityDrawer").then((m) => m.PageActivityDrawer), { ssr: false });
const FormBuilder = dynamic(() => import("@/components/forms/FormBuilder").then((m) => m.FormBuilder), { loading: () => <EditorSkeleton /> });
const ChartBlockView = dynamic(() => import("@/components/charts/ChartBlockView").then((m) => m.ChartBlockView), { loading: () => <div className="flex h-48 items-center justify-center rounded-xl border border-line bg-surface"><ButterflyLoader className="size-5 text-fg-3" label="Loading chart" /></div> });
const QuestionBlockView = dynamic(() => import("@/components/forms/QuestionBlockView").then((m) => m.QuestionBlockView), { loading: () => <div className="flex h-36 items-center justify-center rounded-xl border border-line bg-surface"><ButterflyLoader className="size-5 text-fg-3" label="Loading question" /></div> });
const FormEmbedView = dynamic(() => import("@/components/forms/FormEmbedView").then((m) => m.FormEmbedView), { loading: () => <div className="flex h-36 items-center justify-center rounded-xl border border-line bg-surface"><ButterflyLoader className="size-5 text-fg-3" label="Loading form" /></div> });
const DatabaseView = dynamic(() => import("@/components/database/DatabaseView").then((m) => m.DatabaseView), {
  ssr: false,
  loading: () => <EditorSkeleton />,
});

function EditorSkeleton() {
  return (
    <div className="grid min-h-[40vh] content-start gap-3 py-2" role="status" aria-label="Loading content">
      <Skeleton className="w-11/12" />
      <Skeleton className="w-4/5" />
      <Skeleton className="w-2/3" />
    </div>
  );
}

function PageLoading({ embedded }: { embedded: boolean }) {
  return (
    <>
      {!embedded && <Topbar crumbs={[]} />}
      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto" id={embedded ? undefined : "page-scroll"}>
          <PageHeaderSkeleton />
          <div className="mx-auto w-full max-w-[760px] px-4 pb-24 sm:px-12">
            <EditorSkeleton />
          </div>
        </div>
      </div>
    </>
  );
}

interface AccessInfo {
  you: string;
  level: ShareLevel | "owner";
  ownerId: string;
  /** Set when you reach the page as a member of the organization that owns it. */
  orgId?: string | null;
  ownerName: string | null;
  rootId: string | null;
  invite: PageAccess["invite"];
}

/**
 * Opens a page: your own directly, or one shared with you inside a share scope, where every
 * operation is checked against your level on the server (see lib/domain/sharing.ts).
 */
export function PageView(props: { pageId: string; renderHeader?: (data: PageGetResult) => React.ReactNode }) {
  const linkToken = useLinkToken();
  const access = useSharing<AccessInfo>("access", { pageId: props.pageId, linkToken });
  const level = access.data?.level;
  const scope = useMemo(() => (level && level !== "owner" ? { pageId: props.pageId, linkToken } : null), [level, props.pageId, linkToken]);
  // A page of yours, or of an organization you belong to, that lives in another workspace than the
  // one open here (a link from a teammate, a bookmark): open that workspace at this page.
  const home = level === "owner" && access.data ? (access.data.orgId ?? (access.data.ownerId.includes("~") ? access.data.ownerId.split("~")[1] : null)) : undefined;
  // Only while you're still where you opened it: the answer can arrive after you've moved on to another
  // workspace, and mustn't pull you back.
  const [openedIn] = useState(() => activeWorkspace());
  useEffect(() => {
    if (home !== undefined && home !== openedIn && activeWorkspace() === openedIn) switchWorkspace(home, window.location.pathname + window.location.search);
  }, [home, openedIn]);
  if (!scope) return <PageViewInner {...props} accessPending={access.isLoading} />;
  return (
    <ShareScope value={scope}>
      <ScopedWorkspace>
        <PageAccessProvider value={{ level: level as ShareLevel, shared: true, you: access.data?.you, ownerName: access.data?.ownerName ?? null, invite: access.data?.invite ?? null }}>
          <PageViewInner {...props} />
        </PageAccessProvider>
      </ScopedWorkspace>
    </ShareScope>
  );
}

function PageViewInner({ pageId, renderHeader, accessPending }: { pageId: string; renderHeader?: (data: PageGetResult) => React.ReactNode; accessPending?: boolean }) {
  const access = usePageAccess();
  const embedded = !!renderHeader;
  const workspaceId = useRequestScope()?.workspaceId;
  const ws = useWorkspace();
  const router = useRouter();
  const slotId = useId();
  const saveSlotId = `save-${pageId}-${slotId}`;
  const q = useOp<PageGetResult>("pages.get", { id: pageId });
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentFocus, setCommentFocus] = useState<{ blockId: string | null; nonce: number } | null>(null);
  const [activityTab, setActivityTab] = useState<"updates" | "analytics" | null>(null);
  const openComments = useCallback(() => {
    setActivityTab(null);
    setCommentsOpen(true);
  }, []);
  const toggleComments = useCallback(() => {
    setCommentsOpen((o) => {
      if (!o) setActivityTab(null);
      return !o;
    });
  }, []);
  // The drawer's code loads the first time it opens; it stays mounted afterwards, so closing animates.
  const [activityOpened, setActivityOpened] = useState(false);
  const openActivity = useCallback((tab: "updates" | "analytics") => {
    setCommentsOpen(false);
    setActivityOpened(true);
    setActivityTab(tab);
  }, []);
  useEffect(() => {
    const onComment = (e: Event) => {
      const d = (e as CustomEvent<{ pageId: string; blockId: string | null; toggle?: boolean }>).detail;
      if (d.pageId !== pageId) return;
      if (d.toggle) return toggleComments();
      setActivityTab(null);
      setCommentsOpen(true);
      setCommentFocus({ blockId: d.blockId, nonce: Date.now() });
    };
    document.addEventListener("max:comment", onComment);
    return () => document.removeEventListener("max:comment", onComment);
  }, [pageId, toggleComments]);
  const page = q.data?.page;
  const knownKind = page?.kind ?? ws.byId.get(pageId)?.kind;
  const isDatabase = knownKind === "database";
  // Forms open their builder; their page document isn't shown.
  const isForm = !!(page?.form ?? ws.byId.get(pageId)?.form);
  const doc = useOp<DocumentGetResult>("documents.get", isDatabase || isForm ? "skip" : { pageId });
  const commentsEnabled = knownKind === "page" && !page?.isTemplate;
  // Load the editor chunk while the document and comments are still in flight.
  useEffect(() => {
    if (knownKind === "page") void loadMaxEditor().catch(() => undefined);
  }, [knownKind]);
  // Single comments subscription shared by both Topbar count and CommentsPanel (no duplicate queries).
  const commentsQ = useOp<CommentsData>("comments.list", commentsEnabled ? { pageId, includeResolved: true } : "skip");
  const inOrg = isOrgId(workspaceId) || isOrgId(page?.ownerId);
  const reviews = usePageReviews(pageId, !!page && !embedded && !isDatabase && !page.isTemplate && !page.archivedAt && inOrg);

  // Recents & per-page view analytics.
  const touched = useRef(false);
  useEffect(() => {
    if (!page || touched.current || page.archivedAt) return;
    if (access.shared && !access.you) return;
    touched.current = true;
    void ws.call("pages.touch", { id: pageId }).catch(() => undefined);
  }, [page, pageId, ws, access.shared, access.you]);

  useEffect(() => {
    if (!page || embedded) return;
    document.title = `${page.icon && !/^(lucide:|max-asset:|https:)/.test(page.icon) ? page.icon + " " : ""}${pageTitle(page.title)} · Max`;
    // Keep the address readable: /p/<title-words>-<id>, updated as the page is renamed.
    const canonical = pageHref(page._id, page.title);
    if (workspaceId !== undefined && !access.shared && !page.archivedAt) rememberPlace(canonical, workspaceId);
    if (window.location.pathname.startsWith("/p/") && decodeURI(window.location.pathname) !== decodeURI(canonical)) {
      window.history.replaceState(window.history.state, "", `${canonical}${window.location.search}${window.location.hash}`);
      if (!access.shared && !window.location.search) router.prefetch(canonical);
    }
  }, [page, embedded, access.shared, workspaceId, router]);

  // Keyboard shortcuts act on the open page (a peek takes precedence while it's open).
  const { setActivePageId } = ws;
  useEffect(() => {
    if (embedded) return;
    setActivePageId(pageId);
    return () => setActivePageId(null);
  }, [embedded, pageId, setActivePageId]);

  // While we're still learning whether this page was shared with you, a "not found" is premature.
  if (q.error) {
    if (accessPending) return <PageLoading embedded={embedded} />;
    return (
      <>
        <Topbar crumbs={[]} />
        {q.error.code === "NOT_FOUND" ? (
          <EmptyState icon={<FileQuestion className="size-5" />} title="This page doesn't exist" body="It may have been deleted permanently, or the link is wrong." className="mt-16">
            <Button onClick={() => router.push("/home")}>Go to my pages</Button>
            <Button variant="ghost" onClick={() => ws.setSearchOpen(true)}>
              Search pages
            </Button>
          </EmptyState>
        ) : (
          <EmptyState title="Couldn't open this page" body={q.error.message} className="mt-16">
            <Button onClick={() => location.reload()}>Try again</Button>
          </EmptyState>
        )}
      </>
    );
  }

  if (!q.data || !page || reviews.pending) return <PageLoading embedded={embedded} />;

  const data = q.data;
  const readOnly = !!page.archivedAt || page.locked || !can(access, "edit");
  // Shared pages are edited live: everyone types in the same document and sees each other's cursors.
  // `data.isShared` comes straight from `pages.get`, avoiding a blocking sequential `shares.list` round-trip.
  const isShared = access.shared || !!data.isShared;
  const live = SHARING_ENABLED && !isDatabase && !page.isTemplate && !page.archivedAt && isShared;
  const widthClass = page.fullWidth ? "max-w-none sm:px-24" : "max-w-[760px]";
  const crumbs = data.breadcrumbs.map((b) => ({ _id: b._id, title: b.title, icon: b.icon, kind: b.kind }));
  const commentsPending = !embedded && commentsQ.isLoading;
  const showStarterBar = !commentsPending && !embedded && !isDatabase && !isForm && !readOnly && !page.isTemplate && !page.databaseId && !data.children.length && doc.data && doc.data.wordCount === 0 && doc.data.blocks.length <= 1;

  return (
    <>
      {renderHeader ? (
        renderHeader(data)
      ) : (
        <Topbar crumbs={crumbs}>
          <PageTopbarActions
            page={page}
            saveSlotId={saveSlotId}
            isShared={isShared}
            breadcrumbs={data.breadcrumbs}
            wordCount={doc.data?.wordCount}
            commentCount={commentsQ.data?.openCount}
            onToggleComments={commentsEnabled ? toggleComments : undefined}
            onOpenActivity={!page.isTemplate && !page.archivedAt ? openActivity : undefined}
          />
        </Topbar>
      )}
      <div className="flex min-h-0 min-w-0 flex-1">
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto" id={embedded ? undefined : "page-scroll"}>
        {page.archivedAt && <TrashBanner data={data} />}
        {access.invite && !embedded && <JoinBanner invite={access.invite} />}
        {reviews.reviews && <ReviewBanner reviews={reviews.reviews} />}
        {page.isTemplate && (
          <div className="bg-accent-soft px-4 py-2 text-center text-[13px] text-fg">
            You&apos;re editing a template. New {page.databaseId ? "rows" : "pages"} made from it copy this content. Use {"{{today}}"} to insert the date.
          </div>
        )}
        <PageHeader key={page._id} page={page} readOnly={readOnly} widthClass={embedded ? "max-w-[760px]" : widthClass} onEnter={() => requestEditorFocus(pageId)}>
          {commentsEnabled && !embedded && <InlinePageComments pageId={pageId} data={commentsQ.data} onOpenPanel={openComments} />}
        </PageHeader>
        {/* Flex centering avoids WebKit's auto-margin offset beside an RTL scrollbar. */}
        <div className="flex min-w-0 justify-center">
        <div className={cn("min-w-0 w-full px-4 pb-24 sm:px-12", embedded && !isDatabase ? "max-w-[760px]" : widthClass)}>
          {page.locked && !page.archivedAt && (
            <p className="mb-2 inline-flex items-center gap-1.5 text-[12.5px] text-fg-3">
              <Lock className="size-3.5" /> Locked. Unlock from the ⋯ menu to edit.
            </p>
          )}
          {page.databaseId && <RecordProperties record={page} readOnly={readOnly} />}
          {isDatabase ? (
            <div className="-mx-4 sm:-mx-12">
              <DatabaseView database={page} readOnly={readOnly} />
            </div>
          ) : isForm ? (
            <FormBuilder pageId={pageId} title={page.title} readOnly={readOnly} ownerId={page.ownerId} />
          ) : doc.error ? (
            <Notice tone="danger" title="Couldn't load this page's content" action={<Button size="sm" onClick={() => location.reload()}>Reload</Button>}>
              {doc.error.message}
            </Notice>
          ) : !doc.data || commentsPending ? (
            <EditorSkeleton key="document-loading" />
          ) : (
            <DocumentEditor key={`${pageId}:${live ? "live" : "solo"}`} pageId={pageId} saveSlotId={embedded ? `save-${pageId}` : saveSlotId} doc={doc.data} readOnly={readOnly || doc.data.readOnly} smallText={page.smallText} outline={!embedded && !commentsOpen && !activityTab} live={live} />
          )}
          {showStarterBar && <PageStarterBar pageId={pageId} />}
          {!commentsPending && !isDatabase && data.children.length > 0 && <ChildPages pages={data.children} />}
          <Backlinks pageId={pageId} />
        </div>
        </div>
      </div>
      {commentsEnabled && <CommentsPanel pageId={pageId} open={commentsOpen} onClose={() => setCommentsOpen(false)} focusBlock={commentFocus} prefetched={commentsQ.data} />}
      {!embedded && activityOpened && (
        <PageActivityDrawer
          page={page}
          open={activityTab !== null}
          tab={activityTab ?? "updates"}
          onTabChange={setActivityTab}
          onClose={() => setActivityTab(null)}
          onOpenHistory={() => {
            setActivityTab(null);
            document.dispatchEvent(new CustomEvent("max:page-action", { detail: { pageId: page._id, action: "history" } }));
          }}
        />
      )}
      </div>
    </>
  );
}

/** Notion-style "Get started with" quick-start pill bar on blank editable pages. */
function PageStarterBar({ pageId }: { pageId: string }) {
  const ws = useWorkspace();
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const createInlineDatabase = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { database } = await ws.call<{ database: { _id: string } }>("databases.create", { parentId: pageId, title: "" });
      ws.setExpanded(pageId, true);
      router.push(pageHref(database._id, ""));
    } catch (err) {
      notifyError(err, "Couldn't create the database.");
    } finally {
      setBusy(false);
    }
  };

  const createSubpage = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { page } = await ws.call<{ page: { _id: string; title: string } }>("pages.create", { parentId: pageId });
      ws.setExpanded(pageId, true);
      router.push(pageHref(page._id, page.title));
    } catch (err) {
      notifyError(err, "Couldn't create the subpage.");
    } finally {
      setBusy(false);
    }
  };

  const pillClass =
    "inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface/80 px-3 text-[13px] font-medium text-fg-2 transition-colors hover:border-line-strong hover:bg-hover hover:text-fg disabled:opacity-50";

  return (
    <section aria-label="Get started" className="mt-16 border-t border-line/60 pt-4">
      <p className="mb-2.5 text-[12px] font-medium text-fg-3">Get started with</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={() => void createInlineDatabase()} className={pillClass}>
          <Database className="size-3.5 text-fg-3" aria-hidden />
          Database
        </button>
        <button type="button" disabled={busy} onClick={() => router.push(`/templates?from=${pageId}`)} className={pillClass}>
          <LayoutTemplate className="size-3.5 text-fg-3" aria-hidden />
          Templates
        </button>
        <button type="button" disabled={busy} onClick={() => void createSubpage()} className={pillClass}>
          <FilePlus className="size-3.5 text-fg-3" aria-hidden />
          Subpage
        </button>
        <button type="button" disabled={busy} onClick={() => ws.setImportOpen(true)} className={pillClass}>
          <FileInput className="size-3.5 text-fg-3" aria-hidden />
          Import
        </button>
      </div>
    </section>
  );
}

export function PageTopbarActions({
  page,
  saveSlotId,
  isShared: isSharedProp,
  breadcrumbs,
  wordCount,
  commentCount: commentCountProp,
  onToggleComments,
  onOpenActivity,
}: {
  page: PageGetResult["page"];
  saveSlotId: string;
  isShared?: boolean;
  breadcrumbs?: PageGetResult["breadcrumbs"];
  wordCount?: number;
  commentCount?: number;
  onToggleComments?: () => void;
  onOpenActivity?: (tab: "updates" | "analytics") => void;
}) {
  const { activePageId } = useWorkspace();
  const access = usePageAccess();
  const read = useRead();
  const workspaceId = useRequestScope()?.workspaceId;
  const linkToken = useLinkToken();
  const commentCount = commentCountProp ?? 0;
  // Owners only need presence (and its heartbeats) once the page is actually shared.
  const ownShares = useOp<{ direct: unknown[]; inherited: unknown[]; link: unknown }>("shares.list", isSharedProp === undefined && SHARING_ENABLED && !access.shared && !page.isTemplate ? { pageId: page._id } : "skip");
  const isShared = isSharedProp ?? (access.shared || !!(ownShares.data && (ownShares.data.direct.length || ownShares.data.inherited.length || ownShares.data.link)));
  const inOrg = isOrgId(workspaceId) || isOrgId(page.ownerId);
  const copyLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(`${location.origin}${pageHref(page._id, page.title)}`);
    } catch {
      toast.error("Couldn't copy. Your browser blocked clipboard access.");
      return;
    }

    if (SHARING_ENABLED && !access.shared && !inOrg && !page.archivedAt && !page.isTemplate) {
      try {
        const [shares, publishing] = await Promise.all([
          read<{ direct: unknown[]; inherited: unknown[]; link: { expiresAt?: number | null } | null }>("shares.list", { pageId: page._id }),
          read<{ site: SiteRow | null; inMainSite: boolean }>("sites.get", { pageId: page._id }),
        ]);
        const hasLink = shares.link && (shares.link.expiresAt == null || shares.link.expiresAt > Date.now());
        if (!shares.direct.length && !shares.inherited.length && !hasLink && !publishing.site && !publishing.inMainSite) {
          if (page.parentId || page.databaseId) {
            const [trail, { sites }] = await Promise.all([
              breadcrumbs ?? read<PageGetResult>("pages.get", { id: page._id }).then((data) => data.breadcrumbs),
              read<{ sites: SiteRow[] }>("sites.list"),
            ]);
            if (sites.some((site) => !site.personal && trail.some((crumb) => crumb._id === site.pageId))) {
              toast.success("Link copied");
              return;
            }
          }
          toast("Link copied, but only you can open it. Give people access before sharing.", {
            icon: <Lock className="size-4 text-fg-3" aria-hidden />,
            action: {
              label: "Give access",
              onClick: () => document.dispatchEvent(new CustomEvent("max:open-share", { detail: page._id })),
            },
          });
          return;
        }
      } catch {
        // The link is copied even when current access could not be checked.
      }
    }
    toast.success("Link copied");
  }, [access.shared, breadcrumbs, inOrg, page, read]);

  useEffect(() => {
    if (activePageId !== page._id) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || !event.altKey || event.shiftKey) return;
      if (event.code !== "KeyL" && event.key.toLowerCase() !== "l") return;
      // Handle the active topbar's link before the workspace shortcut on window.
      event.preventDefault();
      event.stopPropagation();
      void copyLink();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [activePageId, copyLink, page._id]);

  return (
    <>
      <div id={saveSlotId} className="contents" />
      {SHARING_ENABLED && <PresenceStack pageId={page._id} linkToken={linkToken} active={isShared && !page.archivedAt} />}
      {!page.isTemplate && !page.archivedAt && page.kind !== "database" && inOrg && <ReviewMenu pageId={page._id} inOrg={inOrg} />}
      {onOpenActivity ? (
        <PageActivityPopover page={page} onOpenDrawer={onOpenActivity} />
      ) : (
        <span className="px-1 text-[12.5px] text-fg-3 max-lg:hidden">Edited {timeAgo(page.updatedAt)}</span>
      )}
      {SHARING_ENABLED && !page.archivedAt && <ShareMenu page={page} />}
      {access.shared && !page.archivedAt && <DuplicateShared pageId={page._id} linkToken={linkToken} />}
      {onToggleComments && (
        <IconButton
          label={commentCount > 0 ? `Comments, ${commentCount} open` : "Comments"}
          size="md"
          shortcut="⌘⇧M"
          onClick={onToggleComments}
          className={commentCount > 0 ? "inline-flex w-auto justify-center gap-1 px-2 text-[12.5px] tabular-nums" : undefined}
        >
          <MessageSquare className="size-4" />
          {commentCount > 0 && <span>{commentCount}</span>}
        </IconButton>
      )}
      {!page.isTemplate && !page.archivedAt && !access.shared && (
        <FavoriteButton key={page._id} pageId={page._id} favorite={!!page.favoriteRank} />
      )}
      <IconButton label="Copy link" size="md" className="max-sm:hidden" onClick={copyLink}>
        <Link2 className="size-4" />
      </IconButton>
      {!access.shared && <PageOptions page={page} wordCount={wordCount} isShared={isShared} onCopyLink={copyLink} onOpenActivity={onOpenActivity} />}
    </>
  );
}

function FavoriteButton({ pageId, favorite }: { pageId: string; favorite: boolean }) {
  const { toggleFavorite } = useWorkspaceActions();
  const [fav, setFavorite] = useOptimistic(favorite);
  const [pending, startFavorite] = useTransition();
  return (
    <IconButton
      label={fav ? "Remove from Favorites" : "Add to Favorites"}
      size="md"
      aria-disabled={pending}
      aria-pressed={fav}
      onClick={() => {
        if (pending) return;
        startFavorite(async () => {
          setFavorite(!fav);
          await toggleFavorite(pageId, !fav);
        });
      }}
    >
      <Star className={cn("size-4", fav && "fill-warning text-warning")} />
    </IconButton>
  );
}

function TrashBanner({ data }: { data: PageGetResult }) {
  const ws = useWorkspace();
  const router = useRouter();
  const rootId = data.trashedWith?._id ?? data.page._id;
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 bg-danger-soft px-4 py-2 text-[13px] text-fg">
      <span>{data.trashedWith ? `This page is in the trash with “${pageTitle(data.trashedWith.title)}”.` : "This page is in the trash."}</span>
      <Button
        size="xs"
        onClick={() =>
          ws
            .call("pages.restore", { id: rootId })
            .then(() => toast.success("Restored"))
            .catch((e) => notifyError(e))
        }
      >
        Restore page
      </Button>
      <Button
        size="xs"
        variant="ghost"
        className="text-danger hover:bg-danger-soft"
        onClick={async () => {
          if (!(await confirmPermanentDelete(pageTitle(data.trashedWith?.title ?? data.page.title)))) return;
          try {
            await ws.call("pages.deletePermanently", { id: rootId, confirm: true });
            toast.success("Deleted permanently");
            router.push("/home");
          } catch (err) {
            notifyError(err);
          }
        }}
      >
        Delete permanently
      </Button>
    </div>
  );
}

function Backlinks({ pageId }: { pageId: string }) {
  const q = useOp<{ pages: PageSummary[] }>("pages.backlinks", { id: pageId });
  const [open, setOpen] = useState(false);
  const n = q.data?.pages.length ?? 0;
  if (!n) return null;
  return (
    <div className="mb-3 border-b border-line pb-2">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="inline-flex h-6 items-center gap-1.5 rounded px-1 text-[12.5px] text-fg-3 hover:bg-hover hover:text-fg-2">
        <ArrowUpRight className="size-3.5" /> {n} backlink{n === 1 ? "" : "s"}
      </button>
      {open && (
        <ul className="mt-1 grid">
          {q.data!.pages.map((p) => (
            <li key={p._id}>
              <PageLink id={p._id} title={p.title} kind={p.kind} className="flex h-7 items-center gap-2 rounded px-1 text-[13.5px] text-fg-2 hover:bg-hover">
                <PageIcon icon={p.icon} kind={p.kind} /> {pageTitle(p.title)}
              </PageLink>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A database shown inside a page, like Notion's inline databases and linked views. */
function InlineDatabase({ databaseId, readOnly }: { databaseId: string; readOnly: boolean }) {
  const q = useOp<PageGetResult>("pages.get", { id: databaseId });
  const ws = useWorkspace();
  if (q.error) return <p className="py-2 text-[13px] text-fg-3">This database was deleted or moved to the trash.</p>;
  if (!q.data) return <Skeleton className="h-24" />;
  const db = q.data.page;
  return (
    <div className="w-full">
      <button type="button" onClick={() => ws.openPage(db._id, { mode: "full" })} className="mb-1 flex items-center gap-1.5 rounded px-1 text-[17px] font-semibold text-fg hover:bg-hover">
        <PageIcon icon={db.icon} kind="database" size={18} />
        {pageTitle(db.title) === "Untitled" ? "Untitled database" : pageTitle(db.title)}
      </button>
      <div className="-mx-4 sm:-mx-12">
        <DatabaseView database={db} readOnly={readOnly || !!db.archivedAt} />
      </div>
    </div>
  );
}

function ChildPages({ pages }: { pages: NavPage[] }) {
  return (
    <section className="mt-10 border-t border-line pt-4" aria-label="Pages inside">
      <h2 className="mb-1 text-xs font-medium text-fg-3">Pages inside</h2>
      <ul className="grid">
        {pages.map((p) => (
          <li key={p._id}>
            <PageLink id={p._id} title={p.title} kind={p.kind} className="flex h-8 items-center gap-2 rounded-md px-1.5 text-[14px] text-fg hover:bg-hover">
              <PageIcon icon={p.icon} kind={p.kind} />
              <span className="truncate underline decoration-line-strong underline-offset-[3px]">{pageTitle(p.title)}</span>
            </PageLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DocumentEditor({ pageId, saveSlotId, doc, readOnly, smallText, outline, live = false }: { pageId: string; saveSlotId: string; doc: DocumentGetResult; readOnly: boolean; smallText: boolean; outline: boolean; live?: boolean }) {
  const ws = useWorkspace();
  const access = usePageAccess();
  const linkToken = useLinkToken();
  const myName = access.you || ws.settings?.displayName || ws.identity.name || "Someone";
  const room = useLiveRoom(pageId, live, access.shared ? linkToken : null, { name: myName, seed: myName }, { blocks: doc.blocks, revision: doc.revision });
  const router = useRouter();
  const upload = useUploader();
  const resolve = useAssetResolver();
  const sync = useDocumentSync(pageId, doc.revision);
  const editorRef = useRef<MaxEditorType | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const applyingRemote = useRef(false);
  const [initial] = useState(() => doc.blocks);
  const [editorKey, setEditorKey] = useState(0);
  const [imageTarget, setImageTarget] = useState<{ blockId: string; editor: MaxEditorType } | null>(null);
  const [recovered, setRecovered] = useState<"applied" | RecoveryDraft | null>(null);
  const [remoteChanged, setRemoteChanged] = useState(false);

  const pages = useMemo(() => {
    const m = new Map<string, PageRef>();
    for (const p of ws.tree ?? []) m.set(p._id, { title: p.title, icon: p.icon, kind: p.kind });
    return m;
  }, [ws.tree]);

  // Draft recovery: unsent changes from a previous visit on this device.
  const draftChecked = useRef(false);
  const onReady = useCallback(
    (editor: MaxEditorType) => {
      editorRef.current = editor;
      if (live) room.session?.setView(editor.prosemirrorView);
      if (takeEditorFocusRequest(pageId)) requestAnimationFrame(() => focusEditorStart(editor));
      if (draftChecked.current || live || readOnly) return;
      draftChecked.current = true;
      const draft = sync.readDraft();
      if (!draft) return;
      if (JSON.stringify(draft.blocks) === JSON.stringify(doc.blocks)) {
        sync.discardDraft(draft);
        return;
      }
      if (draft.baseRevision === doc.revision) {
        applyingRemote.current = true;
        editor.replaceBlocks(editor.document, draft.blocks as never);
        applyingRemote.current = false;
        sync.change(draft.blocks, draft);
        setRecovered("applied");
      } else {
        setRecovered(draft);
      }
    },
    [doc.blocks, doc.revision, pageId, sync, live, readOnly, room.session],
  );

  // Remote changes (another tab or a connected assistant).
  useEffect(() => {
    // In a live room, everyone's changes arrive through the room instead.
    if (live) return;
    const base = sync.baseRevision();
    if (base === null || doc.revision <= base) return;
    const editor = editorRef.current;
    if (!editor) return;
    // Our own save is still settling; its acknowledgement updates the base revision.
    if (sync.state === "saving" || sync.state === "retrying") return;
    if (sync.hasPending()) {
      setRemoteChanged(true);
      return;
    }
    applyingRemote.current = true;
    editor.replaceBlocks(editor.document, (doc.blocks.length ? doc.blocks : [{ type: "paragraph" }]) as never);
    applyingRemote.current = false;
    sync.adopt(doc.revision);
  }, [doc.revision, doc.blocks, sync, sync.state, live]);

  const session = room.session;
  useEffect(() => registerEditor(pageId, () => (live ? session?.commit() ?? Promise.resolve() : sync.flush())), [pageId, sync, live, session]);

  // Block ⋮⋮ → Comment, and ⌘⇧M with the cursor in a block, start a comment on that block.
  useEffect(() => {
    const onBlockComment = (e: Event) => {
      const editor = editorRef.current;
      const root = (editor?.prosemirrorView?.dom as HTMLElement | undefined)?.closest(".lx-editor");
      const { blockId } = (e as CustomEvent<{ blockId: string }>).detail;
      if (root && root.querySelector(`[data-id="${CSS.escape(blockId)}"]`)) requestComment(pageId, blockId);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.key.toLowerCase() !== "m") return;
      const editor = editorRef.current;
      e.preventDefault();
      if (editor?.isFocused()) requestComment(pageId, editor.getTextCursorPosition().block.id);
      else document.dispatchEvent(new CustomEvent("max:comment", { detail: { pageId, blockId: null, toggle: true } }));
    };
    document.addEventListener("max:block-comment", onBlockComment);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("max:block-comment", onBlockComment);
      window.removeEventListener("keydown", onKey);
    };
  }, [pageId]);

  useEffect(() => {
    const focus = () => {
      if (editorRef.current && takeEditorFocusRequest(pageId)) focusEditorStart(editorRef.current);
    };
    document.addEventListener("max:focus-editor", focus);
    return () => document.removeEventListener("max:focus-editor", focus);
  }, [pageId]);

  const loadLatest = () => {
    const editor = editorRef.current;
    if (editor) {
      applyingRemote.current = true;
      editor.replaceBlocks(editor.document, (doc.blocks.length ? doc.blocks : [{ type: "paragraph" }]) as never);
      applyingRemote.current = false;
    }
    sync.adopt(doc.revision);
    setRemoteChanged(false);
    setRecovered(null);
  };

  const conflict = !live && (sync.state === "conflict" || remoteChanged);
  const liveSave = room.status === "saving" ? "saving" : room.status === "offline" ? "offline" : room.status === "error" ? "error" : "saved";

  if (live && !room.collab) {
    return room.status === "error" ? (
      <Notice tone="danger" title="Couldn't start live editing" action={<Button size="sm" onClick={() => location.reload()}>Reload</Button>}>
        {room.message ?? "Check your connection and reload the page."}
      </Notice>
    ) : (
      <EditorSkeleton />
    );
  }

  return (
    <div ref={contentRef}>
      {outline && <DocumentOutline contentRef={contentRef} />}
      <SaveSlot slotId={saveSlotId}>
        {live ? (
          <SaveStatus state={liveSave} error={room.status === "error" ? room.message ?? null : null} onRetry={() => void session?.commit()} />
        ) : (
          <SaveStatus state={conflict ? "conflict" : sync.draftFailed && sync.state === "offline" ? "error" : sync.state} error={sync.draftFailed ? "Local draft storage is unavailable." : sync.error} onRetry={() => void sync.flush()} />
        )}
      </SaveSlot>
      {!live && sync.draftFailed && (
        <Notice tone="warning" className="mb-3" title="Local draft storage is unavailable">
          {sync.state === "saved" ? "A previous recovery draft may still appear when you reopen this page." : "Keep this page open until Max confirms your changes are saved."}
        </Notice>
      )}
      {recovered === "applied" && (
        <Notice tone="info" className="mb-3" title="Recovered changes you hadn't saved" action={<Button size="xs" variant="ghost" onClick={() => (loadLatest(), toast("Discarded the recovered changes"))}>Discard them</Button>}>
          These edits came from a local recovery draft.
        </Notice>
      )}
      {recovered && recovered !== "applied" && (
        <Notice
          tone="warning"
          className="mb-3"
          title="You have unsaved changes from an earlier visit"
          action={
            <>
              <Button size="xs" onClick={() => {
                const editor = editorRef.current;
                if (editor) {
                  applyingRemote.current = true;
                  editor.replaceBlocks(editor.document, recovered.blocks as never);
                  applyingRemote.current = false;
                  sync.adopt(doc.revision);
                  sync.change(recovered.blocks, recovered);
                }
                setRecovered(null);
              }}>
                Restore my changes
              </Button>
              <Button size="xs" variant="ghost" onClick={() => { if (sync.discardDraft(recovered)) setRecovered(null); }}>
                Discard
              </Button>
            </>
          }
        >
          The page was also changed since then. Restoring replaces the current version with yours.
        </Notice>
      )}
      {conflict && (
        <Notice
          tone="warning"
          className="sticky top-2 z-10 mb-3 shadow-pop"
          title="This page changed somewhere else"
          action={
            <>
              <Button size="xs" onClick={loadLatest}>
                Load latest
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setRemoteChanged(false);
                  void sync.keepMine();
                }}
              >
                Keep my version
              </Button>
            </>
          }
        >
          Another tab or a connected assistant saved a newer version.
        </Notice>
      )}
      <EditorCrashBoundary onReopen={() => setEditorKey((k) => k + 1)}>
        <MaxEditor
          key={`${editorKey}:${room.generation}`}
          initialContent={initial}
          editable={!readOnly && (!live || !!room.session?.join?.canEdit)}
          collab={live ? room.collab ?? undefined : undefined}
          onReady={onReady}
          onChange={(blocks) => {
            if (live) return session?.setBlocks(blocks);
            if (applyingRemote.current) return;
            sync.change(blocks);
          }}
          uploadFile={(file) => upload(file, pageId)}
          resolveFileUrl={resolve}
          onNotice={(m, tone) => (tone === "error" ? toast.error(m) : toast(m))}
          onEditImage={(blockId, editor) => setImageTarget({ blockId, editor })}
          createSubpage={async () => {
            try {
              const { page } = await ws.call<{ page: { _id: string; title: string } }>("pages.create", { parentId: pageId });
              ws.setExpanded(pageId, true);
              return { id: page._id, title: page.title };
            } catch (err) {
              notifyError(err, "Couldn't create the subpage.");
              return null;
            }
          }}
          pages={pages}
          navigate={(id) => router.push(pageHref(id, ws.byId.get(id)?.title))}
          renderDatabase={(id, ro) => <InlineDatabase databaseId={id} readOnly={ro} />}
          renderChart={(props, editable, onChange) => <ChartBlockView props={props} editable={editable} onChange={onChange} databases={[...pages.entries()].filter(([, p]) => p.kind === "database").map(([id, p]) => ({ id, title: p.title }))} />}
          renderQuestion={(formPageId, editable, onBind) => (
            <QuestionBlockView
              formPageId={formPageId}
              editable={editable}
              onBind={onBind}
              createBackingForm={async () => {
                try {
                  const { pageId: fid } = await ws.call<{ pageId: string }>("forms.create", { parentId: pageId, title: "Question" });
                  await ws.call("forms.publish", { pageId: fid }).catch(() => undefined);
                  return fid;
                } catch (err) {
                  notifyError(err, "Couldn't create the question block.");
                  return null;
                }
              }}
            />
          )}
          renderForm={(formPageId, editable, onBind) => (
            <FormEmbedView
              formPageId={formPageId}
              editable={editable}
              onBind={onBind}
              forms={(ws.tree ?? []).filter((p) => p.form && p._id !== pageId).map((p) => ({ id: p._id, title: p.title, icon: p.icon }))}
              open={(id) => router.push(pageHref(id, ws.byId.get(id)?.title))}
              createForm={async () => {
                try {
                  const { pageId: fid } = await ws.call<{ pageId: string }>("forms.create", { parentId: pageId });
                  ws.setExpanded(pageId, true);
                  return fid;
                } catch (err) {
                  notifyError(err, "Couldn't create the form.");
                  return null;
                }
              }}
            />
          )}
          createQuestion={async () => {
            try {
              const { pageId: fid } = await ws.call<{ pageId: string }>("forms.create", { parentId: pageId, title: "Question" });
              await ws.call("forms.publish", { pageId: fid }).catch(() => undefined);
              return fid;
            } catch (err) {
              notifyError(err, "Couldn't create the question block.");
              return null;
            }
          }}
          createForm={async () => {
            try {
              const { pageId: formPageId } = await ws.call<{ pageId: string }>("forms.create", { parentId: pageId });
              ws.setExpanded(pageId, true);
              return formPageId;
            } catch (err) {
              notifyError(err, "Couldn't create the form.");
              return null;
            }
          }}
          renderSynced={(id) => (id === pageId ? <p className="text-[13px] text-fg-3">A page can&apos;t show itself.</p> : <SyncedContent pageId={id} />)}
          createDatabase={async () => {
            try {
              const { database } = await ws.call<{ database: { _id: string } }>("databases.create", { parentId: pageId, title: "" });
              return database._id;
            } catch (err) {
              notifyError(err, "Couldn't create the database.");
              return null;
            }
          }}
          density={ws.settings?.density}
          font={ws.settings?.font}
          smallText={smallText}
          dir={ws.settings?.textDirection}
          spellcheck={ws.settings?.spellcheck}
        />
      </EditorCrashBoundary>
      <ImageDetailsDialog target={imageTarget} onClose={() => setImageTarget(null)} />
    </div>
  );
}

/** Renders the save status into the top bar slot for this page. */
function SaveSlot({ slotId, children }: { slotId: string; children: React.ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setEl(document.getElementById(slotId)), [slotId]);
  if (!el) return null;
  return <PortalTo el={el}>{children}</PortalTo>;
}

function PortalTo({ el, children }: { el: HTMLElement; children: React.ReactNode }) {
  return createPortal(children, el);
}
