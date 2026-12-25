"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Bot,
  CalendarDays,
  ChevronsRight,
  Clock,
  Eye,
  History,
  MessageSquare,
  Sparkles,
} from "@/components/icons";
import { IconButton, Popover, Select, SidePanel, Skeleton, cn } from "@/components/ui";
import { useOp } from "@/lib/client/data";
import { dateTime, pageTitle, timeAgo } from "@/lib/client/format";
import { pageHref } from "@/lib/pageUrl";
import type { PageRow } from "@/lib/client/types";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { Avatar } from "@/components/workspace/Sidebar";
import { PageIcon } from "@/components/workspace/PageIcon";

export interface InsightPerson {
  id: string;
  name: string;
  image: string | null;
}

export interface PageInsightsData {
  createdBy: InsightPerson & { at: number };
  updatedBy: InsightPerson & { at: number; source: "ui" | "mcp" };
  updates: {
    id: string;
    kind: "edited" | "assistant" | "restored" | "subpage" | "comment" | "created";
    at: number;
    actor: InsightPerson;
    detail: string;
    versionId?: string;
    wordCount?: number;
    subpageId?: string;
    subpageTitle?: string;
    subpageIcon?: string | null;
    commentBody?: string;
  }[];
  analytics: {
    days: 7 | 28 | 90;
    totalViews: number;
    uniqueViewers: number;
    series: { day: string; label: string; views: number; unique: number }[];
    viewers: (InsightPerson & { lastViewedAt: number; views: number })[];
    editors: {
      createdBy: InsightPerson & { at: number };
      updatedBy: InsightPerson & { at: number; source: "ui" | "mcp" };
    };
  };
}

