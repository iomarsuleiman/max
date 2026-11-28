import Link from "next/link";
import { Activity, ArrowRight, ClipboardList, Clock, ListChecks } from "@/components/icons";
import { SquiggleLabel } from "./Squiggle";
import { QuestionsDemo } from "./QuestionsDemo";

const tiles = [
  { href: "/product/forms", icon: <ClipboardList className="size-5" aria-hidden />, color: "#42a9bc", title: "Forms", body: "Sixteen kinds of question, one link, every answer a row." },
  { href: "/product/quizzes", icon: <ListChecks className="size-5" aria-hidden />, color: "#2fae8f", title: "Quizzes", body: "Answer keys stay on the server. Scores arrive when you release them." },
  { href: "/product/exams", icon: <Clock className="size-6" aria-hidden />, color: "#c98a2b", title: "Exams", body: "Scheduled windows, a server clock, autosave and a live monitor." },
  { href: "/product/analytics", icon: <Activity className="size-5" aria-hidden />, color: "#a07ad0", title: "Charts", body: "Bars, lines, donuts and numbers from any database, live in a page." },
];

/** "Good questions. Better answers.": forms, quizzes, exams and charts, with a working sample form. */
export function GoodQuestions() {
  return (
    <section className="mx-auto max-w-6xl px-5 py-24 sm:px-8" aria-labelledby="questions-title">
      <SquiggleLabel>Forms &amp; quizzes</SquiggleLabel>
      <h2 id="questions-title" className="landing-headline mt-8 text-center text-[40px] leading-[1.08] font-semibold tracking-[-.03em] text-balance sm:text-6xl">
        Good questions. Better answers.
      </h2>
      <p className="text-fg-2 mx-auto mt-5 max-w-xl text-center text-base leading-relaxed text-balance sm:text-lg">
        Ask with a form, a quiz or a timed exam. Every answer lands in a database you already know how to use. Try it:
      </p>
      <div className="qd-tile mt-12 rounded-[28px] p-4 sm:p-7">
        <QuestionsDemo />
      </div>
      <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((t) => (
          <li key={t.href}>
            <Link href={t.href} className="qd-tile group flex h-full flex-col rounded-[24px] p-5 text-fg focus-visible:outline-2 focus-visible:outline-offset-4 sm:p-6">
              <span className="flex items-center gap-3">
                <span className="together-mark shrink-0" style={{ ["--mark" as string]: t.color }}>{t.icon}</span>
                <span className="text-xl font-semibold tracking-tight">{t.title}</span>
              </span>
              <span className="mt-3 flex-1 text-[15px] text-fg-2">{t.body}</span>
              <span className="mt-3 inline-flex items-center gap-1 text-[14px] font-medium text-fg-2 group-hover:text-fg">
                Learn more <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5 rtl:-scale-x-100" aria-hidden />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
