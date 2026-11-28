"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Download, RefreshCw, Sheet, Trash2 } from "@/components/icons";
import { ButterflyLoader } from "@/components/brand/Logo";
import { toast } from "sonner";
import { Button, EmptyState, Notice, Segmented, cn, confirmAction } from "@/components/ui";
import { Chart, type ChartData } from "@/components/charts/Chart";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { useOp } from "@/lib/client/data";
import { pageHref } from "@/lib/pageUrl";

interface QuizSummary {
  averagePercent: number;
  passRate: number | null;
  needsReview: number;
  unreleased: number;
  distribution: { from: number; count: number }[];
  accuracy: { questionId: string; title: string; attempts: number; correctPercent: number | null; averagePoints: number | null; max: number | null }[];
}

interface Summary {
  total: number;
  summarized: number;
  quiz: QuizSummary | null;
  perDay: { date: string; count: number }[];
  medianDurationMs: number | null;
  projectionErrors: number;
  questions: {
    questionId: string;
    title: string;
    type: string;
    answered: number;
    skipped: number;
    detail:
      | { kind: "choice"; counts: { id: string; label: string; count: number }[] }
      | { kind: "numeric"; average: number | null; min: number | null; max: number | null; distribution: { value: number; count: number }[] }
      | { kind: "grid"; rows: { id: string; label: string; counts: { id: string; label: string; count: number }[] }[] }
      | { kind: "text"; recent: string[] };
  }[];
}

interface AnswerView {
  questionId: string;
  title: string;
  text: string;
  points?: number;
  max?: number;
  correct?: boolean | null;
  manual?: boolean;
  feedback?: string | null;
  gradedBy?: string | null;
  draft?: { points: number; feedback: string | null };
  files?: { id: string; name: string; type: string; size: number }[];
  rubric?: { id: string; label: string; points: number }[];
}

interface ResponsesPage {
  responses: { _id: string; submittedAt: number; respondent: string | null; recordId: string | null; projectionError: string | null; releasedAt: number | null; score: { points: number; max: number; percent: number; passed: boolean | null; status: string; revision: number } | null; answers: AnswerView[] }[];
  total: number;
  nextCursor: number | null;
}

const asChart = (chart: string, groups: { key: string; label: string; value: number }[], series: ChartData["series"] = []): ChartData => ({ chart, aggregate: "count", value: null, groups: groups.map((g) => ({ ...g, color: null })), series, rows: groups.reduce((a, g) => a + g.value, 0) || (groups.length ? 1 : 0), truncated: false });

