"use client";

import type { ReactNode } from "react";
import { ThemeProvider } from "next-themes";
import { usePathname } from "next/navigation";
import { ThemedToaster } from "./ThemedToaster";

/**
 * Root theme and a single toast host, independent of auth and workspace route groups.
 * Marketing routes don't mount the toast host or the workspace providers.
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

