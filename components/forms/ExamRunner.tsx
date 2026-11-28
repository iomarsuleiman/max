"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Clock, Maximize2, X } from "@/components/icons";
import { Button, Notice, cn } from "@/components/ui";
import { PageIcon } from "@/components/workspace/PageIcon";
import { sectionsOf, textDirection, type FormAnswers } from "@/lib/domain/forms";
import { makeUploader, readResults, rememberResult, type Attempt, type Finished, type PublicForm, type QuizResult } from "@/lib/client/forms";
import type { OpError } from "@/lib/client/errors";
import { FormRespond } from "./FormRespond";

type Mutate = <T>(fn: "submit" | "start" | "save" | "event" | "finish" | "uploadStart" | "uploadFinish", input: Record<string, unknown>) => Promise<T>;

const SAVE_DELAY = 1200;
const backupKey = (attemptId: string) => `max:exam-backup:${attemptId}`;

function fmt(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

/**
 * A timed exam attempt. The server decides when it started and when it ends; this page only
 * counts down from the server's clock, autosaves every change, and submits at the deadline. If the
 * browser is gone by then, the server submits the last saved answers itself.
 */
export function ExamRunner({ data, token, mutate, onReload }: { data: PublicForm; token: string; mutate: Mutate; onReload: () => void }) {
  const exam = data.form.exam!;
  const [attempt, setAttempt] = useState<Attempt | null>(data.attempt);
  const [epoch, setEpoch] = useState(0);
  const [consent, setConsent] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<OpError | null>(null);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [initialSkew] = useState(() => data.now - Date.now());
  const skew = useRef(initialSkew);
  const serverNow = () => Date.now() + skew.current;
  const limit = data.form.quiz?.maxAttempts ?? 1;

  const start = async () => {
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
      <div dir={dir} className="mx-auto grid w-full max-w-2xl gap-3 px-4 pt-10">
        <section className="grid gap-2 rounded-xl bg-surface px-6 py-8 text-center shadow-[0_0_0_1px_var(--line)]" aria-live="polite">
          <CheckCircle2 className="mx-auto size-7 text-success" aria-hidden />
          <p className="text-[16px] font-medium">{finished.autoSubmitted ? "Time is up. Your saved answers were submitted." : data.form.settings.confirmation || "Your exam was submitted."}</p>
        </section>
        {finished.result && <ResultView result={finished.result} />}
      </div>
    );
  }

  if (!attempt) {
    return (
      <div dir={dir} className="mx-auto grid w-full max-w-2xl gap-3 px-4 pt-10">
        <header className="overflow-hidden rounded-xl bg-surface shadow-[0_0_0_1px_var(--line)]">
          <div className="h-2 bg-accent" />
          <div className="grid gap-3 px-6 py-5">
            <div className="flex items-center gap-2">
              {data.form.icon && <PageIcon icon={data.form.icon} size={22} />}
              <h1 className="text-[26px] font-bold leading-tight tracking-tight">{data.form.title || "Exam"}</h1>
            </div>
            {data.form.description && <p className="whitespace-pre-line text-[14.5px] text-fg-2">{data.form.description}</p>}
            <dl className="grid grid-cols-2 gap-3 rounded-lg bg-surface-2 px-4 py-3 text-[13.5px] sm:grid-cols-3">
              <div><dt className="text-fg-3">Time allowed</dt><dd className="font-medium">{exam.durationMinutes ? `${exam.durationMinutes} min` : "Until the exam closes"}</dd></div>
              <div><dt className="text-fg-3">Attempts</dt><dd className="font-medium">{data.attemptsUsed} of {limit} used</dd></div>
              <div><dt className="text-fg-3">Questions</dt><dd className="font-medium">{sectionsOf(data.form.questions).reduce((n, sec) => {
                const count = sec.questions.filter((q) => q.type !== "info").length;
                return n + (sec.pick ? Math.min(sec.pick, count) : count);
              }, 0)}</dd></div>
            </dl>
            {exam.instructions && (
              <section aria-label="Instructions">
                <h2 className="mb-1 text-[14px] font-semibold">Instructions</h2>
                <p className="whitespace-pre-line text-[14px] text-fg-2">{exam.instructions}</p>
              </section>
            )}
            <p className="text-[12.5px] text-fg-3">The timer starts when you press Start and keeps running if you close this page. Your answers save as you go; when time is up, your saved answers are submitted.</p>
            {exam.consent && (
              <label className="flex items-start gap-2 rounded-lg bg-accent-soft px-3 py-2.5 text-[14px]">
                <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                <span>{exam.consent}</span>
              </label>
            )}
            {error && <Notice tone="danger">{error.message}</Notice>}
            <div><Button variant="primary" pending={starting} disabled={!!exam.consent && !consent} onClick={() => void start()}>Start exam</Button></div>
          </div>
        </header>
      </div>
    );
  }

  return <ActiveAttempt key={`${attempt.id}:${epoch}`} data={data} token={token} attempt={attempt} mutate={mutate} serverNow={serverNow} skew={skew} onConflict={(next) => { setAttempt(next); setEpoch((e) => e + 1); }} onFinished={(f) => { if (f.resultKey) rememberResult(token, f.resultKey); setFinished(f); }} onReload={onReload} />;
}

