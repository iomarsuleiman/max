"use client";

import { Check } from "@/components/icons";
import { Select, cn } from "@/components/ui";
import { formId, type FormQuestion } from "@/lib/domain/forms";

const num = "h-7 w-20 rounded-md border border-line-strong bg-surface px-2 text-[13px] tabular-nums outline-none focus:border-accent";

/**
 * The answer key for one quiz question: points, the correct answer (by question type), partial
 * credit, negative marks and an explanation. Paragraphs are graded by a person against a rubric.
 */
export function AnswerKeyEditor({ q, onChange }: { q: FormQuestion; onChange: (patch: Partial<FormQuestion>) => void }) {
  const key = q.answerKey ?? {};
  const setKey = (patch: Partial<NonNullable<FormQuestion["answerKey"]>>) => onChange({ answerKey: { ...key, ...patch } });
  const choice = q.type === "single_choice" || q.type === "dropdown" || q.type === "multiple_choice";
  const manual = q.type === "long_text" || q.manual;
  const toggle = (id: string) => {
    const now = new Set(key.correct ?? []);
    if (q.type === "multiple_choice") {
      if (now.has(id)) now.delete(id);
      else now.add(id);
      setKey({ correct: [...now] });
    } else setKey({ correct: now.has(id) ? [] : [id] });
  };
  return (
    <section className="mt-4 grid gap-3 rounded-xl border border-line bg-surface-2/60 px-4 py-3.5" aria-label="Answer key">
      <div className="flex flex-wrap items-center gap-3 text-[13px]">
        <span className="font-semibold text-fg">Answer key</span>
        <label className="flex items-center gap-1.5 text-fg-2">Points <input type="number" min={0} max={1000} step="any" className={num} value={q.points ?? 1} onChange={(e) => onChange({ points: Math.max(0, Number(e.target.value) || 0) })} /></label>
        {!manual && (
          <label className="flex items-center gap-1.5 text-fg-2" title="Taken off for a wrong answer; unanswered questions are never penalized.">Penalty −<input type="number" min={0} max={1000} step="any" className={num} value={q.negative ?? 0} onChange={(e) => onChange({ negative: Number(e.target.value) > 0 ? Number(e.target.value) : undefined })} /></label>
        )}
        {(q.type === "multiple_choice" || q.type === "grid") && (
          <label className="flex items-center gap-1.5 text-fg-2"><input type="checkbox" className="accent-[var(--accent)]" checked={!!q.partialCredit} onChange={(e) => onChange({ partialCredit: e.target.checked || undefined })} /> Partial credit</label>
        )}
        {q.type !== "long_text" && (
          <label className="flex items-center gap-1.5 text-fg-2"><input type="checkbox" className="accent-[var(--accent)]" checked={!!q.manual} onChange={(e) => onChange({ manual: e.target.checked || undefined })} /> Grade by hand</label>
        )}
      </div>

      {!manual && choice && (
        <div className="grid gap-1">
          <p className="text-[12.5px] text-fg-2">{q.type === "multiple_choice" ? "Select every correct option:" : "Select the correct option:"}</p>
          {(q.options ?? []).map((o) => {
            const on = (key.correct ?? []).includes(o.id);
            return (
              <button key={o.id} type="button" aria-pressed={on} onClick={() => toggle(o.id)} className={cn("flex items-center gap-2.5 rounded-lg border border-transparent px-2.5 py-1.5 text-start text-[14px] transition-colors hover:bg-hover", on && "border-success/35 bg-success-soft text-success")}>
                <span className={cn("grid size-4 shrink-0 place-items-center border-[1.5px] border-line-strong", q.type === "multiple_choice" ? "rounded-[4px]" : "rounded-full", on && "border-success bg-success")}>{on && <Check className="size-3 text-white" />}</span>
                {o.label || "Untitled option"}
              </button>
            );
          })}
        </div>
      )}
      {!manual && q.type === "true_false" && (
        <div className="flex gap-2">
          {["true", "false"].map((v) => (
            <button key={v} type="button" aria-pressed={key.correct?.[0] === v} onClick={() => setKey({ correct: [v] })} className={cn("h-8 rounded-md px-3 text-[13.5px] shadow-[0_0_0_1px_var(--line-strong)]", key.correct?.[0] === v && "bg-success text-white shadow-none")}>{v === "true" ? "True" : "False"}</button>
          ))}
        </div>
      )}
      {!manual && (q.type === "short_text" || q.type === "email" || q.type === "url" || q.type === "phone" || q.type === "date" || q.type === "time") && (
        <label className="grid gap-1 text-[12.5px] text-fg-2">
          Accepted answers, one per line (case, spacing and final punctuation are ignored)
          <textarea rows={2} className="rounded-md bg-surface px-2 py-1.5 text-[14px] text-fg" value={(key.accepted ?? []).join("\n")} onChange={(e) => setKey({ accepted: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 50) })} />
          <span className="flex items-center gap-1.5"><input type="checkbox" checked={!!key.caseSensitive} onChange={(e) => setKey({ caseSensitive: e.target.checked || undefined })} /> Match case</span>
        </label>
      )}
      {!manual && (q.type === "number" || q.type === "scale" || q.type === "rating") && (
        <div className="flex flex-wrap items-center gap-3 text-[13px]">
          <label className="flex items-center gap-1.5">Correct value <input type="number" step="any" className={num} value={key.value ?? ""} onChange={(e) => setKey({ value: e.target.value === "" ? null : Number(e.target.value) })} /></label>
          <label className="flex items-center gap-1.5">± <input type="number" min={0} step="any" className={num} value={key.tolerance ?? ""} onChange={(e) => setKey({ tolerance: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) })} /></label>
        </div>
      )}
      {!manual && q.type === "grid" && (
        <div className="grid gap-1.5 text-[13px]">
          {(q.rows ?? []).map((r) => (
            <div key={r.id} className="grid grid-cols-[1fr_200px] items-center gap-2">
              <span>{r.label}</span>
              <Select label={`Correct column for ${r.label}`} size="sm" variant="filled" value={key.rows?.[r.id] ?? ""} placeholder="Correct column…" onChange={(v) => setKey({ rows: { ...(key.rows ?? {}), [r.id]: v } })} options={(q.columns ?? []).map((c) => ({ value: c.id, label: c.label }))} />
            </div>
          ))}
        </div>
      )}
      {manual && (
        <div className="grid gap-1.5 text-[13px]">
          <p className="text-fg-2">A reviewer scores this answer. Optional rubric criteria guide them:</p>
          {(q.rubric ?? []).map((r, i) => (
            <div key={r.id} className="flex items-center gap-2">
              <input aria-label={`Criterion ${i + 1}`} className="h-7 flex-1 rounded bg-surface px-2" value={r.label} onChange={(e) => onChange({ rubric: q.rubric!.map((x) => (x.id === r.id ? { ...x, label: e.target.value } : x)) })} />
              <input aria-label={`Points for criterion ${i + 1}`} type="number" min={0} className={num} value={r.points} onChange={(e) => onChange({ rubric: q.rubric!.map((x) => (x.id === r.id ? { ...x, points: Math.max(0, Number(e.target.value) || 0) } : x)) })} />
              <button type="button" className="text-fg-3 hover:text-fg" onClick={() => onChange({ rubric: q.rubric!.filter((x) => x.id !== r.id) })}>Remove</button>
            </div>
          ))}
          <button type="button" className="justify-self-start text-fg-3 hover:text-fg" onClick={() => onChange({ rubric: [...(q.rubric ?? []), { id: formId(), label: "", points: 1 }] })}>Add criterion</button>
        </div>
      )}
      <label className="grid gap-1 text-[12.5px] text-fg-2">
        Explanation (shown with results, if you release explanations)
        <textarea rows={2} className="rounded-md bg-surface px-2 py-1.5 text-[14px] text-fg" value={q.explanation ?? ""} onChange={(e) => onChange({ explanation: e.target.value || undefined })} />
      </label>
    </section>
  );
}
