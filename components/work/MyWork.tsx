"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, CalendarDays, CheckSquare, ChevronLeft, ChevronRight, ClipboardCheck, Flag, LayoutGrid, Megaphone, Settings } from "@/components/icons";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { Button, Dialog, EmptyState, Segmented, Skeleton, Switch, cn } from "@/components/ui";
import { useOrgRead } from "@/lib/client/organizations";
import { useOp } from "@/lib/client/data";
import { useWorkspace, notifyError } from "@/components/workspace/context";
import { switchWorkspace, activeWorkspace } from "@/lib/client/workspace";
import { pageHref } from "@/lib/pageUrl";
import { greeting, timeAgo } from "@/lib/client/format";
import { toast } from "sonner";

interface Task {
  id: string;
  title: string;
  database: string;
  status: string | null;
  due: string | null;
  overdue: boolean;
  dueSoon: boolean;
  done: boolean;
  ws: string | null;
  workspace: string;
}
interface Work {
  places: { ws: string | null; name: string; kind: string }[];
  tasks: Task[];
  reviews: { id: string; pageId: string; pageTitle: string; kind: string; requestedByName: string | null; createdAt: number; dueAt: number | null; ws: string | null; workspace: string }[];
  announcements: { id: string; title: string; body: string | null; pageId: string | null; ws: string | null; by: string | null; at: number; read: boolean }[];
  calendar: { id: string; title: string; date: string; kind: "due" | "milestone" | "review"; database: string | null; done: boolean; ws: string | null; workspace: string }[];
}

/** Opens a page in the workspace it lives in. */
function open(ws: string | null, pageId: string, title?: string) {
  if ((activeWorkspace() ?? null) !== ws) switchWorkspace(ws, pageHref(pageId, title));
  else window.location.assign(pageHref(pageId, title));
}

function Item({ title, sub, ws, pageId, tone }: { title: string; sub: string; ws: string | null; pageId: string; tone?: "danger" | "warning" }) {
  return (
    <li>
      <Link href={pageHref(pageId, title)} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); open(ws, pageId, title); }} className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-hover">
        <span className="min-w-0 flex-1 text-[13.5px]">
          <span className="block truncate font-medium">{title}</span>
          <span className={cn("block truncate text-[12px]", tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : "text-fg-3")}>{sub}</span>
        </span>
      </Link>
    </li>
  );
}

function Section({ icon, color, title, count, children }: { icon: Parameters<typeof Doodle>[0]["icon"]; color: string; title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="settings-card py-3" aria-label={title}>
      <h2 className="mb-1 flex items-center gap-2 text-[14px] font-semibold"><Doodle icon={icon} color={color} size={15} /> {title}{count ? <span className="font-normal text-fg-3">· {count}</span> : null}</h2>
      {children}
    </section>
  );
}

const fmt = (d: string) => new Date(d.length <= 10 ? `${d}T00:00` : d).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

const DEFAULT_SECTIONS = ["reviews", "overdue", "week", "later", "nodate", "announcements"] as const;
const SECTION_LABEL: Record<string, string> = {
  reviews: "Waiting for your review",
  overdue: "Overdue tasks",
  week: "This week",
  later: "Later tasks",
  nodate: "No due date",
  announcements: "Announcements",
};

/**
 * Your home across Max: tasks assigned to you everywhere, reviews waiting for you, announcements,
 * and a company month-grid & list calendar across every workspace and organization you're in.
 * Layout order, visibility and columns are saved per person in Settings.
 */