function ActiveAttempt({ data, token, attempt, mutate, serverNow, skew, onConflict, onFinished, onReload }: {
  data: PublicForm;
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
  const [left, setLeft] = useState<number | null>(attempt.deadline === null ? null : attempt.deadline - serverNow());
  const [fullscreen, setFullscreen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Answers typed while offline are kept on this device until the server acknowledges them.
  const initial = useMemo(() => {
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
  }, [attempt]);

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
        try {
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
  }, [attempt, finish, mutate, onConflict, skew, token]);

  useEffect(() => {
    retry.current = save;
  }, [save]);

  const onChange = useCallback(
    (answers: FormAnswers, other: Record<string, string>) => {
      if (answers === latest.current.answers && other === latest.current.other) return;
      latest.current = { answers, other };
      dirty.current = true;
      try {
        localStorage.setItem(backupKey(attempt.id), JSON.stringify({ revision: revision.current, answers, other }));
      } catch {
        // Kept in memory only.
      }
      setStatus("pending");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), SAVE_DELAY);
    },
    [attempt.id, save],
  );

  // The countdown follows the server's clock; at zero, the last answers are submitted.
  useEffect(() => {
    if (attempt.deadline === null) return;
    const tick = () => {
      const ms = attempt.deadline! - serverNow();
      setLeft(ms);
      if (ms <= 0 && !done.current) void finish().catch((err: OpError) => setProblem(err.message));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [attempt.deadline, finish, serverNow]);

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

  const low = left !== null && left < 5 * 60_000;
  const banner = (
    <div className={cn("sticky top-0 z-20 -mx-4 flex flex-wrap items-center gap-3 px-4 py-2 backdrop-blur", low ? "bg-warning-soft" : "bg-canvas/90")} role="status" aria-live="off">
      <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[14px] font-semibold tabular-nums", low ? "bg-warning text-white" : "bg-surface-2")} aria-label={left === null ? "No time limit" : `Time left ${fmt(left)}`}>
        <Clock className="size-4" aria-hidden /> {left === null ? "No time limit" : fmt(left)}
      </span>
      <span className="text-[12.5px] text-fg-3">{status === "saving" ? "Saving…" : status === "pending" ? "Changes not saved yet" : status === "offline" ? "Offline: answers kept on this device" : "All answers saved"}</span>
      {exam.requestFullscreen && !fullscreen && (
        <Button size="xs" variant="ghost" icon={<Maximize2 className="size-3.5" />} className="ms-auto" onClick={() => void document.documentElement.requestFullscreen?.().catch(() => undefined)}>Full screen</Button>
      )}
      {problem && (
        <span className="flex w-full items-center gap-2 text-[12.5px] text-danger">
          {problem}
          <button type="button" aria-label="Dismiss" onClick={() => setProblem(null)}><X className="size-3.5" /></button>
        </span>
      )}
    </div>
  );

  const assigned = useMemo(() => new Set(attempt.assigned), [attempt.assigned]);
  // The banner changes every second, so the drive is rebuilt each render; FormRespond depends on its stable parts only.
  const drive = { attemptId: attempt.id, seed: attempt.seed, assigned, initialAnswers: initial.answers, initialOther: initial.other, onChange, banner };
  return (
    <FormRespond
      definition={{ ...data.form, settings: { ...data.form.settings, submitLabel: data.form.settings.submitLabel || "Submit exam" } }}
      token={token}
      exam={drive}
      onReload={onReload}
      makeUploader={(holder) => makeUploader(mutate, token, data.form.version, holder)}
      onSubmit={async () => {
        done.current = false;
        await finish();
        return null;
      }}
    />
  );
}

/** A released quiz result: score, and per question whatever the quiz chose to reveal. */
export function ResultView({ result }: { result: QuizResult }) {
  if (!result.released) {
    return (
      <section className="rounded-xl bg-surface px-6 py-5 text-center shadow-[0_0_0_1px_var(--line)]">
        <p className="text-[15px] font-medium">Your results will be shared when they're released.</p>
        <p className="mt-1 text-[13px] text-fg-3">Come back to this page to see them{result.status === "needs_review" ? " after your answers are reviewed" : ""}.</p>
      </section>
    );
  }
  return (
    <section className="grid gap-3 rounded-xl bg-surface px-6 py-5 shadow-[0_0_0_1px_var(--line)]" aria-label="Your result">
      {result.points !== undefined && (
        <div className="flex flex-wrap items-end gap-3">
          <p className="text-[34px] font-semibold leading-none tabular-nums">{result.points}<span className="text-[18px] text-fg-3"> / {result.max}</span></p>
          <p className="pb-1 text-[14px] text-fg-2">{result.percent}%</p>
          {result.passed !== null && result.passed !== undefined && <span className="mb-1 inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-0.5 text-[12.5px] font-medium text-fg"><span className={cn("size-2 rounded-full", result.passed ? "bg-success" : "bg-danger")} aria-hidden />{result.passed ? "Passed" : "Not passed"}</span>}
          {result.status === "needs_review" && <span className="mb-1 text-[12.5px] text-fg-3">Some answers are still being reviewed.</span>}
        </div>
      )}
      <ol className="grid gap-2">
        {result.questions.map((q) => (
          <li key={q.id} className={cn("rounded-lg px-4 py-3 shadow-[0_0_0_1px_var(--line)]", q.correct === true && "shadow-[0_0_0_1px_var(--success)]", q.correct === false && "shadow-[0_0_0_1px_var(--danger)]")}>
            <div className="flex items-start gap-2">
              <p className="min-w-0 flex-1 text-[14.5px] font-medium">{q.title}</p>
              {q.points !== undefined && <span className="shrink-0 text-[12.5px] tabular-nums text-fg-2">{q.points} / {q.max}</span>}
            </div>
            <p className="mt-1 text-[13.5px]"><span className="text-fg-3">Your answer: </span>{q.yourAnswer || <span className="text-fg-3">—</span>}</p>
            {q.correctAnswer && q.correct !== true && <p className="text-[13.5px]"><span className="text-fg-3">Correct answer: </span>{q.correctAnswer}</p>}
            {q.explanation && <p className="mt-1 text-[13px] text-fg-2">{q.explanation}</p>}
            {q.feedback && <p className="mt-1 rounded bg-surface-2 px-2 py-1 text-[13px]"><span className="text-fg-3">Feedback: </span>{q.feedback}</p>}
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
