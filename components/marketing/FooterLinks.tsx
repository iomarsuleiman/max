import Link from "next/link";
import { REPO_URL } from "@/lib/config";

const LINKS: [string, string][] = [
  ["/pricing", "Pricing"],
  ["/product/forms", "Forms"],
  ["/product/quizzes", "Quizzes"],
  ["/product/exams", "Exams"],
  ["/product/analytics", "Charts"],
  ["/integrations", "Integrations"],
  ["/docs", "Guides"],
  ["/connect", "Connect an assistant"],
  ["/docs/api", "API"],
  ["/support", "Support"],
  ["/privacy", "Privacy"],
  ["/terms", "Terms"],
  ["/feedback-policy", "Feedback policy"],
];

/** Links to every public section, at the foot of the landing and the other public pages. */
export function FooterLinks() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-4 px-4 py-8 text-xs text-fg-3 sm:px-6 [&>a]:py-1.5">
      <span>© {new Date().getFullYear()} Max</span>
      {LINKS.map(([href, label]) => (
        <Link key={href} href={href} className="hover:text-fg-2">{label}</Link>
      ))}
      <a href={REPO_URL} className="hover:text-fg-2" rel="noreferrer" target="_blank">Source code (MIT)</a>
    </div>
  );
}
