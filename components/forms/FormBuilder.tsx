"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { toast } from "sonner";
import { Check, Eye, FileInput, Globe, Link2, RefreshCw } from "@/components/icons";
import { ButterflyLoader } from "@/components/brand/Logo";
import { Button, DateTimePicker, Dialog, IconButton, Notice, Segmented, SettingRow, Skeleton, Switch, Textarea, cn, confirmAction } from "@/components/ui";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { useOp } from "@/lib/client/data";
import { APP_URL } from "@/lib/config";
import { isOrgId } from "@/lib/client/organizations";
import { DEFAULT_EXAM, DEFAULT_QUIZ, formId, type ExamSettings, type FormQuestion, type FormSettings, type QuizSettings } from "@/lib/domain/forms";
import { AddBar, QuestionEditor } from "./QuestionEditor";
import { FormResults } from "./FormResults";
import { ExamMonitor } from "./ExamMonitor";
import { FormRespond } from "./FormRespond";
import { ExamRunner } from "./ExamRunner";
import type { PublicForm } from "@/lib/client/forms";

interface FormState {
  form: {
    pageId: string;
    title: string;
    icon: string | null;
    description: string;
    questions: FormQuestion[];
    settings: FormSettings;
    status: "draft" | "published" | "closed";
    revision: number;
    version: number;
    publicToken: string | null;
    slug: string | null;
    customLink: string | null;
    linkHandle: string | null;
    responseCount: number;
    databaseId: string | null;
  };
  unpublishedChanges: boolean;
  accepting: { open: boolean; reason: string | null };
  problems: { questionId: string | null; message: string }[];
  mappingProblems: { questionId: string; message: string }[];
}

type Draft = { description: string; questions: FormQuestion[]; settings: FormSettings };
type Tab = "questions" | "responses" | "attempts" | "settings";

const SAVE_DELAY = 600;

