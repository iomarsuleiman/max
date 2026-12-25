"use client";

import { useState } from "react";
import { Activity, Eye } from "@/components/icons";
import { Popover } from "@/components/ui";
import { useOp } from "@/lib/client/data";
import { dateTime, timeAgo } from "@/lib/client/format";
import type { PageRow } from "@/lib/client/types";
import { useWorkspace } from "@/components/workspace/context";
import { Avatar } from "@/components/workspace/Sidebar";
import type { PageInsightsData } from "./PageActivityDrawer";

export function shortDate(ts: number) {
  const d = new Date(ts);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

/** Top-bar "Edited …" button with Notion-style Activity popover. */
export function PageActivityPopover({
  page,
  onOpenDrawer,
}: {
  page: PageRow;
  onOpenDrawer: (tab: "updates" | "analytics") => void;
}) {
  const ws = useWorkspace();
  const [open, setOpen] = useState(false);
  const q = useOp<PageInsightsData>("pages.insights", open ? { id: page._id, days: 28 } : "skip");
  const fallbackName = ws.settings?.displayName || ws.identity.name || "You";
  const fallbackImage = ws.identity.imageUrl ?? null;
  const updatedBy = q.data?.updatedBy ?? { id: page.updatedBy ?? "", name: fallbackName, image: fallbackImage, at: page.updatedAt, source: "ui" as const };
  const createdBy = q.data?.createdBy ?? { id: page.createdBy ?? "", name: fallbackName, image: fallbackImage, at: page.createdAt };
  const editedByAi = updatedBy.source === "mcp";

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="end"
      className="w-72 p-0"
      trigger={
        <button
          type="button"
          className="inline-flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[12.5px] text-fg-3 hover:bg-hover hover:text-fg-2 max-lg:hidden"
          title={`Last edited ${dateTime(page.updatedAt)}`}
        >
          <span>Edited {timeAgo(page.updatedAt)}</span>
          {editedByAi && (
            <span className="inline-flex items-center rounded border border-line bg-surface-2 px-1 py-px text-[10px] font-semibold tracking-wide text-fg-2">
              AI
            </span>
          )}
        </button>
      }
    >
      <div className="grid gap-1 p-3">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-[12px] font-medium text-fg-3">Activity</span>
          {editedByAi && (
            <span className="inline-flex items-center gap-1 text-[11.5px] text-fg-3">
              <span className="rounded border border-line bg-surface-2 px-1 py-px text-[10px] font-semibold text-fg-2">AI</span>
              Page edited with AI
            </span>
          )}
        </div>
        <div className="flex items-start justify-between gap-2 rounded-md px-1 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <Avatar name={updatedBy.name} url={updatedBy.image} size={22} />
            <div className="min-w-0 leading-tight">
              <p className="truncate text-[12.5px] text-fg">
                Edited by <span className="font-medium">{updatedBy.name}</span>
              </p>
              {editedByAi && <p className="text-[11.5px] text-fg-3">with an assistant</p>}
            </div>
          </div>
          <span className="shrink-0 text-[11.5px] text-fg-3" title={dateTime(updatedBy.at)}>
            {shortDate(updatedBy.at)}
          </span>
        </div>
        <div className="flex items-start justify-between gap-2 rounded-md px-1 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <Avatar name={createdBy.name} url={createdBy.image} size={22} />
            <div className="min-w-0 leading-tight">
              <p className="truncate text-[12.5px] text-fg">
                Created by <span className="font-medium">{createdBy.name}</span>
              </p>
            </div>
          </div>
          <span className="shrink-0 text-[11.5px] text-fg-3" title={dateTime(createdBy.at)}>
            {shortDate(createdBy.at)}
          </span>
        </div>
      </div>
      <div className="flex items-center justify-between border-t border-line px-3 py-2">
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            onOpenDrawer("updates");
          }}
          className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[12.5px] text-fg-2 hover:bg-hover hover:text-fg"
        >
          <Activity className="size-3.5 text-fg-3" />
          Updates
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            onOpenDrawer("analytics");
          }}
          className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[12.5px] text-fg-2 hover:bg-hover hover:text-fg"
        >
          <Eye className="size-3.5 text-fg-3" />
          Analytics
        </button>
      </div>
    </Popover>
  );
}