export function MyWork() {
  const ws = useWorkspace();
  const [tab, setTab] = useState<"open" | "calendar">("open");
  const [calMode, setCalMode] = useState<"month" | "list">("month");
  const [monthOffset, setMonthOffset] = useState(0);
  const [customizing, setCustomizing] = useState(false);
  const [now] = useState(() => Date.now());

  const monthAnchor = useMemo(() => {
    const d = new Date(now);
    return new Date(d.getFullYear(), d.getMonth() + monthOffset, 1);
  }, [now, monthOffset]);

  const range = useMemo(() => {
    if (tab !== "calendar" || calMode !== "month") return {};
    const first = new Date(monthAnchor.getFullYear(), monthAnchor.getMonth(), 1);
    const last = new Date(monthAnchor.getFullYear(), monthAnchor.getMonth() + 1, 0);
    const startPad = (first.getDay() + 6) % 7;
    const from = new Date(first.getTime() - startPad * 86_400_000).toISOString().slice(0, 10);
    const to = new Date(last.getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
    return { from, to };
  }, [tab, calMode, monthAnchor]);

  const q = useOrgRead<Work>("myWorkQuery", range);
  const settingsQ = useOp<{ settings: { dashboardLayout?: { sections: string[]; hidden: string[]; columns?: 1 | 2 } | null } }>("settings.get", {});
  const savedLayout = settingsQ.data?.settings?.dashboardLayout;
  const layout = useMemo(() => {
    const order = savedLayout?.sections?.length ? [...savedLayout.sections, ...DEFAULT_SECTIONS.filter((s) => !savedLayout.sections.includes(s))] : [...DEFAULT_SECTIONS];
    const hidden = new Set(savedLayout?.hidden ?? []);
    const columns: 1 | 2 = savedLayout?.columns === 1 ? 1 : 2;
    return { order, hidden, columns };
  }, [savedLayout]);

  const saveLayout = (next: { sections: string[]; hidden: string[]; columns: 1 | 2 }) =>
    ws.call("settings.update", { dashboardLayout: next }).then(() => toast.success("Dashboard layout saved"), notifyError);

  const w = q.data;
  const groups = useMemo(() => {
    const t = w?.tasks ?? [];
    return new Map<string, { title: string; items: Task[] }>([
      ["overdue", { title: "Overdue", items: t.filter((x) => x.overdue) }],
      ["week", { title: "This week", items: t.filter((x) => x.dueSoon) }],
      ["later", { title: "Later", items: t.filter((x) => !x.overdue && !x.dueSoon && x.due) }],
      ["nodate", { title: "No due date", items: t.filter((x) => !x.due) }],
    ]);
  }, [w]);

  const weeks = useMemo(() => {
    const m = new Map<string, Work["calendar"]>();
    for (const c of w?.calendar ?? []) {
      const d = new Date(`${c.date}T00:00`);
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      const k = d.toISOString().slice(0, 10);
      m.set(k, [...(m.get(k) ?? []), c]);
    }
    return [...m];
  }, [w]);

  const monthCells = useMemo(() => {
    const y = monthAnchor.getFullYear();
    const m = monthAnchor.getMonth();
    const first = new Date(y, m, 1);
    const startPad = (first.getDay() + 6) % 7;
    const start = new Date(y, m, 1 - startPad);
    const byDate = new Map<string, Work["calendar"]>();
    for (const item of w?.calendar ?? []) {
      const key = item.date.slice(0, 10);
      byDate.set(key, [...(byDate.get(key) ?? []), item]);
    }
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      return { iso, day: d.getDate(), inMonth: d.getMonth() === m, items: byDate.get(iso) ?? [] };
    });
  }, [monthAnchor, w]);

  const many = (w?.places.length ?? 0) > 1;
  const todayIso = new Date(now).toISOString().slice(0, 10);

  const renderSection = (key: string) => {
    if (!w || layout.hidden.has(key)) return null;
    if (key === "reviews") {
      if (!w.reviews.length) return null;
      return (
        <Section key={key} icon={ClipboardCheck} color={DOODLE.mint} title="Waiting for your review" count={w.reviews.length}>
          <ul>{w.reviews.map((r) => <Item key={r.id} title={r.pageTitle} ws={r.ws} pageId={r.pageId} tone={r.dueAt && r.dueAt < now ? "danger" : undefined} sub={`${r.requestedByName ?? "Someone"} asked ${timeAgo(r.createdAt)}${r.dueAt ? ` · due ${new Date(r.dueAt).toLocaleDateString()}` : ""}${many ? ` · ${r.workspace}` : ""}`} />)}</ul>
        </Section>
      );
    }
    if (key === "announcements") {
      return (
        <Section key={key} icon={Megaphone} color={DOODLE.orange} title="Announcements">
          {w.announcements.length === 0 ? <p className="px-2 py-1 text-[12.5px] text-fg-3">None yet.</p> : (
            <ul>{w.announcements.map((a) => (a.pageId ? <Item key={a.id} title={a.title.replace(/^📣 /, "")} ws={a.ws} pageId={a.pageId} sub={`${a.by ?? "An admin"} · ${timeAgo(a.at)}`} /> : null))}</ul>
          )}
        </Section>
      );
    }
    const g = groups.get(key);
    if (!g || !g.items.length) return null;
    return (
      <Section key={key} icon={key === "overdue" ? Flag : CheckSquare} color={key === "overdue" ? DOODLE.red : key === "week" ? DOODLE.amber : DOODLE.violet} title={g.title} count={g.items.length}>
        <ul>{g.items.map((t) => <Item key={t.id} title={t.title} ws={t.ws} pageId={t.id} tone={t.overdue ? "danger" : undefined} sub={[t.due ? fmt(t.due) : null, t.status, t.database, many ? t.workspace : null].filter(Boolean).join(" · ")} />)}</ul>
      </Section>
    );
  };

  const renderedSections = layout.order.map(renderSection).filter(Boolean);
  const hasTasks = (w?.tasks.length ?? 0) > 0;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto" id="page-scroll">
      <div className="mx-auto w-full max-w-[980px] px-4 pb-24 pt-8 sm:px-10">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-mono text-[11px] font-bold tracking-[.16em] text-fg-3">MY WORK</p>
            <h1 className="mt-1 text-[30px] font-bold tracking-tight">{greeting()}</h1>
            <p className="mt-1 text-[13.5px] text-fg-2">Everything assigned to you and waiting for you{many ? `, across ${w!.places.length} workspaces and organizations` : ""}.</p>
          </div>
          {tab === "open" && (
            <Button size="sm" variant="ghost" icon={<Settings className="size-3.5" />} onClick={() => setCustomizing(true)}>
              Customize layout
            </Button>
          )}
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <Segmented label="View" value={tab} onChange={setTab} options={[{ value: "open", label: "To do" }, { value: "calendar", label: "Calendar" }]} />
          {tab === "calendar" && (
            <div className="flex items-center gap-2">
              {calMode === "month" && (
                <div className="flex items-center gap-1">
                  <Button size="xs" variant="ghost" icon={<ChevronLeft className="size-3.5" />} onClick={() => setMonthOffset((m) => m - 1)} aria-label="Previous month" />
                  <Button size="xs" variant="ghost" onClick={() => setMonthOffset(0)}>
                    {monthAnchor.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
                  </Button>
                  <Button size="xs" variant="ghost" icon={<ChevronRight className="size-3.5" />} onClick={() => setMonthOffset((m) => m + 1)} aria-label="Next month" />
                </div>
              )}
              <Segmented label="Calendar mode" value={calMode} onChange={(v) => setCalMode(v as "month" | "list")} options={[{ value: "month", label: "Month" }, { value: "list", label: "List" }]} />
            </div>
          )}
        </div>
        {!w ? (
          <div className="mt-6 grid gap-3"><Skeleton className="h-28" /><Skeleton className="h-48" /></div>
        ) : tab === "open" ? (
          <div className={cn("mt-6 grid gap-4", layout.columns === 2 && "lg:grid-cols-2")}>
            {renderedSections.length === 0 || (!hasTasks && !w.reviews.length && layout.hidden.has("announcements")) ? (
              <EmptyState icon={<CheckSquare />} title="Nothing assigned to you" body="Rows where you're in a Person property (like Assignee) show up here, from every workspace and organization." />
            ) : (
              renderedSections
            )}
          </div>
        ) : calMode === "month" ? (
          <div className="mt-6 overflow-hidden rounded-xl shadow-[0_0_0_1px_var(--line)]" aria-label="Company month calendar">
            <div className="grid grid-cols-7 border-b border-line bg-surface-2 text-center text-[11.5px] font-medium text-fg-3">
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
                <div key={d} className="py-2">{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 divide-x divide-y divide-line">
              {monthCells.map((cell) => (
                <div key={cell.iso} className={cn("min-h-[96px] p-1.5 text-[12px]", !cell.inMonth && "bg-surface-2/50 text-fg-3")}>
                  <div className="mb-1 flex items-center justify-between">
                    <span className={cn("inline-flex size-5 items-center justify-center rounded-full text-[11.5px] tabular-nums", cell.iso === todayIso && "bg-accent font-semibold text-white")}>
                      {cell.day}
                    </span>
                  </div>
                  <ul className="grid gap-0.5">
                    {cell.items.slice(0, 3).map((c, i) => (
                      <li key={`${c.id}-${i}`}>
                        <Link
                          href={pageHref(c.id, c.title)}
                          onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); open(c.ws, c.id, c.title); }}
                          className={cn(
                            "block truncate rounded px-1 py-0.5 text-[11px] hover:opacity-85",
                            c.kind === "milestone" ? "bg-accent-soft text-accent" : c.kind === "review" ? "bg-warning-soft text-fg" : c.done ? "bg-surface-2 text-fg-3 line-through" : "bg-surface-2 text-fg",
                          )}
                          title={`${c.title}${c.database ? ` · ${c.database}` : ""}`}
                        >
                          {c.kind === "milestone" ? "◆ " : c.kind === "review" ? "✓ " : ""}{c.title}
                        </Link>
                      </li>
                    ))}
                    {cell.items.length > 3 && <li className="px-1 text-[10.5px] text-fg-3">+{cell.items.length - 3} more</li>}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="mt-6 grid gap-4">
            {weeks.length === 0 ? (
              <EmptyState icon={<CalendarDays />} title="Nothing dated in the next six weeks" body="Due dates, milestones and wiki review dates from every workspace and organization appear here." />
            ) : (
              weeks.map(([week, items]) => (
                <Section key={week} icon={CalendarDays} color={DOODLE.blue} title={`Week of ${fmt(week)}`} count={items.length}>
                  <ul>{items.map((c, i) => <Item key={`${c.id}-${i}`} title={`${c.kind === "milestone" ? "◆ " : c.kind === "review" ? "Review: " : ""}${c.title}`} ws={c.ws} pageId={c.id} tone={!c.done && c.date < todayIso ? "warning" : undefined} sub={[fmt(c.date), c.done ? "done" : null, c.database, many ? c.workspace : null].filter(Boolean).join(" · ")} />)}</ul>
                </Section>
              ))
            )}
          </div>
        )}
        {customizing && (
          <LayoutDialog
            order={layout.order}
            hidden={[...layout.hidden]}
            columns={layout.columns}
            onClose={() => setCustomizing(false)}
            onSave={async (next) => {
              await saveLayout(next);
              setCustomizing(false);
            }}
          />
        )}
      </div>
    </div>
  );
}

