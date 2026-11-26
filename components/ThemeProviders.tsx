"use client";

import type { ReactNode } from "react";
import { ThemeProvider } from "next-themes";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";

const ThemedToaster = dynamic(() => import("./ThemedToaster").then((m) => m.ThemedToaster), { ssr: false });

/**
 * Every page: just the theme. The landing, invitations, Privacy and Connect need nothing else, so
 * they don't download the sign-in, database or dialog code (see AppProviders).
 */
export function ThemeProviders({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const appPage = pathname !== "/" && pathname !== "/welcome";
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange storageKey="max:theme">
      {children}
      {appPage && <ThemedToaster />}
    </ThemeProvider>
  );
}