/** The form builder shown on a form page (in place of the document editor). */
export function FormBuilder({ pageId, title, readOnly, ownerId = null }: { pageId: string; title: string; readOnly: boolean; ownerId?: string | null }) {
  const ws = useWorkspace();
  const q = useOp<FormState>("forms.get", { pageId });
  const [tab, setTab] = useState<Tab>("questions");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [saving, setSaving] = useState<"idle" | "pending" | "saving" | "error">("idle");
  const [preview, setPreview] = useState(false);
  const [importing, setImporting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const revision = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queued = useRef<Draft | null>(null);
  const inflight = useRef(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Adopt the server's copy when we have nothing unsaved (first load, another tab, MCP edits).
  useEffect(() => {
    if (!q.data) return;
    if (queued.current || inflight.current) return;
    if (revision.current !== null && q.data.form.revision <= revision.current) return;
    revision.current = q.data.form.revision;
    setDraft({ description: q.data.form.description, questions: q.data.form.questions, settings: q.data.form.settings });
  }, [q.data]);

  const flush = useCallback(async () => {
    if (inflight.current || !queued.current) return;
    const next = queued.current;
    queued.current = null;
    inflight.current = true;
    let failed = false;
    setSaving("saving");
    try {
      const r = await ws.call<{ revision: number }>("forms.update", { pageId, baseRevision: revision.current ?? undefined, ...next });
      revision.current = r.revision;
      setSaving(queued.current ? "pending" : "idle");
    } catch (err) {
      const e = err as { code?: string };
      if (e.code === "CONFLICT") {
        toast.error("This form was changed somewhere else. Showing the latest version.");
        revision.current = null;
        queued.current = null;
        setSaving("idle");
      } else {
        // Keep the edit queued and try again shortly; nothing is lost while the page is open.
        queued.current ??= next;
        failed = true;
        setSaving("error");
        timer.current = setTimeout(() => void flush(), 3000);
      }
    } finally {
      inflight.current = false;
      if (queued.current && !failed) void flush();
    }
  }, [pageId, ws]);

  const change = useCallback(
    (patch: Partial<Draft>) => {
      setDraft((d) => {
        if (!d) return d;
        const next = { ...d, ...patch };
        queued.current = next;
        return next;
      });
      setSaving("pending");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), SAVE_DELAY);
    },
    [flush],
  );

  // Save right away when leaving the page (only on unmount: the workspace object changes often).
  const callRef = useRef(ws.call);
  useEffect(() => {
    callRef.current = ws.call;
  });
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (queued.current) void callRef.current("forms.update", { pageId, baseRevision: revision.current ?? undefined, ...queued.current }).catch(() => undefined);
  }, [pageId]);

  if (q.error) return <Notice tone="danger" title="Couldn't open this form">{q.error.message}</Notice>;
  if (!q.data || !draft) return <div className="grid gap-3"><Skeleton className="h-12" /><Skeleton className="h-40" /><Skeleton className="h-40" /></div>;
  const state = q.data;
  const f = state.form;
  const origin = typeof window !== "undefined" ? window.location.origin : APP_URL;
  const tokenLink = f.publicToken ? `${origin}/f/${f.publicToken}` : null;
  // The readable address, when set, is the one people share.
  const link = f.publicToken && f.customLink ? `${origin}${f.customLink}` : tokenLink;
  const problemFor = new Map<string, string>([...state.mappingProblems.map((p) => [p.questionId, p.message] as const), ...state.problems.filter((p) => p.questionId).map((p) => [p.questionId!, p.message] as const)]);

  const setQuestions = (questions: FormQuestion[]) => change({ questions });
  const update = (i: number, next: FormQuestion) => setQuestions(draft.questions.map((x, j) => (j === i ? next : x)));
  const add = (nq: FormQuestion) => {
    const at = active ? draft.questions.findIndex((x) => x.id === active) + 1 : draft.questions.length;
    const list = [...draft.questions];
    list.splice(at > 0 ? at : list.length, 0, nq);
    setQuestions(list);
    setActive(nq.id);
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`[data-question="${nq.id}"] input`)?.focus());
  };

  const publish = async () => {
    setPublishing(true);
    try {
      if (timer.current) clearTimeout(timer.current);
      await flush();
      const r = await ws.call<{ link: string; version: number }>("forms.publish", { pageId });
      const url = `${window.location.origin}${r.link}`;
      await navigator.clipboard?.writeText(url).catch(() => undefined);
      toast.success(f.status === "draft" ? "Published. The link is copied." : "Changes published.");
    } catch (err) {
      notifyError(err, "Couldn't publish the form.");
    } finally {
      setPublishing(false);
    }
  };
  const close = async () => {
    try {
      await ws.call("forms.close", { pageId });
      toast("The form stopped accepting responses.");
    } catch (err) {
      notifyError(err);
    }
  };
  const copy = async () => {
    if (!link) return;
    await navigator.clipboard?.writeText(link).catch(() => undefined);
    toast.success("Link copied.");
  };

  const status = f.status === "draft" ? { label: "Draft, not published", dot: "bg-fg-3" } : f.status === "closed" ? { label: "Closed", dot: "bg-warning" } : state.accepting.open ? { label: "Accepting responses", dot: "bg-success" } : { label: state.accepting.reason ?? "Not accepting responses", dot: "bg-warning" };
  const points = draft.questions.reduce((a, q) => a + (q.type === "section" || q.type === "info" ? 0 : q.type === "long_text" || q.manual || q.answerKey ? (q.points ?? 1) : 0), 0);
  const saveText = saving === "saving" ? "Saving…" : saving === "pending" ? "Edited" : saving === "error" ? "Not saved, retrying…" : "Saved";

  const onDragEnd = (event: DragEndEvent) => {
    const { active: dragged, over } = event;
    if (!over || dragged.id === over.id) return;
    const oldIndex = draft.questions.findIndex((item) => item.id === dragged.id);
    const newIndex = draft.questions.findIndex((item) => item.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    setQuestions(arrayMove(draft.questions, oldIndex, newIndex));
  };

  return (
    <div className="mt-2 grid gap-4 pb-12">
      <div className="sticky top-0 z-10 -mx-3 grid gap-2 border-b border-line/70 bg-canvas/92 px-3 py-2.5 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="Form sections" size="sm" value={tab} onChange={setTab} options={draft.settings.exam?.enabled
            ? [{ value: "questions", label: "Questions" }, { value: "attempts", label: "Monitor" }, { value: "responses", label: `Results${f.responseCount ? ` · ${f.responseCount.toLocaleString("en")}` : ""}` }, { value: "settings", label: "Settings" }]
            : [{ value: "questions", label: "Questions" }, { value: "responses", label: `Responses${f.responseCount ? ` · ${f.responseCount.toLocaleString("en")}` : ""}` }, { value: "settings", label: "Settings" }]} />
          <div className="ms-auto flex items-center gap-1.5">
            <IconButton label={draft.settings.exam?.enabled ? "Preview the exam" : "Preview"} size="sm" tooltip onClick={() => setPreview(true)}><Eye className="size-4" /></IconButton>
            {link && <IconButton label="Copy respondent link" size="sm" tooltip onClick={() => void copy()}><Link2 className="size-4" /></IconButton>}
            {!readOnly && (f.status !== "published" || state.unpublishedChanges) && (
              <Button size="sm" variant="primary" pending={publishing} disabled={state.problems.length > 0} title={state.problems[0]?.message} icon={<Globe className="size-3.5" />} onClick={() => void publish()}>
                {f.status === "draft" ? "Publish" : f.status === "closed" ? "Reopen" : "Publish changes"}
              </Button>
            )}
            {!readOnly && f.status === "published" && !state.unpublishedChanges && <Button size="sm" onClick={() => void close()}>Stop accepting</Button>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-fg-3">
          <span className="inline-flex items-center gap-1.5 text-fg-2"><span className={cn("size-2 rounded-full", status.dot)} aria-hidden />{status.label}</span>
          {draft.settings.quiz?.enabled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[11.5px] font-medium text-fg-2">
              {draft.settings.exam?.enabled ? "Exam" : "Quiz"} · {points} {points === 1 ? "pt" : "pts"}
            </span>
          )}
          {state.unpublishedChanges && <span className="text-warning">Unpublished changes</span>}
          <span aria-live="polite" className="ms-auto inline-flex items-center gap-1.5">
            {saving === "saving" && <ButterflyLoader className="size-3.5" decorative />}
            {readOnly ? "Read only" : saveText}
          </span>
        </div>
      </div>

      {tab === "questions" && (
        <>
          {state.problems.some((p) => !p.questionId) && <Notice tone="warning">{state.problems.find((p) => !p.questionId)!.message}</Notice>}
          <section className="rounded-xl border border-line bg-surface px-5 py-4 transition-colors focus-within:border-line-strong">
            <label htmlFor={`form-desc-${pageId}`} className="mb-1 block text-[11.5px] font-semibold uppercase tracking-wider text-fg-3">Description</label>
            <Textarea
              id={`form-desc-${pageId}`}
              dir="auto"
              rows={2}
              className="resize-none border-0 bg-transparent px-0 py-0.5 text-[14.5px] leading-relaxed shadow-none focus:shadow-none"
              placeholder="Add an optional description respondents read at the top of the form"
              value={draft.description}
              readOnly={readOnly}
              onChange={(e) => change({ description: e.target.value })}
            />
          </section>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={draft.questions.map((x) => x.id)} strategy={verticalListSortingStrategy}>
              <div className="grid gap-3">
                {draft.questions.map((x, i) => (
                  <SortableQuestionItem
                    key={x.id}
                    q={x}
                    all={draft.questions}
                    index={i}
                    count={draft.questions.length}
                    active={active === x.id && !readOnly}
                    readOnly={readOnly}
                    onActivate={() => setActive(x.id)}
                    onChange={(next) => update(i, next)}
                    onDuplicate={() => {
                      const copy = { ...structuredClone(x), id: formId(), propertyId: undefined, options: x.options?.map((o) => ({ ...o, id: formId() })) };
                      const list = [...draft.questions];
                      list.splice(i + 1, 0, copy);
                      setQuestions(list);
                      setActive(copy.id);
                    }}
                    onDelete={() => setQuestions(draft.questions.filter((y) => y.id !== x.id))}
                    onMove={(d) => {
                      const list = [...draft.questions];
                      const [m] = list.splice(i, 1);
                      list.splice(i + d, 0, m);
                      setQuestions(list);
                    }}
                    problem={problemFor.get(x.id)}
                    quiz={!!draft.settings.quiz?.enabled}
                    exam={!!draft.settings.exam?.enabled}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-line px-3 py-2">
            <AddBar onAdd={add} readOnly={readOnly} />
            {!readOnly && <Button size="sm" variant="ghost" icon={<FileInput className="size-3.5" />} onClick={() => setImporting(true)}>Import questions</Button>}
          </div>
        </>
      )}
      {tab === "responses" && <FormResults pageId={pageId} databaseId={f.databaseId} readOnly={readOnly} quiz={!!f.settings.quiz?.enabled} />}
      {tab === "attempts" && <ExamMonitor pageId={pageId} readOnly={readOnly} />}
      {tab === "settings" && <FormSettingsPanel settings={draft.settings} onChange={(s) => change({ settings: { ...draft.settings, ...s } })} readOnly={readOnly} link={tokenLink} address={{ slug: f.slug, handle: f.linkHandle, path: f.customLink, origin }} pageId={pageId} pageOwner={ownerId} />}

      {draft.settings.exam?.enabled ? (
        preview && <ExamPreview draft={draft} title={title} icon={f.icon} onClose={() => setPreview(false)} />
      ) : (
        <Dialog open={preview} onOpenChange={setPreview} title="Preview" description="Answer the form as a respondent would. Nothing is sent." size="xl" bodyClassName="bg-canvas">
          {preview && <PreviewBody draft={draft} title={title} icon={f.icon} />}
        </Dialog>
      )}
      {importing && <ImportDialog pageId={pageId} onClose={() => setImporting(false)} onDone={() => { revision.current = null; }} />}
    </div>
  );
}

function SortableQuestionItem(props: Parameters<typeof QuestionEditor>[0]) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: props.q.id, disabled: props.readOnly });
  return (
    <div
      ref={setNodeRef}
      data-question={props.q.id}
      style={{ transform: CSS.Transform.toString(transform), transition, zIndex: isDragging ? 20 : undefined }}
      className={isDragging ? "relative" : undefined}
    >
      <QuestionEditor {...props} dragHandleProps={{ ...attributes, ...listeners }} dragging={isDragging} />
    </div>
  );
}

