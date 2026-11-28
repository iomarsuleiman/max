"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ChevronLeft, ChevronRight, Clock, Flag, Info, List, Maximize2, RotateCcw, X } from "@/components/icons";
import { ButterflyLoader, LogoMark } from "@/components/brand/Logo";
import { Button, Dialog, Notice, cn } from "@/components/ui";
import { PageIcon } from "@/components/workspace/PageIcon";
import { LAYOUT_TYPES, sectionsOf, textDirection, validateAnswers, visitedSections, type FormAnswer, type FormAnswers, type FormQuestion } from "@/lib/domain/forms";
import { makeUploader, readResults, rememberResult, type Attempt, type Finished, type PublicForm, type QuizResult } from "@/lib/client/forms";
import { assignQuestions, seededShuffle } from "@/lib/domain/grading";
import { OpError } from "@/lib/client/errors";
import { QuestionField, isAnswered } from "./QuestionField";
import { UploadContext } from "./uploadContext";

type Mutate = <T>(fn: "submit" | "start" | "save" | "event" | "finish" | "uploadStart" | "uploadFinish", input: Record<string, unknown>) => Promise<T>;

const SAVE_DELAY = 1200;
const backupKey = (attemptId: string) => `max:exam-backup:${attemptId}`;

function fmt(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}h ${String(m).padStart(2, "0")}m ${String(sec).padStart(2, "0")}s` : `${m}:${String(sec).padStart(2, "0")}`;
}

function orderQuestions(questions: FormQuestion[], seed: string, shuffle: boolean, assigned?: ReadonlySet<string>): FormQuestion[] {
  const kept = assigned ? questions.filter((q) => LAYOUT_TYPES.has(q.type) || assigned.has(q.id)) : questions;
  if (!shuffle) return kept;
  const out: FormQuestion[] = [];
  let run: FormQuestion[] = [];
  const flush = () => {
    out.push(...seededShuffle(run, `${seed}:${out.length}`));
    run = [];
  };
  for (const q of kept) {
    if (q.type === "section") {
      flush();
      out.push(q);
    } else run.push(q);
  }
  flush();
  return out;
}

/**
 * A timed exam attempt. The server decides when it started and when it ends; this page only
 * counts down from the server's clock, autosaves every change, and submits at the deadline. If the
 * browser is gone by then, the server submits the last saved answers itself.
 */
/** Stands in for the server in the builder's preview: answers stay in this tab and nothing is sent. */
const previewMutate: Mutate = async <T,>(fn: Parameters<Mutate>[0], input: Record<string, unknown>): Promise<T> => {
  if (fn === "save") return { revision: Number(input.revision ?? 0) + 1, now: Date.now() } as T;
  if (fn === "finish") return { receipt: null, resultKey: null, result: null } as T;
  if (fn === "uploadStart" || fn === "uploadFinish") throw new OpError({ code: "VALIDATION", message: "Files can't be uploaded in a preview." });
  return undefined as T;
};

function previewAttempt(data: PublicForm): Attempt {
  const now = Date.now();
  const seed = Math.random().toString(36).slice(2);
  const minutes = data.form.exam?.durationMinutes;
  return { id: `preview-${seed}`, status: "active", startedAt: now, deadline: minutes ? now + minutes * 60_000 : null, now, answers: {}, other: {}, revision: 0, seed, assigned: assignQuestions(data.form.questions, seed), responseId: null };
}

export function ExamRunner({ data, token, mutate: liveMutate, onReload, preview = false, onExitPreview }: { data: PublicForm; token: string; mutate: Mutate; onReload: () => void; preview?: boolean; onExitPreview?: () => void }) {
  const exam = data.form.exam!;
  const mutate = preview ? previewMutate : liveMutate;
  const [attempt, setAttempt] = useState<Attempt | null>(data.attempt);
  const [epoch, setEpoch] = useState(0);
  const [consent, setConsent] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<OpError | null>(null);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [initialSkew] = useState(() => data.now - Date.now());
  const skew = useRef(initialSkew);
  const serverNow = useCallback(() => Date.now() + skew.current, []);
  const limit = data.form.quiz?.maxAttempts ?? 1;

  const start = async () => {
    if (preview) {
      setAttempt(previewAttempt(data));
      return;
    }
    setStarting(true);
    setError(null);
    if (exam.requestFullscreen) void document.documentElement.requestFullscreen?.().catch(() => undefined);
    try {
      const out = await mutate<{ attempt: Attempt }>("start", { token, version: data.form.version, consent });
      skew.current = out.attempt.now - Date.now();
      setAttempt(out.attempt);
    } catch (err) {
      setError(err as OpError);
    } finally {
      setStarting(false);
    }
  };

  const dir = textDirection(data.form.title, data.form.description);
  if (finished) {
    return (
      <div dir={dir} className="mx-auto grid w-full max-w-2xl gap-4 px-4 py-12">
        <section className="grid gap-2.5 rounded-2xl border border-line bg-surface px-6 py-8 text-center" aria-live="polite">
          <CheckCircle2 className="mx-auto size-8 text-success" aria-hidden />
          <p className="text-[17px] font-semibold">{finished.autoSubmitted ? "Time is up. Your saved answers were submitted." : data.form.settings.confirmation || "Your exam was submitted."}</p>
          {preview && (
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
              <p className="w-full text-[13px] text-fg-3">This was a preview. Nothing was sent or graded.</p>
              <Button size="sm" onClick={() => { setFinished(null); setAttempt(null); setConsent(false); }}>Start over</Button>
              {onExitPreview && <Button size="sm" variant="primary" onClick={onExitPreview}>Back to editing</Button>}
            </div>
          )}
        </section>
        {finished.result && <ResultView result={finished.result} />}
      </div>
    );
  }

  if (!attempt) {
    const questionCount = sectionsOf(data.form.questions).reduce((n, sec) => {
      const count = sec.questions.filter((q) => q.type !== "info").length;
      return n + (sec.pick ? Math.min(sec.pick, count) : count);
    }, 0);
    return (
      <div dir={dir} className="mx-auto grid w-full max-w-2xl gap-4 px-4 py-12">
        <header className="overflow-hidden rounded-2xl border border-line bg-surface">
          <div className="flex items-center gap-2.5 border-b border-line bg-surface-2/50 px-6 py-3">
            <LogoMark className="size-5 text-fg" />
            <span className="text-[12px] font-semibold uppercase tracking-wider text-fg-3">Exam Mode</span>
          </div>
          <div className="grid gap-4 px-6 py-6">
            <div className="flex items-center gap-2.5">
              {data.form.icon && <PageIcon icon={data.form.icon} size={24} />}
              <h1 className="text-[26px] font-bold leading-tight tracking-tight">{data.form.title || "Exam"}</h1>
            </div>
            {data.form.description && <p className="whitespace-pre-line text-[14.5px] leading-relaxed text-fg-2">{data.form.description}</p>}
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-line bg-surface-2/40 px-4 py-3">
                <dt className="text-[12px] text-fg-3">Time allowed</dt>
                <dd className="mt-0.5 text-[15px] font-semibold">{exam.durationMinutes ? `${exam.durationMinutes} min` : "Until close"}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-2/40 px-4 py-3">
                <dt className="text-[12px] text-fg-3">Questions</dt>
                <dd className="mt-0.5 text-[15px] font-semibold tabular-nums">{questionCount}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-2/40 px-4 py-3">
                <dt className="text-[12px] text-fg-3">Attempts</dt>
                <dd className="mt-0.5 text-[15px] font-semibold tabular-nums">{data.attemptsUsed} of {limit} used</dd>
              </div>
            </dl>
            {exam.instructions && (
              <section aria-label="Instructions" className="rounded-xl border border-line bg-surface-2/30 px-4 py-3.5">
                <h2 className="mb-1 text-[13px] font-semibold uppercase tracking-wider text-fg-3">Instructions</h2>
                <p className="whitespace-pre-line text-[14px] leading-relaxed text-fg-2">{exam.instructions}</p>
              </section>
            )}
            <p className="text-[12.5px] text-fg-3">The timer starts when you press Start and keeps running if you close this page. Your answers save automatically; when time is up, your saved answers are submitted.</p>
            {exam.consent && (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-accent/30 bg-accent-soft/60 px-4 py-3 text-[14px]">
                <input type="checkbox" className="mt-1 size-4 accent-[var(--accent)]" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                <span>{exam.consent}</span>
              </label>
            )}
            {error && <Notice tone="danger">{error.message}</Notice>}
            <div className="pt-1">
              <Button variant="primary" pending={starting} disabled={!!exam.consent && !consent} onClick={() => void start()}>
                Start exam
              </Button>
            </div>
          </div>
        </header>
      </div>
    );
  }

  return <ActiveAttempt key={`${attempt.id}:${epoch}`} data={data} token={token} attempt={attempt} mutate={mutate} serverNow={serverNow} skew={skew} preview={preview} onConflict={(next) => { setAttempt(next); setEpoch((e) => e + 1); }} onFinished={(f) => { if (f.resultKey) rememberResult(token, f.resultKey); setFinished(f); }} onReload={onReload} />;
}

function ActiveAttempt({ data, token, attempt, mutate, serverNow, skew, preview, onConflict, onFinished, onReload }: {
  data: PublicForm;
  preview: boolean;
  token: string;
  attempt: Attempt;
  mutate: Mutate;
  serverNow: () => number;
  skew: React.RefObject<number>;
  onConflict: (a: Attempt) => void;
  onFinished: (f: Finished) => void;
  onReload: () => void;
}) {
  const exam = data.form.exam!;
  const revision = useRef(attempt.revision);
  const latest = useRef<{ answers: FormAnswers; other: Record<string, string> }>({ answers: attempt.answers, other: attempt.other });
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef<Promise<void> | null>(null);
  const done = useRef(false);
  const [status, setStatus] = useState<"saved" | "saving" | "pending" | "offline">("saved");
  const [fullscreen, setFullscreen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Answers typed while offline are kept on this device until the server acknowledges them.
  const initial = useMemo(() => {
    if (preview) return { answers: attempt.answers, other: attempt.other };
    try {
      const raw = localStorage.getItem(backupKey(attempt.id));
      const b = raw ? (JSON.parse(raw) as { revision: number; answers: FormAnswers; other: Record<string, string> }) : null;
      if (b && b.revision === attempt.revision) {
        dirty.current = true;
        return { answers: b.answers, other: b.other };
      }
    } catch {
      // Storage blocked: start from the server's copy.
    }
    return { answers: attempt.answers, other: attempt.other };
  }, [attempt, preview]);

  const finish = useCallback(async () => {
    if (done.current) return;
    done.current = true;
    if (timer.current) clearTimeout(timer.current);
    await saving.current?.catch(() => undefined);
    try {
      const out = await mutate<Finished>("finish", { token, attemptId: attempt.id, revision: revision.current, ...latest.current });
      try {
        localStorage.removeItem(backupKey(attempt.id));
      } catch {
        // Nothing kept.
      }
      onFinished(out);
    } catch (err) {
      done.current = false;
      throw err;
    }
  }, [attempt.id, mutate, onFinished, token]);

  // Retries call the latest save without the callback referring to itself.
  const retry = useRef<() => Promise<void>>(async () => undefined);
  const save = useCallback(async () => {
    if (!dirty.current || done.current) return;
    if (saving.current) return saving.current;
    dirty.current = false;
    const sent = latest.current;
    setStatus("saving");
    saving.current = (async () => {
      try {
        const out = await mutate<{ revision: number; now: number }>("save", { token, attemptId: attempt.id, revision: revision.current, ...sent });
        revision.current = out.revision;
        skew.current = out.now - Date.now();
        if (!preview) try {
          localStorage.setItem(backupKey(attempt.id), JSON.stringify({ revision: out.revision, ...latest.current }));
        } catch {
          // Saved on the server anyway.
        }
        setStatus(dirty.current ? "pending" : "saved");
      } catch (err) {
        const e = err as OpError;
        if (e.code === "CONFLICT" && e.details?.status) {
          // The server already ended the attempt (time ran out): show what was submitted.
          done.current = false;
          await finish().catch(() => undefined);
          return;
        }
        if (e.code === "CONFLICT" && typeof e.details?.revision === "number") {
          onConflict({ ...attempt, revision: e.details.revision as number, answers: (e.details.answers ?? {}) as FormAnswers, other: (e.details.other ?? {}) as Record<string, string> });
          return;
        }
        dirty.current = true;
        setStatus("offline");
        setProblem(e.message);
      } finally {
        saving.current = null;
        if (dirty.current && !done.current) timer.current = setTimeout(() => void retry.current(), 3000);
      }
    })();
    return saving.current;
  }, [attempt, finish, mutate, onConflict, preview, skew, token]);

  useEffect(() => {
    retry.current = save;
  }, [save]);

  const onChange = useCallback(
    (answers: FormAnswers, other: Record<string, string>) => {
      if (answers === latest.current.answers && other === latest.current.other) return;
      latest.current = { answers, other };
      dirty.current = true;
      if (!preview) {
        try {
          localStorage.setItem(backupKey(attempt.id), JSON.stringify({ revision: revision.current, answers, other }));
        } catch {
          // Kept in memory only.
        }
      }
      setStatus("pending");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), SAVE_DELAY);
    },
    [attempt.id, preview, save],
  );

  // At zero on the server's clock, the last answers are submitted. (The visible countdown ticks on its own.)
  const timeUp = useCallback(() => {
    if (!done.current) void finish().catch((err: OpError) => setProblem(err.message));
  }, [finish]);

  // Browser signals for the organizer (informational only).
  useEffect(() => {
    const send = (kind: string) => void mutate("event", { token, attemptId: attempt.id, kind }).catch(() => undefined);
    const vis = () => send(document.visibilityState === "hidden" ? "hidden" : "visible");
    const fs = () => {
      const on = !!document.fullscreenElement;
      setFullscreen(on);
      send(on ? "fullscreen_enter" : "fullscreen_exit");
    };
    const online = () => {
      send("online");
      setStatus((s) => (s === "offline" ? "pending" : s));
      void save();
    };
    const offline = () => {
      setStatus("offline");
      send("offline");
    };
    document.addEventListener("visibilitychange", vis);
    document.addEventListener("fullscreenchange", fs);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    setFullscreen(!!document.fullscreenElement);
    return () => {
      document.removeEventListener("visibilitychange", vis);
      document.removeEventListener("fullscreenchange", fs);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
    };
  }, [attempt.id, mutate, save, token]);

  // Save before the page goes away.
  useEffect(() => {
    const flush = () => {
      if (dirty.current) void save();
    };
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, [save]);

  const [answers, setAnswers] = useState<FormAnswers>(initial.answers);
  const [other, setOther] = useState<Record<string, string>>(initial.other);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [flags, setFlags] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileDrawer, setMobileDrawer] = useState(false);
  const [showInstructions, setShowInstructions] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const assigned = useMemo(() => new Set(attempt.assigned), [attempt.assigned]);
  const ordered = useMemo(
    () => orderQuestions(data.form.questions, attempt.seed, !!data.form.quiz?.shuffleQuestions && !!attempt.seed, assigned),
    [data.form.questions, attempt.seed, data.form.quiz?.shuffleQuestions, assigned],
  );
  const path = useMemo(() => visitedSections(ordered, answers), [ordered, answers]);
  const items = useMemo(
    () => path.flatMap((section) => section.questions.filter((q) => !LAYOUT_TYPES.has(q.type)).map((q) => ({ q, section }))),
    [path],
  );
  const safeIdx = Math.min(currentIdx, Math.max(0, items.length - 1));
  const current = items[safeIdx] ?? null;
  const answeredCount = items.filter((it) => isAnswered(answers[it.q.id])).length;
  const uploader = useMemo(() => makeUploader(mutate, token, data.form.version, attempt.id), [mutate, token, data.form.version, attempt.id]);
  const dir = textDirection(data.form.title, data.form.description, items[0]?.q.title);

  useEffect(() => {
    onChange(answers, other);
  }, [answers, other, onChange]);

  const setAnswer = useCallback((qid: string, v: FormAnswer) => {
    setAnswers((a) => {
      const next = { ...a };
      if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length)) delete next[qid];
      else next[qid] = v;
      return next;
    });
    setErrors((e) => (e[qid] ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== qid)) : e));
  }, []);

  const setOtherFor = useCallback((qid: string, text: string) => {
    setOther((o) => ({ ...o, [qid]: text }));
  }, []);

  const clearCurrent = () => {
    if (!current) return;
    setAnswer(current.q.id, null);
    setOther((o) => {
      if (!(current.q.id in o)) return o;
      const next = { ...o };
      delete next[current.q.id];
      return next;
    });
  };

  const toggleFlag = (qid: string) => {
    setFlags((prev) => {
      const next = new Set(prev);
      if (next.has(qid)) next.delete(qid);
      else next.add(qid);
      return next;
    });
  };

  const openReview = () => {
    try {
      validateAnswers(items.map((it) => it.q), answers, other);
      setErrors({});
    } catch (err) {
      const list = ((err as { details?: { errors?: { questionId: string; message: string }[] } }).details?.errors ?? []) as { questionId: string; message: string }[];
      const nonRequired = list.filter((e) => !/required/.test(e.message));
      if (nonRequired.length) {
        setErrors(Object.fromEntries(nonRequired.map((e) => [e.questionId, e.message])));
        const firstIdx = items.findIndex((it) => it.q.id === nonRequired[0].questionId);
        if (firstIdx >= 0) setCurrentIdx(firstIdx);
        return;
      }
    }
    setReviewing(true);
  };

  const submitExam = async () => {
    setSubmitting(true);
    setProblem(null);
    try {
      done.current = false;
      await finish();
    } catch (err) {
      const e = err as OpError;
      setProblem(e.message);
      if (e.code === "CONFLICT") onReload();
    } finally {
      setSubmitting(false);
    }
  };


  const navGrid = (onSelect: (idx: number) => void) => (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="border-b border-line p-3">
        <button
          type="button"
          onClick={() => { setShowInstructions(true); setMobileDrawer(false); }}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[13.5px] font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
        >
          <Info className="size-4 text-fg-3" aria-hidden />
          Instructions
        </button>
      </div>
      <div className="flex items-center justify-between border-b border-line px-4 py-2 text-[11.5px] text-fg-3">
        <span>{answeredCount}/{items.length} answered</span>
        {flags.size > 0 && <span className="text-warning">{flags.size} marked</span>}
      </div>
      <div className="flex-1 overflow-y-auto p-4">
        <div className="grid grid-cols-3 gap-2.5">
          {items.map((it, idx) => {
            const answered = isAnswered(answers[it.q.id]);
            const flagged = flags.has(it.q.id);
            const isCurrent = !reviewing && idx === safeIdx;
            const hasErr = !!errors[it.q.id];
            return (
              <button
                key={it.q.id}
                type="button"
                onClick={() => onSelect(idx)}
                aria-current={isCurrent ? "step" : undefined}
                aria-label={`Question ${idx + 1}: ${hasErr ? "needs attention" : flagged ? (answered ? "answered and marked for review" : "marked for review") : answered ? "answered" : "unanswered"}`}
                className={cn(
                  "relative grid aspect-square place-items-center text-[13.5px] font-semibold tabular-nums transition-all",
                  hasErr
                    ? "rounded-lg border border-danger bg-danger-soft text-danger"
                    : flagged
                      ? "rounded-lg border border-warning bg-warning-soft text-warning"
                      : answered
                        ? "rounded-full bg-accent text-accent-fg"
                        : "rounded-lg border border-line-strong bg-surface text-fg hover:border-accent/60 hover:bg-hover",
                  isCurrent && "ring-2 ring-accent ring-offset-2 ring-offset-canvas",
                )}
              >
                {idx + 1}
                {flagged && answered && (
                  <span className="absolute -bottom-0.5 -end-0.5 size-2.5 rounded-full bg-accent ring-2 ring-surface" aria-hidden />
                )}
              </button>
            );
          })}
        </div>
      </div>
      <div className="grid gap-1.5 border-t border-line px-4 py-3 text-[11.5px] text-fg-3">
        <div className="flex items-center gap-2"><span className="size-3 rounded-full bg-accent" aria-hidden /> Answered</div>
        <div className="flex items-center gap-2"><span className="size-3 rounded border border-warning bg-warning-soft" aria-hidden /> Marked for review</div>
        <div className="flex items-center gap-2"><span className="size-3 rounded border border-line-strong bg-surface" aria-hidden /> Unanswered</div>
      </div>
    </div>
  );

  return (
    <div dir={dir} className="flex min-h-dvh flex-col bg-canvas text-fg">
      {/* Full-width Exam Top Bar */}
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileDrawer(true)}
            aria-label="Open question navigator"
            className="grid size-8 shrink-0 place-items-center rounded-md text-fg-2 hover:bg-hover hover:text-fg md:hidden"
          >
            <List className="size-4" />
          </button>
          <LogoMark className="hidden size-5 shrink-0 text-fg sm:block" />
          <h1 className="truncate text-[15px] font-semibold tracking-tight">{data.form.title || "Exam"}</h1>
          <span className="hidden items-center gap-1.5 text-[12px] text-fg-3 lg:inline-flex" role="status" aria-live="polite">
            <span className="text-line-strong">·</span>
            {status === "saving" && <ButterflyLoader className="size-3.5" decorative />}
            {status === "saving" ? "Saving…" : status === "pending" ? "Unsaved" : status === "offline" ? "Offline · kept locally" : "Saved"}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          {exam.requestFullscreen && !fullscreen && !preview && (
            <Button size="sm" variant="ghost" icon={<Maximize2 className="size-3.5" />} className="hidden sm:inline-flex" onClick={() => void document.documentElement.requestFullscreen?.().catch(() => undefined)}>
              Full screen
            </Button>
          )}
          <Countdown deadline={attempt.deadline} serverNow={serverNow} onTimeUp={timeUp} />
          <Button size="sm" variant="primary" onClick={openReview}>
            Finish exam
          </Button>
        </div>
      </header>

      {problem && (
        <div className="flex items-center justify-between gap-2 border-b border-danger/30 bg-danger-soft px-4 py-2 text-[13px] text-danger">
          <span>{problem}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setProblem(null)}><X className="size-4" /></button>
        </div>
      )}

      {/* Main Split Body */}
      <div className="relative flex min-h-0 flex-1">
        {/* Desktop Collapsible Left Navigator */}
        <aside className={cn("relative hidden shrink-0 flex-col border-e border-line bg-surface/60 transition-[width] duration-200 md:flex", sidebarOpen ? "w-60" : "w-0 overflow-hidden border-e-0")}>
          {sidebarOpen && navGrid((idx) => { setReviewing(false); setCurrentIdx(idx); })}
        </aside>
        <button
          type="button"
          onClick={() => setSidebarOpen((o) => !o)}
          aria-label={sidebarOpen ? "Collapse question navigator" : "Expand question navigator"}
          className={cn(
            "absolute top-1/2 z-20 hidden h-10 w-5 -translate-y-1/2 items-center justify-center rounded-e-md border border-s-0 border-line bg-surface text-fg-3 shadow-sm transition-colors hover:bg-hover hover:text-fg md:flex",
            sidebarOpen ? "start-60" : "start-0",
          )}
        >
          {sidebarOpen ? <ChevronLeft className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </button>

        {/* Main Question Stage */}
        <main className="flex min-w-0 flex-1 flex-col">
          {reviewing ? (
            <div className="mx-auto w-full max-w-2xl flex-1 px-6 py-10">
              <section className="grid gap-5 rounded-2xl border border-line bg-surface p-6" aria-labelledby="review-title">
                <div>
                  <h2 id="review-title" className="text-[20px] font-semibold tracking-tight">Review before submitting</h2>
                  <p className="mt-1 text-[14px] text-fg-2">Double-check your progress before finishing. Once submitted, your answers are final.</p>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-xl border border-line bg-surface-2/40 px-4 py-3">
                    <p className="text-[12px] text-fg-3">Answered</p>
                    <p className="mt-0.5 text-[20px] font-semibold tabular-nums text-accent-text">{answeredCount}</p>
                  </div>
                  <div className="rounded-xl border border-line bg-surface-2/40 px-4 py-3">
                    <p className="text-[12px] text-fg-3">Unanswered</p>
                    <p className="mt-0.5 text-[20px] font-semibold tabular-nums">{items.length - answeredCount}</p>
                  </div>
                  <div className="rounded-xl border border-line bg-surface-2/40 px-4 py-3">
                    <p className="text-[12px] text-fg-3">Marked</p>
                    <p className="mt-0.5 text-[20px] font-semibold tabular-nums text-warning">{flags.size}</p>
                  </div>
                </div>
                {items.some((it) => !isAnswered(answers[it.q.id]) || flags.has(it.q.id)) && (
                  <div className="grid gap-2">
                    <p className="text-[12.5px] font-medium text-fg-2">Jump back to unanswered or marked questions:</p>
                    <div className="flex flex-wrap gap-1.5">
                      {items.map((it, idx) => {
                        const unanswered = !isAnswered(answers[it.q.id]);
                        const flagged = flags.has(it.q.id);
                        if (!unanswered && !flagged) return null;
                        return (
                          <button
                            key={it.q.id}
                            type="button"
                            onClick={() => { setReviewing(false); setCurrentIdx(idx); }}
                            className={cn(
                              "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[13px] font-medium transition-colors hover:bg-hover",
                              flagged ? "border-warning/50 bg-warning-soft text-warning" : "border-line-strong bg-surface text-fg",
                            )}
                          >
                            Q{idx + 1}
                            {flagged && <Flag className="size-3" aria-hidden />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
                  <Button onClick={() => setReviewing(false)}>Keep working</Button>
                  <Button variant="primary" pending={submitting} onClick={() => void submitExam()}>
                    {data.form.settings.submitLabel || "Submit exam"}
                  </Button>
                </div>
              </section>
            </div>
          ) : current ? (
            <>
              <div className="mx-auto w-full max-w-2xl flex-1 px-6 py-7 sm:px-10">
                {/* Stage meta row: Mark for review (left) + Points/Penalty badge (right) */}
                <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-pressed={flags.has(current.q.id)}
                    onClick={() => toggleFlag(current.q.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[13px] font-medium transition-colors",
                      flags.has(current.q.id)
                        ? "border-warning/50 bg-warning-soft text-warning"
                        : "border-transparent text-fg-2 hover:border-line hover:bg-hover hover:text-fg",
                    )}
                  >
                    <Flag className="size-3.5" aria-hidden />
                    {flags.has(current.q.id) ? "Marked for review" : "Mark for review"}
                  </button>
                  {data.form.quiz && (
                    <span className="inline-flex overflow-hidden rounded-md border border-line text-[12px] font-semibold tabular-nums" aria-label={`Worth ${current.q.points ?? 1} points${current.q.negative ? `, minus ${current.q.negative} for wrong answer` : ""}`}>
                      <span className="bg-success-soft px-2 py-0.5 text-success">+{current.q.points ?? 1}</span>
                      <span className={cn("px-2 py-0.5", current.q.negative ? "bg-danger-soft text-danger" : "bg-surface-2 text-fg-3")}>
                        {current.q.negative ? `−${current.q.negative}` : "0"}
                      </span>
                    </span>
                  )}
                </div>

                {/* Question counter & prompt */}
                <div className="mb-2 flex items-center gap-2 text-[13px] text-fg-3">
                  <span className="font-medium text-fg-2">Question {safeIdx + 1} of {items.length}</span>
                  {current.section.title && <span>· {current.section.title}</span>}
                </div>
                <h2 id={`q-${current.q.id}-title`} className="text-[19px] font-semibold leading-snug tracking-tight text-fg">
                  <label htmlFor={`q-${current.q.id}`}>{current.q.title || "Untitled question"}</label>
                  {current.q.required && <span className="ms-1 text-danger" aria-label="required">*</span>}
                </h2>
                {current.q.description && (
                  <p className="mt-2 whitespace-pre-line text-[14px] leading-relaxed text-fg-2">{current.q.description}</p>
                )}

                <hr className="my-5 border-line" />

                <UploadContext.Provider value={uploader}>
                  <QuestionField
                    q={current.q}
                    value={answers[current.q.id]}
                    other={other[current.q.id] ?? ""}
                    onChange={(v) => setAnswer(current.q.id, v)}
                    onOther={(t) => setOtherFor(current.q.id, t)}
                    seed={attempt.seed}
                    invalid={!!errors[current.q.id]}
                  />
                </UploadContext.Provider>

                {errors[current.q.id] && (
                  <p id={`q-${current.q.id}-error`} role="alert" className="mt-3 text-[13px] text-danger">{errors[current.q.id]}</p>
                )}

                {isAnswered(answers[current.q.id]) && (
                  <div className="mt-5">
                    <Button size="sm" variant="secondary" icon={<RotateCcw className="size-3.5" />} onClick={clearCurrent}>
                      Clear response
                    </Button>
                  </div>
                )}
              </div>

              {/* Pinned Bottom Navigation Bar */}
              <footer className="sticky bottom-0 z-20 flex shrink-0 items-center justify-between gap-2 border-t border-line bg-surface/90 px-5 py-3 backdrop-blur">
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<ChevronLeft className="size-4" />}
                  disabled={safeIdx === 0}
                  onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                >
                  Previous
                </Button>
                <span className="hidden text-[12.5px] tabular-nums text-fg-3 sm:inline">
                  {answeredCount} of {items.length} answered
                </span>
                {safeIdx < items.length - 1 ? (
                  <Button size="sm" variant="secondary" onClick={() => setCurrentIdx((i) => Math.min(items.length - 1, i + 1))}>
                    Next <ChevronRight className="size-4" />
                  </Button>
                ) : (
                  <Button size="sm" variant="primary" onClick={openReview}>
                    Review and finish
                  </Button>
                )}
              </footer>
            </>
          ) : null}
        </main>
      </div>

      {/* Mobile Question Navigator Drawer */}
      {mobileDrawer && (
        <div role="dialog" aria-modal="true" aria-label="Question navigator" className="fixed inset-0 z-50 flex md:hidden" onKeyDown={(e) => e.key === "Escape" && setMobileDrawer(false)}>
          <nav className="flex h-full w-[min(280px,84vw)] flex-col bg-surface shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="text-[14px] font-semibold">Questions</span>
              <button type="button" aria-label="Close" onClick={() => setMobileDrawer(false)} className="grid size-7 place-items-center rounded-md hover:bg-hover"><X className="size-4" /></button>
            </div>
            {navGrid((idx) => { setReviewing(false); setCurrentIdx(idx); setMobileDrawer(false); })}
          </nav>
          <button type="button" aria-label="Close" className="flex-1 bg-black/40" onClick={() => setMobileDrawer(false)} />
        </div>
      )}

      {/* Instructions Dialog */}
      <Dialog open={showInstructions} onOpenChange={setShowInstructions} title={data.form.title || "Exam instructions"}>
        <div className="grid gap-3 text-[14px] text-fg-2">
          {data.form.description && <p className="whitespace-pre-line">{data.form.description}</p>}
          {exam.instructions ? (
            <p className="whitespace-pre-line">{exam.instructions}</p>
          ) : (
            <p>Answer every question before the timer runs out. Your answers save automatically as you work, and you can mark questions for review at any time.</p>
          )}
          <div className="grid grid-cols-2 gap-2 pt-1 text-[13px]">
            <div className="rounded-lg border border-line bg-surface-2/40 px-3 py-2">
              <span className="block text-[11.5px] text-fg-3">Time allowed</span>
              <span className="font-medium text-fg">{exam.durationMinutes ? `${exam.durationMinutes} min` : "Until close"}</span>
            </div>
            <div className="rounded-lg border border-line bg-surface-2/40 px-3 py-2">
              <span className="block text-[11.5px] text-fg-3">Questions</span>
              <span className="font-medium text-fg tabular-nums">{items.length}</span>
            </div>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

/**
 * The time left, ticking once a second on the server's clock. It re-renders alone, so the question
 * being answered isn't redrawn every second.
 */
function Countdown({ deadline, serverNow, onTimeUp }: { deadline: number | null; serverNow: () => number; onTimeUp: () => void }) {
  const [left, setLeft] = useState<number | null>(() => (deadline === null ? null : deadline - serverNow()));
  useEffect(() => {
    if (deadline === null) return;
    const tick = () => {
      const ms = deadline - serverNow();
      setLeft(ms);
      if (ms <= 0) onTimeUp();
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [deadline, onTimeUp, serverNow]);
  const critical = left !== null && left < 60_000;
  const low = left !== null && left < 5 * 60_000;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[13.5px] font-semibold tabular-nums",
        critical ? "border-danger/40 bg-danger-soft text-danger" : low ? "border-warning/40 bg-warning-soft text-warning" : "border-line bg-surface-2/70 text-fg",
      )}
      role="timer"
      aria-label={left === null ? "No time limit" : `Time left ${fmt(left)}`}
    >
      <Clock className="size-3.5" aria-hidden />
      {left === null ? "No limit" : `${fmt(left)} left`}
    </span>
  );
}

/** A released quiz result: score, and per question whatever the quiz chose to reveal. */
export function ResultView({ result }: { result: QuizResult }) {
  if (!result.released) {
    return (
      <section className="rounded-2xl border border-line bg-surface px-6 py-6 text-center">
        <p className="text-[15px] font-semibold">Your results will be shared when they&apos;re released.</p>
        <p className="mt-1 text-[13px] text-fg-3">Come back to this page to see them{result.status === "needs_review" ? " after your answers are reviewed" : ""}.</p>
      </section>
    );
  }
  return (
    <section className="grid gap-4 rounded-2xl border border-line bg-surface px-6 py-5" aria-label="Your result">
      {result.points !== undefined && (
        <div className="grid gap-2.5">
          <div className="flex flex-wrap items-end gap-3">
            <p className="text-[34px] font-semibold leading-none tabular-nums">{result.points}<span className="text-[18px] text-fg-3"> / {result.max}</span></p>
            <p className="pb-1 text-[15px] font-medium text-fg-2 tabular-nums">{result.percent}%</p>
            {result.passed !== null && result.passed !== undefined && <span className="mb-1 inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-0.5 text-[12.5px] font-medium text-fg"><span className={cn("size-2 rounded-full", result.passed ? "bg-success" : "bg-danger")} aria-hidden />{result.passed ? "Passed" : "Not passed"}</span>}
            {result.status === "needs_review" && <span className="mb-1 text-[12.5px] text-fg-3">Some answers are still being reviewed.</span>}
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-surface-2">
            <div className={cn("h-full rounded-full transition-[width]", result.passed === false ? "bg-danger" : "bg-success")} style={{ width: `${Math.min(100, Math.max(0, result.percent ?? 0))}%` }} />
          </div>
        </div>
      )}
      <ol className="grid gap-2.5">
        {result.questions.map((q) => (
          <li key={q.id} className={cn("rounded-xl border border-line px-4 py-3", q.correct === true && "border-success/50 bg-success-soft/20", q.correct === false && "border-danger/50 bg-danger-soft/20")}>
            <div className="flex items-start gap-2">
              <p className="min-w-0 flex-1 text-[14.5px] font-medium">{q.title}</p>
              {q.points !== undefined && <span className="shrink-0 text-[12.5px] font-medium tabular-nums text-fg-2">{q.points} / {q.max}</span>}
            </div>
            <p className="mt-1.5 text-[13.5px]"><span className="text-fg-3">Your answer: </span>{q.yourAnswer || <span className="text-fg-3">—</span>}</p>
            {q.correctAnswer && q.correct !== true && <p className="mt-0.5 text-[13.5px]"><span className="text-fg-3">Correct answer: </span><span className="font-medium text-success">{q.correctAnswer}</span></p>}
            {q.explanation && <p className="mt-1.5 text-[13px] text-fg-2">{q.explanation}</p>}
            {q.feedback && <p className="mt-1.5 rounded-lg bg-surface-2 px-2.5 py-1.5 text-[13px]"><span className="text-fg-3">Feedback: </span>{q.feedback}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Results of earlier attempts on this device, fetched fresh (released ones show their score). */
export function PastResults({ token, load }: { token: string; load: (key: string) => Promise<QuizResult> }) {
  const [items, setItems] = useState<{ key: string; result: QuizResult | null; error: string | null }[]>([]);
  useEffect(() => {
    const keys = readResults(token);
    let alive = true;
    void Promise.all(keys.map(async (key) => {
      try {
        return { key, result: await load(key), error: null };
      } catch (err) {
        return { key, result: null, error: (err as Error).message };
      }
    })).then((list) => alive && setItems(list.filter((x) => x.result)));
    return () => {
      alive = false;
    };
  }, [token, load]);
  if (!items.length) return null;
  return (
    <section className="mx-auto mt-6 grid w-full max-w-2xl gap-3 px-4" aria-label="Your earlier results">
      <h2 className="text-[15px] font-semibold">Your results</h2>
      {items.map((x) => (
        <details key={x.key} className="rounded-xl bg-surface px-4 py-3 shadow-[0_0_0_1px_var(--line)]">
          <summary className="cursor-pointer text-[14px]">
            Submitted {new Date(x.result!.submittedAt).toLocaleString()}{x.result!.released && x.result!.points !== undefined ? ` · ${x.result!.points} / ${x.result!.max}` : " · not released yet"}
          </summary>
          <div className="mt-3"><ResultView result={x.result!} /></div>
        </details>
      ))}
    </section>
  );
}
