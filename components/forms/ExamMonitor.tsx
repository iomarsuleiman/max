"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button, EmptyState, Notice, Skeleton, cn, confirmAction } from "@/components/ui";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { useOp } from "@/lib/client/data";

interface Monitor {
  now: number;
  questions: number;
  attempts: {
    id: string;
    participant: string;
    email: string | null;
    status: "active" | "overdue" | "submitted" | "expired" | "terminated";
    startedAt: number;
    deadline: number | null;
    extendedMinutes: number;
    answered: number;
    total: number;
    savedAt: number | null;
    finishedAt: number | null;
    autoSubmitted: boolean;
    signals: { leftTab: number; leftFullscreen: number; offline: number };
    log: { at: number; by: string; action: string; detail: string | null }[];
  }[];
}

const STATUS: Record<Monitor["attempts"][number]["status"], { label: string; tone: string }> = {
  active: { label: "In progress", tone: "bg-accent-soft text-accent-text" },
  overdue: { label: "Finishing", tone: "bg-warning-soft text-warning" },
  submitted: { label: "Submitted", tone: "bg-success-soft text-success" },
  expired: { label: "Time up", tone: "bg-surface-2 text-fg-2" },
  terminated: { label: "Ended by organizer", tone: "bg-danger-soft text-danger" },
};

function left(ms: number) {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

/** The organizer's live view of an exam: who's in, how far along, and controls for each attempt. */
export function ExamMonitor({ pageId, readOnly }: { pageId: string; readOnly: boolean }) {
  const ws = useWorkspace();
  const q = useOp<Monitor>("forms.attempts", { pageId });
  // A local clock between live updates keeps "time left" moving.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);
  if (q.error) return <Notice tone="danger">{q.error.message}</Notice>;
  if (!q.data) return <Skeleton className="h-48" />;
  const skew = q.data.now - now;
  const list = q.data.attempts;
  const active = list.filter((a) => a.status === "active" || a.status === "overdue").length;

  const extend = async (id: string) => {
    const raw = window.prompt("Extra minutes for this attempt:", "10");
    const minutes = Math.floor(Number(raw));
    if (!raw || !Number.isFinite(minutes) || minutes < 1) return;
    try {
      await ws.call("forms.extendAttempt", { pageId, attemptId: id, minutes });
      toast.success(`Added ${minutes} minutes.`);
    } catch (err) {
      notifyError(err);
    }
  };
  const end = async (id: string, mode: "submit" | "void", who: string) => {
    const ok = await confirmAction({
      title: mode === "submit" ? `End ${who}'s attempt now?` : `Void ${who}'s attempt?`,
      body: mode === "submit" ? "Their saved answers are submitted and graded as usual. They can't continue." : "The attempt ends without a response or score. It still counts as one of their attempts.",
      confirmLabel: mode === "submit" ? "End and submit" : "Void attempt",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await ws.call("forms.endAttempt", { pageId, attemptId: id, mode, confirm: true });
    } catch (err) {
      notifyError(err);
    }
  };

  if (!list.length) return <EmptyState title="No one has started yet" body="Attempts appear here live as participants start, with their progress and time left." className="py-10" />;
  return (
    <div className="grid gap-3">
      <p className="text-[13px] text-fg-2"><strong className="text-fg">{active}</strong> in progress · {list.length - active} finished. Browser signals (left the tab, left full screen) are information only, never proof of anything.</p>
      <div className="overflow-x-auto rounded-xl bg-surface shadow-[0_0_0_1px_var(--line)]">
        <table className="w-full min-w-[680px] text-[13px]">
          <thead className="text-left text-[12px] text-fg-3">
            <tr>
              <th className="px-4 py-2 font-medium">Participant</th>
              <th className="px-2 py-2 font-medium">Status</th>
              <th className="px-2 py-2 font-medium">Progress</th>
              <th className="px-2 py-2 font-medium">Time left / ended</th>
              <th className="px-2 py-2 font-medium">Signals</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {list.map((a) => {
              const running = a.status === "active";
              return (
                <tr key={a.id} className="border-t border-line align-top">
                  <td className="px-4 py-2.5">
                    <p className="font-medium">{a.participant}</p>
                    <p className="text-[12px] text-fg-3">{a.email ? `${a.email} · ` : ""}Started {new Date(a.startedAt).toLocaleTimeString()}</p>
                    {a.log.length > 0 && <p className="mt-1 text-[12px] text-fg-3">{a.log.map((l) => `${l.action} by ${l.by}${l.detail ? ` (${l.detail})` : ""}`).join(" · ")}</p>}
                  </td>
                  <td className="px-2 py-2.5"><span className={cn("rounded-full px-2 py-0.5 text-[12px] font-medium", STATUS[a.status].tone)}>{STATUS[a.status].label}</span>{a.autoSubmitted && a.status !== "terminated" && <p className="mt-1 text-[11.5px] text-fg-3">Auto-submitted</p>}</td>
                  <td className="px-2 py-2.5">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-accent" style={{ width: `${a.total ? (a.answered / a.total) * 100 : 0}%` }} /></div>
                      <span className="tabular-nums">{a.answered}/{a.total}</span>
                    </div>
                    {a.savedAt && <p className="mt-1 text-[11.5px] text-fg-3">Saved {new Date(a.savedAt).toLocaleTimeString()}</p>}
                  </td>
                  <td className="px-2 py-2.5 tabular-nums">{running ? (a.deadline ? left(a.deadline - (now + skew)) : "No limit") : a.finishedAt ? new Date(a.finishedAt).toLocaleTimeString() : "—"}{a.extendedMinutes > 0 && <p className="text-[11.5px] text-fg-3">+{a.extendedMinutes} min</p>}</td>
                  <td className="px-2 py-2.5 text-[12px] text-fg-2">{a.signals.leftTab || a.signals.leftFullscreen || a.signals.offline ? [a.signals.leftTab && `Left tab ×${a.signals.leftTab}`, a.signals.leftFullscreen && `Left full screen ×${a.signals.leftFullscreen}`, a.signals.offline && `Offline ×${a.signals.offline}`].filter(Boolean).join(" · ") : "—"}</td>
                  <td className="px-4 py-2.5 text-right">
                    {running && !readOnly && (
                      <div className="grid justify-items-end gap-1">
                        {a.deadline && <Button size="xs" onClick={() => void extend(a.id)}>Extra time</Button>}
                        <Button size="xs" onClick={() => void end(a.id, "submit", a.participant)}>End</Button>
                        <Button size="xs" variant="ghost" onClick={() => void end(a.id, "void", a.participant)}>Void</Button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
