"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { rememberLogoReturn } from "@/lib/client/logoMotion";

/** "Open Max" on the landing: going into the workspace, the butterfly flies back to the sidebar. */
export function OpenMaxLink(props: ComponentProps<typeof Link>) {
  const intoApp = typeof props.href === "string" && props.href.startsWith("/home");
  return (
    <Link
      {...props}
      prefetch={intoApp ? true : props.prefetch}
      onNavigate={(e) => {
        props.onNavigate?.(e);
        if (intoApp) rememberLogoReturn();
      }}
    />
  );
}
