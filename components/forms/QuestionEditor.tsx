"use client";

import { useRef, type ButtonHTMLAttributes } from "react";
import { ArrowDown, ArrowUp, Copy, GripVertical, Layers3, Plus, Trash2, Type, X } from "@/components/icons";
import { Button, IconButton, Select, Switch, cn } from "@/components/ui";
import { AnswerKeyEditor } from "./AnswerKeyEditor";
import { FILE_KINDS, SUBMIT, blankQuestion, formId, sectionsOf, type FormQuestion, type QuestionType } from "@/lib/domain/forms";

export const TYPE_LABELS: Record<QuestionType, string> = {
  short_text: "Short answer",
  long_text: "Paragraph",
  single_choice: "Multiple choice",
  multiple_choice: "Checkboxes",
  dropdown: "Dropdown",
  true_false: "True / false",
  number: "Number",
  scale: "Linear scale",
  rating: "Rating",
  date: "Date",
  time: "Time",
  email: "Email",
  phone: "Phone",
  url: "Link",
  grid: "Multiple-choice grid",
  file: "File upload",
  section: "Section",
  info: "Title and description",
};
export const ANSWER_TYPES = (Object.keys(TYPE_LABELS) as QuestionType[]).filter((t) => t !== "section" && t !== "info");

const CHOICE = new Set<QuestionType>(["single_choice", "multiple_choice", "dropdown"]);
const field = "w-full rounded-none border-0 border-b border-transparent bg-transparent px-0 py-1 outline-none transition-colors hover:border-line focus:border-accent placeholder:text-fg-3";

/** Changing a question's type keeps everything that still makes sense (title, options, mapping). */
export function retype(q: FormQuestion, type: QuestionType): FormQuestion {
  const fresh = blankQuestion(type, q.title);
  const keepOptions = CHOICE.has(type) && q.options?.length;
  return {
    ...fresh,
    id: q.id,
    description: q.description,
    required: q.required,
    ...(keepOptions ? { options: q.options!.map((o) => (type === "multiple_choice" ? { id: o.id, label: o.label } : o)), allowOther: q.allowOther } : {}),
    // A column keeps receiving answers only while it's compatible; the server checks again.
    propertyId: q.propertyId,
  };
}

