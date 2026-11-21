"use client";

import { useState } from "react";
import { toast } from "sonner";
import { PenLine } from "@/components/icons";
import { Button, Input, Popover, Select } from "@/components/ui";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import type { PropertyDef } from "@/lib/domain/types";
import { usePeople } from "./cells";

const EDITABLE = new Set(["select", "status", "multi_select", "person", "date", "checkbox", "text", "number", "url"]);

/** Sets one property on every selected row at once: reassign, reschedule, change status. All or nothing. */
export function BulkEdit({ ids, properties, onDone }: { ids: string[]; properties: PropertyDef[]; onDone: () => void }) {
  const ws = useWorkspace();
  const people = usePeople();
  const editable = properties.filter((p) => EDITABLE.has(p.type));
  const [propId, setPropId] = useState(editable[0]?.id ?? "");
  const [value, setValue] = useState("");
  const prop = editable.find((p) => p.id === propId);
  if (!prop) return null;
  const save = async () => {
    const v = prop.type === "checkbox" ? value === "true" : prop.type === "number" ? Number(value) : prop.type === "person" || prop.type === "multi_select" ? (value ? [value] : []) : value || null;
    try {
      await ws.call("records.updateMany", { ids, values: { [prop.id]: v } });
      toast.success(`Updated ${ids.length} row${ids.length === 1 ? "" : "s"}`);
      onDone();
    } catch (e) {
      notifyError(e);
    }
  };
  return (
    <Popover
      trigger={
        <button type="button" className="inline-flex h-7 items-center gap-1.5 rounded px-2 hover:bg-hover">
          <PenLine className="size-3.5" /> Edit
        </button>
      }
    >
      <div className="grid w-64 gap-2 p-3">
        <Select label="Property" size="sm" variant="filled" value={prop.id} onChange={(id) => (setPropId(id), setValue(""))} options={editable.map((p) => ({ value: p.id, label: p.name }))} />
        {prop.options ? (
          <Select label="Value" size="sm" variant="filled" value={value} onChange={setValue} options={[{ value: "", label: "Empty" }, ...prop.options.map((o) => ({ value: o.id, label: o.name }))]} />
        ) : prop.type === "person" ? (
          <Select label="Person" size="sm" variant="filled" value={value} onChange={setValue} options={[{ value: "", label: "Nobody" }, ...people.map((p) => ({ value: p.id, label: p.name }))]} />
        ) : prop.type === "checkbox" ? (
          <Select label="Value" size="sm" variant="filled" value={value || "false"} onChange={setValue} options={[{ value: "true", label: "Checked" }, { value: "false", label: "Unchecked" }]} />
        ) : (
          <Input type={prop.type === "date" ? "date" : prop.type === "number" ? "number" : "text"} value={value} onChange={(e) => setValue(e.target.value)} aria-label="Value" className="h-8" />
        )}
        <Button size="sm" variant="primary" onClick={save}>Apply to {ids.length}</Button>
      </div>
    </Popover>
  );
}
