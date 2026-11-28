"use client";

import { useState } from "react";
import { Check, ChevronLeft, ChevronRight, List } from "@/components/icons";

/**
 * A working miniature of a Max form, entirely on this page (nothing is sent anywhere): answer it in
 * Classic or Focus layout and each submission lands as a row in the response table, with the chart
 * counting it.
 */

const QUESTIONS = [
  { id: "drink", title: "Coffee or tea?", options: ["Coffee", "Tea", "Neither"] },
  { id: "when", title: "Best time to meet?", options: ["Morning", "Afternoon"] },
] as const;

type Answers = Partial<Record<(typeof QUESTIONS)[number]["id"], string>>;
type Row = Required<Answers> & { n: number };

const SEED: Row[] = [
  { n: 1, drink: "Coffee", when: "Morning" },
  { n: 2, drink: "Tea", when: "Afternoon" },
  { n: 3, drink: "Coffee", when: "Afternoon" },
];

export function QuestionsDemo() {
  const [mode, setMode] = useState<"classic" | "focus">("classic");
  const [answers, setAnswers] = useState<Answers>({});
  const [step, setStep] = useState(0);
  const [drawer, setDrawer] = useState(false);
  const [rows, setRows] = useState<Row[]>(SEED);
  const [fresh, setFresh] = useState<number | null>(null);
  const complete = QUESTIONS.every((q) => answers[q.id]);

  const submit = () => {
    if (!complete) return;
    const n = rows.length + 1;
    setRows((r) => [...r.slice(-4), { n, ...(answers as Required<Answers>) }]);
    setFresh(n);
    setAnswers({});
    setStep(0);
  };

  const choice = (q: (typeof QUESTIONS)[number]) => (
    <fieldset key={q.id} className="qd-question">
      <legend className="qd-title">{q.title}</legend>
      <div className="qd-options">
        {q.options.map((o) => (
          <label key={o} className="qd-option" data-on={answers[q.id] === o || undefined}>
            <input type="radio" name={`qd-${q.id}`} value={o} checked={answers[q.id] === o} onChange={() => setAnswers((a) => ({ ...a, [q.id]: o }))} className="sr-only" />
            <span className="qd-radio" aria-hidden />
            {o}
          </label>
        ))}
      </div>
    </fieldset>
  );

  const counts = QUESTIONS[0].options.map((o) => ({ label: o, value: rows.filter((r) => r.drink === o).length }));
  const most = Math.max(1, ...counts.map((c) => c.value));
  const current = QUESTIONS[step];

  return (
    <div className="qd">
      <div className="qd-form">
        <div className="qd-bar">
          <div className="qd-switch" role="radiogroup" aria-label="Form layout">
            {(["classic", "focus"] as const).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} className="qd-switch-btn" onClick={() => { setMode(m); setDrawer(false); }}>
                {m === "classic" ? "Classic" : "Focus"}
              </button>
            ))}
          </div>
          <span className="qd-hint">{mode === "classic" ? "Every question on one page" : "One question at a time"}</span>
        </div>

        <form className="qd-card" onSubmit={(e) => { e.preventDefault(); submit(); }} aria-label="Team lunch, a sample form">
          <p className="qd-form-title">Team lunch</p>
          {mode === "classic" ? (
            <>{QUESTIONS.map(choice)}</>
          ) : (
            <div className="qd-focus">
              <div className="qd-focus-top">
                <span className="qd-progress" aria-hidden><i style={{ width: `${((step + 1) / QUESTIONS.length) * 100}%` }} /></span>
                <button type="button" className="qd-drawer-btn" aria-expanded={drawer} onClick={() => setDrawer((d) => !d)}>
                  <List className="size-3.5" aria-hidden /> {step + 1} of {QUESTIONS.length}
                </button>
              </div>
              {drawer && (
                <ol className="qd-drawer" aria-label="Questions">
                  {QUESTIONS.map((q, i) => (
                    <li key={q.id}>
                      <button type="button" aria-current={i === step || undefined} onClick={() => { setStep(i); setDrawer(false); }}>
                        <span className="qd-drawer-n">{answers[q.id] ? <Check className="size-3" aria-label="Answered" /> : i + 1}</span>
                        {q.title}
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              <div key={current.id} className="qd-step motion-safe:animate-in">{choice(current)}</div>
            </div>
          )}
          <div className="qd-actions">
            {mode === "focus" && step > 0 && (
              <button type="button" className="qd-ghost" onClick={() => setStep((s) => s - 1)}><ChevronLeft className="size-4" aria-hidden /> Back</button>
            )}
            {mode === "focus" && step < QUESTIONS.length - 1 ? (
              <button type="button" className="qd-primary" disabled={!answers[current.id]} onClick={() => setStep((s) => s + 1)}>Next <ChevronRight className="size-4" aria-hidden /></button>
            ) : (
              <button type="submit" className="qd-primary" disabled={!complete}>Submit</button>
            )}
          </div>
        </form>
      </div>

      <div className="qd-results" aria-live="polite">
        <p className="qd-label">Responses · a database</p>
        <table className="qd-table is-numbered">
          <thead>
            <tr><th scope="col">#</th><th scope="col">Coffee or tea?</th><th scope="col">Best time</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.n} data-fresh={r.n === fresh || undefined}>
                <td>{r.n}</td><td>{r.drink}</td><td>{r.when}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="qd-label mt-5">Chart · Coffee or tea?</p>
        <div className="qd-chart" role="img" aria-label={counts.map((c) => `${c.label} ${c.value}`).join(", ")}>
          {counts.map((c) => (
            <div key={c.label} className="qd-chart-row">
              <span className="qd-chart-label">{c.label}</span>
              <span className="qd-chart-track"><i style={{ width: `${(c.value / most) * 100}%` }} /></span>
              <span className="qd-chart-value">{c.value}</span>
            </div>
          ))}
        </div>
        <p className="qd-note">This sample stays on this page. In Max, each response is a row you can filter, sort and chart.</p>
      </div>
    </div>
  );
}
