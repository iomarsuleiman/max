"use client";

import { useState } from "react";
import { PageLink } from "@/components/workspace/PageLink";
import { toast } from "sonner";
import { Check, Plus } from "@/components/icons";
import { Button, Dialog, Input, Skeleton, cn } from "@/components/ui";
import { useOp } from "@/lib/client/data";
import { notifyError, useWorkspace } from "@/components/workspace/context";

interface Sub {
  id: string;
  title: string;
  done: boolean;
  due: string | null;
}

/** On a row's page: its subtasks (with progress), what it's blocked by, and what it blocks. */
export function Subtasks({ recordId, databaseId, readOnly }: { recordId: string; databaseId: string; readOnly: boolean }) {
  const ws = useWorkspace();
  const q = useOp<{ parentProperty: string | null; subtasks: Sub[]; blockedBy: Sub[]; blocks: Sub[]; progress: number | null }>("tasks.subtasks", { id: recordId });
  const [title, setTitle] = useState("");
  const d = q.data;
  if (!d || (!d.parentProperty && !d.blockedBy.length && !d.blocks.length)) return null;
  const add = async () => {
    if (!title.trim() || !d.parentProperty) return;
    try {
      await ws.call("records.create", { databaseId, title: title.trim(), values: { [d.parentProperty]: [recordId] } });
      setTitle("");
    } catch (e) {
      notifyError(e);
    }
  };
  const row = (s: Sub) => (
    <li key={s.id} className="flex items-center gap-2 text-[13px]">
      <span className={cn("grid size-4 shrink-0 place-items-center rounded-[4px] shadow-[inset_0_0_0_1.5px_var(--line-strong)]", s.done && "bg-accent shadow-none")} aria-hidden>{s.done && <Check className="size-3 text-accent-fg" />}</span>
      <PageLink id={s.id} title={s.title} kind="page" className={cn("min-w-0 flex-1 truncate hover:underline", s.done && "text-fg-3 line-through")}>{s.title}</PageLink>
      {s.due && <span className="shrink-0 text-[12px] text-fg-3">{s.due.slice(0, 10)}</span>}
    </li>
  );
  return (
    <div className="mt-3 grid gap-3">
      {d.parentProperty && (
        <section aria-label="Subtasks">
          <div className="mb-1 flex items-center gap-2 text-[12.5px] text-fg-3">
            <span className="font-medium text-fg-2">Subtasks</span>
            {d.progress !== null && (
              <>
                <span className="h-1.5 w-24 overflow-hidden rounded-full bg-surface-2"><span className="block h-full rounded-full bg-accent" style={{ width: `${d.progress}%` }} /></span>
                <span>{d.progress}%</span>
              </>
            )}
          </div>
          <ul className="grid gap-1">{d.subtasks.map(row)}</ul>
          {!readOnly && (
            <form className="mt-1 flex gap-2" onSubmit={(e) => (e.preventDefault(), void add())}>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a subtask" aria-label="New subtask" className="h-7 max-w-xs text-[13px]" />
              {title.trim() && <Button size="xs" type="submit" icon={<Plus className="size-3.5" />}>Add</Button>}
            </form>
          )}
        </section>
      )}
      {d.blockedBy.length > 0 && (
        <section aria-label="Blocked by">
          <p className="mb-1 text-[12.5px] font-medium text-warning">Blocked by</p>
          <ul className="grid gap-1">{d.blockedBy.map(row)}</ul>
        </section>
      )}
      {d.blocks.length > 0 && (
        <section aria-label="Blocks">
          <p className="mb-1 text-[12.5px] font-medium text-fg-2">Blocks</p>
          <ul className="grid gap-1">{d.blocks.map(row)}</ul>
        </section>
      )}
    </div>
  );
}

const FEATURES = [
  ["assignee", "Assignee", "Who it's for (a Person property)"],
  ["due", "Due dates", "A Due date property"],
  ["done", "Done", "A Done checkbox"],
  ["subtasks", "Subtasks", "Break rows into smaller rows, with progress"],
  ["dependencies", "Dependencies", "A Blocked by relation; loops are refused"],
  ["milestones", "Milestones", "Shown as diamonds on the timeline"],
] as const;

/** Adds what a task database needs, skipping what's already there. */
export function TaskFeaturesDialog({ databaseId, onClose }: { databaseId: string; onClose: () => void }) {
  const ws = useWorkspace();
  const [on, setOn] = useState<Set<string>>(new Set(FEATURES.map((f) => f[0])));
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await ws.call<{ added: string[] }>("tasks.enhance", { databaseId, features: [...on] });
      toast.success(r.added.length ? `Added ${r.added.join(", ")}` : "It already has all of these");
      onClose();
    } catch (e) {
      notifyError(e);
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Task features" description="Turn this database into a task tracker. Nothing existing is changed; what's already there is kept." footer={<Button variant="primary" pending={busy} disabled={!on.size} onClick={go}>Add</Button>}>
      <ul className="grid gap-2 px-5 pb-4">
        {FEATURES.map(([k, label, hint]) => (
          <li key={k}>
            <label className="flex items-start gap-2.5 text-[13.5px]">
              <input type="checkbox" className="mt-1" checked={on.has(k)} onChange={(e) => setOn((s) => { const n = new Set(s); if (e.target.checked) n.add(k); else n.delete(k); return n; })} />
              <span><span className="block">{label}</span><span className="block text-[12px] text-fg-3">{hint}</span></span>
            </label>
          </li>
        ))}
      </ul>
      <p className="px-5 pb-4 text-[12px] text-fg-3">Then add a Timeline view (dates as bars) or a Workload view (open work per person) from the view menu.</p>
    </Dialog>
  );
}

/** Each project's owner, status, due date and progress from its related tasks. */
export function ProjectOverviewDialog({ databaseId, onClose }: { databaseId: string; onClose: () => void }) {
  const q = useOp<{ projects: { id: string; title: string; status: string | null; due: string | null; overdue: boolean; tasks: number; done: number; overdueTasks: number; progress: number | null; updatedAt: number }[] }>("projects.overview", { databaseId });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Project overview" description="Progress comes from each project's related tasks that are done." size="lg">
      <div className="px-5 pb-5">
        {!q.data ? <Skeleton className="h-40" /> : q.data.projects.length === 0 ? <p className="text-[13px] text-fg-3">No rows yet.</p> : (
          <ul className="divide-y divide-line" aria-label="Projects">
            {q.data.projects.map((p) => (
              <li key={p.id} className="grid gap-1 py-2.5 text-[13px]">
                <div className="flex flex-wrap items-center gap-2">
                  <PageLink id={p.id} title={p.title} kind="page" className="min-w-0 flex-1 truncate font-medium hover:underline">{p.title}</PageLink>
                  {p.status && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11.5px]">{p.status}</span>}
                  {p.due && <span className={cn("text-[12px]", p.overdue ? "text-danger" : "text-fg-3")}>due {p.due.slice(0, 10)}</span>}
                </div>
                <div className="flex items-center gap-2 text-[12px] text-fg-3">
                  <span className="h-1.5 w-40 overflow-hidden rounded-full bg-surface-2"><span className={cn("block h-full rounded-full", p.overdueTasks ? "bg-warning" : "bg-accent")} style={{ width: `${p.progress ?? 0}%` }} /></span>
                  <span>{p.progress === null ? "No tasks linked" : `${p.done}/${p.tasks} tasks done`}{p.overdueTasks ? ` · ${p.overdueTasks} overdue` : ""}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
