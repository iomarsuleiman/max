import { BrandFooter } from "./BrandFooter";
import { FooterLinks } from "./FooterLinks";
import { Fraunces } from "next/font/google";

import Link from "next/link";
import { CLOUD, REPO_URL } from "@/lib/config";
import { TAGLINE } from "@/lib/marketing/pages";
import { PlayfulLogo } from "@/components/brand/PlayfulLogo";
import { OpenMaxLink } from "./OpenMaxLink";
import { MadeForYourMind } from "./MadeForYourMind";
import { Anywhere } from "./Anywhere";
import { Together } from "./Together";
import { GoodQuestions } from "./GoodQuestions";

const heroFont = Fraunces({ subsets: ["latin"], display: "swap", weight: ["600"], variable: "--font-landing-serif" });

/** The landing follows the OS palette independently of saved workspace preferences. No navbar here: the hero is the way in. */
export function LandingContent({ signedIn }: { signedIn: boolean }) {
  const openMaxHref = signedIn || !CLOUD ? "/home" : "/sign-up";
  return (
    <div className={`${heroFont.variable} landing-system paper-grain bg-canvas text-fg`}>
      <main>
        <section className="mx-auto flex min-h-svh max-w-5xl flex-col items-center justify-center px-6 py-20 text-center">
          <PlayfulLogo />
          <div className="landing-hero-copy">
            <h1 className="landing-headline mt-4 max-w-4xl text-[44px] leading-[1.05] font-semibold tracking-[-.035em] text-balance sm:text-7xl lg:text-[84px]">
              {TAGLINE}.
            </h1>
            <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-balance text-fg-2 sm:text-xl">
              Notes, databases, forms and websites in one calm place. Claude and ChatGPT can work in it too, with your permission.
            </p>
            <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
              <OpenMaxLink
                href={openMaxHref}
                className="landing-action joy-press inline-flex min-h-12 items-center justify-center rounded-full px-7 py-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current"
              >
                {openMaxHref === "/home" ? "Open Max" : "Start free"}
              </OpenMaxLink>
              <a
                href={REPO_URL}
                className="joy-press inline-flex min-h-12 items-center justify-center rounded-full border border-line px-7 py-3 text-sm font-medium text-fg hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current"
              >
                View the code
              </a>
            </div>
            <p className="mt-5 text-sm text-fg-3">
              <Link href="/pricing" className="underline-offset-4 hover:underline">Free, with no paid plan</Link> · Open source (MIT)
            </p>
          </div>
        </section>
        <MadeForYourMind openMaxHref={openMaxHref} />
        <GoodQuestions />
        <Together />
        <Anywhere openMaxHref={openMaxHref} />
      </main>
      <footer>
        <BrandFooter />
        <FooterLinks />
      </footer>
    </div>
  );
}