function PreviewBody({ draft, title, icon }: { draft: Draft; title: string; icon: string | null }) {
  const [mode, setMode] = useState(draft.settings.mode);
  return (
    <div className="grid gap-2 pb-6">
      <div className="flex justify-center"><Segmented label="Preview mode" size="sm" value={mode} onChange={setMode} options={[{ value: "classic", label: "Classic" }, { value: "focus", label: "Focus" }]} /></div>
      <FormRespond key={mode} modeOverride={mode} definition={{ title, icon, description: draft.description, version: 0, questions: draft.questions, settings: draft.settings }} />
    </div>
  );
}

/** The exam exactly as participants get it (intro, timer, navigator, review), full screen. Nothing is sent. */
function ExamPreview({ draft, title, icon, onClose }: { draft: Draft; title: string; icon: string | null; onClose: () => void }) {
  // Taken once when the preview opens; editing continues behind it.
  const [data] = useState<PublicForm>(() => {
    const s = draft.settings;
    const exam = s.exam!;
    return {
      form: {
        title,
        icon,
        description: draft.description,
        version: 0,
        questions: draft.questions,
        settings: s,
        quiz: s.quiz?.enabled ? { showScore: s.quiz.showScore, release: s.quiz.release, shuffleQuestions: s.quiz.shuffleQuestions, maxAttempts: s.quiz.maxAttempts } : null,
        exam: { durationMinutes: exam.durationMinutes, instructions: exam.instructions, consent: exam.consent, requestFullscreen: exam.requestFullscreen, minSubmitSeconds: exam.minSubmitSeconds },
      },
      accepting: true,
      reason: null,
      eligible: true,
      needsSignIn: false,
      alreadyResponded: false,
      attemptsUsed: 0,
      attempt: null,
      now: Date.now(),
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label="Exam preview" className="fixed inset-0 z-50 flex flex-col bg-canvas">
      <div className="flex shrink-0 items-center gap-3 border-b border-line bg-surface-2 px-4 py-2 text-[13px]">
        <Eye className="size-4 text-fg-3" aria-hidden />
        <span className="font-medium">Preview</span>
        <span className="text-fg-3 max-sm:hidden">This is what participants see. The timer runs, but nothing is saved or sent.</span>
        <Button size="sm" className="ms-auto" onClick={onClose}>Exit preview</Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <ExamRunner data={data} token="preview" mutate={async () => { throw new Error("preview"); }} onReload={() => undefined} preview onExitPreview={onClose} />
      </div>
    </div>
  );
}

function FormSettingsPanel({ settings, onChange, readOnly, link, address, pageId, pageOwner }: { settings: FormSettings; onChange: (s: Partial<FormSettings>) => void; readOnly: boolean; link: string | null; address: AddressInfo; pageId: string; pageOwner: string | null }) {
  const ws = useWorkspace();
  const formMode: "form" | "quiz" | "exam" = settings.exam?.enabled ? "exam" : settings.quiz?.enabled ? "quiz" : "form";
  const setFormMode = (next: "form" | "quiz" | "exam") => {
    if (readOnly) return;
    if (next === "form") {
      onChange({
        quiz: settings.quiz ? { ...settings.quiz, enabled: false } : null,
        exam: settings.exam ? { ...settings.exam, enabled: false } : null,
      });
    } else if (next === "quiz") {
      onChange({
        quiz: { ...DEFAULT_QUIZ, ...settings.quiz, enabled: true },
        exam: settings.exam ? { ...settings.exam, enabled: false } : null,
      });
    } else {
      onChange({
        quiz: { ...DEFAULT_QUIZ, ...settings.quiz, enabled: true },
        exam: { ...DEFAULT_EXAM, ...settings.exam, enabled: true },
        access: "signed_in",
      });
    }
  };
  const rotate = async () => {
    const ok = await confirmAction({ title: "Reset the form link?", body: address.path ? "The current link and the address stop working right away. Anyone who should still respond needs the new link." : "The current link stops working right away. Anyone who should still respond needs the new one.", confirmLabel: "Reset link", tone: "danger" });
    if (!ok) return;
    try {
      await ws.call("forms.rotateLink", { pageId });
      toast.success("New link ready.");
    } catch (err) {
      notifyError(err);
    }
  };
  return (
    <div className="grid gap-2">
      <h3 className="px-1 pt-2 text-[12px] font-semibold uppercase tracking-wider text-fg-3">Mode</h3>
      <section className="settings-card">
        <SettingRow
          title="Form mode"
          description={
            formMode === "exam"
              ? "A timed, full-screen exam with a question navigator, autosave and a live monitor. Participants sign in to Max."
              : formMode === "quiz"
                ? "Questions get points and answer keys. Objective answers are scored automatically on the server; paragraphs are graded by a person."
                : "Standard form or survey. Every submission becomes a row in the response database."
          }
        >
          <Segmented
            label="Form mode"
            size="sm"
            value={formMode}
            onChange={setFormMode}
            options={[
              { value: "form", label: "Form" },
              { value: "quiz", label: "Quiz" },
              { value: "exam", label: "Exam" },
            ]}
          />
        </SettingRow>
      </section>
      {formMode !== "exam" && (
        <>
          <h3 className="px-1 pt-3 text-[12px] font-semibold uppercase tracking-wider text-fg-3">Layout</h3>
          <section className="settings-card">
            <SettingRow title="Layout" description="Classic shows each section as a page. Focus shows one question at a time with a list to jump anywhere.">
              <Segmented label="Layout" size="sm" value={settings.mode} onChange={(v) => !readOnly && onChange({ mode: v })} options={[{ value: "classic", label: "Classic" }, { value: "focus", label: "Focus" }]} />
            </SettingRow>
            <SettingRow title="Show progress" description="A progress bar while answering.">
              <Switch label="Show progress" checked={settings.showProgress} disabled={readOnly} onCheckedChange={(v) => onChange({ showProgress: v })} />
            </SettingRow>
          </section>
        </>
      )}
      <h3 className="px-1 pt-3 text-[12px] font-semibold uppercase tracking-wider text-fg-3">{formMode === "exam" ? "Exam window" : "Responses"}</h3>
      <section className="settings-card">
        {formMode !== "exam" && (
          <>
            <SettingRow title="Who can respond" description={settings.access === "anyone" ? "Anyone with the link, without an account. Responses are anonymous." : "People signed in to Max. Their name is recorded with the response."}>
              <Segmented label="Who can respond" size="sm" value={settings.access} onChange={(v) => !readOnly && onChange({ access: v, ...(v === "anyone" ? { onePerPerson: false } : {}) })} options={[{ value: "anyone", label: "Anyone with the link" }, { value: "signed_in", label: "Signed-in people" }]} />
            </SettingRow>
            {settings.access === "signed_in" && (
              <SettingRow title="One response per person">
                <Switch label="One response per person" checked={settings.onePerPerson} disabled={readOnly} onCheckedChange={(v) => onChange({ onePerPerson: v })} />
              </SettingRow>
            )}
            <SettingRow title="Allow another response" description="After submitting, show a link to respond again.">
              <Switch label="Allow another response" checked={settings.allowAnother} disabled={readOnly} onCheckedChange={(v) => onChange({ allowAnother: v })} />
            </SettingRow>
            <SettingRow title="Response limit" description="Close the form automatically after this many responses." htmlFor="form-limit">
              <input id="form-limit" type="number" min={1} placeholder="No limit" readOnly={readOnly} className="h-8 w-28 rounded-md border border-line-strong bg-surface-2/60 px-2.5 text-[13.5px] outline-none focus:border-accent" value={settings.responseLimit ?? ""} onChange={(e) => onChange({ responseLimit: e.target.value ? Math.max(1, Math.floor(Number(e.target.value))) : null })} />
            </SettingRow>
          </>
        )}
        <SettingRow title="Opens" description={formMode === "exam" ? "When participants can start. Leave empty to open as soon as it's published." : "Leave empty to open as soon as it's published."} htmlFor="form-opens">
          <DateTimePicker id="form-opens" disabled={readOnly} value={settings.opensAt} onChange={(ms) => onChange({ opensAt: ms })} placeholder="Immediately" />
        </SettingRow>
        <SettingRow title="Closes" description={formMode === "exam" ? "No attempt runs past this time, whatever time is left." : undefined} htmlFor="form-closes">
          <DateTimePicker id="form-closes" disabled={readOnly} value={settings.closesAt} onChange={(ms) => onChange({ closesAt: ms })} placeholder="No close date" />
        </SettingRow>
      </section>
      {(formMode === "quiz" || formMode === "exam") && (
        <QuizSettingsCard settings={settings} onChange={onChange} readOnly={readOnly} inOrg={isOrgId(pageOwner)} />
      )}
      <h3 className="px-1 pt-3 text-[12px] font-semibold uppercase tracking-wider text-fg-3">After submitting</h3>
      <section className="settings-card py-3">
        <label className="grid gap-1 py-2 text-[13.5px]">
          <span className="font-medium">Confirmation message</span>
          <Textarea rows={2} readOnly={readOnly} value={settings.confirmation} onChange={(e) => onChange({ confirmation: e.target.value })} />
        </label>
        <label className="grid gap-1 py-2 text-[13.5px]">
          <span className="font-medium">Submit button</span>
          <input readOnly={readOnly} maxLength={60} className="h-8 w-48 rounded-md bg-surface-2 px-2" value={settings.submitLabel} onChange={(e) => onChange({ submitLabel: e.target.value || "Submit" })} />
        </label>
      </section>
      <h3 className="px-1 pt-3 text-[12px] font-semibold uppercase tracking-wider text-fg-3">Link</h3>
      <section className="settings-card">
        <AddressRow pageId={pageId} address={address} readOnly={readOnly} published={!!link} />
        {link && (
          <SettingRow title="Private link" description={<span className="break-all">{link}</span>}>
            {!readOnly && <Button size="sm" icon={<RefreshCw className="size-3.5" />} onClick={() => void rotate()}>Reset link</Button>}
          </SettingRow>
        )}
      </section>
      <p className="flex items-center gap-1.5 px-1 pt-2 text-[12px] text-fg-3"><Link2 className="size-3.5" /> Settings reach respondents when you publish.</p>
    </div>
  );
}

interface AddressInfo {
  slug: string | null;
  handle: string | null;
  path: string | null;
  origin: string;
}

/** The readable address, /<handle>/form/<slug>: typed in place, saved on Enter or blur. */
function AddressRow({ pageId, address, readOnly, published }: { pageId: string; address: AddressInfo; readOnly: boolean; published: boolean }) {
  const ws = useWorkspace();
  const [value, setValue] = useState(address.slug ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(address.slug);
  // Another tab or an assistant changed it: show theirs.
  if (saved !== address.slug) {
    setSaved(address.slug);
    setValue(address.slug ?? "");
  }
  const save = async () => {
    const next = value.trim().toLowerCase();
    if (next === (address.slug ?? "")) return;
    setBusy(true);
    setProblem(null);
    try {
      await ws.call("forms.setLink", { pageId, slug: next || null });
      toast.success(next ? "Address saved." : "Address removed.");
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!address.handle) {
    return <SettingRow title="Address" description="Choose a username in Settings → Account to give forms a readable address like /you/form/feedback.">{null}</SettingRow>;
  }
  const full = address.path ? `${address.origin}${address.path}` : null;
  return (
    <div className="grid gap-2 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label htmlFor={`form-address-${pageId}`} className="text-[13.5px] font-medium">Address</label>
        {full && published && (
          <button type="button" className="inline-flex items-center gap-1 text-[12.5px] text-fg-2 hover:text-fg" onClick={() => void navigator.clipboard?.writeText(full).then(() => toast.success("Address copied."))}>
            <Link2 className="size-3.5" aria-hidden /> Copy
          </button>
        )}
      </div>
      <div className={cn("flex h-9 items-center overflow-hidden rounded-md border bg-surface-2/60 text-[13.5px] focus-within:border-accent", problem ? "border-danger" : "border-line-strong")}>
        <span className="shrink-0 select-none ps-2.5 text-fg-3" dir="ltr">/{address.handle}/form/</span>
        <input
          id={`form-address-${pageId}`}
          dir="ltr"
          className="h-full min-w-0 flex-1 bg-transparent pe-2.5 outline-none"
          placeholder="feedback"
          maxLength={48}
          readOnly={readOnly || busy}
          value={value}
          aria-invalid={!!problem}
          aria-describedby={`form-address-${pageId}-hint`}
          onChange={(e) => { setValue(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-")); setProblem(null); }}
          onKeyDown={(e) => e.key === "Enter" && void save()}
          onBlur={() => void save()}
        />
        {busy && <ButterflyLoader className="me-2.5 size-3.5" decorative />}
      </div>
      <p id={`form-address-${pageId}-hint`} className={cn("text-[12.5px]", problem ? "text-danger" : "text-fg-3")}>
        {problem ?? (published ? "A readable link people can remember. Leave empty to use only the private link." : "Works once the form is published.")}
      </p>
    </div>
  );
}

function ImportDialog({ pageId, onClose, onDone }: { pageId: string; onClose: () => void; onDone: () => void }) {
  const ws = useWorkspace();
  const [text, setText] = useState("type,title,required,options\nsingle_choice,How did you hear about us?,yes,Search|Friend|Social\nemail,Email,,\n");
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const trimmed = text.trim();
      const { added } = await ws.call<{ added: number }>("forms.importQuestions", { pageId, format: trimmed.startsWith("[") || trimmed.startsWith("{") ? "json" : "csv", text });
      toast.success(`Added ${added} question${added === 1 ? "" : "s"}.`);
      onDone();
      onClose();
    } catch (err) {
      notifyError(err, "Couldn't import those questions.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Import questions" description="Paste CSV (type, title, required, options separated by |, description) or a JSON array of questions." footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" pending={busy} icon={<Check className="size-3.5" />} onClick={() => void run()}>Import</Button></>}>
      <Textarea rows={10} className="font-mono text-[12.5px]" value={text} onChange={(e) => setText(e.target.value)} aria-label="Questions to import" />
    </Dialog>
  );
}

function QuizSettingsCard({ settings, onChange, readOnly, inOrg }: { settings: FormSettings; onChange: (s: Partial<FormSettings>) => void; readOnly: boolean; inOrg: boolean }) {
  const quiz = settings.quiz?.enabled ? { ...DEFAULT_QUIZ, ...settings.quiz } : null;
  const exam = settings.exam?.enabled ? { ...DEFAULT_EXAM, ...settings.exam } : null;
  const setQuiz = (patch: Partial<QuizSettings>) => onChange({ quiz: { ...DEFAULT_QUIZ, ...settings.quiz, ...patch } });
  const setExam = (patch: Partial<ExamSettings>) => onChange({ exam: { ...DEFAULT_EXAM, ...settings.exam, ...patch } });
  const field = "h-8 rounded-md border border-line-strong bg-surface-2/60 px-2.5 text-[13.5px] outline-none focus:border-accent";
  const numberInput = (label: string, value: number | null, set: (v: number | null) => void, opts: { min?: number; placeholder?: string } = {}) => (
    <input aria-label={label} type="number" min={opts.min ?? 0} placeholder={opts.placeholder} readOnly={readOnly} className={cn(field, "w-24")} value={value ?? ""} onChange={(e) => set(e.target.value === "" ? null : Math.max(opts.min ?? 0, Math.floor(Number(e.target.value))))} />
  );
  return (
    <>
      {quiz && (
        <>
          <h3 className="px-1 pt-3 text-[12px] font-semibold uppercase tracking-wider text-fg-3">{settings.exam?.enabled ? "Grading" : "Quiz & grading"}</h3>
          <section className="settings-card">
            <SettingRow title="Release results" description={quiz.release === "immediate" ? "Respondents see their result right after submitting (once any hand-graded answers are reviewed)." : quiz.release === "manual" ? "Results stay hidden until you release them from " + (settings.exam?.enabled ? "Results." : "Responses.") : "Results appear at a set time."}>
              <Segmented label="Release results" size="sm" value={quiz.release} onChange={(v) => !readOnly && setQuiz({ release: v })} options={[{ value: "immediate", label: "Immediately" }, { value: "manual", label: "When I release" }, { value: "scheduled", label: "At a time" }]} />
            </SettingRow>
            {quiz.release === "scheduled" && (
              <SettingRow title="Release at" htmlFor="quiz-release">
                <DateTimePicker id="quiz-release" disabled={readOnly} value={quiz.releaseAt} onChange={(ms) => setQuiz({ releaseAt: ms })} placeholder="Pick release date & time" />
              </SettingRow>
            )}
            <SettingRow title={settings.exam?.enabled ? "Participants can see" : "Respondents can see"}>
              <div className="flex flex-wrap gap-3 text-[13px]">
                <label className="flex items-center gap-1.5"><input type="checkbox" disabled={readOnly} checked={quiz.showScore} onChange={(e) => setQuiz({ showScore: e.target.checked })} /> Score</label>
                <label className="flex items-center gap-1.5"><input type="checkbox" disabled={readOnly} checked={quiz.showCorrect} onChange={(e) => setQuiz({ showCorrect: e.target.checked })} /> Correct answers</label>
                <label className="flex items-center gap-1.5"><input type="checkbox" disabled={readOnly} checked={quiz.showExplanations} onChange={(e) => setQuiz({ showExplanations: e.target.checked })} /> Explanations</label>
              </div>
            </SettingRow>
            <SettingRow title="Passing score" description="Percent of the maximum. Leave empty for no pass/fail.">
              <span className="flex items-center gap-1 text-[13px]">{numberInput("Passing score", quiz.passPercent, (v) => setQuiz({ passPercent: v === null ? null : Math.min(100, v) }), { placeholder: "None" })} %</span>
            </SettingRow>
            <SettingRow title="Attempts per person" description={settings.access === "signed_in" ? "Leave empty for unlimited." : "Limits apply to signed-in respondents. Set who can respond to “Signed-in people”."}>
              {numberInput("Attempts per person", quiz.maxAttempts, (v) => setQuiz({ maxAttempts: v === null ? null : Math.max(1, v) }), { min: 1, placeholder: "Any" })}
            </SettingRow>
            <SettingRow title="Score that counts" description="When someone takes it more than once.">
              <Segmented label="Score that counts" size="sm" value={quiz.scoreSelection} onChange={(v) => !readOnly && setQuiz({ scoreSelection: v })} options={[{ value: "best", label: "Best" }, { value: "latest", label: "Latest" }, { value: "first", label: "First" }, { value: "average", label: "Average" }]} />
            </SettingRow>
            <SettingRow title="Shuffle questions" description="Each attempt sees the questions in each section in its own order.">
              <Switch label="Shuffle questions" checked={quiz.shuffleQuestions} disabled={readOnly} onCheckedChange={(v) => setQuiz({ shuffleQuestions: v })} />
            </SettingRow>
          </section>
        </>
      )}
      {exam && (
        <>
          <h3 className="px-1 pt-3 text-[12px] font-semibold uppercase tracking-wider text-fg-3">Exam</h3>
          <section className="settings-card">
              <SettingRow title="Time allowed" description="Minutes per attempt. The deadline is also never later than the form's closing time.">
                <span className="flex items-center gap-1 text-[13px]">{numberInput("Time allowed", exam.durationMinutes, (v) => setExam({ durationMinutes: v === null ? null : Math.max(1, v) }), { min: 1, placeholder: "No limit" })} min</span>
              </SettingRow>
              <SettingRow title="Grace period" description="Answers saved within this many seconds after the deadline still count (slow connections).">
                <span className="flex items-center gap-1 text-[13px]">{numberInput("Grace period", exam.graceSeconds, (v) => setExam({ graceSeconds: Math.min(600, v ?? 0) }))} s</span>
              </SettingRow>
              <SettingRow title="Earliest submit" description="Seconds after starting before submitting is allowed.">
                <span className="flex items-center gap-1 text-[13px]">{numberInput("Earliest submit", exam.minSubmitSeconds, (v) => setExam({ minSubmitSeconds: v }), { placeholder: "Any time" })} s</span>
              </SettingRow>
              <SettingRow title="Wait between attempts" description="When more than one attempt is allowed.">
                <span className="flex items-center gap-1 text-[13px]">{numberInput("Wait between attempts", exam.cooldownMinutes, (v) => setExam({ cooldownMinutes: v }), { placeholder: "None" })} min</span>
              </SettingRow>
              <SettingRow title="Participants" description={exam.participants === "approved" ? "Only the people listed below (by sign-in email or account id)." : exam.participants === "members" ? "Every active member of this organization (not guests)." : "Anyone signed in to Max who has the link."}>
                <Segmented label="Participants" size="sm" value={exam.participants} onChange={(v) => !readOnly && setExam({ participants: v })} options={[{ value: "signed_in", label: "Anyone signed in" }, ...(inOrg ? [{ value: "members" as const, label: "Members" }] : []), { value: "approved", label: "Approved list" }]} />
              </SettingRow>
              {exam.participants === "approved" && (
                <label className="grid gap-1 py-2 text-[13.5px]">
                  <span className="font-medium">Approved participants <span className="font-normal text-fg-3">· {exam.approved.length}</span></span>
                  <Textarea rows={3} readOnly={readOnly} placeholder={"ada@example.com\ngrace@example.com"} value={exam.approved.join("\n")} onChange={(e) => setExam({ approved: e.target.value.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean).slice(0, 5000) })} />
                </label>
              )}
              <label className="grid gap-1 py-2 text-[13.5px]">
                <span className="font-medium">Instructions</span>
                <Textarea rows={3} readOnly={readOnly} value={exam.instructions} placeholder="What's allowed, what to bring, how to get help." onChange={(e) => setExam({ instructions: e.target.value })} />
              </label>
              <label className="grid gap-1 py-2 text-[13.5px]">
                <span className="font-medium">Statement to accept before starting <span className="font-normal text-fg-3">(optional)</span></span>
                <Textarea rows={2} readOnly={readOnly} value={exam.consent ?? ""} placeholder="I'll complete this exam on my own." onChange={(e) => setExam({ consent: e.target.value || null })} />
              </label>
              <SettingRow title="Ask for full screen" description="Requests full screen at the start and notes when someone leaves it. A request, never a lock; leaving is shown to you as information, not as proof of anything.">
                <Switch label="Ask for full screen" checked={exam.requestFullscreen} disabled={readOnly} onCheckedChange={(v) => setExam({ requestFullscreen: v })} />
              </SettingRow>
          </section>
        </>
      )}
    </>
  );
}
