"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Building2 } from "@/components/icons";
import { Doodle, DOODLE } from "@/components/icons/Doodle";
import { Button, Dialog, Notice, Segmented, Select, Skeleton } from "@/components/ui";
import { notifyError } from "@/components/workspace/context";
import { useMyOrgs, useOrgApi } from "@/lib/client/organizations";
import { activeWorkspace, switchWorkspace } from "@/lib/client/workspace";
import { pageHref } from "@/lib/pageUrl";

/**
 * Moves or copies a page from your own workspace into an organization, with everything inside it.
 * Shows what will happen first (rows, shares and sites that are removed, links to pages left behind).
 */
export function MoveToOrganization({ pageId, title, onClose }: { pageId: string; title: string; onClose: () => void }) {
  const api = useOrgApi();
  const orgs = (useMyOrgs().data?.organizations ?? []).filter((o) => o.role !== "guest" && o.status === "active");
  const [orgId, setOrgId] = useState<string>("");
  const [mode, setMode] = useState<"move" | "copy">("move");
  const [preview, setPreview] = useState<{ pages: number; rows: number; shares: number; sites: number; outsideRelations: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const target = orgId || orgs[0]?.id || "";
  const from = activeWorkspace();
  useEffect(() => {
    if (!target) return;
    let live = true;
    api.call<{ preview: NonNullable<typeof preview> }>("orgAct", { orgId: target, what: "moveIn", args: { pageId, fromWorkspace: from, mode, preview: true } }).then((r) => live && setPreview(r.preview), (e) => live && notifyError(e));
    return () => {
      live = false;
    };
  }, [api, target, pageId, from, mode]);
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.call<{ pageId: string }>("orgAct", { orgId: target, what: "moveIn", args: { pageId, fromWorkspace: from, mode } });
      toast.success(mode === "move" ? "Moved into the organization" : "Copied into the organization");
      onClose();
      switchWorkspace(target, pageHref(r.pageId, title));
    } catch (e) {
      notifyError(e);
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Bring “${title || "Untitled"}” into an organization`} description="Everything inside comes too: sub-pages, database rows, files, comments and history." footer={<Button variant="primary" onClick={go} pending={busy} disabled={!target || !preview}>{mode === "move" ? "Move" : "Copy"}</Button>}>
      <div className="grid gap-3 px-5 pb-4">
        {orgs.length === 0 ? (
          <p className="flex items-center gap-2 text-[13px] text-fg-3"><Doodle icon={Building2} color={DOODLE.sage} size={15} /> You&apos;re not a member of an organization yet.</p>
        ) : (
          <>
            <Select label="Organization" variant="filled" value={target} onChange={setOrgId} options={orgs.map((o) => ({ value: o.id, label: o.name }))} />
            <Segmented label="Move or copy" value={mode} onChange={setMode} options={[{ value: "move", label: "Move" }, { value: "copy", label: "Copy" }]} />
            {!preview ? (
              <Skeleton className="h-16" />
            ) : (
              <Notice tone={preview.shares || preview.sites || preview.outsideRelations ? "warning" : "info"} title={`${preview.pages} page${preview.pages === 1 ? "" : "s"}${preview.rows ? ` and ${preview.rows} database row${preview.rows === 1 ? "" : "s"}` : ""}`}>
                <ul className="list-disc ps-4 text-[12.5px]">
                  <li>{mode === "move" ? "It leaves your workspace. Links between these pages keep working." : "Your workspace keeps the original."}</li>
                  <li>The organization&apos;s members can open it (make it private from Share afterwards).</li>
                  {preview.shares > 0 && <li>{preview.shares} share{preview.shares === 1 ? "" : "s"} with people are removed; the organization&apos;s rules apply now.</li>}
                  {preview.sites > 0 && <li>Its published site is taken offline.</li>}
                  {preview.outsideRelations > 0 && <li>{preview.outsideRelations} relation{preview.outsideRelations === 1 ? "" : "s"} point to pages that stay behind.</li>}
                </ul>
              </Notice>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
