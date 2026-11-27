"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  Activity,
  BadgeCheck,
  Bell,
  BellOff,
  Building2,
  ClipboardList,
  Copy,
  CornerUpRight,
  Download,
  FileCode2,
  FileInput,
  FileText,
  Flag,
  History,
  LayoutTemplate,
  Link2,
  Lock,
  MoreHorizontal,
  MoveHorizontal,
  Printer,
  Search,
  Star,
  StarOff,
  Trash2,
  Type,
  Unlock,
  UsersRound,
  Waypoints,
} from "@/components/icons";
import { toast } from "sonner";
import { MoveToOrganization } from "@/components/org/MoveToOrganization";
import { useMyOrgs } from "@/lib/client/organizations";
import { SHARING_ENABLED } from "@/lib/config";
import {
  Button,
  Dialog,
  IconButton,
  Menu,
  MenuCheckItem,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
  Select,
  Switch,
} from "@/components/ui";
import { useOp, useRead } from "@/lib/client/data";
import { dateTime } from "@/lib/client/format";
import { pageHref } from "@/lib/pageUrl";
import type { PageRow } from "@/lib/client/types";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { useWorkspaces } from "@/components/workspace/Workspaces";
import { Avatar } from "@/components/workspace/Sidebar";

const PageHistory = dynamic(() => import("./PageHistory").then((m) => m.PageHistory), { ssr: false });
const LocalGraphDialog = dynamic(() => import("@/components/graph/LocalGraphDialog").then((m) => m.LocalGraphDialog), { ssr: false });
const ReportDialog = dynamic(() => import("@/components/admin/ReportDialog").then((m) => m.ReportDialog), { ssr: false });

