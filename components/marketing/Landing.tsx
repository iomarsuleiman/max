import { BrandFooter } from "./BrandFooter";
import { FooterLinks } from "./FooterLinks";
import { Fraunces } from "next/font/google";

import { CLOUD } from "@/lib/config";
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
            <h1 className="landing-headline mt-4 max-w-5xl text-[64px] leading-[1.05] font-semibold tracking-[-.035em] sm:text-8xl lg:text-[104px]">
              Think together.
            </h1>
            {/* The main features, in one quiet line. */}
            <p className="landing-features mt-5" aria-label="Note, ask, collaborate and publish">
              <span>Note</span>
              <span aria-hidden>·</span>
              <span>Ask</span>
              <span aria-hidden>·</span>
              <span>Collaborate</span>
              <span aria-hidden>·</span>
              <span>Publish</span>
            </p>
            <OpenMaxLink
              href={openMaxHref}
              className="landing-action joy-press mt-10 inline-flex min-h-12 items-center justify-center rounded-full px-7 py-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current"
            >
              Open Max
            </OpenMaxLink>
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
