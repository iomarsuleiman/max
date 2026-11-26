"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useConvexAuth } from "convex/react";
import { Copy } from "@/components/icons";
import { toast } from "sonner";
import { useDuplicateShared } from "@/lib/client/data";
import { OpError } from "@/lib/client/errors";
import { pageTitle } from "@/lib/client/format";
import { CLOUD } from "@/lib/config";
import { pageHref } from "@/lib/pageUrl";
import { notifyError } from "@/components/workspace/context";

const useDuplicateAuth = CLOUD ? useConvexAuth : () => ({ isLoading: false, isAuthenticated: true });

function signInForDuplicate() {
  const url = new URL(window.location.href);
  url.searchParams.set("duplicate", "1");
  return `/sign-in?redirect_url=${encodeURIComponent(url.pathname + url.search + url.hash)}`;
}

/**
 * "Duplicate" on a page someone shared with you (or published): copies it, with its sub-pages,
 * into your own workspace and opens the copy. Arriving with ?duplicate=1 (from a published page)
 * starts it right away.
 */
export function DuplicateShared({ pageId, linkToken, site, className }: { pageId: string; linkToken: string | null; site?: string; className?: string }) {
  const duplicate = useDuplicateShared();
  const { isLoading, isAuthenticated } = useDuplicateAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  const run = async () => {
    if (isLoading) return;
    if (!isAuthenticated) {
      router.push(signInForDuplicate());
      return;
    }
    setBusy(true);
    try {
      const res = await duplicate(pageId, linkToken, site);
      toast.success(`Duplicated “${pageTitle(res.title)}” to your workspace${res.copied > 1 ? ` (${res.copied} pages)` : ""}`);
      router.push(pageHref(res.id, res.title));
    } catch (err) {
      if (CLOUD && err instanceof OpError && err.code === "UNAUTHENTICATED") router.push(signInForDuplicate());
      else notifyError(err, "Couldn't duplicate the page.");
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (started.current || isLoading) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("duplicate") !== "1") return;
    started.current = true;
    params.delete("duplicate");
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${params.size ? `?${params}` : ""}${window.location.hash}`);
    void run();
  });
  return (
    <button
      type="button"
      onClick={() => void run()}
      disabled={busy || isLoading}
      aria-label={busy ? "Duplicating page" : "Duplicate page"}
      aria-busy={busy}
      title="Copy this page and the pages inside it to your workspace"
      className={className ?? "inline-flex h-8 w-8 shrink-0 items-center justify-center gap-1.5 rounded-md sm:h-7 sm:w-auto sm:px-2 text-[13.5px] text-fg-2 hover:bg-hover hover:text-fg disabled:opacity-50"}
    >
      <Copy className="size-4 shrink-0" aria-hidden />
      <span className="hidden whitespace-nowrap sm:inline">{busy ? "Duplicating…" : "Duplicate"}</span>
    </button>
  );
}
