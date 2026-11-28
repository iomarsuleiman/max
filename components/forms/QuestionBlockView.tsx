"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ClipboardList } from "@/components/icons";
import { ButterflyLoader } from "@/components/brand/Logo";
import { Button, Notice, Segmented, Switch } from "@/components/ui";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { useOp } from "@/lib/client/data";
import { makeUploader, newSubmissionKey, usePublicForm, type Finished } from "@/lib/client/forms";
import { DEFAULT_QUIZ, blankQuestion, validateAnswers, type FormAnswer, type FormQuestion, type FormSettings } from "@/lib/domain/forms";
import { QuestionEditor } from "./QuestionEditor";
import { QuestionField } from "./QuestionField";
import { UploadContext } from "./uploadContext";
import { FormResults } from "./FormResults";
import { ResultView } from "./ExamRunner";

interface InlineFormState {
  form: {
    pageId: string;
    title: string;
    description: string;
    questions: FormQuestion[];
    settings: FormSettings;
    status: "draft" | "published" | "closed";
    revision: number;
    version: number;
    publicToken: string | null;
    responseCount: number;
    databaseId: string | null;
  };
  unpublishedChanges: boolean;
}

type BlockTab = "answer" | "edit" | "responses";

/**
 * Standalone /Question block inside any normal Max page.
 * Backed by the real Forms engine so responses are recorded, scored (optional), and charted
 * directly inside the block without needing a separate Form page.
 */
export function QuestionBlockView({
  formPageId,
  editable,
  onBind,
  createBackingForm,
}: {
  formPageId: string;
  editable: boolean;
  onBind: (formPageId: string) => void;
  createBackingForm: () => Promise<string | null>;
}) {
  const [initializing, setInitializing] = useState(false);

  const init = useCallback(async () => {
    setInitializing(true);
    try {
      const id = await createBackingForm();
      if (id) onBind(id);
    } finally {
      setInitializing(false);
    }
  }, [createBackingForm, onBind]);

  if (!formPageId) {
    return (
      <div className="my-2 flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3.5">
        <div className="flex items-center gap-2.5 text-[14px] text-fg-2">
          <ClipboardList className="size-4 text-fg-3" aria-hidden />
          <span>Standalone question block</span>
        </div>
        {editable && (
          <Button size="sm" variant="primary" pending={initializing} onClick={() => void init()}>
            Set up question
          </Button>
        )}
      </div>
    );
  }

  return <BoundQuestionBlock formPageId={formPageId} editable={editable} />;
}

function BoundQuestionBlock({ formPageId, editable }: { formPageId: string; editable: boolean }) {
  const ws = useWorkspace();
  const q = useOp<InlineFormState>("forms.get", { pageId: formPageId });
  const [tab, setTab] = useState<BlockTab>(editable ? "edit" : "answer");
  const [draft, setDraft] = useState<{ question: FormQuestion; settings: FormSettings } | null>(null);
  const [saving, setSaving] = useState<"idle" | "saving" | "error">("idle");
  const revision = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queued = useRef<{ question: FormQuestion; settings: FormSettings } | null>(null);
  const inflight = useRef(false);

  useEffect(() => {
    if (!q.data) return;
    if (queued.current || inflight.current) return;
    if (revision.current !== null && q.data.form.revision <= revision.current) return;
    revision.current = q.data.form.revision;
    const first = q.data.form.questions[0] ?? blankQuestion("single_choice", "");
    setDraft({ question: first, settings: q.data.form.settings });
  }, [q.data]);

  // Auto-save and auto-publish so the standalone question is always live and answerable.
  const flush = async () => {
    if (inflight.current || !queued.current) return;
    const next = queued.current;
    queued.current = null;
    inflight.current = true;
    setSaving("saving");
    try {
      const r = await ws.call<{ revision: number }>("forms.update", {
        pageId: formPageId,
        baseRevision: revision.current ?? undefined,
        description: "",
        questions: [next.question],
        settings: next.settings,
      });
      revision.current = r.revision;
      await ws.call("forms.publish", { pageId: formPageId }).catch(() => undefined);
      setSaving("idle");
    } catch {
      setSaving("error");
    } finally {
      inflight.current = false;
      if (queued.current) void flush();
    }
  };

  const scheduleSave = (next: { question: FormQuestion; settings: FormSettings }) => {
    setDraft(next);
    queued.current = next;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 550);
  };

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  if (q.error) {
    return (
      <div className="my-2">
        <Notice tone="danger" title="Couldn't load this question">{q.error.message}</Notice>
      </div>
    );
  }
  if (!q.data || !draft) {
    return (
      <div className="my-2 flex items-center gap-2.5 rounded-xl border border-line bg-surface px-4 py-5 text-[13.5px] text-fg-3">
        <ButterflyLoader className="size-4" decorative />
        <span>Loading question…</span>
      </div>
    );
  }

  const form = q.data.form;
  const quizEnabled = !!draft.settings.quiz?.enabled;

  return (
    <section className="my-2 overflow-hidden rounded-xl border border-line bg-surface" aria-label={draft.question.title || "Question block"}>
      <header className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2/40 px-4 py-2">
        <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider text-fg-3">
          <ClipboardList className="size-3.5" aria-hidden />
          {quizEnabled ? `Question · ${draft.question.points ?? 1} pt` : "Question"}
        </span>
        {saving === "saving" && (
          <span className="inline-flex items-center gap-1 text-[11.5px] text-fg-3">
            <ButterflyLoader className="size-3" decorative /> Saving…
          </span>
        )}
        <div className="ms-auto flex items-center gap-2">
          {editable && tab === "edit" && (
            <label className="flex items-center gap-1.5 text-[12px] text-fg-2">
              <Switch
                label="Grade this question"
                checked={quizEnabled}
                onCheckedChange={(on) =>
                  scheduleSave({
                    question: draft.question,
                    settings: {
                      ...draft.settings,
                      quiz: on ? { ...DEFAULT_QUIZ, ...(draft.settings.quiz ?? {}), enabled: true } : draft.settings.quiz ? { ...draft.settings.quiz, enabled: false } : null,
                    },
                  })
                }
              />
              <span>Grade</span>
            </label>
          )}
          <Segmented
            label="Question block view"
            size="sm"
            value={editable ? tab : tab === "edit" ? "answer" : tab}
            onChange={setTab}
            options={[
              { value: "answer", label: "Answer" },
              ...(editable ? [{ value: "edit" as const, label: "Edit" }] : []),
              { value: "responses", label: `Responses${form.responseCount ? ` · ${form.responseCount}` : ""}` },
            ]}
          />
        </div>
      </header>

      <div className="p-4">
        {tab === "edit" && editable && (
          <QuestionEditor
            q={draft.question}
            all={[draft.question]}
            index={0}
            count={1}
            active
            readOnly={false}
            onActivate={() => undefined}
            onChange={(nextQ) => scheduleSave({ question: nextQ, settings: draft.settings })}
            onDuplicate={() => undefined}
            onDelete={() => undefined}
            onMove={() => undefined}
            quiz={quizEnabled}
          />
        )}
        {(tab === "answer" || (!editable && tab === "edit")) && (
          <InlineAnswerer
            token={form.publicToken}
            question={draft.question}
            quiz={quizEnabled}
            submitLabel={draft.settings.submitLabel || "Submit"}
            confirmation={draft.settings.confirmation}
            onNeedPublish={async () => {
              await ws.call("forms.publish", { pageId: formPageId });
            }}
          />
        )}
        {tab === "responses" && (
          <FormResults pageId={formPageId} databaseId={form.databaseId} readOnly={!editable} quiz={quizEnabled} />
        )}
      </div>
    </section>
  );
}

