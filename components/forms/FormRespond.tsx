"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Check, CheckCircle2, ChevronLeft, ClipboardList, Flag, List, X } from "@/components/icons";
import { Button, EmptyState, Notice, Skeleton, cn } from "@/components/ui";
import { PageIcon } from "@/components/workspace/PageIcon";
import { LAYOUT_TYPES, SUBMIT, nextSection, sectionsOf, textDirection, validateAnswers, visitedSections, type FormAnswer, type FormAnswers, type FormQuestion, type FormSettings } from "@/lib/domain/forms";
import { useEarlyInput } from "@/lib/client/earlyInput";
import { clearDraft, makeUploader, newSubmissionKey, readDraft, rememberResult, usePublicForm, writeDraft, type Finished, type PublicForm, type UploadedFile } from "@/lib/client/forms";
import { UploadContext } from "./uploadContext";
import { seededShuffle } from "@/lib/domain/grading";
import { ExamRunner, PastResults, ResultView } from "./ExamRunner";
import type { OpError } from "@/lib/client/errors";
import { QuestionField, isAnswered } from "./QuestionField";

type Mode = FormSettings["mode"];

export interface RespondDefinition {
  title: string;
  icon: string | null;
  description: string;
  version: number;
  questions: FormQuestion[];
  settings: PublicForm["form"]["settings"];
  quiz?: PublicForm["form"]["quiz"];
  exam?: PublicForm["form"]["exam"];
}

/** An exam attempt drives the form: answers come from and autosave to the server. */
export interface ExamDrive {
  attemptId: string;
  seed: string;
  assigned: ReadonlySet<string>;
  initialAnswers: FormAnswers;
  initialOther: Record<string, string>;
  onChange: (answers: FormAnswers, other: Record<string, string>) => void;
  /** The timer and save status, shown above the questions. */
  banner: ReactNode;
}

