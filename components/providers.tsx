"use client";

import type { ReactNode } from "react";
import { Tooltip } from "radix-ui";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { useAuth } from "@clerk/nextjs";
import { CLOUD, CONVEX_URL } from "@/lib/config";
import { DoodleDefs } from "@/components/icons/Doodle";
import { ConfirmHost } from "@/components/ui";

const convex = CLOUD ? new ConvexReactClient(CONVEX_URL) : null;

/** The app's pages (workspace, shared and published pages, sign-in): data, tooltips, toasts, dialogs. */
export function AppProviders({ children }: { children: ReactNode }) {
  const inner = (
    <Tooltip.Provider delayDuration={400} skipDelayDuration={200}>
      <DoodleDefs />
      {children}
      <ConfirmHost />
    </Tooltip.Provider>
  );
  if (convex) {
    return (
      <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
        {inner}
      </ConvexProviderWithClerk>
    );
  }
  return inner;
}
