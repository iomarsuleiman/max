"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { CalendarDays, CheckSquare, ClipboardCheck, Flag, Megaphone } from "@/components/icons";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { EmptyState, Segmented, Skeleton, cn } from "@/components/ui";
import { useOrgRead } from "@/lib/client/organizations";
import { switchWorkspace, activeWorkspace } from "@/lib/client/workspace";
import { pageHref } from "@/lib/pageUrl";
import { greeting, timeAgo } from "@/lib/client/format";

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

/**
 * Your home across Max: tasks assigned to you everywhere, reviews waiting for you, announcements,
 * and what's coming up in every workspace and organization you're in.
 */
export function MyWork() {
  const q = useOrgRead<Work>("myWorkQuery", {});
  const [tab, setTab] = useState<"open" | "calendar">("open");
  const [now] = useState(() => Date.now());
  const w = q.data;
  const groups = useMemo(() => {
    const t = w?.tasks ?? [];
    return [
      { key: "overdue", title: "Overdue", items: t.filter((x) => x.overdue) },
      { key: "week", title: "This week", items: t.filter((x) => x.dueSoon) },
      { key: "later", title: "Later", items: t.filter((x) => !x.overdue && !x.dueSoon && x.due) },
      { key: "nodate", title: "No due date", items: t.filter((x) => !x.due) },
    ].filter((g) => g.items.length);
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
  const many = (w?.places.length ?? 0) > 1;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" id="page-scroll">
      <div className="mx-auto w-full max-w-[920px] px-4 pb-24 pt-8 sm:px-10">
        <p className="font-mono text-[11px] font-bold tracking-[.16em] text-fg-3">MY WORK</p>
        <h1 className="mt-1 text-[30px] font-bold tracking-tight">{greeting()}</h1>
        <p className="mt-1 text-[13.5px] text-fg-2">Everything assigned to you and waiting for you{many ? `, across ${w!.places.length} workspaces and organizations` : ""}.</p>
        <div className="mt-5"><Segmented label="View" value={tab} onChange={setTab} options={[{ value: "open", label: "To do" }, { value: "calendar", label: "Coming up" }]} /></div>
        {!w ? (
          <div className="mt-6 grid gap-3"><Skeleton className="h-28" /><Skeleton className="h-48" /></div>
        ) : tab === "open" ? (
          <div className="mt-6 grid gap-4 lg:grid-cols-[1fr_300px]">
            <div className="grid content-start gap-4">
              {w.reviews.length > 0 && (
                <Section icon={ClipboardCheck} color={DOODLE.mint} title="Waiting for your review" count={w.reviews.length}>
                  <ul>{w.reviews.map((r) => <Item key={r.id} title={r.pageTitle} ws={r.ws} pageId={r.pageId} tone={r.dueAt && r.dueAt < now ? "danger" : undefined} sub={`${r.requestedByName ?? "Someone"} asked ${timeAgo(r.createdAt)}${r.dueAt ? ` · due ${new Date(r.dueAt).toLocaleDateString()}` : ""}${many ? ` · ${r.workspace}` : ""}`} />)}</ul>
                </Section>
              )}
              {groups.length === 0 ? (
                <EmptyState icon={<CheckSquare />} title="Nothing assigned to you" body="Rows where you're in a Person property (like Assignee) show up here, from every workspace and organization." />
              ) : (
                groups.map((g) => (
                  <Section key={g.key} icon={g.key === "overdue" ? Flag : CheckSquare} color={g.key === "overdue" ? DOODLE.red : g.key === "week" ? DOODLE.amber : DOODLE.violet} title={g.title} count={g.items.length}>
                    <ul>{g.items.map((t) => <Item key={t.id} title={t.title} ws={t.ws} pageId={t.id} tone={t.overdue ? "danger" : undefined} sub={[t.due ? fmt(t.due) : null, t.status, t.database, many ? t.workspace : null].filter(Boolean).join(" · ")} />)}</ul>
                  </Section>
                ))
              )}
            </div>
            <div className="grid content-start gap-4">
              <Section icon={Megaphone} color={DOODLE.orange} title="Announcements">
                {w.announcements.length === 0 ? <p className="px-2 py-1 text-[12.5px] text-fg-3">None yet.</p> : (
                  <ul>{w.announcements.map((a) => (a.pageId ? <Item key={a.id} title={a.title.replace(/^📣 /, "")} ws={a.ws} pageId={a.pageId} sub={`${a.by ?? "An admin"} · ${timeAgo(a.at)}`} /> : null))}</ul>
                )}
              </Section>
            </div>
          </div>
        ) : (
          <div className="mt-6 grid gap-4">
            {weeks.length === 0 ? (
              <EmptyState icon={<CalendarDays />} title="Nothing dated in the next six weeks" body="Due dates, milestones and wiki review dates from every workspace and organization appear here." />
            ) : (
              weeks.map(([week, items]) => (
                <Section key={week} icon={CalendarDays} color={DOODLE.blue} title={`Week of ${fmt(week)}`} count={items.length}>
                  <ul>{items.map((c, i) => <Item key={`${c.id}-${i}`} title={`${c.kind === "milestone" ? "◆ " : c.kind === "review" ? "Review: " : ""}${c.title}`} ws={c.ws} pageId={c.id} tone={!c.done && c.date < new Date().toISOString().slice(0, 10) ? "warning" : undefined} sub={[fmt(c.date), c.done ? "done" : null, c.database, many ? c.workspace : null].filter(Boolean).join(" · ")} />)}</ul>
                </Section>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
