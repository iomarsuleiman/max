import Link from "next/link";
import { PublicFrame } from "@/components/marketing/PublicFrame";
import { CLOUD, REPO_URL } from "@/lib/config";
import { publicMetadata } from "@/lib/marketing/pages";

export const metadata = publicMetadata("/pricing");

const PLANS = [
  {
    name: "Use it here",
    body: "Sign up and start writing. We run it for you.",
    points: ["Pages, databases, forms, quizzes and exams", "Sharing, organizations and live editing", "Published pages and websites", "Claude, ChatGPT and other MCP assistants"],
  },
  {
    name: "Run it yourself",
    body: "The same code, on your own computer or server.",
    points: ["MIT license, so you can change it", "Runs locally without any accounts", "Your data stays where you put it", "Setup guide in the repository"],
  },
];

const ACTION = "inline-flex min-h-12 items-center justify-center rounded-full px-6 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current";

export default function Pricing() {
  return (
    <PublicFrame>
      <article className="mx-auto max-w-4xl px-4 py-14 sm:px-6">
        <p className="font-mono text-[11px] font-bold tracking-[.18em] text-fg-3">PRICING</p>
        <h1 className="landing-headline mt-3 text-[40px] leading-[1.08] font-semibold tracking-[-.03em] text-balance sm:text-6xl">Max is free.</h1>
        <p className="mt-4 max-w-xl text-[17px] leading-relaxed text-fg-2">Every feature, for you and your team. There is no paid plan and nothing to enter a card for.</p>
        <div className="mt-10 grid gap-4 sm:grid-cols-2">
          {PLANS.map((plan, i) => (
            <section key={plan.name} className="qd-tile flex flex-col rounded-[28px] p-7" aria-labelledby={`plan-${i}`}>
              <h2 id={`plan-${i}`} className="text-xl font-semibold tracking-tight">{plan.name}</h2>
              <p className="mt-2 text-fg-2">{plan.body}</p>
              <ul className="mt-5 mb-7 grid list-disc gap-2 ps-5 text-[15px] text-fg-2">
                {plan.points.map((point) => <li key={point}>{point}</li>)}
              </ul>
              {i === 0 ? (
                <Link href={CLOUD ? "/sign-up" : "/home"} className={`landing-action joy-press mt-auto self-start ${ACTION}`}>Start free</Link>
              ) : (
                <a href={REPO_URL} className={`mt-auto self-start border border-line text-fg hover:bg-hover ${ACTION}`}>Get the code</a>
              )}
            </section>
          ))}
        </div>
        <p className="mt-8 text-sm leading-relaxed text-fg-3">
          Services you connect, such as Claude or ChatGPT, have their own prices. The <Link href="/terms" className="underline underline-offset-4 hover:text-fg-2">terms</Link> cover how changes to Max are announced.
        </p>
      </article>
    </PublicFrame>
  );
}
