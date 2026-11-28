"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ButterflyLoader } from "@/components/brand/Logo";
import { Button, EmptyState, Notice, Popover, cn, confirmAction } from "@/components/ui";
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
  active: { label: "In progress", tone: "bg-accent" },
  overdue: { label: "Finishing", tone: "bg-warning" },
  submitted: { label: "Submitted", tone: "bg-success" },
  expired: { label: "Time up", tone: "bg-fg-3" },
  terminated: { label: "Ended by organizer", tone: "bg-danger" },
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
  if (!q.data) return <div className="flex items-center justify-center gap-2.5 rounded-xl border border-line bg-surface py-12 text-[13.5px] text-fg-3"><ButterflyLoader className="size-5 text-fg-2" decorative /><span>Loading attempts…</span></div>;
  const skew = q.data.now - now;
  const list = q.data.attempts;
  const active = list.filter((a) => a.status === "active" || a.status === "overdue").length;

  const extend = async (id: string, minutes: number, reason: string) => {
    try {
      await ws.call("forms.extendAttempt", { pageId, attemptId: id, minutes, ...(reason ? { reason } : {}) });
      toast.success(`Added ${minutes} minute${minutes === 1 ? "" : "s"}.`);
      return true;
    } catch (err) {
      notifyError(err);
      return false;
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
      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full min-w-[680px] text-[13px]">
          <thead className="whitespace-nowrap text-start text-[12px] text-fg-3">
            <tr>
              <th className="text-start px-4 py-2 font-medium">Participant</th>
              <th className="text-start px-2 py-2 font-medium">Status</th>
              <th className="text-start px-2 py-2 font-medium">Progress</th>
              <th className="text-start px-2 py-2 font-medium">Time</th>
              <th className="text-start px-2 py-2 font-medium">Signals</th>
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
                  <td className="px-2 py-2.5"><span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-surface-2 px-2 py-0.5 text-[12px] font-medium text-fg"><span className={cn("size-2 rounded-full", STATUS[a.status].tone)} aria-hidden />{STATUS[a.status].label}</span>{a.autoSubmitted && a.status !== "terminated" && <p className="mt-1 text-[11.5px] text-fg-3">Auto-submitted</p>}</td>
                  <td className="px-2 py-2.5">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-accent" style={{ width: `${a.total ? (a.answered / a.total) * 100 : 0}%` }} /></div>
                      <span className="tabular-nums">{a.answered}/{a.total}</span>
                    </div>
                    {a.savedAt && <p className="mt-1 text-[11.5px] text-fg-3">Saved {new Date(a.savedAt).toLocaleTimeString()}</p>}
                  </td>
                  <td className="px-2 py-2.5 tabular-nums">{running ? (a.deadline ? left(a.deadline - (now + skew)) : "No limit") : a.finishedAt ? new Date(a.finishedAt).toLocaleTimeString() : "—"}{a.extendedMinutes > 0 && <p className="text-[11.5px] text-fg-3">+{a.extendedMinutes} min</p>}</td>
                  <td className="px-2 py-2.5 text-[12px] text-fg-2">{a.signals.leftTab || a.signals.leftFullscreen || a.signals.offline ? [a.signals.leftTab && `Left tab ×${a.signals.leftTab}`, a.signals.leftFullscreen && `Left full screen ×${a.signals.leftFullscreen}`, a.signals.offline && `Offline ×${a.signals.offline}`].filter(Boolean).join(" · ") : "—"}</td>
                  <td className="py-2.5 pe-4 ps-2 text-end">
                    {running && !readOnly && (
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        {a.deadline && <ExtraTime onGive={(m, r) => extend(a.id, m, r)} />}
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

/** Extra minutes for one attempt, with an optional reason for the log. */
function ExtraTime({ onGive }: { onGive: (minutes: number, reason: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [minutes, setMinutes] = useState("10");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const n = Math.floor(Number(minutes));
  const give = async () => {
    if (!Number.isFinite(n) || n < 1) return;
    setBusy(true);
    if (await onGive(n, reason.trim())) setOpen(false);
    setBusy(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen} align="end" trigger={<Button size="xs">Extra time</Button>}>
      <form className="grid w-64 gap-2 p-3 text-[13px]" onSubmit={(e) => { e.preventDefault(); void give(); }}>
        <label className="grid gap-1">
          <span className="font-medium">Minutes to add</span>
          <input type="number" min={1} max={1440} autoFocus className="h-8 rounded-md bg-surface-2 px-2 tabular-nums" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </label>
        <label className="grid gap-1">
          <span className="font-medium">Reason <span className="font-normal text-fg-3">(optional, kept in the log)</span></span>
          <input className="h-8 rounded-md bg-surface-2 px-2" maxLength={300} placeholder="Accommodation, connection problem…" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <Button type="submit" size="sm" variant="primary" pending={busy} disabled={!Number.isFinite(n) || n < 1}>Add {Number.isFinite(n) && n > 0 ? n : ""} min</Button>
      </form>
    </Popover>
  );
}
