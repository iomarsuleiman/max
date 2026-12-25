"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { pageHref } from "@/lib/pageUrl";
import { useOpenIntent } from "@/lib/client/intent";

const NO_HOVER = typeof window !== "undefined" && window.matchMedia("(hover: none)").matches;

/**
 * A link to a page of yours. Lists hold dozens of these, so being on screen fetches nothing;
 * the page is warmed once someone is about to open it (see useOpenIntent). A tap gives no such
 * notice, so `navigation` links (the sidebar's) are ready ahead of time on touch screens.
 */
export function PageLink({ id, title, kind, tooltip, navigation = false, ...props }: { id: string; title?: string | null; kind?: string; tooltip?: string; navigation?: boolean } & Omit<ComponentProps<typeof Link>, "href" | "prefetch" | "id" | "title" | "onPointerEnter" | "onPointerLeave" | "onPointerDown" | "onFocus">) {
  const { likely, handlers } = useOpenIntent(id, kind);
  // `true` fetches the whole route, not just its loading shell, so opening it needs no round trip.
  return <Link href={pageHref(id, title)} prefetch={likely || (navigation && NO_HOVER)} title={tooltip} {...handlers} {...props} />;
}
