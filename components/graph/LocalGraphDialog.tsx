"use client";

import dynamic from "next/dynamic";
import { Dialog } from "@/components/ui";

const GraphView = dynamic(() => import("./GraphView").then((m) => m.GraphView), { ssr: false });

/** A page's local graph: the page, what it links to, what links to it, and its sub-pages. */
export function LocalGraphDialog({ pageId, open, onOpenChange }: { pageId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Local graph"
      description="Pages linked to and from this one. Raise the depth in graph settings to see further."
      size="xl"
      className="h-[min(80dvh,720px)]"
      bodyClassName="mt-4 flex overflow-hidden border-t border-line px-0 py-0"
    >
      <GraphView pageId={pageId} compact />
    </Dialog>
  );
}