function LayoutDialog({
  order,
  hidden,
  columns,
  onClose,
  onSave,
}: {
  order: string[];
  hidden: string[];
  columns: 1 | 2;
  onClose: () => void;
  onSave: (next: { sections: string[]; hidden: string[]; columns: 1 | 2 }) => Promise<void>;
}) {
  const [sections, setSections] = useState(order);
  const [hiddenSet, setHiddenSet] = useState(new Set(hidden));
  const [cols, setCols] = useState<1 | 2>(columns);
  const [busy, setBusy] = useState(false);
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= sections.length) return;
    const copy = [...sections];
    [copy[i], copy[j]] = [copy[j], copy[i]];
    setSections(copy);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Customize My Work layout" description="Saved to your account across devices." size="sm">
      <div className="grid gap-4 px-5 pb-5">
        <div className="flex items-center justify-between gap-2 text-[13px]">
          <span className="flex items-center gap-1.5 font-medium"><LayoutGrid className="size-3.5 text-fg-3" /> Columns</span>
          <Segmented label="Columns" value={String(cols)} onChange={(v) => setCols(v === "1" ? 1 : 2)} options={[{ value: "1", label: "1 column" }, { value: "2", label: "2 columns" }]} />
        </div>
        <ul className="divide-y divide-line rounded-lg shadow-[0_0_0_1px_var(--line)]">
          {sections.map((k, i) => (
            <li key={k} className="flex items-center gap-2 px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1 font-medium">{SECTION_LABEL[k] ?? k}</span>
              <Button size="xs" variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${k} up`} icon={<ArrowUp className="size-3.5" />} />
              <Button size="xs" variant="ghost" disabled={i === sections.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${k} down`} icon={<ArrowDown className="size-3.5" />} />
              <Switch
                checked={!hiddenSet.has(k)}
                label={`Show ${SECTION_LABEL[k] ?? k}`}
                onCheckedChange={(on) =>
                  setHiddenSet((prev) => {
                    const n = new Set(prev);
                    if (on) n.delete(k);
                    else n.add(k);
                    return n;
                  })
                }
              />
            </li>
          ))}
        </ul>
        <div className="flex justify-between gap-2">
          <Button size="sm" variant="ghost" onClick={() => (setSections([...DEFAULT_SECTIONS]), setHiddenSet(new Set()), setCols(2))}>Reset</Button>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button size="sm" variant="primary" pending={busy} onClick={async () => (setBusy(true), await onSave({ sections, hidden: [...hiddenSet], columns: cols }), setBusy(false))}>Save layout</Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