/** Questions in each section reordered for one attempt, keeping sections in place. */
function orderFor(questions: FormQuestion[], seed: string, shuffle: boolean, assigned?: ReadonlySet<string>): FormQuestion[] {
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

/** The public form at /f/<token>. */
export function PublicFormPage({ token, initial }: { token: string; initial?: PublicForm | null }) {
  const { data, error, pending, reload, submit, mutate, result } = usePublicForm(token, initial);
  if (error) return <Shell><EmptyState icon={<ClipboardList className="size-5" />} title="This form isn't available" body={error.message} className="mt-24" /></Shell>;
  if (!data || (pending && data.form.settings.access === "signed_in")) return <Shell><div className="mx-auto mt-16 grid w-full max-w-2xl gap-3 px-4"><Skeleton className="h-36" /><Skeleton className="h-28" /><Skeleton className="h-28" /></div></Shell>;
  if (data.needsSignIn) {
    return (
      <Shell>
        <EmptyState icon={<ClipboardList className="size-5" />} title={data.form.title || "Form"} body="Sign in to Max to answer this form. Your name is recorded with your response." className="mt-24">
          <SignInLink token={token} />
          <p className="mt-4 max-w-xs text-[12.5px] text-fg-3">Opened from inside another app? It may not share your browser&apos;s sign-in. Sign in here, or open the link in your browser.</p>
        </EmptyState>
      </Shell>
    );
  }
  const past = data.form.quiz ? <PastResults token={token} load={result} /> : null;
  if (data.form.exam && (data.attempt || (data.accepting && data.eligible && !data.alreadyResponded))) {
    return (
      <div className="min-h-dvh bg-canvas text-fg">
        <ExamRunner key={data.form.version} data={data} token={token} mutate={mutate} onReload={reload} />
        {!data.attempt && past}
      </div>
    );
  }
  if (data.alreadyResponded) {
    return (
      <Shell>
        <EmptyState icon={<CheckCircle2 className="size-5 text-success" />} title={data.form.quiz ? "You've used all your attempts" : "You've already responded"} body={data.form.quiz ? "Your results appear below once they're released." : "This form accepts one response per person."} className="mt-24" />
        {past}
      </Shell>
    );
  }
  if (!data.accepting || !data.eligible) return <Shell><EmptyState icon={<ClipboardList className="size-5" />} title={data.form.title || "Form"} body={data.reason ?? "This form isn't accepting responses."} className="mt-24" />{past}</Shell>;
  return (
    <Shell>
      <FormRespond
        key={data.form.version}
        definition={data.form}
        token={token}
        onSubmit={async (input) => {
          const out = await submit({ ...input, token });
          if (out.resultKey) rememberResult(token, out.resultKey);
          return out;
        }}
        onReload={reload}
        makeUploader={(holder) => makeUploader(mutate, token, data.form.version, holder)}
      />
      {past}
    </Shell>
  );
}

/** Back to this exact address after signing in (a readable /<handle>/form/<slug> link stays readable). */
function SignInLink({ token }: { token: string }) {
  const [back, setBack] = useState(`/f/${token}`);
  useEffect(() => setBack(window.location.pathname + window.location.search), []);
  return (
    <Link href={`/sign-in?redirect_url=${encodeURIComponent(back)}`} className="inline-flex h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:bg-accent-hover">
      Sign in
    </Link>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-canvas text-fg">
      {children}
      <p className="pb-8 pt-4 text-center text-[12px] text-fg-3">
        Made with <Link href="/" className="underline-offset-2 hover:underline">Max</Link>. Never submit passwords through a form.
      </p>
    </div>
  );
}

interface SubmitPayload {
  version: number;
  submissionKey: string;
  answers: FormAnswers;
  other: Record<string, string>;
  startedAt: number | null;
  website?: string;
}

/**
 * Answers a form in Classic (sections as pages) or Focus (one question at a time) mode. Without
 * `onSubmit` it's a preview: everything works except sending.
 */
export function FormRespond({ definition: given, token, onSubmit, onReload, modeOverride, exam, makeUploader, embedded = false }: { definition: RespondDefinition; token?: string; onSubmit?: (input: SubmitPayload) => Promise<Finished | unknown>; onReload?: () => void; modeOverride?: Mode; exam?: ExamDrive; makeUploader?: (holder: string) => (questionId: string, file: File) => Promise<UploadedFile>; /** Inside a page block: no page margins of its own. */ embedded?: boolean }) {
  const mode = modeOverride ?? given.settings.mode;
  // Exams keep answers on the server; other forms keep a draft on this device.
  const [answers, setAnswers] = useState<FormAnswers>(exam?.initialAnswers ?? {});
  const [other, setOther] = useState<Record<string, string>>(exam?.initialOther ?? {});
  // The attempt key and start time are made in the browser (the page is server-rendered).
  const [attempt, setAttempt] = useState(() => ({ key: exam?.seed ?? "", startedAt: 0 }));
  const definition = useMemo(() => ({ ...given, questions: orderFor(given.questions, attempt.key, !!given.quiz?.shuffleQuestions && !!attempt.key, exam?.assigned) }), [given, attempt.key, exam?.assigned]);
  const [finished, setFinished] = useState<Finished | null>(null);
  const dir = textDirection(given.title, given.description, given.questions[0]?.title);
  // Files upload under this attempt: the exam attempt, or this response's submission key.
  const uploader = useMemo(() => (makeUploader ? makeUploader(exam?.attemptId ?? attempt.key) : null), [makeUploader, exam?.attemptId, attempt.key]);
  const [reviewing, setReviewing] = useState(false);
  const [position, setPosition] = useState<string | number | null>(null);
  // After mounting: pick up an unfinished draft on this device, or start a new attempt.
  const [restored, setRestored] = useState(!!exam);
  useEffect(() => {
    if (exam || restored) return;
    const draft = token ? readDraft(token) : null;
    const fresh = draft && draft.version === given.version ? draft : null;
    if (fresh) {
      setAnswers(fresh.answers);
      setOther(fresh.other);
      setPosition(fresh.position ?? null);
    }
    setAttempt({ key: fresh?.submissionKey ?? newSubmissionKey(), startedAt: fresh?.startedAt ?? Date.now() });
    setRestored(true);
  }, [exam, restored, token, given.version]);
  useEarlyInput(`[data-respond="${token ?? ""}"]`, restored);
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<OpError | null>(null);
  const [storageBlocked, setStorageBlocked] = useState(false);
  const [draftSaved, setDraftSaved] = useState(false);
  const arabic = /[\u0600-\u06FF]/.test(given.title + " " + (given.description ?? ""));
  const honeypot = useRef<HTMLInputElement>(null);

  // Keep the attempt on this device so a reload or a dropped connection loses nothing.
  const onExamChange = exam?.onChange;
  useEffect(() => {
    if (onExamChange && !sent) onExamChange(answers, other);
  }, [onExamChange, sent, answers, other]);
  useEffect(() => {
    if (!token || sent || exam || !restored) return;
    const ok = writeDraft(token, { version: definition.version, submissionKey: attempt.key, startedAt: attempt.startedAt, answers, other, position });
    setStorageBlocked(!ok);
    setDraftSaved(ok && Object.keys(answers).length > 0);
  }, [token, sent, exam, restored, definition.version, attempt, answers, other, position]);

  const setAnswer = useCallback((qid: string, v: FormAnswer) => {
    setAnswers((a) => {
      const next = { ...a };
      if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length)) delete next[qid];
      else next[qid] = v;
      return next;
    });
    setErrors((e) => (e[qid] ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== qid)) : e));
  }, []);

  /** Checks some questions the way the server will; returns their errors. */
  const check = useCallback(
    (questions: FormQuestion[]) => {
      try {
        validateAnswers(questions.filter((q) => q.type !== "section"), answers, other);
        return {};
      } catch (err) {
        const list = ((err as { details?: { errors?: { questionId: string; message: string }[] } }).details?.errors ?? []) as { questionId: string; message: string }[];
        return Object.fromEntries(list.map((e) => [e.questionId, e.message]));
      }
    },
    [answers, other],
  );

  const send = async () => {
    const all = check(visitedSections(definition.questions, answers).flatMap((s) => s.questions));
    if (Object.keys(all).length) {
      setErrors(all);
      if (mode === "focus") setPosition(Object.keys(all)[0]);
      return;
    }
    if (!onSubmit) {
      setSent(true);
      return;
    }
    // Exams: a last look at what's unanswered before the final submit.
    if (exam && !reviewing) {
      setReviewing(true);
      return;
    }
    setSending(true);
    setFailure(null);
    try {
      const out = await onSubmit({ version: definition.version, submissionKey: attempt.key, answers, other, startedAt: attempt.startedAt, website: honeypot.current?.value || undefined });
      if (token && !exam) clearDraft(token, attempt.key);
      if (out && typeof out === "object" && "result" in out) setFinished(out as Finished);
      setSent(true);
    } catch (err) {
      const e = err as OpError;
      const list = (e.details?.errors ?? []) as { questionId: string; message: string }[];
      if (list.length) setErrors(Object.fromEntries(list.map((x) => [x.questionId, x.message])));
      setFailure(e);
    } finally {
      setSending(false);
    }
  };

  const again = () => {
    setAnswers({});
    setOther({});
    setErrors({});
    setPosition(null);
    setAttempt({ key: newSubmissionKey(), startedAt: Date.now() });
    setFinished(null);
    setSent(false);
  };

  // In a page block, the block's own header already names the form: just the description stays.
  const header = embedded ? (
    definition.description || definition.questions.some((q) => q.required) ? (
      <header className="px-1">
        {definition.description && <p className="whitespace-pre-line text-[14.5px] text-fg-2">{definition.description}</p>}
        {definition.questions.some((q) => q.required) && <p className="mt-1.5 text-[12.5px] text-danger">* Required</p>}
      </header>
    ) : null
  ) : (
    <header className="overflow-hidden rounded-xl bg-surface shadow-[0_0_0_1px_var(--line)]">
      <div className="h-2 bg-accent" />
      <div className="px-6 py-5">
        <div className="flex items-center gap-2">
          {definition.icon && <PageIcon icon={definition.icon} size={22} />}
          <h1 className="text-[26px] font-bold leading-tight tracking-tight">{definition.title || "Untitled form"}</h1>
        </div>
        {definition.description && <p className="mt-2 whitespace-pre-line text-[14.5px] text-fg-2">{definition.description}</p>}
        {definition.questions.some((q) => q.required) && <p className="mt-3 text-[12.5px] text-danger">* Required</p>}
      </div>
    </header>
  );

  if (sent) {
    return (
      <div dir={dir} className={embedded ? "grid w-full gap-3" : "mx-auto grid w-full max-w-2xl gap-3 px-4 pt-10"}>
        {header}
        <section className="grid gap-3 rounded-xl bg-surface px-6 py-8 text-center shadow-[0_0_0_1px_var(--line)]" aria-live="polite">
          <CheckCircle2 className="mx-auto size-7 text-success" aria-hidden />
          <p className="text-[16px] font-medium">{definition.settings.confirmation || "Your response has been recorded."}</p>
          {!onSubmit && <p className="text-[13px] text-fg-3">This was a preview: nothing was sent{definition.quiz ? " and nothing was scored" : ""}.</p>}
          {(definition.settings.allowAnother || !onSubmit) && !exam && !(definition.quiz?.maxAttempts === 1) && <div><Button onClick={again}>Submit another response</Button></div>}
        </section>
        {finished?.result && <ResultView result={finished.result} />}
      </div>
    );
  }

  if (reviewing && exam) {
    const items = visitedSections(definition.questions, answers).flatMap((sec) => sec.questions).filter((q) => !LAYOUT_TYPES.has(q.type));
    const open = items.filter((q) => !isAnswered(answers[q.id]));
    return (
      <div dir={dir} className={embedded ? "grid w-full gap-3" : "mx-auto grid w-full max-w-2xl gap-3 px-4 pt-6"}>
        {exam.banner}
        <section className="grid gap-3 rounded-xl bg-surface px-6 py-5 shadow-[0_0_0_1px_var(--line)]" aria-labelledby="review-title">
          <h2 id="review-title" className="text-[18px] font-semibold">Review before submitting</h2>
          <p className="text-[14px] text-fg-2">{items.length - open.length} of {items.length} answered.{open.length ? " Unanswered questions score nothing." : ""} After you submit you can't change your answers.</p>
          {open.length > 0 && (
            <ul className="grid gap-1">
              {open.map((q) => (
                <li key={q.id}><button type="button" className="text-start text-[14px] text-accent-text underline-offset-2 hover:underline" onClick={() => { setReviewing(false); setPosition(mode === "focus" ? q.id : Math.max(0, sectionsOf(definition.questions).findIndex((sec) => sec.questions.some((x) => x.id === q.id)))); }}>{q.title || "Untitled question"}</button></li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setReviewing(false)}>Keep working</Button>
            <Button variant="primary" pending={sending} onClick={() => void send()}>Submit now</Button>
          </div>
          {failure && <Notice tone="danger">{failure.message}</Notice>}
        </section>
      </div>
    );
  }

  const withUploads = (node: ReactNode) => <UploadContext.Provider value={uploader}>{node}</UploadContext.Provider>;
  const shared = { definition, answers, other, errors, setAnswer, setOther: (qid: string, t: string) => setOther((o) => ({ ...o, [qid]: t })), seed: attempt.key, position, setPosition, check, setErrors, send, sending, skipIntro: !!exam };
  return (
    <div dir={dir} data-respond={token} className={embedded ? "grid w-full gap-3" : "mx-auto grid w-full max-w-2xl gap-3 px-4 pt-6 sm:pt-10"}>
      {exam?.banner}
      {mode === "classic" && header}
      {draftSaved && !storageBlocked && !exam && token && (
        <p role="status" className="flex items-center gap-1.5 px-1 text-[12.5px] text-fg-3">
          <Check className="size-3.5 shrink-0" aria-hidden />
          {arabic ? "تم حفظ المسودة على هذا الجهاز" : "Draft saved on this device"}
        </p>
      )}
      {storageBlocked && !exam && <Notice tone="warning">{arabic ? "المتصفح لا يحفظ إجاباتك على هذا الجهاز. أكمل النموذج قبل المغادرة حتى لا تفقد إجاباتك." : "This browser isn't saving your answers on this device. Finish in one go, or your answers may be lost if you leave."}</Notice>}
      {failure && (
        <Notice tone="danger" title="Your response wasn't sent" action={failure.code === "CONFLICT" && onReload ? <Button size="sm" onClick={onReload}>Reload form</Button> : undefined}>
          {failure.message} {failure.code !== "VALIDATION" && !exam && draftSaved && !storageBlocked && (arabic ? "إجاباتك محفوظة على هذا الجهاز." : "Your answers are kept on this device.")}
        </Notice>
      )}
      {/* Hidden from people; bots that fill every field give themselves away. */}
      <input ref={honeypot} name="website" tabIndex={-1} autoComplete="off" aria-hidden className="absolute -left-[9999px] size-px opacity-0" />
      {withUploads(mode === "classic" ? <Classic {...shared} /> : <Focus {...shared} header={header} />)}
    </div>
  );
}

interface ModeProps {
  definition: RespondDefinition;
  answers: FormAnswers;
  other: Record<string, string>;
  errors: Record<string, string>;
  setAnswer: (qid: string, v: FormAnswer) => void;
  setOther: (qid: string, t: string) => void;
  seed: string;
  position: string | number | null;
  setPosition: (p: string | number | null) => void;
  check: (qs: FormQuestion[]) => Record<string, string>;
  setErrors: (e: Record<string, string>) => void;
  send: () => void;
  sending: boolean;
  skipIntro?: boolean;
}

function QuestionCard({ q, p, autoFocus, flagged, compact }: { q: FormQuestion; p: ModeProps; autoFocus?: boolean; flagged?: boolean; compact?: boolean }) {
  const error = p.errors[q.id];
  if (q.type === "info") {
    return (
      <section className={cn("rounded-xl bg-surface px-6 py-5 shadow-[0_0_0_1px_var(--line)]", compact && "shadow-none bg-transparent px-0")}>
        {q.title && <h2 className="text-[17px] font-semibold">{q.title}</h2>}
        {q.description && <p className="mt-1 whitespace-pre-line text-[14px] text-fg-2">{q.description}</p>}
      </section>
    );
  }
  return (
    <section aria-labelledby={`q-${q.id}-title`} className={cn("rounded-xl bg-surface px-6 py-5 shadow-[0_0_0_1px_var(--line)] transition-shadow", error && "shadow-[0_0_0_1.5px_var(--danger)]", compact && "bg-transparent px-0 shadow-none")}>
      <div className="mb-3 flex items-start gap-2">
        <h2 id={`q-${q.id}-title`} className="min-w-0 flex-1 text-[16px] font-medium leading-snug">
          <label htmlFor={`q-${q.id}`}>{q.title || "Untitled question"}</label>
          {q.required && <span className="ms-1 text-danger" aria-label="required">*</span>}
        </h2>
        {p.definition.quiz && q.points !== undefined && <span className="shrink-0 text-[12.5px] text-fg-3">{q.points} {q.points === 1 ? "point" : "points"}</span>}
        {flagged && <Flag className="size-4 shrink-0 text-warning" aria-label="Flagged for review" />}
      </div>
      {q.description && <p className="-mt-2 mb-3 whitespace-pre-line text-[13.5px] text-fg-2">{q.description}</p>}
      <QuestionField q={q} value={p.answers[q.id]} other={p.other[q.id] ?? ""} onChange={(v) => p.setAnswer(q.id, v)} onOther={(t) => p.setOther(q.id, t)} seed={p.seed} autoFocus={autoFocus} invalid={!!error} />
      {error && <p id={`q-${q.id}-error`} role="alert" className="mt-2 text-[13px] text-danger">{error}</p>}
    </section>
  );
}

/* ── Classic: one section at a time, continuous scroll within it ────────── */

function Classic(p: ModeProps) {
  const sections = useMemo(() => sectionsOf(p.definition.questions), [p.definition.questions]);
  const index = typeof p.position === "number" && p.position < sections.length ? p.position : 0;
  const [history, setHistory] = useState<number[]>([]);
  const section = sections[index];
  const to = nextSection(sections, index, p.answers);
  const last = to === SUBMIT;
  const go = () => {
    const errs = p.check(section.questions);
    if (Object.keys(errs).length) {
      p.setErrors(errs);
      document.getElementById(`q-${Object.keys(errs)[0]}`)?.focus();
      return;
    }
    if (last) return p.send();
    setHistory((h) => [...h, index]);
    p.setPosition(sections.findIndex((s) => s.id === to));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const back = () => {
    const prev = history.at(-1) ?? Math.max(0, index - 1);
    setHistory((h) => h.slice(0, -1));
    p.setPosition(prev);
  };
  // Progress counts the sections on the path the current answers lead through.
  const path = visitedSections(p.definition.questions, p.answers);
  const step = Math.max(0, path.findIndex((s) => s.id === section.id));
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
      className="grid gap-3"
    >
      {(section.title || section.description) && index > 0 && (
        <section className="overflow-hidden rounded-xl bg-surface shadow-[0_0_0_1px_var(--line)]">
          <div className="bg-accent px-6 py-2 text-[12px] font-semibold uppercase tracking-wider text-accent-fg">Section {step + 1}</div>
          <div className="px-6 py-4">
            <h2 className="text-[19px] font-semibold">{section.title}</h2>
            {section.description && <p className="mt-1 whitespace-pre-line text-[14px] text-fg-2">{section.description}</p>}
          </div>
        </section>
      )}
      {section.questions.map((q) => (
        <QuestionCard key={q.id} q={q} p={p} />
      ))}
      <div className="flex items-center gap-2 pt-1">
        {index > 0 && <Button onClick={back}>Back</Button>}
        <Button type="submit" variant="primary" pending={p.sending}>{last ? p.definition.settings.submitLabel || "Submit" : "Next"}</Button>
        {p.definition.settings.showProgress && sections.length > 1 && (
          <div className="ms-auto flex items-center gap-2 text-[12.5px] text-fg-3" aria-label={`Page ${step + 1} of ${path.length}`}>
            <div className="h-1.5 w-28 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${((step + 1) / Math.max(path.length, step + 1)) * 100}%` }} /></div>
            Page {step + 1} of {Math.max(path.length, step + 1)}
          </div>
        )}
      </div>
    </form>
  );
}

/* ── Focus: one question at a time, with a drawer to jump anywhere ───────── */

function Focus(p: ModeProps & { header: ReactNode }) {
  // Only questions on the path the current answers lead through are reachable.
  const path = visitedSections(p.definition.questions, p.answers);
  const items = path.flatMap((s) => s.questions.map((q) => ({ q, section: s })));
  const answerable = items.filter((i) => !LAYOUT_TYPES.has(i.q.type));
  const [flags, setFlags] = useState<Set<string>>(new Set());
  const [drawer, setDrawer] = useState(false);
  // -1 is the intro card (title and description).
  const found = items.findIndex((i) => i.q.id === p.position);
  // Exams already showed their instructions: they open (and resume) at the first question.
  const at = p.position === null ? (p.skipIntro ? 0 : -1) : found >= 0 ? found : -1;
  const current = at >= 0 ? items[at] : null;
  const move = (to: number) => p.setPosition(to < 0 ? null : (items[Math.min(to, items.length - 1)]?.q.id ?? null));
  const next = () => {
    if (current && !LAYOUT_TYPES.has(current.q.type)) {
      const errs = p.check([current.q]);
      // Navigation is never blocked by required answers; only invalid values stop it.
      const blocking = Object.entries(errs).filter(([, m]) => !/required/.test(m));
      if (blocking.length) return p.setErrors(Object.fromEntries(blocking));
    }
    if (at >= items.length - 1) return;
    move(at + 1);
  };
  const prev = () => {
    if (at >= 0) move(at - 1);
  };
  // The key handler always calls the latest next/prev.
  const keys = useRef({ next, prev });
  useEffect(() => {
    keys.current = { next, prev };
  });
  const nextUnanswered = () => {
    const i = items.findIndex((x, idx) => idx > at && !LAYOUT_TYPES.has(x.q.type) && !isAnswered(p.answers[x.q.id]));
    const j = i >= 0 ? i : items.findIndex((x) => !LAYOUT_TYPES.has(x.q.type) && !isAnswered(p.answers[x.q.id]));
    if (j >= 0) move(j);
  };
  // Keyboard: ↓/PageDown next, ↑/PageUp previous (outside text fields), Enter to continue.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && !["radio", "checkbox"].includes((t as HTMLInputElement).type)) || t.tagName === "SELECT";
      if (e.key === "PageDown" || (!typing && e.key === "ArrowDown" && e.altKey)) {
        e.preventDefault();
        keys.current.next();
      } else if (e.key === "PageUp" || (!typing && e.key === "ArrowUp" && e.altKey)) {
        e.preventDefault();
        keys.current.prev();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Vertical swipes move between questions on touch screens.
  const touch = useRef<{ y: number; x: number } | null>(null);
  const answeredCount = answerable.filter((i) => isAnswered(p.answers[i.q.id])).length;
  const onLast = at === items.length - 1 || items.length === 0;
  return (
    <div
      className="grid gap-3"
      onTouchStart={(e) => (touch.current = { y: e.touches[0].clientY, x: e.touches[0].clientX })}
      onTouchEnd={(e) => {
        const start = touch.current;
        touch.current = null;
        if (!start) return;
        const dy = e.changedTouches[0].clientY - start.y;
        const dx = e.changedTouches[0].clientX - start.x;
        if (Math.abs(dy) > 70 && Math.abs(dy) > Math.abs(dx) * 1.5) (dy < 0 ? next : prev)();
      }}
    >
      <div className="sticky top-0 z-10 -mx-4 flex items-center gap-2 bg-canvas/90 px-4 py-2 backdrop-blur">
        <Button size="sm" variant="ghost" icon={<List className="size-4" />} onClick={() => setDrawer(true)} aria-haspopup="dialog">Questions</Button>
        {p.definition.settings.showProgress && (
          <div className="ms-auto flex items-center gap-2 text-[12.5px] text-fg-3" aria-live="polite">
            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${answerable.length ? (answeredCount / answerable.length) * 100 : 0}%` }} /></div>
            {answeredCount} of {answerable.length} answered
          </div>
        )}
      </div>
      <div key={current?.q.id ?? "intro"} className="motion-safe:animate-in">
        {!current ? (
          <div className="grid gap-4">
            {p.header}
            <div><Button variant="primary" onClick={() => move(0)}>Start</Button></div>
          </div>
        ) : (
          <div className="grid gap-2">
            {current.section.title && <p className="text-[12px] font-semibold uppercase tracking-wider text-fg-3">{current.section.title}</p>}
            <QuestionCard q={current.q} p={p} autoFocus flagged={flags.has(current.q.id)} />
          </div>
        )}
      </div>
      {current && (
        <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-2 border-t border-line bg-canvas/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:px-0 sm:py-1">
          <Button onClick={prev} icon={<ArrowUp className="size-4" />} aria-label="Previous question">Back</Button>
          {onLast ? (
            <Button variant="primary" pending={p.sending} onClick={p.send}>{p.definition.settings.submitLabel || "Submit"}</Button>
          ) : (
            <Button variant="primary" onClick={next} icon={<ArrowDown className="size-4" />}>{isAnswered(p.answers[current.q.id]) || LAYOUT_TYPES.has(current.q.type) ? "Next" : "Skip"}</Button>
          )}
          {!LAYOUT_TYPES.has(current.q.type) && (
            <Button variant="ghost" icon={<Flag className="size-4" />} aria-pressed={flags.has(current.q.id)} onClick={() => setFlags((f) => {
              const n = new Set(f);
              if (n.has(current.q.id)) n.delete(current.q.id);
              else n.add(current.q.id);
              return n;
            })}>{flags.has(current.q.id) ? "Unflag" : "Flag"}</Button>
          )}
          {answeredCount < answerable.length && <Button variant="ghost" onClick={nextUnanswered} className="ms-auto">Next unanswered</Button>}
        </div>
      )}
      {drawer && (
        <div role="dialog" aria-modal="true" aria-label="All questions" className="fixed inset-0 z-50 flex" onKeyDown={(e) => e.key === "Escape" && setDrawer(false)}>
          <button type="button" aria-label="Close" className="flex-1 bg-black/30" onClick={() => setDrawer(false)} />
          <nav className="flex h-full w-[min(360px,88vw)] flex-col bg-surface shadow-xl">
            <div className="flex items-center gap-2 border-b border-line px-4 py-3">
              <h2 className="flex-1 text-[15px] font-semibold">Questions</h2>
              <button type="button" aria-label="Close questions" autoFocus onClick={() => setDrawer(false)} className="grid size-8 place-items-center rounded-md hover:bg-hover"><X className="size-4" /></button>
            </div>
            <ol className="flex-1 overflow-y-auto p-2">
              {items.map((it, i) => {
                if (it.q.type === "info") return null;
                const done = isAnswered(p.answers[it.q.id]);
                const status = p.errors[it.q.id] ? "Needs attention" : flags.has(it.q.id) ? "Flagged" : done ? "Answered" : "Unanswered";
                return (
                  <li key={it.q.id}>
                    <button type="button" onClick={() => { move(i); setDrawer(false); }} aria-current={i === at ? "step" : undefined} className={cn("flex w-full items-center gap-3 rounded-md px-3 py-2 text-start text-[14px] hover:bg-hover", i === at && "bg-accent-soft")}>
                      <span className={cn("grid size-5 shrink-0 place-items-center rounded-full text-[11px]", p.errors[it.q.id] ? "bg-danger text-white" : done ? "bg-success text-white" : "shadow-[inset_0_0_0_1.5px_var(--line-strong)]")} aria-hidden>
                        {done && !p.errors[it.q.id] ? <Check className="size-3" /> : null}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{it.q.title || "Untitled question"}{it.q.required && <span className="text-danger"> *</span>}</span>
                      {flags.has(it.q.id) && <Flag className="size-3.5 text-warning" aria-hidden />}
                      <span className="sr-only">{status}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
            <div className="border-t border-line p-3"><Button variant="primary" className="w-full" pending={p.sending} onClick={() => { setDrawer(false); p.send(); }}>{p.definition.settings.submitLabel || "Submit"}</Button></div>
          </nav>
        </div>
      )}
      {at > 0 && <button type="button" className="sr-only" onClick={() => move(-1)}><ChevronLeft /> Back to the start</button>}
    </div>
  );
}

