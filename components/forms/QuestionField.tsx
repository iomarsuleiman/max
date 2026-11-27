"use client";

import { useMemo } from "react";
import { cn } from "@/components/ui";
import { OTHER_OPTION, type FormAnswer, type FormQuestion } from "@/lib/domain/forms";

/** Shuffles once per respondent (seeded by the question id and a per-attempt key). */
function seededOrder<T>(items: T[], seed: string): T[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    const j = Math.abs(h) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const inputClass = "w-full rounded-md bg-transparent px-0 py-1.5 text-[15px] outline-none border-0 border-b border-line focus:border-accent transition-colors placeholder:text-fg-3";

/** One answer control for a respondent (Classic and Focus share it). */
export function QuestionField({ q, value, other, onChange, onOther, seed, autoFocus, invalid }: {
  q: FormQuestion;
  value: FormAnswer | undefined;
  other: string;
  onChange: (v: FormAnswer) => void;
  onOther: (text: string) => void;
  seed: string;
  autoFocus?: boolean;
  invalid?: boolean;
}) {
  const id = `q-${q.id}`;
  const options = useMemo(() => (q.shuffle ? seededOrder(q.options ?? [], seed + q.id) : (q.options ?? [])), [q.options, q.shuffle, q.id, seed]);
  const describedBy = invalid ? `${id}-error` : undefined;
  switch (q.type) {
    case "short_text":
    case "email":
    case "phone":
    case "url":
      return (
        <input
          id={id}
          autoFocus={autoFocus}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className={inputClass}
          type={q.type === "email" ? "email" : q.type === "phone" ? "tel" : q.type === "url" ? "url" : "text"}
          inputMode={q.type === "phone" ? "tel" : undefined}
          placeholder={q.type === "email" ? "name@example.com" : q.type === "url" ? "https://" : "Your answer"}
          maxLength={q.validation?.maxLength ?? 1000}
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case "long_text":
      return <textarea id={id} autoFocus={autoFocus} aria-invalid={invalid || undefined} aria-describedby={describedBy} rows={3} className={cn(inputClass, "resize-y")} placeholder="Your answer" maxLength={q.validation?.maxLength ?? 10000} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value)} />;
    case "number":
      return <input id={id} autoFocus={autoFocus} aria-invalid={invalid || undefined} aria-describedby={describedBy} className={cn(inputClass, "max-w-56")} type="number" inputMode="decimal" min={q.validation?.min ?? undefined} max={q.validation?.max ?? undefined} step={q.validation?.integer ? 1 : "any"} placeholder="0" value={typeof value === "number" ? value : typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value === "" ? null : Number.isNaN(e.target.valueAsNumber) ? e.target.value : e.target.valueAsNumber)} />;
    case "date":
      return <input id={id} autoFocus={autoFocus} aria-invalid={invalid || undefined} aria-describedby={describedBy} className={cn(inputClass, "max-w-56")} type="date" value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value || null)} />;
    case "time":
      return <input id={id} autoFocus={autoFocus} aria-invalid={invalid || undefined} aria-describedby={describedBy} className={cn(inputClass, "max-w-40")} type="time" value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value || null)} />;
    case "dropdown":
      return (
        <div className="grid gap-2">
          <select id={id} autoFocus={autoFocus} aria-invalid={invalid || undefined} aria-describedby={describedBy} className="h-10 w-full max-w-sm rounded-md bg-surface-2 px-3 text-[15px] shadow-[0_0_0_1px_var(--line-strong)] outline-none focus:shadow-[0_0_0_2px_var(--accent)]" value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value || null)}>
            <option value="">Choose</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>{o.label}</option>
            ))}
            {q.allowOther && <option value={OTHER_OPTION}>Other…</option>}
          </select>
          {value === OTHER_OPTION && <input aria-label="Other answer" className={cn(inputClass, "max-w-sm")} placeholder="Other" value={other} onChange={(e) => onOther(e.target.value)} />}
        </div>
      );
    case "single_choice":
    case "multiple_choice": {
      const multi = q.type === "multiple_choice";
      const picked = multi ? (Array.isArray(value) ? value : []) : typeof value === "string" ? [value] : [];
      const toggle = (oid: string, on: boolean) => (multi ? onChange(on ? [...picked, oid] : picked.filter((x) => x !== oid)) : onChange(on ? oid : null));
      const all = [...options, ...(q.allowOther ? [{ id: OTHER_OPTION, label: "Other" }] : [])];
      return (
        <div role={multi ? "group" : "radiogroup"} aria-labelledby={`${id}-title`} aria-describedby={describedBy} className="grid gap-1">
          {all.map((o, i) => (
            <label key={o.id} className={cn("flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-[15px] transition-colors hover:bg-hover", picked.includes(o.id) && "bg-accent-soft")}>
              <input
                type={multi ? "checkbox" : "radio"}
                name={id}
                autoFocus={autoFocus && i === 0}
                className="size-4 accent-[var(--accent)]"
                checked={picked.includes(o.id)}
                onChange={(e) => toggle(o.id, e.target.checked)}
                onClick={(e) => {
                  // Clicking the chosen radio again clears it, like Google Forms' "Clear selection".
                  if (!multi && picked.includes(o.id) && !q.required) {
                    e.preventDefault();
                    onChange(null);
                  }
                }}
              />
              <span className="min-w-0 flex-1">{o.id === OTHER_OPTION ? "Other:" : o.label}</span>
              {o.id === OTHER_OPTION && <input aria-label="Other answer" className={cn(inputClass, "max-w-60")} value={other} onFocus={() => !picked.includes(OTHER_OPTION) && toggle(OTHER_OPTION, true)} onChange={(e) => onOther(e.target.value)} />}
            </label>
          ))}
        </div>
      );
    }
    case "true_false":
      return (
        <div role="radiogroup" aria-labelledby={`${id}-title`} className="flex gap-2">
          {[true, false].map((b) => (
            <button key={String(b)} type="button" role="radio" aria-checked={value === b} autoFocus={autoFocus && b} onClick={() => onChange(value === b ? null : b)} className={cn("h-10 min-w-24 rounded-lg px-4 text-[15px] font-medium shadow-[0_0_0_1px_var(--line-strong)] transition-colors hover:bg-hover", value === b && "bg-accent text-accent-fg shadow-none hover:bg-accent-hover")}>
              {b ? "True" : "False"}
            </button>
          ))}
        </div>
      );
    case "scale":
    case "rating": {
      const min = q.type === "rating" ? 1 : (q.scale?.min ?? 1);
      const max = q.scale?.max ?? 5;
      const nums = Array.from({ length: max - min + 1 }, (_, i) => min + i);
      return (
        <div className="grid gap-2">
          <div role="radiogroup" aria-labelledby={`${id}-title`} className="flex flex-wrap gap-1.5">
            {nums.map((n, i) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={value === n}
                aria-label={q.type === "rating" ? `${n} of ${max} stars` : String(n)}
                autoFocus={autoFocus && i === 0}
                onClick={() => onChange(value === n ? null : n)}
                className={cn(
                  "grid size-10 place-items-center rounded-lg text-[15px] font-medium transition-colors",
                  q.type === "rating" ? cn("text-[22px]", typeof value === "number" && n <= value ? "text-warning" : "text-fg-3 hover:text-warning") : cn("shadow-[0_0_0_1px_var(--line-strong)] hover:bg-hover", value === n && "bg-accent text-accent-fg shadow-none hover:bg-accent-hover"),
                )}
              >
                {q.type === "rating" ? "★" : n}
              </button>
            ))}
          </div>
          {(q.scale?.minLabel || q.scale?.maxLabel) && (
            <div className="flex max-w-[calc(44px*11)] justify-between text-[12.5px] text-fg-3" style={{ width: nums.length * 46 }}>
              <span>{q.scale?.minLabel}</span>
              <span>{q.scale?.maxLabel}</span>
            </div>
          )}
        </div>
      );
    }
    case "grid": {
      const cells = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, string>) : {};
      return (
        <div className="-mx-1 overflow-x-auto px-1">
          <table className="w-full min-w-max border-separate border-spacing-y-1 text-[14px]">
            <thead>
              <tr>
                <th className="w-1/3" />
                {(q.columns ?? []).map((c) => (
                  <th key={c.id} scope="col" className="px-2 pb-1 text-center text-[12.5px] font-medium text-fg-2">{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(q.rows ?? []).map((r) => (
                <tr key={r.id} className="bg-surface-2/60">
                  <th scope="row" className="rounded-l-md px-3 py-2 text-left font-normal">{r.label}</th>
                  {(q.columns ?? []).map((c, ci) => (
                    <td key={c.id} className={cn("px-2 text-center", ci === (q.columns?.length ?? 0) - 1 && "rounded-r-md")}>
                      <input type="radio" name={`${id}-${r.id}`} aria-label={`${r.label}: ${c.label}`} className="size-4 accent-[var(--accent)]" checked={cells[r.id] === c.id} onChange={() => onChange({ ...cells, [r.id]: c.id })} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    default:
      return null;
  }
}

/** Whether a question has an answer (for progress, the drawer and required checks). */
export function isAnswered(value: FormAnswer | undefined): boolean {
  if (value === null || value === undefined || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}