function shortDate(ts: number) {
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

/** Notion-style right-side slide-over drawer with Updates timeline and Analytics tabs. */
export function PageActivityDrawer({
  page,
  open,
  tab,
  onTabChange,
  onClose,
  onOpenHistory,
}: {
  page: PageRow;
  open: boolean;
  tab: "updates" | "analytics";
  onTabChange: (tab: "updates" | "analytics") => void;
  onClose: () => void;
  onOpenHistory: () => void;
}) {
  const ws = useWorkspace();
  const [days, setDays] = useState<7 | 28 | 90>(28);
  const q = useOp<PageInsightsData>("pages.insights", open ? { id: page._id, days } : "skip");
  const [lastOpen, setLastOpen] = useState({ tab, data: q.data, pageId: page._id });
  if (open && (lastOpen.tab !== tab || lastOpen.data !== q.data || lastOpen.pageId !== page._id)) {
    setLastOpen({ tab, data: q.data, pageId: page._id });
  }
  const visibleTab = open ? tab : lastOpen.tab;
  const data = open ? q.data : lastOpen.pageId === page._id ? lastOpen.data : undefined;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const showHistory = ws.settings?.showViewHistory !== false;
  const setShowHistory = (val: string) => {
    void ws
      .call("settings.update", { showViewHistory: val === "allow" })
      .catch((e) => notifyError(e, "Couldn't update view history setting."));
  };

  return (
    <SidePanel open={open} label="Updates and analytics" onClose={onClose}>
      <div className="flex items-center gap-1 border-b border-line px-3 pt-2.5">
        <IconButton label="Close panel" size="sm" className="mb-1.5 -ms-1" onClick={onClose}>
          <ChevronsRight className="size-4" />
        </IconButton>
        <div role="tablist" aria-label="Page activity" className="flex items-center gap-1">
          {(["updates", "analytics"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={visibleTab === t}
              onClick={() => onTabChange(t)}
              className={cn(
                "relative px-2.5 pb-2 pt-1 text-[13px] font-medium max-activity-tab",
                visibleTab === t ? "text-fg" : "text-fg-3 hover:text-fg-2",
              )}
            >
              {t === "updates" ? "Updates" : "Analytics"}
            </button>
          ))}
        </div>
      </div>

      <div key={visibleTab} role="tabpanel" aria-label={visibleTab === "updates" ? "Updates" : "Analytics"} className="max-activity-panel scroll-quiet min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
        {!data ? (
          <div className="grid gap-3 pt-1">
            <Skeleton className="h-24" />
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : visibleTab === "updates" ? (
          <UpdatesTab page={page} data={data} onOpenHistory={onOpenHistory} />
        ) : (
          <AnalyticsTab
            data={data}
            days={days}
            onDaysChange={setDays}
            showHistory={showHistory}
            onShowHistoryChange={setShowHistory}
          />
        )}
      </div>
    </SidePanel>
  );
}

function UpdatesTab({
  page,
  data,
  onOpenHistory,
}: {
  page: PageRow;
  data: PageInsightsData;
  onOpenHistory: () => void;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
      {data.updates.map((item) => (
        <div key={item.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5 border-b border-line/70 py-3 first:pt-1 last:border-b-0">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-start gap-2">
              <Avatar name={item.actor.name} url={item.actor.image} size={22} />
              <div className="min-w-0">
                <p className="text-[12.5px] leading-snug text-fg">
                  <span className="font-medium">{item.actor.name}</span>{" "}
                  <span className="text-fg-2">
                    {item.kind === "created"
                      ? "created"
                      : item.kind === "comment"
                        ? "commented on"
                        : item.kind === "assistant"
                          ? "edited with AI"
                          : "edited"}
                  </span>{" "}
                  <span className="inline-flex items-center gap-1 align-middle font-medium text-fg">
                    <PageIcon icon={page.icon} kind={page.kind} size={13} />
                    <span className="truncate">{pageTitle(page.title)}</span>
                  </span>
                </p>
                <p className="mt-0.5 text-[11.5px] text-fg-3" title={dateTime(item.at)}>
                  {shortDate(item.at)} · {timeAgo(item.at)}
                </p>
              </div>
            </div>
            {item.versionId && (
              <IconButton label="Open version history" size="xs" onClick={onOpenHistory}>
                <Clock className="size-3.5" />
              </IconButton>
            )}
          </div>

          {item.kind === "subpage" && item.subpageId && (
            <Link
              href={pageHref(item.subpageId, item.subpageTitle ?? "")}
              prefetch={false}
              className="ms-7 flex items-center gap-2 rounded-md border border-line/80 bg-accent-soft/55 px-2.5 py-2 text-[12.5px] font-medium text-accent-text hover:bg-accent-soft"
            >
              <PageIcon icon={item.subpageIcon ?? null} kind="page" size={14} />
              <span className="truncate">{item.subpageTitle || "Untitled"}</span>
            </Link>
          )}

          {item.kind === "comment" && item.commentBody && (
            <div className="ms-7 flex items-start gap-2 rounded-md border border-line bg-overlay px-2.5 py-2 text-[12.5px] text-fg-2">
              <MessageSquare className="mt-0.5 size-3.5 shrink-0 text-fg-3" />
              <span className="line-clamp-3 break-words">{item.commentBody}</span>
            </div>
          )}

          {(item.kind === "assistant" || item.kind === "restored" || (item.versionId && item.wordCount !== undefined)) && (
            <button
              type="button"
              onClick={onOpenHistory}
              className="ms-7 flex items-center justify-between gap-2 rounded-md border border-line/80 bg-surface-2/80 px-2.5 py-1.5 text-start text-[12px] text-fg-2 hover:bg-hover hover:text-fg"
            >
              <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                {item.kind === "assistant" ? (
                  <Bot className="size-3.5 shrink-0 text-accent-text" />
                ) : item.kind === "restored" ? (
                  <History className="size-3.5 shrink-0 text-fg-3" />
                ) : (
                  <Sparkles className="size-3.5 shrink-0 text-fg-3" />
                )}
                <span className="truncate">{item.detail}</span>
              </span>
              {item.wordCount !== undefined && <span className="shrink-0 tabular-nums text-[11px] text-fg-3">{item.wordCount.toLocaleString("en")}w</span>}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function AnalyticsTab({
  data,
  days,
  onDaysChange,
  showHistory,
  onShowHistoryChange,
}: {
  data: PageInsightsData;
  days: 7 | 28 | 90;
  onDaysChange: (d: 7 | 28 | 90) => void;
  showHistory: boolean;
  onShowHistoryChange: (v: string) => void;
}) {
  const { analytics } = data;
  return (
    <div className="grid gap-5">
      <section aria-label="Page views" className="grid gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-1.5">
            <h3 className="text-[13px] font-semibold text-fg">Views</h3>
            <span className="text-[12px] tabular-nums text-fg-3">({analytics.totalViews.toLocaleString("en")} total)</span>
          </div>
          <div className="flex items-center gap-1">
            <CalendarDays className="size-3.5 text-accent-text" aria-hidden />
            <Select
              label="Views time range"
              size="sm"
              variant="ghost"
              className="text-[12px] text-accent-text"
              value={String(days)}
              onChange={(v) => onDaysChange(Number(v) as 7 | 28 | 90)}
              options={[
                { value: "7", label: "Last 7 Days" },
                { value: "28", label: "Last 28 Days" },
                { value: "90", label: "Last 90 Days" },
              ]}
            />
          </div>
        </div>
        <ViewsChart series={analytics.series} />
      </section>

      <section aria-label="Viewers" className="grid gap-2.5 border-t border-line pt-4">
        <div className="flex items-center justify-between">
          <h3 className="text-[13px] font-semibold text-fg">Viewers</h3>
          <span className="text-[11.5px] tabular-nums text-fg-3">{analytics.uniqueViewers} unique</span>
        </div>

        <div className="flex items-center justify-between gap-2.5 rounded-lg border border-line bg-overlay px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="text-[12.5px] font-medium text-fg">Show your view history</p>
            <p className="mt-0.5 text-[11.5px] leading-snug text-fg-3">Page editors can see when you viewed this page.</p>
          </div>
          <div className="shrink-0">
            <Select
              label="Show your view history"
              size="sm"
              variant="filled"
              className="min-w-[78px]"
              value={showHistory ? "allow" : "hide"}
              onChange={onShowHistoryChange}
              options={[
                { value: "allow", label: "Allow" },
                { value: "hide", label: "Hide" },
              ]}
            />
          </div>
        </div>

        {analytics.viewers.length === 0 ? (
          <p className="py-1 text-[12px] text-fg-3">No recorded views yet.</p>
        ) : (
          <ul className="grid gap-1">
            {analytics.viewers.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-2 rounded-md px-1 py-1.5">
                <div className="flex min-w-0 items-center gap-2">
                  <Avatar name={v.name} url={v.image} size={22} />
                  <span className="truncate text-[13px] text-fg">{v.name}</span>
                </div>
                <span className="shrink-0 text-[11.5px] text-fg-3" title={`${v.views} view${v.views === 1 ? "" : "s"} · ${dateTime(v.lastViewedAt)}`}>
                  {timeAgo(v.lastViewedAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Editors" className="grid gap-3 border-t border-line pt-4">
        <h3 className="text-[13px] font-semibold text-fg">Editors</h3>
        <div className="grid gap-1">
          <span className="text-[11.5px] text-fg-3">Created by</span>
          <div className="flex items-center justify-between gap-2 py-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <Avatar name={analytics.editors.createdBy.name} url={analytics.editors.createdBy.image} size={22} />
              <span className="truncate text-[13px] text-fg">{analytics.editors.createdBy.name}</span>
            </div>
            <span className="shrink-0 text-[11.5px] text-fg-3" title={dateTime(analytics.editors.createdBy.at)}>
              {timeAgo(analytics.editors.createdBy.at)}
            </span>
          </div>
        </div>
        <div className="grid gap-1">
          <span className="text-[11.5px] text-fg-3">Recently edited by</span>
          <div className="flex items-center justify-between gap-2 py-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <Avatar name={analytics.editors.updatedBy.name} url={analytics.editors.updatedBy.image} size={22} />
              <span className="truncate text-[13px] text-fg">{analytics.editors.updatedBy.name}</span>
            </div>
            <span className="shrink-0 text-[11.5px] text-fg-3" title={dateTime(analytics.editors.updatedBy.at)}>
              {timeAgo(analytics.editors.updatedBy.at)}
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}

/** Crisp SVG area chart matching Notion's Analytics panel: total views (blue) + unique viewers (amber). */
function ViewsChart({ series }: { series: { day: string; label: string; views: number; unique: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const w = 280;
  const h = 132;
  const padL = 22;
  const padR = 8;
  const padT = 10;
  const padB = 22;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const maxVal = Math.max(4, ...series.map((s) => s.views));
  const stepX = series.length > 1 ? innerW / (series.length - 1) : innerW;
  const xOf = (i: number) => padL + i * stepX;
  const yOf = (v: number) => padT + innerH - (v / maxVal) * innerH;

  const linePath = (key: "views" | "unique") =>
    series.map((p, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${yOf(p[key]).toFixed(1)}`).join(" ");
  const areaPath = (key: "views" | "unique") => {
    if (!series.length) return "";
    return `${linePath(key)} L${xOf(series.length - 1).toFixed(1)},${(padT + innerH).toFixed(1)} L${xOf(0).toFixed(1)},${(padT + innerH).toFixed(1)} Z`;
  };

  const yTicks = [maxVal, Math.round((maxVal * 3) / 4), Math.round(maxVal / 2), Math.round(maxVal / 4)].filter(
    (v, i, a) => v > 0 && a.indexOf(v) === i,
  );
  const xTickIdx = series.length >= 3 ? [Math.floor(series.length * 0.18), Math.floor(series.length * 0.5), Math.floor(series.length * 0.82)] : [0];
  const hovered = hover !== null ? series[hover] : null;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="block h-[132px] w-full select-none overflow-visible"
        role="img"
        aria-label="Page views over time"
        onMouseLeave={() => setHover(null)}
      >
        {/* Y-axis ticks & subtle horizontal guide lines */}
        {yTicks.map((tick) => {
          const y = yOf(tick);
          return (
            <g key={tick}>
              <line x1={padL} x2={w - padR} y1={y} y2={y} stroke="var(--line)" strokeWidth="0.75" strokeDasharray="2 3" opacity="0.6" />
              <text x={padL - 6} y={y + 3.5} textAnchor="end" fontSize="10" fill="var(--fg-3)">
                {tick}
              </text>
            </g>
          );
        })}
        {/* Axes */}
        <line x1={padL} x2={padL} y1={padT} y2={padT + innerH} stroke="var(--line-strong)" strokeWidth="1" />
        <line x1={padL} x2={w - padR} y1={padT + innerH} y2={padT + innerH} stroke="var(--line-strong)" strokeWidth="1" />

        {/* Total views area + line */}
        <path d={areaPath("views")} fill="color-mix(in oklch, var(--accent) 28%, transparent)" />
        <path d={linePath("views")} fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinejoin="round" />

        {/* Unique viewers area + line */}
        <path d={areaPath("unique")} fill="color-mix(in oklch, var(--warning) 30%, transparent)" />
        <path d={linePath("unique")} fill="none" stroke="var(--warning)" strokeWidth="1.25" strokeLinejoin="round" />

        {/* Hover vertical marker */}
        {hover !== null && series[hover] && (
          <>
            <line x1={xOf(hover)} x2={xOf(hover)} y1={padT} y2={padT + innerH} stroke="var(--fg-3)" strokeWidth="1" strokeDasharray="2 2" />
            <circle cx={xOf(hover)} cy={yOf(series[hover].views)} r="3" fill="var(--accent)" stroke="var(--surface)" strokeWidth="1.5" />
          </>
        )}

        {/* X-axis date labels */}
        {xTickIdx.map((idx) => {
          const pt = series[idx];
          if (!pt) return null;
          return (
            <text key={idx} x={xOf(idx)} y={h - 4} textAnchor="middle" fontSize="10" fill="var(--fg-3)">
              {pt.label}
            </text>
          );
        })}

        {/* Invisible interactive hover bands */}
        {series.map((pt, i) => (
          <rect
            key={pt.day}
            x={Math.max(padL, xOf(i) - stepX / 2)}
            y={padT}
            width={Math.max(6, stepX)}
            height={innerH}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
          />
        ))}
      </svg>
      {hovered && (
        <div className="pointer-events-none absolute end-1 top-0 rounded-md border border-line bg-overlay px-2 py-1 text-[11px] shadow-pop">
          <span className="font-medium text-fg">{hovered.label}</span>
          <span className="text-fg-3">
            {" "}
            · {hovered.views} view{hovered.views === 1 ? "" : "s"} ({hovered.unique} unique)
          </span>
        </div>
      )}
    </div>
  );
}
