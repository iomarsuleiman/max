import type { ReactNode } from "react";
import Link from "next/link";
import { REPO_URL } from "@/lib/config";
import { Fraunces } from "next/font/google";
import { BrandFooter } from "./BrandFooter";
import { SiteHeader } from "./SiteHeader";

const serif = Fraunces({ subsets: ["latin"], display: "swap", weight: ["600"], variable: "--font-landing-serif" });

export function PublicFrame({ children }: { children: ReactNode }) {
  return (
    <div className={`${serif.variable} paper-grain flex min-h-dvh flex-col bg-canvas`}>
      <SiteHeader />
      <main className="flex-1">{children}</main>
      <BrandFooter />
      <footer className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-4 px-4 py-8 text-xs text-fg-3 sm:px-6 [&>a]:py-1.5">
        <span>© {new Date().getFullYear()} Max</span>
        <Link href="/privacy" className="hover:text-fg-2">Privacy</Link>
        <Link href="/terms" className="hover:text-fg-2">Terms</Link>
        <Link href="/feedback-policy" className="hover:text-fg-2">Feedback policy</Link>
        <Link href="/support" className="hover:text-fg-2">Support</Link>
        <Link href="/product/forms" className="hover:text-fg-2">Forms</Link>
        <Link href="/product/quizzes" className="hover:text-fg-2">Quizzes</Link>
        <Link href="/product/exams" className="hover:text-fg-2">Exams</Link>
        <Link href="/product/analytics" className="hover:text-fg-2">Charts</Link>
        <Link href="/integrations" className="hover:text-fg-2">Integrations</Link>
        <Link href="/docs" className="hover:text-fg-2">Guides</Link>
        <Link href="/connect" className="hover:text-fg-2">Connect an assistant</Link>
        <Link href="/docs/api" className="hover:text-fg-2">API</Link>
        <a href={REPO_URL} className="hover:text-fg-2" rel="noreferrer" target="_blank">Source code (AGPL-3.0)</a>
      </footer>
    </div>
  );
}
