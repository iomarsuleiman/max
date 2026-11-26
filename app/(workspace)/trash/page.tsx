"use client";

import { Topbar } from "@/components/workspace/Topbar";
import { TrashPanel } from "@/components/workspace/TrashPanel";

export default function TrashPage() {
  return (
    <>
      <Topbar crumbs={[{ href: "/trash", title: "Trash" }]} />
      <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className="mx-auto w-full min-w-0 max-w-2xl px-4 py-8">
          <h1 className="mb-1 text-2xl font-semibold tracking-tight">Trash</h1>
          <p className="mb-4 text-[13.5px] text-fg-2">Deleted pages stay here until you delete them permanently or empty the trash. Restoring a page brings back everything that was inside it.</p>
          <div className="min-w-0 max-w-full overflow-hidden rounded-lg border border-line bg-surface">
            <TrashPanel />
          </div>
        </div>
      </div>
    </>
  );
}
