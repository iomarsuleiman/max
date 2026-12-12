"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { Check, FileText, Upload } from "@/components/icons";
import { ButterflyLoader } from "@/components/brand/Logo";
import { useUploader } from "./uploadContext";
import { DatePicker, cn } from "@/components/ui";
import { FORM_LIMITS, OTHER_OPTION, acceptedTypes, type FormAnswer, type FormQuestion } from "@/lib/domain/forms";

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

const inputClass = "w-full rounded-lg border border-line bg-surface-2/40 px-3 py-2 text-[15px] outline-none transition-colors hover:border-line-strong focus:border-accent focus:bg-surface placeholder:text-fg-3";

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
  const arabic = /[\u0600-\u06FF]/.test(q.title);
  const otherLabel = arabic ? "أخرى" : "Other";
  const otherPlaceholder = arabic ? "يرجى التحديد…" : "Please specify…";
  // Focus only on an intentional selection, not when restoring a saved answer.
  const focusOther = useRef(false);
  const otherRef = useCallback((node: HTMLInputElement | null) => {
    if (node && focusOther.current) {
      focusOther.current = false;
      node.focus();
      // WebKit's native <label> activation can move focus back to the hidden input after onChange.
      requestAnimationFrame(() => node.focus());
    }
  }, []);
  const otherField = (
    <input
      ref={otherRef}
      id={`${id}-other`}
      dir="auto"
      aria-label={arabic ? "إجابة أخرى" : "Other answer"}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      className={cn(inputClass, "min-w-0")}
      placeholder={otherPlaceholder}
      maxLength={FORM_LIMITS.shortAnswer}
      value={other}
      onChange={(e) => onOther(e.target.value)}
    />
  );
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
          dir={q.type === "short_text" ? "auto" : "ltr"}
          type={q.type === "email" ? "email" : q.type === "phone" ? "tel" : q.type === "url" ? "url" : "text"}
          inputMode={q.type === "phone" ? "tel" : undefined}
          placeholder={q.type === "email" ? "name@example.com" : q.type === "url" ? "https://" : "Your answer"}
          maxLength={q.validation?.maxLength ?? 1000}
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case "long_text":
      return <textarea id={id} dir="auto" autoFocus={autoFocus} aria-invalid={invalid || undefined} aria-describedby={describedBy} rows={3} className={cn(inputClass, "resize-y")} placeholder="Your answer" maxLength={q.validation?.maxLength ?? 10000} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value)} />;
    case "number":
      return <input id={id} autoFocus={autoFocus} aria-invalid={invalid || undefined} aria-describedby={describedBy} className={cn(inputClass, "max-w-56")} type="number" inputMode="decimal" min={q.validation?.min ?? undefined} max={q.validation?.max ?? undefined} step={q.validation?.integer ? 1 : "any"} placeholder="0" value={typeof value === "number" ? value : typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value === "" ? null : Number.isNaN(e.target.valueAsNumber) ? e.target.value : e.target.valueAsNumber)} />;
    case "date":
      return <DatePicker id={id} invalid={invalid} value={typeof value === "string" ? value : ""} onChange={(iso) => onChange(iso)} />;
    case "time":
      return <input id={id} autoFocus={autoFocus} aria-invalid={invalid || undefined} aria-describedby={describedBy} className={cn(inputClass, "max-w-40")} type="time" value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value || null)} />;
    case "dropdown":
      return (
        <div className="grid gap-2">
          <select id={id} autoFocus={autoFocus} aria-invalid={invalid || undefined} aria-describedby={describedBy} className="h-10 w-full max-w-sm rounded-md bg-surface-2 px-3 text-[15px] shadow-[0_0_0_1px_var(--line-strong)] outline-none focus:shadow-[0_0_0_2px_var(--accent)]" value={typeof value === "string" ? value : ""} onChange={(e) => {
            focusOther.current = e.target.value === OTHER_OPTION && value !== OTHER_OPTION;
            onChange(e.target.value || null);
          }}>
            <option value="">{arabic ? "اختر" : "Choose"}</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>{o.label}</option>
            ))}
            {q.allowOther && <option value={OTHER_OPTION}>{otherLabel}…</option>}
          </select>
          {value === OTHER_OPTION && <div className="w-full max-w-sm">{otherField}</div>}
        </div>
      );
    case "single_choice":
    case "multiple_choice": {
      const multi = q.type === "multiple_choice";
      const picked = multi ? (Array.isArray(value) ? value : []) : typeof value === "string" ? [value] : [];
      const toggle = (oid: string, on: boolean) => {
        focusOther.current = oid === OTHER_OPTION && on && !picked.includes(oid);
        if (multi) onChange(on ? [...picked, oid] : picked.filter((x) => x !== oid));
        else onChange(on ? oid : null);
      };
      const all = [...options, ...(q.allowOther ? [{ id: OTHER_OPTION, label: otherLabel }] : [])];
      return (
        <div role={multi ? "group" : "radiogroup"} aria-labelledby={`${id}-title`} aria-describedby={describedBy} className="grid gap-2">
          {all.map((o, i) => {
            const selected = picked.includes(o.id);
            return (
              <div
                key={o.id}
                className={cn(
                  "min-w-0 overflow-hidden rounded-xl border border-line bg-surface text-[15px] transition-colors hover:border-line-strong hover:bg-hover",
                  selected && "border-accent bg-accent-soft/75",
                )}
              >
                <label className="flex min-h-12 cursor-pointer items-center gap-3 px-4 py-2.5">
                  <input
                    type={multi ? "checkbox" : "radio"}
                    name={id}
                    autoFocus={autoFocus && i === 0}
                    className="peer sr-only"
                    checked={selected}
                    onChange={(e) => toggle(o.id, e.target.checked)}
                    onClick={(e) => {
                      // Clicking the chosen radio again clears it, like Google Forms' "Clear selection".
                      if (!multi && selected && !q.required) {
                        e.preventDefault();
                        onChange(null);
                      }
                    }}
                  />
                  <span
                    className={cn(
                      "grid size-5 shrink-0 place-items-center border-[1.5px] border-line-strong transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2",
                      multi ? "rounded-[5px]" : "rounded-full",
                      selected && "border-accent bg-accent text-accent-fg",
                    )}
                    aria-hidden
                  >
                    {selected && <Check className="size-3.5" />}
                  </span>
                  <span className="min-w-0 flex-1" dir="auto">{o.label}</span>
                </label>
                {o.id === OTHER_OPTION && selected && (
                  <div className="min-w-0 px-4 pb-3">{otherField}</div>
                )}
              </div>
            );
          })}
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
        <div className="grid min-w-0 gap-2">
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
            <div className="flex w-full justify-between text-[12.5px] text-fg-3" style={{ maxWidth: Math.min(nums.length * 46, 484) }}>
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
                  <th scope="row" className="rounded-s-md px-3 py-2 text-start font-normal">{r.label}</th>
                  {(q.columns ?? []).map((c, ci) => (
                    <td key={c.id} className={cn("px-2 text-center", ci === (q.columns?.length ?? 0) - 1 && "rounded-e-md")}>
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
    case "file":
      return <FileField q={q} value={value} names={other} onChange={onChange} onNames={onOther} invalid={invalid} describedBy={describedBy} />;
    default:
      return null;
  }
}

const KIND_LABEL: Record<string, string> = { image: "images", pdf: "PDFs", document: "documents", spreadsheet: "spreadsheets", presentation: "presentations", audio: "audio", video: "video", archive: "ZIP files", text: "text files" };

/** Uploads files for a file question. The answer holds upload ids; the names ride along in `other`. */
function FileField({ q, value, names, onChange, onNames, invalid, describedBy }: { q: FormQuestion; value: FormAnswer | undefined; names: string; onChange: (v: FormAnswer) => void; onNames: (t: string) => void; invalid?: boolean; describedBy?: string }) {
  const upload = useUploader();
  const [busy, setBusy] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const ids = Array.isArray(value) ? (value as string[]) : [];
  const labels = names ? names.split("\u0000") : [];
  const max = q.maxFiles ?? 1;
  const kinds = q.fileTypes?.length ? q.fileTypes.map((k) => KIND_LABEL[k] ?? k).join(", ") : "any supported file";
  const add = async (files: FileList | null) => {
    if (!files || !upload) return;
    setError(null);
    let nextIds = [...ids];
    let nextNames = [...labels];
    for (const file of Array.from(files).slice(0, Math.max(0, max - ids.length))) {
      setBusy((b) => [...b, file.name]);
      try {
        const done = await upload(q.id, file);
        nextIds = [...nextIds, done.id];
        nextNames = [...nextNames, done.name];
        onChange(nextIds);
        onNames(nextNames.join("\u0000"));
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setBusy((b) => b.filter((n) => n !== file.name));
      }
    }
  };
  const remove = (i: number) => {
    onChange(ids.filter((_, j) => j !== i));
    onNames(labels.filter((_, j) => j !== i).join("\u0000"));
  };
  return (
    <div className="grid gap-2" aria-describedby={describedBy}>
      {ids.length > 0 && (
        <ul className="grid gap-1.5">
          {ids.map((fid, i) => (
            <li key={fid} className="flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-[14px]">
              <FileText className="size-4 shrink-0 text-fg-3" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{labels[i] || "File"}</span>
              <button type="button" className="rounded px-1.5 text-[13px] text-fg-3 hover:bg-hover hover:text-fg" onClick={() => remove(i)} aria-label={`Remove ${labels[i] || "file"}`}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      {busy.map((n) => (
        <p key={n} className="flex items-center gap-2 text-[13px] text-fg-2"><ButterflyLoader className="size-3.5" decorative /> Uploading {n}…</p>
      ))}
      {ids.length < max && (
        <label className={cn("inline-flex w-fit cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-[14px] font-medium shadow-[0_0_0_1px_var(--line-strong)] hover:bg-hover", !upload && "pointer-events-none opacity-60", invalid && "shadow-[0_0_0_1.5px_var(--danger)]")}>
          <Upload className="size-4" aria-hidden />
          Add file
          <input type="file" className="sr-only" multiple={max - ids.length > 1} accept={acceptedTypes(q).join(",")} disabled={!upload || busy.length > 0} onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
        </label>
      )}
      <p className="text-[12.5px] text-fg-3">{upload ? `Up to ${max} file${max === 1 ? "" : "s"}, ${q.maxFileMB ?? 10} MB each: ${kinds}.` : "Uploads work on the published form."}</p>
      {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
    </div>
  );
}

/** Whether a question has an answer (for progress, the drawer and required checks). */
export function isAnswered(value: FormAnswer | undefined): boolean {
  if (value === null || value === undefined || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}
