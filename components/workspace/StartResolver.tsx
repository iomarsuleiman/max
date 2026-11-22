"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { FilePlus2 } from "@/components/icons";
import { Button, EmptyState, Spinner } from "@/components/ui";
import { compareRank } from "@/lib/domain/rank";
import { pageHref } from "@/lib/pageUrl";
import { useOp, useRequestScope } from "@/lib/client/data";
import type { PageGetResult } from "@/lib/client/types";
import { rememberedPage } from "@/lib/client/workspace";
import { notifyError, useWorkspace } from "./context";
import { Topbar } from "./Topbar";

/**
 * Opening Max lands on the page you were last on, like Notion; with none, your first page.
 * With no pages at all it offers to make one. There is no separate home screen.
 */
export function StartResolver() {
  const ws = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const workspaceId = useRequestScope()?.workspaceId ?? null;
  const [previousPage] = useState(() => rememberedPage(workspaceId));
  const [creating, setCreating] = useState(false);
  const { settings, tree } = ws;
  const inTree = previousPage ? ws.byId.get(previousPage) : undefined;
  // Records and pages nested in them can be opened directly but are absent from the sidebar tree.
  const saved = useOp<PageGetResult>("pages.get", tree && previousPage && !inTree ? { id: previousPage } : "skip");
  const savedPage = saved.data?.page;
  const lastPage = settings?.lastPageId ? ws.byId.get(settings.lastPageId) : undefined;
  const first = tree?.filter((p) => !p.parentId).sort((a, b) => compareRank(a.rank, b.rank))[0];
  const target = settings && tree && !saved.isLoading
    ? (inTree ?? (savedPage && !savedPage.archivedAt ? savedPage : undefined) ?? lastPage ?? first ?? null)
    : undefined;

  useEffect(() => {
    if (!target) return;
    const qs = params.toString();
    router.replace(`${pageHref(target._id, target.title)}${qs ? `?${qs}` : ""}`);
  }, [target, params, router]);

  const create = async () => {
    setCreating(true);
    try {
      await ws.createPage();
    } catch (err) {
      notifyError(err, "Couldn't create a page.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      <Topbar crumbs={[]} />
      <div className="grid flex-1 place-items-center">
        {target === null ? (
          <EmptyState icon={<FilePlus2 className="size-5" />} title="No pages yet" body="Start with a blank page, pick a template, or import from Notion.">
            <Button variant="primary" pending={creating} onClick={create}>
              New page
            </Button>
          </EmptyState>
        ) : (
          <Spinner label="Opening your last page" />
        )}
      </div>
    </>
  );
}
