"use client";

import { useMemo, useState } from "react";
import { PageLink } from "@/components/workspace/PageLink";
import { Button, Select, Segmented, cn } from "@/components/ui";
import type { DatabaseView, PageRow, PropertyDef } from "@/lib/domain/types";
import type { RecordView } from "@/lib/client/types";
import { pageTitle } from "@/lib/client/format";
import { PageIcon } from "@/components/workspace/PageIcon";
import { usePeople } from "./cells";

interface ViewProps {
  database: PageRow;
  view: DatabaseView;
  properties: PropertyDef[];
  records: RecordView[];
  readOnly: boolean;
  onUpdate: (id: string, values: Record<string, unknown>) => void;
  onCreate: (values?: Record<string, unknown>) => Promise<string | null>;
  onUpdateView: (patch: Partial<DatabaseView>) => void;
  onOpenRecord: (id: string, event?: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean }) => void;
}

const DAY = 86_400_000;
const day = (v: unknown) => (typeof v === "string" && v ? Date.parse(v.length <= 10 ? `${v}T00:00` : v) : NaN);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** A row counts as done when a checkbox is ticked or its status says Done (like the inbox's reminders). */
export function isDone(r: RecordView, props: PropertyDef[]) {
  return props.some((p) => (p.type === "checkbox" && /done|complete|finished/i.test(p.name) && r.values[p.id] === true) || ((p.type === "status" || p.type === "select") && /^(done|complete|completed|closed|shipped)$/i.test(p.options?.find((o) => o.id === r.values[p.id])?.name ?? "")));
}

/**
 * Timeline: one bar per row from its start date to its end date, weeks across the top, like a
 * Gantt chart. Milestones (a checked "Milestone" checkbox) are diamonds; done rows are faded;
 * rows blocked by others list them. Drag isn't needed: change dates in the row and it moves.
 */
export function TimelineView({ onOpenRecord, properties, records, view, onUpdateView, readOnly, onCreate }: ViewProps) {
  const dates = properties.filter((p) => p.type === "date");
  const start = dates.find((p) => p.id === view.datePropertyId) ?? dates[0];
  const end = dates.find((p) => p.id === view.endPropertyId && p.id !== start?.id) ?? null;
  const milestone = properties.find((p) => p.type === "checkbox" && /milestone/i.test(p.name));
  const blockedBy = properties.find((p) => p.type === "relation" && /blocked|depends/i.test(p.name));
  const [zoom, setZoom] = useState<"week" | "month">("week");
  const [clock] = useState(() => Date.now());
  const titles = useMemo(() => new Map(records.map((r) => [r._id, pageTitle(r.title)])), [records]);
  if (!start) return <div className="px-4 py-10 text-center text-[13.5px] text-fg-2 sm:px-12">A timeline places rows by a Date property (and an optional end date). Add one in table view, then come back.</div>;
  const items = records
    .map((r) => {
      const s = day(r.values[start.id]);
      const e = end ? day(r.values[end.id]) : NaN;
      return { r, s, e: Number.isFinite(e) && e >= s ? e : s };
    })
    .filter((x) => Number.isFinite(x.s))
    .sort((a, b) => a.s - b.s);
  const today = new Date(iso(clock) + "T00:00").getTime();
  const min = Math.min(today - 7 * DAY, ...items.map((x) => x.s));
  const max = Math.max(today + 28 * DAY, ...items.map((x) => x.e));
  const first = min - ((new Date(min).getDay() + 6) % 7) * DAY; // a Monday
  const span = Math.ceil((max - first) / DAY) + 7;
  const px = zoom === "week" ? 28 : 8;
  const weeks = Array.from({ length: Math.ceil(span / 7) }, (_, i) => first + i * 7 * DAY);
  const undated = records.length - items.length;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 px-4 pb-2 sm:px-12">
        {dates.length > 1 && (
          <>
            <Select label="Starts" size="sm" variant="filled" value={start.id} onChange={(id) => onUpdateView({ datePropertyId: id })} options={dates.map((p) => ({ value: p.id, label: `Starts: ${p.name}` }))} />
            <Select label="Ends" size="sm" variant="filled" value={end?.id ?? "none"} onChange={(id) => onUpdateView({ endPropertyId: id === "none" ? null : id })} options={[{ value: "none", label: "No end date" }, ...dates.filter((p) => p.id !== start.id).map((p) => ({ value: p.id, label: `Ends: ${p.name}` }))]} />
          </>
        )}
        <span className="ms-auto" />
        <Segmented size="sm" label="Zoom" value={zoom} onChange={setZoom} options={[{ value: "week", label: "Weeks" }, { value: "month", label: "Months" }]} />
        {!readOnly && (
          <Button size="xs" onClick={async () => { const id = await onCreate({ [start.id]: iso(today) }); if (id) onOpenRecord(id); }}>New</Button>
        )}
      </div>
      <div className="scroll-quiet overflow-x-auto px-4 sm:px-12">
        <div className="relative" style={{ width: 220 + span * px }}>
          <div className="sticky top-0 z-[1] flex border-b border-line bg-canvas text-[11.5px] text-fg-3" style={{ paddingInlineStart: 220 }}>
            {weeks.map((w) => (
              <div key={w} className="shrink-0 border-s border-line px-1 py-1" style={{ width: 7 * px }}>
                {zoom === "week" || new Date(w).getDate() <= 7 ? new Date(w).toLocaleDateString("en", zoom === "week" ? { month: "short", day: "numeric" } : { month: "short" }) : ""}
              </div>
            ))}
          </div>
          <div className="pointer-events-none absolute bottom-0 top-0 w-px bg-danger opacity-60" style={{ insetInlineStart: 220 + ((today - first) / DAY) * px }} aria-hidden />
          <ul aria-label="Timeline">
            {items.map(({ r, s, e }) => {
              const done = isDone(r, properties);
              const isMilestone = milestone && r.values[milestone.id] === true;
              const blockers = blockedBy && Array.isArray(r.values[blockedBy.id]) ? (r.values[blockedBy.id] as string[]).map((id) => titles.get(id)).filter(Boolean) : [];
              const left = ((s - first) / DAY) * px;
              const width = Math.max(((e - s) / DAY + 1) * px, px);
              return (
                <li key={r._id} className="flex h-9 items-center border-b border-line/60">
                  <PageLink id={r._id} title={r.title} kind="page" onClick={(ev) => { if (ev.metaKey || ev.ctrlKey) return; ev.preventDefault(); onOpenRecord(r._id, ev); }} className="flex w-[220px] shrink-0 items-center gap-1.5 truncate pe-2 text-[13px] hover:underline">
                    {r.icon && <PageIcon icon={r.icon} size={13} />}
                    <span className={cn("truncate", done && "text-fg-3 line-through")}>{pageTitle(r.title)}</span>
                  </PageLink>
                  <div className="relative h-full flex-1">
                    {isMilestone ? (
                      <span title={`${pageTitle(r.title)} · ${iso(s)}`} className="absolute top-1/2 size-3.5 -translate-y-1/2 rotate-45 rounded-[3px] bg-accent" style={{ insetInlineStart: left + px / 2 - 7 }} />
                    ) : (
                      <span title={`${iso(s)}${e !== s ? ` → ${iso(e)}` : ""}${blockers.length ? ` · blocked by ${blockers.join(", ")}` : ""}`} className={cn("absolute top-1/2 h-5 -translate-y-1/2 truncate rounded-md px-1.5 text-[11.5px] leading-5 text-accent-fg", done ? "bg-fg-3 opacity-40" : blockers.length ? "bg-warning" : "bg-accent")} style={{ insetInlineStart: left, width }}>
                        {width > 60 ? pageTitle(r.title) : ""}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      {undated > 0 && <p className="px-4 pt-2 text-[12.5px] text-fg-3 sm:px-12">{undated} row{undated === 1 ? " has" : "s have"} no {start.name} and {undated === 1 ? "isn't" : "aren't"} shown.</p>}
    </div>
  );
}

/** Workload: each person's open rows, what's overdue and due this week, to balance work. */
export function WorkloadView({ onOpenRecord, properties, records, view, onUpdateView }: ViewProps) {
  const [now] = useState(() => Date.now());
  const people = properties.filter((p) => p.type === "person");
  const person = people.find((p) => p.id === view.personPropertyId) ?? people[0];
  const date = properties.find((p) => p.type === "date" && p.id === view.datePropertyId) ?? properties.find((p) => p.type === "date");
  if (!person) return <div className="px-4 py-10 text-center text-[13.5px] text-fg-2 sm:px-12">Workload groups rows by a Person property. Add one (like Assignee) in table view, then come back.</div>;
  const groups = new Map<string, RecordView[]>();
  for (const r of records) {
    if (isDone(r, properties)) continue;
    const who = Array.isArray(r.values[person.id]) && (r.values[person.id] as string[]).length ? (r.values[person.id] as string[]) : ["__none"];
    for (const w of who) groups.set(w, [...(groups.get(w) ?? []), r]);
  }
  const rows = [...groups].sort((a, b) => b[1].length - a[1].length);
  const most = Math.max(1, ...rows.map(([, l]) => l.length));
  return (
    <div className="px-4 sm:px-12">
      {people.length > 1 && <Select label="Person" size="sm" variant="filled" value={person.id} onChange={(id) => onUpdateView({ personPropertyId: id })} options={people.map((p) => ({ value: p.id, label: p.name }))} />}
      {rows.length === 0 ? (
        <p className="py-10 text-center text-[13.5px] text-fg-2">Nothing open. Everyone&apos;s done.</p>
      ) : (
        <ul className="mt-2 grid gap-3" aria-label="Workload">
          {rows.map(([who, list]) => {
            const overdue = date ? list.filter((r) => day(r.values[date.id]) < now - DAY).length : 0;
            const soon = date ? list.filter((r) => { const t = day(r.values[date.id]); return t >= now - DAY && t < now + 7 * DAY; }).length : 0;
            return (
              <li key={who} className="rounded-xl p-3 shadow-[0_0_0_1px_var(--line)]">
                <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
                  <span className="min-w-0 flex-1 font-medium">{who === "__none" ? "Nobody assigned" : <WorkloadName id={who} value={list[0].values[person.id]} />}</span>
                  <span className="text-[12.5px] text-fg-3">{list.length} open{overdue ? <span className="text-danger"> · {overdue} overdue</span> : null}{soon ? ` · ${soon} due this week` : ""}</span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2"><div className={cn("h-full rounded-full", overdue ? "bg-danger" : "bg-accent")} style={{ width: `${(list.length / most) * 100}%` }} /></div>
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {list.slice(0, 12).map((r) => (
                    <li key={r._id}><PageLink id={r._id} title={r.title} kind="page" onClick={(ev) => { if (ev.metaKey || ev.ctrlKey) return; ev.preventDefault(); onOpenRecord(r._id, ev); }} className="block max-w-[220px] truncate rounded-md bg-surface-2 px-2 py-0.5 text-[12.5px] hover:bg-hover">{pageTitle(r.title)}</PageLink></li>
                  ))}
                  {list.length > 12 && <li className="px-1 text-[12.5px] text-fg-3">+{list.length - 12} more</li>}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** A person's name as the Person cell shows it. */
function WorkloadName({ id }: { id: string; value: unknown }) {
  const people = usePeople();
  return <>{people.find((p) => p.id === id)?.name ?? "Someone"}</>;
}
