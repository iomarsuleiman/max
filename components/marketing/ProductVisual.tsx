import { Check, Clock, X } from "@/components/icons";
import type { ProductPage } from "@/lib/marketing/products";
import { QuestionsDemo } from "./QuestionsDemo";

/** A drawn picture of each product, built from the same parts as the app (no screenshots to go stale). */
export function ProductVisual({ slug }: { slug: ProductPage["slug"] }) {
  if (slug === "forms") return <QuestionsDemo />;
  if (slug === "quizzes") return <QuizResult />;
  if (slug === "exams") return <ExamMonitor />;
  return <Dashboard />;
}

function QuizResult() {
  const rows = [
    { q: "Which planet is closest to the sun?", a: "Mercury", ok: true, pts: "1/1" },
    { q: "Water boils at 100 °C at sea level.", a: "True", ok: true, pts: "1/1" },
    { q: "What gas do plants take in?", a: "Oxygen", ok: false, pts: "0/1", fix: "Carbon dioxide" },
    { q: "Explain photosynthesis in a sentence.", a: "Plants turn light into…", ok: null, pts: "Review" },
  ];
  return (
    <div className="qd-card" role="img" aria-label="A released quiz result: 2 of 3 points so far, one answer waiting for review">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="qd-label !mb-1">Your result</p>
          <p className="qd-form-title">Science quiz</p>
        </div>
        <p className="text-[34px] leading-none font-semibold tabular-nums">67%</p>
      </div>
      <ul className="grid gap-2">
        {rows.map((r) => (
          <li key={r.q} className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-start gap-3 rounded-[10px] p-3 text-[14px] shadow-[0_0_0_1px_var(--line)]">
            <span className="mt-0.5">{r.ok === true ? <Check className="size-4 text-success" /> : r.ok === false ? <X className="size-4 text-danger" /> : <Clock className="size-4 text-fg-3" />}</span>
            <span className="min-w-0">
              <span className="block font-medium">{r.q}</span>
              <span className="block text-fg-2">{r.a}{r.fix && <> · correct answer: {r.fix}</>}</span>
            </span>
            <span className="text-[13px] tabular-nums text-fg-2">{r.pts}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ExamMonitor() {
  const people = [
    { n: "Amira H.", s: "In progress", left: "18:42" },
    { n: "Jonas P.", s: "In progress", left: "04:10", low: true },
    { n: "Lena K.", s: "Submitted", left: "—" },
    { n: "Omar S.", s: "Not started", left: "—" },
  ];
  return (
    <div className="qd-card" role="img" aria-label="An exam monitor: two people in progress with time left, one submitted, one not started">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="qd-form-title">Midterm exam</p>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-[13px] font-semibold tabular-nums"><Clock className="size-3.5" /> 45 min</span>
      </div>
      <table className="qd-table">
        <thead><tr><th scope="col">Person</th><th scope="col">Status</th><th scope="col" className="!text-end">Time left</th></tr></thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.n}>
              <td className="whitespace-nowrap">{p.n}</td>
              <td><span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full" style={{ background: p.s === "Submitted" ? "#2fae8f" : p.s === "In progress" ? "#3c6ea8" : "var(--fg-3)" }} />{p.s}</span></td>
              <td className={`text-end tabular-nums ${p.low ? "font-semibold" : ""}`}>{p.left}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[13px] text-fg-2">Give extra time or end an attempt from each row. The clock is the server&apos;s.</p>
    </div>
  );
}

function Dashboard() {
  const bars = [["Mon", 12], ["Tue", 18], ["Wed", 9], ["Thu", 22], ["Fri", 16]] as const;
  const max = 22;
  return (
    <div className="qd-card" role="img" aria-label="A dashboard: 77 responses this week, average satisfaction 4.3, and responses per day from Monday to Friday">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-[12px] p-4 shadow-[0_0_0_1px_var(--line)]"><p className="text-[13px] text-fg-2">Responses this week</p><p className="mt-1 text-[30px] leading-none font-semibold tabular-nums">77</p></div>
        <div className="rounded-[12px] p-4 shadow-[0_0_0_1px_var(--line)]"><p className="text-[13px] text-fg-2">Average satisfaction</p><p className="mt-1 text-[30px] leading-none font-semibold tabular-nums">4.3</p></div>
      </div>
      <div>
        <p className="qd-label">Responses per day</p>
        <div className="flex h-40 items-end gap-3 border-b border-line" dir="ltr">
          {bars.map(([d, v]) => (
            <div key={d} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
              <span className="text-[12px] tabular-nums text-fg-2">{v}</span>
              <span className="w-full max-w-10 rounded-t-[4px]" style={{ height: `${(v / max) * 80}%`, background: "#3c6ea8" }} />
            </div>
          ))}
        </div>
        <div className="mt-1.5 flex gap-3 text-[12px] text-fg-3" dir="ltr">{bars.map(([d]) => <span key={d} className="flex-1 text-center">{d}</span>)}</div>
      </div>
    </div>
  );
}
