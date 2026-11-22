"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  Copy,
  CornerUpRight,
  Download,
  History,
  FileCode2,
  LayoutTemplate,
  Link2,
  Lock,
  MoreHorizontal,
  Star,
  StarOff,
  Trash2,
  Type,
  MoveHorizontal,
  Unlock, Printer, Waypoints } from "@/components/icons";
import { toast } from "sonner";
import { BadgeCheck, BellOff, Building2, Flag, UsersRound } from "@/components/icons";
import { MoveToOrganization } from "@/components/org/MoveToOrganization";
import { useMyOrgs } from "@/lib/client/organizations";
import { SHARING_ENABLED } from "@/lib/config";
import { Button, Dialog, IconButton, Menu, MenuCheckItem, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, Select } from "@/components/ui";
import { useOp, useRead } from "@/lib/client/data";
import { dateTime } from "@/lib/client/format";
import type { PageRow } from "@/lib/client/types";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { useWorkspaces } from "@/components/workspace/Workspaces";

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

export function PageOptions({ page, wordCount, isShared }: { page: PageRow; wordCount?: number; isShared?: boolean }) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [graphOpen, setGraphOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [toOrg, setToOrg] = useState(false);
  const ws = useWorkspace();
  const read = useRead();
  const router = useRouter();
  const inOrg = useWorkspaces().current?.kind === "organization" || page.ownerId.startsWith("org_");
  const collaborative = inOrg || !!isShared || !!page.teamspace;
  const hasOrgs = (useMyOrgs().data?.organizations ?? []).some((o) => o.role !== "guest");
  const update = (patch: Record<string, unknown>, msg?: string) =>
    ws
      .call("pages.update", { id: page._id, ...patch })
      .then(() => msg && toast.success(msg, { duration: 1500 }))
      .catch((e) => notifyError(e));
  const exportAs = useCallback(async (format: "markdown" | "json") => {
    try {
      const res = await read<{ filename: string; content: string; mimeType: string }>("export.page", { id: page._id, format });
      download(res.filename, res.content, res.mimeType);
      toast.success(`Exported “${res.filename}”`);
    } catch (err) {
      notifyError(err, "Couldn't export the page.");
    }
  }, [page._id, read]);
  const saveAsTemplate = async () => {
    try {
      const { template } = await ws.call<{ template: { _id: string } }>("templates.create", { fromPageId: page._id, databaseId: page.databaseId ?? undefined });
      toast.success(page.databaseId ? "Saved as a row template for this database" : "Saved as a template", {
        action: { label: "Edit template", onClick: () => router.push(`/p/${template._id}`) },
      });
    } catch (err) {
      notifyError(err, "Couldn't save the template.");
    }
  };
  const fav = !!page.favoriteRank;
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
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <IconButton label="Page options" size="md">
            <MoreHorizontal className="size-4" />
          </IconButton>
        </MenuTrigger>
        <MenuContent align="end" className="w-64">
          <MenuLabel>Style</MenuLabel>
          <MenuCheckItem checked={page.fullWidth} onCheckedChange={(v) => update({ fullWidth: v })} icon={<MoveHorizontal />}>
            Full width
          </MenuCheckItem>
          <MenuCheckItem checked={page.smallText} onCheckedChange={(v) => update({ smallText: v })} icon={<Type />}>
            Small text
          </MenuCheckItem>
          <MenuCheckItem
            checked={page.locked}
            onCheckedChange={(v) => update({ locked: v }, v ? "Page locked. Unlock it here to edit." : "Page unlocked")}
            icon={page.locked ? <Lock /> : <Unlock />}
          >
            Lock page
          </MenuCheckItem>
          <MenuSeparator />
          {!page.isTemplate && (
            <MenuItem icon={fav ? <StarOff /> : <Star />} onSelect={() => ws.toggleFavorite(page._id, !fav)}>
              {fav ? "Remove from Favorites" : "Add to Favorites"}
            </MenuItem>
          )}
          {SHARING_ENABLED && (inOrg || page.teamspace) && !page.parentId && !page.databaseId && page.kind === "page" && !page.isTemplate && (
            <MenuItem icon={<UsersRound />} onSelect={() => update({ teamspace: !page.teamspace }, page.teamspace ? "Turned back into a private page" : "Turned into a teamspace. Add people from Share.")}>
              {page.teamspace ? "Turn into a private page" : "Turn into a teamspace"}
            </MenuItem>
          )}
          {!page.isTemplate && page.kind === "page" && (collaborative || !!page.verification) && (
            <VerifyItem page={page} />
          )}
          <MenuItem icon={<BellOff />} onSelect={() => ws.call("pages.mute", { id: page._id, muted: !ws.settings?.mutedPages?.includes(page._id) }).then(() => toast.success(ws.settings?.mutedPages?.includes(page._id) ? "Notifications on for this page" : "Muted: no comment or change notifications from this page"), (e) => notifyError(e))}>
            {ws.settings?.mutedPages?.includes(page._id) ? "Unmute notifications" : "Mute notifications"}
          </MenuItem>
          <MenuItem icon={<Link2 />} onSelect={() => ws.copyLink(page._id)}>
            Copy link
          </MenuItem>
          <MenuItem icon={<Flag />} onSelect={() => setReportOpen(true)}>
            Report a problem
          </MenuItem>
          <MenuItem icon={<Copy />} onSelect={() => ws.duplicatePage(page._id)}>
            Duplicate
          </MenuItem>
          {!page.databaseId && !page.isTemplate && (
            <MenuItem icon={<CornerUpRight />} onSelect={() => ws.setMoveTarget(page._id)}>
              Move to…
            </MenuItem>
          )}
          {!page.databaseId && !page.isTemplate && !page.ownerId.startsWith("org_") && hasOrgs && (
            <MenuItem icon={<Building2 />} onSelect={() => setToOrg(true)}>
              Move to an organization…
            </MenuItem>
          )}
          {!page.isTemplate && (
            <MenuItem icon={<LayoutTemplate />} onSelect={saveAsTemplate}>
              Save as template
            </MenuItem>
          )}
          {page.kind === "page" && (
            <MenuItem icon={<History />} onSelect={() => setHistoryOpen(true)}>
              Page history
            </MenuItem>
          )}
          <MenuItem icon={<Waypoints />} onSelect={() => setGraphOpen(true)}>
            Local graph
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Download />} onSelect={() => exportAs("markdown")}>
            Export as Markdown
          </MenuItem>
          <MenuItem icon={<FileCode2 />} onSelect={() => exportAs("json")}>
            Export as JSON
          </MenuItem>
          <MenuItem icon={<Printer />} onSelect={() => setTimeout(() => window.print(), 50)} shortcut="⌘P">
            Print or save as PDF
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Trash2 />} danger onSelect={() => ws.archivePage(page._id)}>
            Move to trash
          </MenuItem>
          <MenuSeparator />
          <div className="text-fg-3 grid gap-0.5 px-2 pt-1 pb-1.5 text-[11.5px]">
            {wordCount !== undefined && <span>{wordCount.toLocaleString("en")} words</span>}
            <span>Created {dateTime(page.createdAt)}</span>
            <span>Last edited {dateTime(page.updatedAt)}</span>
          </div>
        </MenuContent>
      </Menu>
      {graphOpen && <LocalGraphDialog pageId={page._id} open={graphOpen} onOpenChange={setGraphOpen} />}
      {historyOpen && page.kind === "page" && <PageHistory pageId={page._id} open={historyOpen} onOpenChange={setHistoryOpen} />}
      {reportOpen && <ReportDialog open={reportOpen} onOpenChange={setReportOpen} context={{ pageId: page._id }} />}
      {toOrg && <MoveToOrganization pageId={page._id} title={page.title} onClose={() => setToOrg(false)} />}
    </>
  );
}

/** Verify a page, set its expiry, and assign separate document owner & reviewer roles. */
function VerifyItem({ page }: { page: PageRow }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <MenuItem icon={<BadgeCheck />} onSelect={(e) => (e.preventDefault(), setOpen(true))}>
        {page.verification ? "Verification & roles…" : "Verify & assign roles…"}
      </MenuItem>
      {open && <VerifyDialog page={page} onClose={() => setOpen(false)} />}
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