export function download(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface SearchableAction {
  id: string;
  label: string;
  keywords?: string;
  icon: ReactNode;
  shortcut?: string;
  danger?: boolean;
  onSelect: () => void;
}

export function PageOptions({
  page,
  wordCount,
  isShared,
  onCopyLink,
  onOpenActivity,
}: {
  page: PageRow;
  wordCount?: number;
  isShared?: boolean;
  onCopyLink: () => void;
  onOpenActivity?: (tab: "updates" | "analytics") => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  if (historyOpen && !historyLoaded) setHistoryLoaded(true);
  const [graphOpen, setGraphOpen] = useState<boolean | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [toOrg, setToOrg] = useState(false);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const ws = useWorkspace();
  const read = useRead();
  const router = useRouter();
  const inOrg = useWorkspaces().current?.kind === "organization" || page.ownerId.startsWith("org_");
  const collaborative = inOrg || !!isShared || !!page.teamspace;
  const hasOrgs = (useMyOrgs().data?.organizations ?? []).some((o) => o.role !== "guest");
  const muted = !!ws.settings?.mutedPages?.includes(page._id);
  const fav = !!page.favoriteRank;
  const currentFont = ws.settings?.font ?? "default";
  const editorName = ws.settings?.displayName || ws.identity.name || "You";

  const update = useCallback(
    (patch: Record<string, unknown>, msg?: string) =>
      ws
        .call("pages.update", { id: page._id, ...patch })
        .then(() => msg && toast.success(msg, { duration: 1500 }))
        .catch((e) => notifyError(e)),
    [page._id, ws],
  );

  const exportAs = useCallback(
    async (format: "markdown" | "json") => {
      try {
        const res = await read<{ filename: string; content: string; mimeType: string }>("export.page", { id: page._id, format });
        download(res.filename, res.content, res.mimeType);
        toast.success(`Exported “${res.filename}”`);
      } catch (err) {
        notifyError(err, "Couldn't export the page.");
      }
    },
    [page._id, read],
  );

  const copyContents = useCallback(async () => {
    try {
      const res = await read<{ content: string }>("export.page", { id: page._id, format: "markdown" });
      await navigator.clipboard.writeText(res.content);
      toast.success("Page contents copied as Markdown", { duration: 1600 });
    } catch (err) {
      notifyError(err, "Couldn't copy page contents.");
    }
  }, [page._id, read]);

  const saveAsTemplate = useCallback(async () => {
    try {
      const { template } = await ws.call<{ template: { _id: string } }>("templates.create", {
        fromPageId: page._id,
        databaseId: page.databaseId ?? undefined,
      });
      toast.success(page.databaseId ? "Saved as a row template for this database" : "Saved as a template", {
        action: { label: "Edit template", onClick: () => router.push(`/p/${template._id}`) },
      });
    } catch (err) {
      notifyError(err, "Couldn't save the template.");
    }
  }, [page._id, page.databaseId, router, ws]);

  const toggleMute = useCallback(() => {
    void ws
      .call("pages.mute", { id: page._id, muted: !muted })
      .then(
        () => toast.success(muted ? "Notifications on for this page" : "Muted: no comment or change notifications from this page"),
        (e) => notifyError(e),
      );
  }, [muted, page._id, ws]);

  const setFont = useCallback(
    (font: "default" | "serif" | "mono") => {
      void ws.call("settings.update", { font }).catch((e) => notifyError(e));
    },
    [ws],
  );

  useEffect(() => {
    const onAction = (e: Event) => {
      const { pageId, action } = (e as CustomEvent<{ pageId: string; action: string }>).detail;
      if (pageId !== page._id) return;
      if (action === "history" && page.kind === "page") setHistoryOpen(true);
      if (action === "export") void exportAs("markdown");
      if (action === "graph") setGraphOpen(true);
    };
    document.addEventListener("max:page-action", onAction);
    return () => document.removeEventListener("max:page-action", onAction);
  }, [exportAs, page._id, page.kind]);

  const searchable = useMemo<SearchableAction[]>(() => {
    const items: SearchableAction[] = [
      { id: "copy-link", label: "Copy link", icon: <Link2 />, shortcut: "⌘⌥L", onSelect: onCopyLink },
      { id: "copy-contents", label: "Copy page contents", keywords: "markdown clipboard", icon: <FileText />, onSelect: () => void copyContents() },
      { id: "duplicate", label: "Duplicate", icon: <Copy />, shortcut: "⌘D", onSelect: () => ws.duplicatePage(page._id) },
    ];
    if (!page.databaseId && !page.isTemplate) {
      items.push({ id: "move", label: "Move to…", icon: <CornerUpRight />, shortcut: "⌘⇧P", onSelect: () => ws.setMoveTarget(page._id) });
    }
    if (page.kind === "page") {
      items.push({ id: "history", label: "Version history", keywords: "page history restore", icon: <History />, onSelect: () => setHistoryOpen(true) });
    }
    if (onOpenActivity) {
      items.push({ id: "activity", label: "Updates & analytics", keywords: "views insights editors", icon: <Activity />, onSelect: () => onOpenActivity("updates") });
    }
    items.push(
      { id: "full-width", label: page.fullWidth ? "Standard width" : "Full width", keywords: "appearance layout", icon: <MoveHorizontal />, onSelect: () => void update({ fullWidth: !page.fullWidth }) },
      { id: "small-text", label: page.smallText ? "Normal text" : "Small text", keywords: "appearance layout", icon: <Type />, onSelect: () => void update({ smallText: !page.smallText }) },
      { id: "mute", label: muted ? "Unmute notifications" : "Mute notifications", keywords: "notify bell", icon: muted ? <Bell /> : <BellOff />, onSelect: toggleMute },
      { id: "lock", label: page.locked ? "Unlock page" : "Lock page", icon: page.locked ? <Unlock /> : <Lock />, onSelect: () => void update({ locked: !page.locked }, !page.locked ? "Page locked. Unlock it here to edit." : "Page unlocked") },
    );
    if (!page.isTemplate) {
      items.push({ id: "fav", label: fav ? "Remove from Favorites" : "Add to Favorites", icon: fav ? <StarOff /> : <Star />, onSelect: () => ws.toggleFavorite(page._id, !fav) });
      items.push({ id: "save-template", label: "Save as template", icon: <LayoutTemplate />, onSelect: () => void saveAsTemplate() });
    }
    if (!page.isTemplate && page.kind === "page" && !page.databaseId) {
      items.push({ id: "new-template", label: "New from template…", icon: <LayoutTemplate />, onSelect: () => router.push(`/templates?from=${page._id}`) });
    }
    if (SHARING_ENABLED && (inOrg || page.teamspace) && !page.parentId && !page.databaseId && page.kind === "page" && !page.isTemplate) {
      items.push({
        id: "teamspace",
        label: page.teamspace ? "Turn into a private page" : "Turn into a teamspace",
        icon: <UsersRound />,
        onSelect: () => void update({ teamspace: !page.teamspace }, page.teamspace ? "Turned back into a private page" : "Turned into a teamspace. Add people from Share."),
      });
    }
    if (!page.isTemplate && page.kind === "page" && (collaborative || !!page.verification)) {
      items.push({ id: "verify", label: page.verification ? "Verification & roles…" : "Verify & assign roles…", keywords: "wiki", icon: <BadgeCheck />, onSelect: () => setVerifyOpen(true) });
    }
    if (!page.databaseId && !page.isTemplate && !page.ownerId.startsWith("org_") && hasOrgs) {
      items.push({ id: "to-org", label: "Move to an organization…", icon: <Building2 />, onSelect: () => setToOrg(true) });
    }
    items.push(
      { id: "graph", label: "Local graph", icon: <Waypoints />, onSelect: () => setGraphOpen(true) },
      { id: "import", label: "Import", icon: <FileInput />, onSelect: () => ws.setImportOpen(true) },
      { id: "export-md", label: "Export as Markdown", icon: <Download />, onSelect: () => void exportAs("markdown") },
      { id: "export-json", label: "Export as JSON", icon: <FileCode2 />, onSelect: () => void exportAs("json") },
      { id: "print", label: "Print or save as PDF", icon: <Printer />, shortcut: "⌘P", onSelect: () => setTimeout(() => window.print(), 50) },
      { id: "report", label: "Report a problem", icon: <Flag />, onSelect: () => setReportOpen(true) },
      { id: "trash", label: "Move to trash", keywords: "bin delete remove", icon: <Trash2 />, danger: true, onSelect: () => ws.archivePage(page._id) },
    );
    return items;
  }, [collaborative, copyContents, exportAs, fav, hasOrgs, inOrg, muted, onCopyLink, onOpenActivity, page, router, saveAsTemplate, toggleMute, update, ws]);

  const trimmed = query.trim().toLowerCase();
  const filtered = trimmed
    ? searchable.filter((a) => `${a.label} ${a.keywords ?? ""}`.toLowerCase().includes(trimmed))
    : [];

  return (
    <>
      <Menu
        open={menuOpen}
        onOpenChange={(o) => {
          setMenuOpen(o);
          if (!o) setQuery("");
        }}
      >
        <MenuTrigger asChild>
          <IconButton label="Page options" size="md">
            <MoreHorizontal className="size-4" />
          </IconButton>
        </MenuTrigger>
        <MenuContent align="end" className="w-[272px]">
          <div className="px-1.5 pb-1.5 pt-1">
            <label className="flex h-7 items-center gap-1.5 rounded-md bg-surface-2 px-2 shadow-[inset_0_0_0_1px_var(--line)] focus-within:shadow-[inset_0_0_0_1px_var(--accent)]">
              <Search className="size-3.5 shrink-0 text-fg-3" aria-hidden />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder="Search actions…"
                aria-label="Search page actions"
                className="h-full min-w-0 flex-1 bg-transparent text-[12.5px] text-fg outline-none placeholder:text-fg-3"
              />
            </label>
          </div>

          {trimmed ? (
            filtered.length ? (
              filtered.map((item) => (
                <MenuItem key={item.id} icon={item.icon} shortcut={item.shortcut} danger={item.danger} onSelect={item.onSelect}>
                  {item.label}
                </MenuItem>
              ))
            ) : (
              <p className="px-2 py-4 text-center text-[12.5px] text-fg-3">No matching actions</p>
            )
          ) : (
            <>
              <MenuItem icon={<Link2 />} shortcut="⌘⌥L" onSelect={onCopyLink}>
                Copy link
              </MenuItem>
              <MenuItem icon={<FileText />} onSelect={() => void copyContents()}>
                Copy page contents
              </MenuItem>
              <MenuItem icon={<Copy />} shortcut="⌘D" onSelect={() => ws.duplicatePage(page._id)}>
                Duplicate
              </MenuItem>
              {!page.isTemplate && !page.form && (
                <MenuItem
                  icon={<ClipboardList />}
                  hint={page.kind === "database" ? "Rows" : "Draft"}
                  onSelect={async () => {
                    try {
                      const { pageId } = await ws.call<{ pageId: string }>("forms.create", page.kind === "database" ? { fromDatabaseId: page._id } : { fromPageId: page._id });
                      toast.success(page.kind === "database" ? "Form created: each response adds a row." : "Form drafted from this page's headings, lists and tables.");
                      router.push(pageHref(pageId));
                    } catch (err) {
                      notifyError(err, "Couldn't create the form.");
                    }
                  }}
                >
                  Create form from this {page.kind === "database" ? "database" : "page"}
                </MenuItem>
              )}
              {!page.databaseId && !page.isTemplate && (
                <MenuItem icon={<CornerUpRight />} shortcut="⌘⇧P" onSelect={() => ws.setMoveTarget(page._id)}>
                  Move to
                </MenuItem>
              )}
              {page.kind === "page" && (
                <MenuItem icon={<History />} onSelect={() => setHistoryOpen(true)}>
                  Version history
                </MenuItem>
              )}
              {onOpenActivity && (
                <MenuItem icon={<Activity />} onSelect={() => onOpenActivity("updates")}>
                  Updates &amp; analytics
                </MenuItem>
              )}

              <MenuSeparator />

              <MenuSub>
                <MenuSubTrigger icon={<Type />}>Appearance &amp; layout</MenuSubTrigger>
                <MenuSubContent className="w-56">
                  <MenuLabel>Typography</MenuLabel>
                  <div className="grid grid-cols-3 gap-1 px-1.5 pb-1.5">
                    {(
                      [
                        { id: "default", label: "Default", cls: "font-sans" },
                        { id: "serif", label: "Serif", cls: "font-serif" },
                        { id: "mono", label: "Mono", cls: "font-mono" },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setFont(f.id)}
                        className={`flex flex-col items-center gap-0.5 rounded-md border px-2 py-1.5 text-center transition-colors ${
                          currentFont === f.id
                            ? "border-accent bg-accent-soft text-accent-text"
                            : "border-transparent bg-surface-2/60 text-fg-2 hover:bg-hover hover:text-fg"
                        }`}
                      >
                        <span className={`text-[16px] font-semibold leading-none ${f.cls}`}>Ag</span>
                        <span className="text-[11px]">{f.label}</span>
                      </button>
                    ))}
                  </div>
                  <MenuSeparator />
                  <MenuCheckItem checked={page.fullWidth} onCheckedChange={(v) => void update({ fullWidth: v })} icon={<MoveHorizontal />}>
                    Full width
                  </MenuCheckItem>
                  <MenuCheckItem checked={page.smallText} onCheckedChange={(v) => void update({ smallText: v })} icon={<Type />}>
                    Small text
                  </MenuCheckItem>
                </MenuSubContent>
              </MenuSub>

              <MenuItem icon={muted ? <BellOff /> : <Bell />} hint={muted ? "Muted" : "On"} onSelect={toggleMute}>
                Notify me
              </MenuItem>

              <div
                className="flex min-h-7 select-none items-center gap-2 rounded-[5px] px-2 py-1 text-[13.5px] hover:bg-hover"
                onClick={() => void update({ locked: !page.locked }, !page.locked ? "Page locked. Unlock it here to edit." : "Page unlocked")}
              >
                <span className="grid size-4 place-items-center text-fg-2 [&>svg]:size-4">
                  {page.locked ? <Lock /> : <Unlock />}
                </span>
                <span className="min-w-0 flex-1">Lock page</span>
                <Switch
                  label="Lock page"
                  checked={page.locked}
                  onCheckedChange={(v) => void update({ locked: v }, v ? "Page locked. Unlock it here to edit." : "Page unlocked")}
                />
              </div>

              <MenuItem icon={<Trash2 />} danger onSelect={() => ws.archivePage(page._id)}>
                Move to trash
              </MenuItem>

              <MenuSeparator />

              <MenuSub>
                <MenuSubTrigger icon={<MoreHorizontal />}>More</MenuSubTrigger>
                <MenuSubContent className="w-56">
                  {!page.isTemplate && (
                    <MenuItem icon={fav ? <StarOff /> : <Star />} onSelect={() => ws.toggleFavorite(page._id, !fav)}>
                      {fav ? "Remove from Favorites" : "Add to Favorites"}
                    </MenuItem>
                  )}
                  {!page.isTemplate && (
                    <MenuItem icon={<LayoutTemplate />} onSelect={() => void saveAsTemplate()}>
                      Save as template
                    </MenuItem>
                  )}
                  {!page.isTemplate && page.kind === "page" && !page.databaseId && (
                    <MenuItem icon={<LayoutTemplate />} onSelect={() => router.push(`/templates?from=${page._id}`)}>
                      New from template…
                    </MenuItem>
                  )}
                  {SHARING_ENABLED && (inOrg || page.teamspace) && !page.parentId && !page.databaseId && page.kind === "page" && !page.isTemplate && (
                    <MenuItem
                      icon={<UsersRound />}
                      onSelect={() => void update({ teamspace: !page.teamspace }, page.teamspace ? "Turned back into a private page" : "Turned into a teamspace. Add people from Share.")}
                    >
                      {page.teamspace ? "Turn into a private page" : "Turn into a teamspace"}
                    </MenuItem>
                  )}
                  {!page.isTemplate && page.kind === "page" && (collaborative || !!page.verification) && (
                    <MenuItem icon={<BadgeCheck />} onSelect={() => setVerifyOpen(true)}>
                      {page.verification ? "Verification & roles…" : "Verify & assign roles…"}
                    </MenuItem>
                  )}
                  {!page.databaseId && !page.isTemplate && !page.ownerId.startsWith("org_") && hasOrgs && (
                    <MenuItem icon={<Building2 />} onSelect={() => setToOrg(true)}>
                      Move to an organization…
                    </MenuItem>
                  )}
                  <MenuItem icon={<Waypoints />} onSelect={() => setGraphOpen(true)}>
                    Local graph
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem icon={<FileInput />} onSelect={() => ws.setImportOpen(true)}>
                    Import
                  </MenuItem>
                  <MenuItem icon={<Download />} onSelect={() => void exportAs("markdown")}>
                    Export as Markdown
                  </MenuItem>
                  <MenuItem icon={<FileCode2 />} onSelect={() => void exportAs("json")}>
                    Export as JSON
                  </MenuItem>
                  <MenuItem icon={<Printer />} shortcut="⌘P" onSelect={() => setTimeout(() => window.print(), 50)}>
                    Print or save as PDF
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem icon={<Flag />} onSelect={() => setReportOpen(true)}>
                    Report a problem
                  </MenuItem>
                </MenuSubContent>
              </MenuSub>
            </>
          )}

          <MenuSeparator />
          <div className="grid gap-1 px-2 pb-1.5 pt-1 text-[11.5px] text-fg-3">
            {wordCount !== undefined && <span>Word count: {wordCount.toLocaleString("en")}</span>}
            <span>Last edited</span>
            <div className="flex items-center gap-1.5 text-fg-2">
              <Avatar name={editorName} url={ws.identity.imageUrl ?? null} size={16} />
              <span className="truncate font-medium">{editorName}</span>
            </div>
            <span title={`Created ${dateTime(page.createdAt)}`}>{dateTime(page.updatedAt)}</span>
          </div>
        </MenuContent>
      </Menu>

      {graphOpen !== null && <LocalGraphDialog pageId={page._id} open={graphOpen} onOpenChange={setGraphOpen} />}
      {historyLoaded && page.kind === "page" && <PageHistory pageId={page._id} open={historyOpen} onOpenChange={setHistoryOpen} />}
      {reportOpen && <ReportDialog open={reportOpen} onOpenChange={setReportOpen} context={{ pageId: page._id }} />}
      {toOrg && <MoveToOrganization pageId={page._id} title={page.title} onClose={() => setToOrg(false)} />}
      {verifyOpen && <VerifyDialog page={page} onClose={() => setVerifyOpen(false)} />}
    </>
  );
}

function VerifyDialog({ page, onClose }: { page: PageRow; onClose: () => void }) {
  const ws = useWorkspace();
  const peopleQ = useOp<{ people: { id: string; name: string }[] }>("people.list", {});
  const list = peopleQ.data?.people ?? [];
  const [days, setDays] = useState("90");
  const [ownerId, setOwnerId] = useState(page.verification?.ownerId ?? "");
  const [reviewerId, setReviewerId] = useState(page.verification?.reviewerId ?? "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await ws.call("pages.verify", {
        id: page._id,
        days: Number(days),
        ownerId: ownerId || null,
        reviewerId: reviewerId || null,
      });
      toast.success("Page verification and roles saved");
      onClose();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await ws.call("pages.verify", { id: page._id, days: null });
      toast.success("Verification removed");
      onClose();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Wiki verification & roles" description="Assign a document owner and reviewer, and set when this page should be reviewed again." size="sm">
      <div className="grid gap-3 px-5 pb-5 text-[13px]">
        <Select
          label="Review cycle"
          variant="filled"
          value={days}
          onChange={setDays}
          options={[
            { value: "30", label: "Verify for 30 days" },
            { value: "60", label: "Verify for 60 days" },
            { value: "90", label: "Verify for 90 days" },
            { value: "180", label: "Verify for 180 days" },
            { value: "365", label: "Verify for 1 year" },
          ]}
        />
        <Select
          label="Document owner"
          variant="filled"
          value={ownerId}
          onChange={setOwnerId}
          options={[{ value: "", label: "Me (default)" }, ...list.map((p) => ({ value: p.id, label: p.name }))]}
        />
        <Select
          label="Reviewer"
          variant="filled"
          value={reviewerId}
          onChange={setReviewerId}
          options={[{ value: "", label: "None" }, ...list.map((p) => ({ value: p.id, label: p.name }))]}
        />
        <div className="flex justify-end gap-2 pt-1">
          {page.verification && (
            <Button size="sm" variant="ghost" className="me-auto text-danger hover:bg-danger-soft" pending={busy} onClick={remove}>
              Remove
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button size="sm" variant="primary" pending={busy} onClick={save}>Save</Button>
        </div>
      </div>
    </Dialog>
  );
}
