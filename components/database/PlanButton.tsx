"use client";

import { useState } from "react";
import { ListChecks } from "@/components/icons";
import { IconButton, Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui";
import { ClipboardList } from "@/components/icons";
import { ProjectOverviewDialog, TaskFeaturesDialog } from "./TaskPanels";

/** Tasks and projects tools for a database: add task features, or see project progress. */
export function PlanButton({ databaseId }: { databaseId: string }) {
  const [open, setOpen] = useState<"features" | "overview" | null>(null);
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <IconButton label="Tasks and projects"><ListChecks className="size-4" /></IconButton>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem icon={<ListChecks />} onSelect={() => setOpen("features")}>Task features…</MenuItem>
          <MenuItem icon={<ClipboardList />} onSelect={() => setOpen("overview")}>Project overview…</MenuItem>
        </MenuContent>
      </Menu>
      {open === "features" && <TaskFeaturesDialog databaseId={databaseId} onClose={() => setOpen(null)} />}
      {open === "overview" && <ProjectOverviewDialog databaseId={databaseId} onClose={() => setOpen(null)} />}
    </>
  );
}