export function QuestionEditor({ q, all, index, count, active, onActivate, onChange, onDuplicate, onDelete, onMove, problem, readOnly, quiz, exam, dragHandleProps, dragging }: {
  q: FormQuestion;
  all: FormQuestion[];
  index: number;
  count: number;
  active: boolean;
  onActivate: () => void;
  onChange: (q: FormQuestion) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onMove: (delta: -1 | 1) => void;
  problem?: string;
  readOnly: boolean;
  /** The form is a quiz: questions get points and an answer key. */
  quiz?: boolean;
  /** Exam controls are on: sections can ask a random selection of their questions. */
  exam?: boolean;
  /** Optional drag-handle attributes/listeners (wired by @dnd-kit in FormBuilder). */
  dragHandleProps?: ButtonHTMLAttributes<HTMLButtonElement>;
  dragging?: boolean;
}) {
  const cardRef = useRef<HTMLElement>(null);
  const sections = sectionsOf(all);
  const sectionNumber = q.type === "section" ? sections.findIndex((s) => s.id === q.id) + 1 : 0;
  const goToOptions = [{ value: "__next", label: "Continue to next section" }, ...sections.filter((s) => s.id !== "start").map((s, i) => ({ value: s.id, label: `Go to section ${i + 2}${s.title ? `: ${s.title}` : ""}` })), { value: SUBMIT, label: "Submit form" }];
  const branching = (q.type === "single_choice" || q.type === "dropdown") && sections.length > 1;
  const set = (patch: Partial<FormQuestion>) => onChange({ ...q, ...patch });

  const head = q.type === "section" ? (
    <div className="-mx-5 -mt-5 mb-3.5 flex items-center justify-between border-b border-line bg-accent-soft/70 px-5 py-2 text-[11.5px] font-semibold uppercase tracking-wider text-accent-text">
      <span>Section {sectionNumber + (sections[0]?.id === "start" ? 1 : 0)} of {sections.length}</span>
    </div>
  ) : null;

  return (
    <section
      ref={cardRef}
      onClick={onActivate}
      onFocusCapture={onActivate}
      aria-label={q.title || TYPE_LABELS[q.type]}
      className={cn(
        "relative overflow-hidden rounded-xl border border-line bg-surface px-5 py-5 transition-[border-color,box-shadow,background-color]",
        !active && !readOnly && "hover:border-line-strong",
        active && "border-line-strong shadow-[0_8px_24px_oklch(0_0_0/0.12)]",
        problem && "border-warning",
        dragging && "border-accent shadow-[0_14px_34px_oklch(0_0_0/0.22)] ring-2 ring-accent/25",
      )}
    >
      {active && q.type !== "section" && <span className="absolute inset-y-0 start-0 w-1 bg-accent" aria-hidden />}
      {head}
      <div className="flex flex-wrap items-start gap-2.5">
        {!readOnly && dragHandleProps ? (
          <button
            type="button"
            aria-label={`Drag to reorder ${q.title || TYPE_LABELS[q.type]}`}
            title="Drag to reorder"
            onClick={(e) => e.stopPropagation()}
            {...dragHandleProps}
            className="mt-1.5 inline-grid size-6 shrink-0 cursor-grab touch-none place-items-center rounded-md text-fg-3 transition-colors hover:bg-hover hover:text-fg-2 active:cursor-grabbing"
          >
            <GripVertical className="size-4" aria-hidden />
          </button>
        ) : (
          <span className="mt-1.5 inline-grid size-6 shrink-0 place-items-center text-[12px] font-medium tabular-nums text-fg-3" aria-hidden>
            {q.type === "section" || q.type === "info" ? null : index + 1}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <input
            aria-label={q.type === "section" ? "Section title" : "Question"}
            className={cn(field, q.type === "section" ? "text-[18px] font-semibold" : "text-[15.5px] font-medium", active && "rounded-md bg-surface-2/60 px-2.5 py-1.5")}
            placeholder={q.type === "section" ? "Section title" : q.type === "info" ? "Title" : "Question"}
            value={q.title}
            readOnly={readOnly}
            onChange={(e) => set({ title: e.target.value })}
          />
          {(active || q.description) && (
            <textarea aria-label="Description" rows={1} className={cn(field, "mt-1.5 resize-none text-[13.5px] text-fg-2", active && "px-1")} placeholder="Description (optional)" value={q.description ?? ""} readOnly={readOnly} onChange={(e) => set({ description: e.target.value || undefined })} />
          )}
        </div>
        {active && q.type !== "section" && q.type !== "info" && !readOnly && (
          <div className="w-full sm:w-52">
            <Select label="Question type" size="sm" variant="filled" value={q.type} onChange={(t) => onChange(retype(q, t as QuestionType))} options={ANSWER_TYPES.map((t) => ({ value: t, label: TYPE_LABELS[t] }))} />
          </div>
        )}
      </div>

      <div className="mt-3 ps-8">
        {CHOICE.has(q.type) && (
          <ol className="grid gap-1.5">
            {(q.options ?? []).map((o, i) => (
              <li key={o.id} className="group flex flex-wrap items-center gap-2.5">
                <span className={cn("size-4 shrink-0 border-[1.5px] border-line-strong", q.type === "multiple_choice" ? "rounded-[4px]" : q.type === "dropdown" ? "grid place-items-center border-0 text-[11.5px] tabular-nums text-fg-3" : "rounded-full")} aria-hidden>{q.type === "dropdown" ? `${i + 1}.` : null}</span>
                <input
                  aria-label={`Option ${i + 1}`}
                  className={cn(field, "min-w-32 flex-1 text-[14.5px]")}
                  value={o.label}
                  readOnly={readOnly}
                  onChange={(e) => set({ options: q.options!.map((x) => (x.id === o.id ? { ...x, label: e.target.value } : x)) })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !readOnly) {
                      e.preventDefault();
                      const next = [...q.options!];
                      next.splice(i + 1, 0, { id: formId(), label: `Option ${next.length + 1}` });
                      set({ options: next });
                      requestAnimationFrame(() => (cardRef.current?.querySelector(`[aria-label="Option ${i + 2}"]`) as HTMLInputElement | null)?.select());
                    }
                  }}
                />
                {active && branching && !readOnly && (
                  <div className="w-full sm:w-56">
                    <Select label={`After "${o.label}"`} size="sm" variant="filled" value={o.goTo ?? "__next"} onChange={(v) => set({ options: q.options!.map((x) => (x.id === o.id ? { ...x, goTo: v === "__next" ? null : v } : x)) })} options={goToOptions} />
                  </div>
                )}
                {active && !readOnly && (q.options?.length ?? 0) > 1 && <IconButton label={`Remove option ${i + 1}`} size="sm" onClick={() => set({ options: q.options!.filter((x) => x.id !== o.id) })}><X className="size-3.5" /></IconButton>}
              </li>
            ))}
            {q.allowOther && (
              <li className="flex items-center gap-2.5 text-[14.5px] text-fg-3">
                <span className={cn("size-4 shrink-0 border-[1.5px] border-line-strong", q.type === "multiple_choice" ? "rounded-[4px]" : "rounded-full")} aria-hidden />
                <span className="flex-1 border-b border-dotted border-line py-1">Other…</span>
                {active && !readOnly && <IconButton label="Remove Other" size="sm" onClick={() => set({ allowOther: false })}><X className="size-3.5" /></IconButton>}
              </li>
            )}
            {active && !readOnly && (
              <li className="flex items-center gap-2 pt-1 text-[13.5px]">
                <span className="size-4" aria-hidden />
                <button type="button" className="text-fg-3 transition-colors hover:text-fg" onClick={() => set({ options: [...(q.options ?? []), { id: formId(), label: `Option ${(q.options?.length ?? 0) + 1}` }] })}>Add option</button>
                {!q.allowOther && q.type !== "dropdown" && (
                  <>
                    <span className="text-fg-3">or</span>
                    <button type="button" className="font-medium text-accent-text hover:underline" onClick={() => set({ allowOther: true })}>add “Other”</button>
                  </>
                )}
              </li>
            )}
          </ol>
        )}
        {(q.type === "short_text" || q.type === "email" || q.type === "phone" || q.type === "url" || q.type === "number" || q.type === "date" || q.type === "time") && (
          <p className="max-w-xs border-b border-dotted border-line py-1 text-[14px] text-fg-3">{q.type === "number" ? "Number" : q.type === "date" ? "Month, day, year" : q.type === "time" ? "Time" : `${TYPE_LABELS[q.type]} text`}</p>
        )}
        {q.type === "long_text" && <p className="border-b border-dotted border-line py-1 text-[14px] text-fg-3">Long answer text</p>}
        {q.type === "file" && (
          <div className="grid gap-3">
            <p className="inline-flex w-fit items-center gap-2 rounded-lg px-3 py-2 text-[14px] text-fg-3 shadow-[0_0_0_1px_var(--line)]">Add file · up to {q.maxFiles ?? 1}, {q.maxFileMB ?? 10} MB each</p>
            {active && !readOnly && (
              <div className="grid gap-2 text-[13px] text-fg-2">
                <div className="flex flex-wrap gap-x-4 gap-y-1.5" role="group" aria-label="Accepted files">
                  <span className="font-medium text-fg">Accept</span>
                  {FILE_KINDS.map((k) => (
                    <label key={k} className="flex items-center gap-1.5 capitalize">
                      <input type="checkbox" checked={!!q.fileTypes?.includes(k)} onChange={(e) => set({ fileTypes: e.target.checked ? [...(q.fileTypes ?? []), k] : (q.fileTypes ?? []).filter((x) => x !== k) })} /> {k}
                    </label>
                  ))}
                  <span className="text-fg-3">{q.fileTypes?.length ? "" : "(any of these when none is ticked)"}</span>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-1.5">Up to <input type="number" min={1} max={5} className="h-7 w-14 rounded bg-surface-2 px-2" value={q.maxFiles ?? 1} onChange={(e) => set({ maxFiles: Math.min(5, Math.max(1, Math.floor(Number(e.target.value) || 1))) })} /> files</label>
                  <label className="flex items-center gap-1.5">of up to <input type="number" min={1} max={10} className="h-7 w-14 rounded bg-surface-2 px-2" value={q.maxFileMB ?? 10} onChange={(e) => set({ maxFileMB: Math.min(10, Math.max(1, Math.floor(Number(e.target.value) || 1))) })} /> MB each</label>
                </div>
                <p className="text-fg-3">Files stay private: only people who can open this form&apos;s responses can download them. Unsubmitted uploads are deleted after a day.</p>
              </div>
            )}
          </div>
        )}
        {q.type === "true_false" && <p className="flex gap-2 text-[14px] text-fg-3"><span className="rounded-md px-3 py-1 shadow-[0_0_0_1px_var(--line)]">True</span><span className="rounded-md px-3 py-1 shadow-[0_0_0_1px_var(--line)]">False</span></p>}
        {(q.type === "scale" || q.type === "rating") && (
          <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
            {q.type === "scale" && !readOnly && active ? (
              <Select label="Scale start" size="sm" variant="filled" value={String(q.scale?.min ?? 1)} onChange={(v) => set({ scale: { ...(q.scale ?? { max: 5 }), min: Number(v) } as FormQuestion["scale"] })} options={[{ value: "0", label: "0" }, { value: "1", label: "1" }]} className="w-20" />
            ) : (
              <span>{q.type === "rating" ? 1 : (q.scale?.min ?? 1)}</span>
            )}
            <span className="text-fg-3">to</span>
            {active && !readOnly ? (
              <Select label="Scale end" size="sm" variant="filled" value={String(q.scale?.max ?? 5)} onChange={(v) => set({ scale: { ...(q.scale ?? { min: 1 }), max: Number(v) } as FormQuestion["scale"] })} options={Array.from({ length: q.type === "rating" ? 8 : 9 }, (_, i) => String(i + (q.type === "rating" ? 3 : 2))).map((v) => ({ value: v, label: v }))} className="w-20" />
            ) : (
              <span>{q.scale?.max ?? 5}</span>
            )}
            {q.type === "scale" && active && !readOnly && (
              <div className="grid w-full gap-1 pt-1 sm:grid-cols-2">
                <input aria-label="Label for the low end" className={cn(field, "text-[13.5px]")} placeholder="Low label (optional)" value={q.scale?.minLabel ?? ""} onChange={(e) => set({ scale: { ...(q.scale ?? { min: 1, max: 5 }), minLabel: e.target.value || undefined } })} />
                <input aria-label="Label for the high end" className={cn(field, "text-[13.5px]")} placeholder="High label (optional)" value={q.scale?.maxLabel ?? ""} onChange={(e) => set({ scale: { ...(q.scale ?? { min: 1, max: 5 }), maxLabel: e.target.value || undefined } })} />
              </div>
            )}
            {q.type === "rating" && <span className="text-[18px] tracking-widest text-warning" aria-hidden>{"★".repeat(q.scale?.max ?? 5)}</span>}
          </div>
        )}
        {q.type === "grid" && (
          <div className="grid gap-4 sm:grid-cols-2">
            {(["rows", "columns"] as const).map((key) => (
              <div key={key}>
                <p className="mb-1 text-[12.5px] font-medium text-fg-2">{key === "rows" ? "Rows" : "Columns"}</p>
                <ol className="grid gap-1">
                  {(q[key] ?? []).map((r, i) => (
                    <li key={r.id} className="flex items-center gap-1">
                      <span className="w-5 text-[12px] text-fg-3">{i + 1}.</span>
                      <input aria-label={`${key === "rows" ? "Row" : "Column"} ${i + 1}`} className={cn(field, "flex-1 text-[14px]")} value={r.label} readOnly={readOnly} onChange={(e) => set({ [key]: q[key]!.map((x) => (x.id === r.id ? { ...x, label: e.target.value } : x)) })} />
                      {active && !readOnly && (q[key]?.length ?? 0) > 1 && <IconButton label={`Remove ${key === "rows" ? "row" : "column"} ${i + 1}`} size="sm" onClick={() => set({ [key]: q[key]!.filter((x) => x.id !== r.id) })}><X className="size-3.5" /></IconButton>}
                    </li>
                  ))}
                </ol>
                {active && !readOnly && <button type="button" className="mt-1 text-[13.5px] text-fg-3 hover:text-fg" onClick={() => set({ [key]: [...(q[key] ?? []), { id: formId(), label: `${key === "rows" ? "Row" : "Column"} ${(q[key]?.length ?? 0) + 1}` }] })}>Add {key === "rows" ? "row" : "column"}</button>}
              </div>
            ))}
          </div>
        )}
        {q.type === "section" && active && !readOnly && (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-fg-2">
            After this section
            <div className="w-64"><Select label="After this section" size="sm" variant="filled" value={q.next ?? "__next"} onChange={(v) => set({ next: v === "__next" ? null : v })} options={goToOptions.filter((o) => o.value !== q.id)} /></div>
          </div>
        )}
      </div>

      {active && q.type === "number" && !readOnly && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px] text-fg-2">
          <label className="flex items-center gap-1.5">Min <input type="number" className="h-7 w-20 rounded bg-surface-2 px-2" value={q.validation?.min ?? ""} onChange={(e) => set({ validation: { ...q.validation, min: e.target.value === "" ? null : Number(e.target.value) } })} /></label>
          <label className="flex items-center gap-1.5">Max <input type="number" className="h-7 w-20 rounded bg-surface-2 px-2" value={q.validation?.max ?? ""} onChange={(e) => set({ validation: { ...q.validation, max: e.target.value === "" ? null : Number(e.target.value) } })} /></label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!q.validation?.integer} onChange={(e) => set({ validation: { ...q.validation, integer: e.target.checked } })} /> Whole numbers</label>
        </div>
      )}
      {active && (q.type === "short_text" || q.type === "long_text") && !readOnly && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px] text-fg-2">
          <label className="flex items-center gap-1.5">Max length <input type="number" min={1} className="h-7 w-24 rounded bg-surface-2 px-2" value={q.validation?.maxLength ?? ""} onChange={(e) => set({ validation: { ...q.validation, maxLength: e.target.value === "" ? null : Math.max(1, Number(e.target.value)) } })} /></label>
        </div>
      )}
      {active && q.type === "multiple_choice" && !readOnly && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px] text-fg-2">
          <label className="flex items-center gap-1.5">Choose at least <input type="number" min={0} className="h-7 w-16 rounded bg-surface-2 px-2" value={q.validation?.minSelected ?? ""} onChange={(e) => set({ validation: { ...q.validation, minSelected: e.target.value === "" ? null : Number(e.target.value) } })} /></label>
          <label className="flex items-center gap-1.5">at most <input type="number" min={1} className="h-7 w-16 rounded bg-surface-2 px-2" value={q.validation?.maxSelected ?? ""} onChange={(e) => set({ validation: { ...q.validation, maxSelected: e.target.value === "" ? null : Number(e.target.value) } })} /></label>
        </div>
      )}

      {quiz && active && !readOnly && q.type !== "section" && q.type !== "info" && <AnswerKeyEditor q={q} onChange={(patch) => onChange({ ...q, ...patch })} />}
      {exam && active && !readOnly && q.type === "section" && (
        <label className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-fg-2">
          Each attempt gets
          <input type="number" min={1} className="h-7 w-16 rounded bg-surface-2 px-2" placeholder="All" value={q.pick ?? ""} onChange={(e) => onChange({ ...q, pick: e.target.value ? Math.max(1, Math.floor(Number(e.target.value))) : null })} />
          of this section&apos;s questions, chosen at random.
        </label>
      )}
      {problem && <p className="mt-3 text-[12.5px] text-warning" role="status">{problem}</p>}

      {active && !readOnly && (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-1 border-t border-line pt-3">
          <IconButton label="Move up" size="sm" disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp className="size-4" /></IconButton>
          <IconButton label="Move down" size="sm" disabled={index === count - 1} onClick={() => onMove(1)}><ArrowDown className="size-4" /></IconButton>
          <IconButton label="Duplicate" size="sm" onClick={onDuplicate}><Copy className="size-4" /></IconButton>
          <IconButton label="Delete" size="sm" onClick={onDelete}><Trash2 className="size-4" /></IconButton>
          {q.type !== "section" && q.type !== "info" && (
            <>
              <span className="mx-2 h-5 w-px bg-line" aria-hidden />
              {CHOICE.has(q.type) && (
                <label className="me-3 flex items-center gap-1.5 text-[13px] text-fg-2"><input type="checkbox" checked={!!q.shuffle} onChange={(e) => set({ shuffle: e.target.checked || undefined })} /> Shuffle</label>
              )}
              <Switch label="Required" checked={!!q.required} onCheckedChange={(v) => set({ required: v || undefined })} />
              <span className="text-[13px] text-fg-2">Required</span>
            </>
          )}
        </div>
      )}
      {!active && (q.required || (quiz && q.type !== "section" && q.type !== "info")) && (
        <span className="absolute end-4 top-4 flex items-center gap-2 text-[12px]">
          {quiz && q.type !== "section" && q.type !== "info" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[11.5px] font-medium text-fg-2 tabular-nums">
              {q.type === "long_text" || q.manual ? "Hand-graded · " : !q.answerKey ? "No key · " : ""}
              {q.points ?? 1} pt
            </span>
          )}
          {q.required && <span className="font-semibold text-danger" aria-label="Required">*</span>}
        </span>
      )}
    </section>
  );
}

export function AddBar({ onAdd, readOnly }: { onAdd: (q: FormQuestion) => void; readOnly: boolean }) {
  if (readOnly) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="w-44">
        <Select label="Add question" size="sm" variant="outline" value="" placeholder={<span className="inline-flex items-center gap-1.5"><Plus className="size-3.5" /> Add question</span>} onChange={(t) => onAdd(blankQuestion(t as QuestionType, ""))} options={ANSWER_TYPES.map((t) => ({ value: t, label: TYPE_LABELS[t] }))} />
      </div>
      <Button size="sm" variant="ghost" icon={<Type className="size-3.5" />} onClick={() => onAdd(blankQuestion("info", ""))}>Title & text</Button>
      <Button size="sm" variant="ghost" icon={<Layers3 className="size-3.5" />} onClick={() => onAdd(blankQuestion("section", ""))}>Section</Button>
    </div>
  );
}