function InlineAnswerer({
  token,
  question,
  quiz,
  submitLabel,
  confirmation,
  onNeedPublish,
}: {
  token: string | null;
  question: FormQuestion;
  quiz: boolean;
  submitLabel: string;
  confirmation: string;
  onNeedPublish: () => Promise<void>;
}) {
  const [answer, setAnswer] = useState<FormAnswer | undefined>(undefined);
  const [other, setOther] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState<Finished | null>(null);
  const [submissionKey, setSubmissionKey] = useState(() => newSubmissionKey());
  const pub = usePublicForm(token ?? "");
  const uploader = useMemo(
    () => (token && pub.data ? makeUploader(pub.mutate, token, pub.data.form.version, submissionKey) : null),
    [pub.data, pub.mutate, submissionKey, token],
  );

  // If the backing form was never published yet, publish it once automatically.
  useEffect(() => {
    if (!token) void onNeedPublish().catch(() => undefined);
  }, [onNeedPublish, token]);

  const liveQuestion = pub.data?.form.questions[0] ?? question;

  const submit = async () => {
    setError(null);
    const answers = answer === undefined || answer === null || answer === "" ? {} : { [liveQuestion.id]: answer };
    const otherMap = other ? { [liveQuestion.id]: other } : {};
    try {
      validateAnswers([liveQuestion], answers, otherMap);
    } catch (err) {
      const first = ((err as { details?: { errors?: { message: string }[] } }).details?.errors ?? [])[0];
      setError(first?.message ?? "Please check your answer.");
      return;
    }
    if (!token || !pub.data) {
      setError("Question is getting ready. Try again in a moment.");
      return;
    }
    setSubmitting(true);
    try {
      const out = await pub.submit({
        token,
        version: pub.data.form.version,
        submissionKey,
        answers,
        other: otherMap,
        startedAt: Date.now(),
      });
      setSent(out);
    } catch (err) {
      notifyError(err, "Couldn't record your response.");
    } finally {
      setSubmitting(false);
    }
  };

  const reset = () => {
    setAnswer(undefined);
    setOther("");
    setError(null);
    setSent(null);
    setSubmissionKey(newSubmissionKey());
  };

  if (sent) {
    return (
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/40 px-4 py-3">
          <span className="inline-flex items-center gap-2 text-[14px] font-medium">
            <CheckCircle2 className="size-4 text-success" aria-hidden />
            {confirmation || "Response recorded."}
          </span>
          <Button size="xs" variant="ghost" onClick={reset}>Answer again</Button>
        </div>
        {sent.result && <ResultView result={sent.result} />}
      </div>
    );
  }

  return (
    <div className="grid gap-3">
      <div>
        <h3 id={`q-${liveQuestion.id}-title`} className="text-[16px] font-semibold leading-snug">
          <label htmlFor={`q-${liveQuestion.id}`}>{liveQuestion.title || "Untitled question"}</label>
          {liveQuestion.required && <span className="ms-1 text-danger" aria-label="required">*</span>}
          {quiz && <span className="ms-2 text-[12px] font-normal text-fg-3">({liveQuestion.points ?? 1} pt)</span>}
        </h3>
        {liveQuestion.description && <p className="mt-1 whitespace-pre-line text-[13.5px] text-fg-2">{liveQuestion.description}</p>}
      </div>
      <UploadContext.Provider value={uploader}>
        <QuestionField
          q={liveQuestion}
          value={answer}
          other={other}
          onChange={(v) => { setAnswer(v); setError(null); }}
          onOther={setOther}
          seed={submissionKey}
          invalid={!!error}
        />
      </UploadContext.Provider>
      {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
      <div className="flex items-center gap-2 pt-1">
        <Button size="sm" variant="primary" pending={submitting} onClick={() => void submit()}>
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}