function duration(ms: number | null) {
  if (ms === null) return "—";
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

export function FormResults({ pageId, databaseId, readOnly, quiz }: { pageId: string; databaseId: string | null; readOnly: boolean; quiz?: boolean }) {
  const ws = useWorkspace();
  const summary = useOp<Summary>("forms.summary", { pageId });
  const [view, setView] = useState<"summary" | "individual" | "review">("summary");
  const [busy, setBusy] = useState(false);
  if (summary.error) return <Notice tone="danger" title="Couldn't load responses">{summary.error.message}</Notice>;
  if (!summary.data) return <div className="flex items-center justify-center gap-2.5 rounded-xl border border-line bg-surface py-12 text-[13.5px] text-fg-3"><ButterflyLoader className="size-5 text-fg-2" decorative /><span>Loading responses…</span></div>;
  const s = summary.data;

  const download = async (format: "csv" | "json") => {
    try {
      const { text } = await ws.call<{ text: string }>("forms.export", { pageId, format });
      const url = URL.createObjectURL(new Blob([text], { type: format === "csv" ? "text/csv" : "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `responses.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notifyError(err, "Couldn't export the responses.");
    }
  };
  const repair = async () => {
    setBusy(true);
    try {
      const r = await ws.call<{ projected: number; failed: number }>("forms.repair", { pageId });
      if (r.failed) notifyError(new Error(`${r.failed} response(s) still couldn't be added.`));
    } catch (err) {
      notifyError(err, "Couldn't repair the responses.");
    } finally {
      setBusy(false);
    }
  };
  const release = async () => {
    try {
      const r = await ws.call<{ released: number; waitingForReview: number }>("forms.release", { pageId });
      toast.success(`Released ${r.released} result${r.released === 1 ? "" : "s"}${r.waitingForReview ? `; ${r.waitingForReview} still need review` : ""}.`);
    } catch (err) {
      notifyError(err, "Couldn't release the results.");
    }
  };
  const regrade = async () => {
    const ok = await confirmAction({ title: "Regrade every response?", body: "Scores are recomputed with the latest published answer key. Hand grades are kept, and each previous score stays in the response's history.", confirmLabel: "Regrade" });
    if (!ok) return;
    try {
      const r = await ws.call<{ regraded: number }>("forms.regrade", { pageId });
      toast.success(`Regraded ${r.regraded} response${r.regraded === 1 ? "" : "s"}.`);
    } catch (err) {
      notifyError(err, "Couldn't regrade.");
    }
  };
  const deleteAll = async () => {
    const ok = await confirmAction({ title: "Delete all responses?", body: "Every response is permanently deleted, and their rows move to the trash. This can't be undone.", confirmLabel: "Delete all", tone: "danger" });
    if (!ok) return;
    try {
      await ws.call("forms.deleteResponses", { pageId, all: true, alsoTrashRows: true, confirm: true });
    } catch (err) {
      notifyError(err, "Couldn't delete the responses.");
    }
  };

  return (
    <div className="grid gap-3">
      <section className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-5 py-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-[20px] font-semibold tabular-nums">{s.total.toLocaleString("en")} {s.total === 1 ? "response" : "responses"}</h2>
          <p className="text-[12.5px] text-fg-3">Median time to complete: {duration(s.medianDurationMs)}{s.summarized < s.total ? ` · Summary of the latest ${s.summarized.toLocaleString("en")}` : ""}</p>
        </div>
        {databaseId && (
          <Link href={pageHref(databaseId)} className="inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13.5px] text-fg hover:bg-hover"><Sheet className="size-4" /> Open response database</Link>
        )}
        <Button size="sm" icon={<Download className="size-3.5" />} onClick={() => void download("csv")} disabled={!s.total}>CSV</Button>
        <Button size="sm" onClick={() => void download("json")} disabled={!s.total}>JSON</Button>
        {!readOnly && s.total > 0 && <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => void deleteAll()}>Delete all</Button>}
      </section>
      {s.projectionErrors > 0 && (
        <Notice tone="warning" title={`${s.projectionErrors} response${s.projectionErrors === 1 ? " isn't" : "s aren't"} in the database yet`} action={!readOnly ? <Button size="sm" pending={busy} icon={<RefreshCw className="size-3.5" />} onClick={() => void repair()}>Repair</Button> : undefined}>
          The responses themselves are safe. Repair adds missing columns and the missing rows, once each.
        </Notice>
      )}
      {s.quiz && (
        <section className="grid gap-4 rounded-xl border border-line bg-surface px-5 py-4">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <Stat label="Average" value={`${s.quiz.averagePercent}%`} />
            {s.quiz.passRate !== null && <Stat label="Pass rate" value={`${s.quiz.passRate}%`} />}
            <Stat label="Needs review" value={String(s.quiz.needsReview)} tone={s.quiz.needsReview ? "warning" : undefined} />
            <Stat label="Not released" value={String(s.quiz.unreleased)} />
            {!readOnly && (
              <div className="ms-auto flex gap-1.5">
                {s.quiz.needsReview > 0 && <Button size="sm" onClick={() => setView("review")}>Review answers</Button>}
                <Button size="sm" variant="primary" disabled={!s.quiz.unreleased} onClick={() => void release()}>Release results</Button>
                <Button size="sm" variant="ghost" onClick={() => void regrade()}>Regrade</Button>
              </div>
            )}
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <h3 className="mb-2 text-[13.5px] font-semibold">Score distribution</h3>
              <Chart data={asChart("bar", s.quiz.distribution.map((d) => ({ key: String(d.from), label: `${d.from}%`, value: d.count })))} height={170} title="Score distribution" />
            </div>
            <div>
              <h3 className="mb-2 text-[13.5px] font-semibold">Answered correctly, by question</h3>
              <Chart data={{ ...asChart("horizontal_bar", s.quiz.accuracy.filter((a) => a.correctPercent !== null).map((a) => ({ key: a.questionId, label: a.title || "Untitled", value: a.correctPercent! }))), aggregate: "percent" }} title="Question accuracy" />
            </div>
          </div>
        </section>
      )}
      {s.total === 0 ? (
        <EmptyState title="No responses yet" body="Publish the form and share its link. Responses appear here and as rows in the response database as they arrive." className="py-10" />
      ) : (
        <>
          <Segmented label="Responses view" size="sm" value={view} onChange={setView} options={[{ value: "summary", label: "Summary" }, { value: "individual", label: "Individual" }, ...(quiz ? [{ value: "review" as const, label: `Needs review${s.quiz?.needsReview ? ` · ${s.quiz.needsReview}` : ""}` }] : [])]} />
          {view === "summary" ? (
            <>
              <section className="rounded-xl bg-surface px-6 py-4 shadow-[0_0_0_1px_var(--line)]">
                <h3 className="mb-2 text-[14px] font-semibold">Responses per day</h3>
                <Chart data={asChart("bar", s.perDay.map((d) => ({ key: d.date, label: d.date.slice(5), value: d.count })))} height={160} title="Responses per day, last 30 days" />
              </section>
              {s.questions.map((q) => (
                <section key={q.questionId} className="rounded-xl bg-surface px-6 py-4 shadow-[0_0_0_1px_var(--line)]">
                  <h3 className="text-[15px] font-medium">{q.title || "Untitled question"}</h3>
                  <p className="mb-3 text-[12.5px] text-fg-3">{q.answered} answered{q.skipped ? ` · ${q.skipped} skipped` : ""}</p>
                  <QuestionSummary q={q} />
                </section>
              ))}
            </>
          ) : (
            <Individual key={view} pageId={pageId} needsReview={view === "review"} readOnly={readOnly} />
          )}
        </>
      )}
    </div>
  );
}

function QuestionSummary({ q }: { q: Summary["questions"][number] }) {
  const d = q.detail;
  if (d.kind === "choice") return <Chart data={asChart(q.type === "multiple_choice" ? "horizontal_bar" : d.counts.length <= 6 ? "donut" : "horizontal_bar", d.counts.map((c) => ({ key: c.id, label: c.label, value: c.count })))} title={q.title} height={180} />;
  if (d.kind === "numeric") {
    return (
      <div className="grid gap-3">
        <p className="text-[13px] text-fg-2">Average <strong className="text-fg tabular-nums">{d.average ?? "—"}</strong> · Min {d.min ?? "—"} · Max {d.max ?? "—"}</p>
        {d.distribution.length > 0 && <Chart data={asChart("bar", d.distribution.map((x) => ({ key: String(x.value), label: String(x.value), value: x.count })))} title={q.title} height={160} />}
      </div>
    );
  }
  if (d.kind === "grid") {
    const cols = d.rows[0]?.counts ?? [];
    return <Chart data={{ ...asChart("stacked_bar", d.rows.map((r) => ({ key: r.id, label: r.label, value: r.counts.reduce((a, c) => a + c.count, 0) })), cols.map((c) => ({ key: c.id, label: c.label, color: null }))), groups: d.rows.map((r) => ({ key: r.id, label: r.label, color: null, value: r.counts.reduce((a, c) => a + c.count, 0), series: Object.fromEntries(r.counts.map((c) => [c.id, c.count])) })) }} title={q.title} />;
  }
  return d.recent.length ? (
    <ul className="grid max-h-64 gap-1.5 overflow-y-auto">
      {d.recent.map((t, i) => <li key={i} className="rounded-md bg-surface-2 px-3 py-2 text-[13.5px]">{t}</li>)}
    </ul>
  ) : (
    <p className="text-[13px] text-fg-3">No answers yet.</p>
  );
}

const PAGE = 20;

function Stat({ label, value, tone }: { label: string; value: string; tone?: "warning" }) {
  return (
    <div>
      <p className="text-[12px] text-fg-3">{label}</p>
      <p className={cn("text-[20px] font-semibold tabular-nums", tone === "warning" && "text-warning")}>{value}</p>
    </div>
  );
}

function Individual({ pageId, needsReview, readOnly }: { pageId: string; needsReview: boolean; readOnly: boolean }) {
  const [cursor, setCursor] = useState(0);
  const q = useOp<ResponsesPage>("forms.responses", { pageId, cursor, limit: PAGE, ...(needsReview ? { needsReview: true } : {}) });
  // A deleted response or a new one shifts pages; stay inside the list.
  useEffect(() => {
    if (q.data && cursor > 0 && cursor >= q.data.total) setCursor(Math.max(0, q.data.total - PAGE));
  }, [q.data, cursor]);
  if (q.error) return <Notice tone="danger">{q.error.message}</Notice>;
  if (!q.data) return <div className="flex items-center justify-center gap-2 rounded-xl border border-line bg-surface py-10 text-[13.5px] text-fg-3"><ButterflyLoader className="size-5 text-fg-2" decorative /><span>Loading…</span></div>;
  if (needsReview && !q.data.total) return <EmptyState title="Nothing to review" body="Every answer that needs a person has been graded." className="py-10" />;
  return (
    <div className="grid gap-3">
      <div className="flex items-center gap-2 text-[13px] text-fg-2">
        <span>{cursor + 1}–{Math.min(cursor + PAGE, q.data.total)} of {q.data.total}</span>
        <Button size="xs" disabled={cursor === 0} onClick={() => setCursor(Math.max(0, cursor - PAGE))}>Newer</Button>
        <Button size="xs" disabled={q.data.nextCursor === null} onClick={() => q.data?.nextCursor !== null && setCursor(q.data!.nextCursor!)}>Older</Button>
      </div>
      {q.data.responses.map((r) => (
        <article key={r._id} className="rounded-xl bg-surface px-6 py-4 shadow-[0_0_0_1px_var(--line)]">
          <header className="mb-3 flex flex-wrap items-center gap-2 text-[12.5px] text-fg-3">
            <time dateTime={new Date(r.submittedAt).toISOString()}>{new Date(r.submittedAt).toLocaleString()}</time>
            {r.respondent && <span>· {r.respondent}</span>}
            {r.score && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2 py-0.5 font-medium tabular-nums text-fg">
                <span className={cn("size-2 rounded-full", r.score.status === "needs_review" ? "bg-warning" : r.score.passed === false ? "bg-danger" : "bg-success")} aria-hidden />
                {r.score.points} / {r.score.max}{r.score.status === "needs_review" ? " · needs review" : r.score.passed === null ? "" : r.score.passed ? " · passed" : " · not passed"}
              </span>
            )}
            {r.score && <span>{r.releasedAt ? "Released" : "Not released"}</span>}
            {r.recordId ? <Link className="ms-auto underline-offset-2 hover:underline" href={pageHref(r.recordId)}>Open row</Link> : <span className="ms-auto text-warning">{r.projectionError ?? "Not in the database yet"}</span>}
          </header>
          <dl className="grid gap-3">
            {r.answers.map((a) => (
              <div key={a.questionId}>
                <dt className="flex items-center gap-2 text-[12.5px] text-fg-2">
                  <span className="min-w-0 flex-1">{a.title || "Untitled question"}</span>
                  {a.max !== undefined && a.max > 0 && <span className={cn("tabular-nums", a.correct === true ? "text-success" : a.correct === false ? "text-danger" : "text-warning")}>{a.correct === null ? "Not graded yet" : `${a.points} / ${a.max}`}</span>}
                </dt>
                {a.files ? (
                  <dd className="flex flex-wrap gap-1.5">
                    {a.files.length ? a.files.map((f) => <FileLink key={f.id} pageId={pageId} file={f} />) : <span className="text-[14px] text-fg-3">—</span>}
                  </dd>
                ) : (
                  <dd className="whitespace-pre-line text-[14px]">{a.text || <span className="text-fg-3">—</span>}</dd>
                )}
                {a.manual && a.text && !readOnly && <GradeBox pageId={pageId} responseId={r._id} answer={a} />}
              </div>
            ))}
          </dl>
        </article>
      ))}
    </div>
  );
}

/** A reviewer's points and feedback for one hand-graded answer. */
function GradeBox({ pageId, responseId, answer }: { pageId: string; responseId: string; answer: AnswerView }) {
  const ws = useWorkspace();
  const [points, setPoints] = useState(String(answer.correct === null ? (answer.draft?.points ?? "") : (answer.points ?? "")));
  const [feedback, setFeedback] = useState(answer.feedback ?? answer.draft?.feedback ?? "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const n = Number(points);
    if (points === "" || !Number.isFinite(n)) return;
    setBusy(true);
    try {
      await ws.call("forms.grade", { pageId, responseId, grades: [{ questionId: answer.questionId, points: n, feedback: feedback || null }] });
      toast.success("Grade saved.");
    } catch (err) {
      notifyError(err, "Couldn't save the grade.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-2 grid gap-2 rounded-lg bg-surface-2 px-3 py-2.5">
      {answer.draft && answer.correct === null && <p className="text-[12.5px] text-fg-2">Assistant draft: {answer.draft.points} points{answer.draft.feedback ? ` · “${answer.draft.feedback}”` : ""}. It doesn&apos;t count until you save a grade.</p>}
      {answer.rubric && answer.rubric.length > 0 && (
        <ul className="grid gap-0.5 text-[12.5px] text-fg-2">
          {answer.rubric.map((c) => <li key={c.id}>{c.label} · {c.points} pt</li>)}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <label className="flex items-center gap-1.5">Points <input type="number" min={0} max={answer.max} step="any" className="h-7 w-20 rounded bg-surface px-2 tabular-nums" value={points} onChange={(e) => setPoints(e.target.value)} /> / {answer.max}</label>
        <input aria-label="Feedback" className="h-7 min-w-40 flex-1 rounded bg-surface px-2" placeholder="Feedback for the respondent (optional)" value={feedback} onChange={(e) => setFeedback(e.target.value)} />
        <Button size="xs" variant="primary" pending={busy} onClick={() => void save()}>{answer.correct === null ? "Save grade" : "Update grade"}</Button>
      </div>
      {answer.gradedBy && <p className="text-[11.5px] text-fg-3">Graded by {answer.gradedBy.startsWith("assistant:") ? "an assistant (approved)" : "a reviewer"}.</p>}
    </div>
  );
}

/** Opens a respondent's file with a short-lived link (never a stored public URL). */
function FileLink({ pageId, file }: { pageId: string; file: { id: string; name: string; size: number } }) {
  const ws = useWorkspace();
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try {
      const { url } = await ws.call<{ url: string }>("forms.fileUrl", { pageId, uploadId: file.id });
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      notifyError(err, "Couldn't open that file.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" disabled={busy} onClick={() => void open()} className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-surface-2 px-2.5 py-1.5 text-[13px] hover:bg-hover disabled:opacity-60">
      <Download className="size-3.5 shrink-0 text-fg-3" aria-hidden />
      <span className="truncate">{file.name}</span>
      <span className="shrink-0 text-fg-3">{file.size >= 1_048_576 ? `${(file.size / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(file.size / 1024))} KB`}</span>
    </button>
  );
}
