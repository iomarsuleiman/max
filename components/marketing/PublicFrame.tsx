import type { ReactNode } from "react";
import { Fraunces } from "next/font/google";
import { BrandFooter } from "./BrandFooter";
import { FooterLinks } from "./FooterLinks";
import { SiteHeader } from "./SiteHeader";

const serif = Fraunces({ subsets: ["latin"], display: "swap", weight: ["600"], variable: "--font-landing-serif" });

export function PublicFrame({ children }: { children: ReactNode }) {
  return (
    <div className={`${serif.variable} paper-grain flex min-h-dvh flex-col bg-canvas`}>
      <SiteHeader />
      <main className="flex-1">{children}</main>
      <BrandFooter />
      <footer><FooterLinks /></footer>
    </div>
  );
}
