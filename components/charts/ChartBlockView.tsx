"use client";

import { useState } from "react";
import { BarChart3, Download, Settings2 } from "lucide-react";
import { Button, Popover, Select, Skeleton, cn } from "@/components/ui";
import { useOp } from "@/lib/client/data";
import { CHART_BLOCK_DEFAULTS, chartQueryOf, type ChartBlockProps } from "@/lib/domain/charts";
import type { DatabaseView, PropertyDef } from "@/lib/domain/types";
import { Chart, chartCsv, type ChartData } from "./Chart";

const CHARTS = [
  { value: "bar", label: "Bar" },
  { value: "horizontal_bar", label: "Horizontal bar" },
  { value: "stacked_bar", label: "Stacked bar" },
  { value: "grouped_bar", label: "Grouped bar" },
  { value: "line", label: "Line" },
  { value: "area", label: "Area" },
  { value: "donut", label: "Donut" },
  { value: "number", label: "Number" },
];
const AGGREGATES = [
  { value: "count", label: "Count rows" },
  { value: "percent", label: "Percent of rows" },
  { value: "count_distinct", label: "Count distinct" },
  { value: "sum", label: "Sum" },
  { value: "average", label: "Average" },
  { value: "min", label: "Minimum" },
  { value: "max", label: "Maximum" },
];
const BUCKETS = [{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }, { value: "year", label: "Year" }];
const SORTS = [{ value: "default", label: "Natural order" }, { value: "value_desc", label: "Largest first" }, { value: "value_asc", label: "Smallest first" }, { value: "label", label: "A → Z" }];
const GROUPABLE = new Set(["title", "text", "number", "select", "multi_select", "status", "checkbox", "date", "url", "email", "phone", "person", "formula", "rollup", "created_time", "updated_time"]);
const NUMERIC = new Set(["number", "formula", "rollup"]);
const DATES = new Set(["date", "created_time", "updated_time"]);

/**
 * The analytics block: a chart over one database, recomputed live for each viewer from the rows
 * they can read. Its settings are stored as block props (ids only).
 */
export function ChartBlockView({ props, databases, editable, onChange }: { props: ChartBlockProps; databases: { id: string; title: string }[]; editable: boolean; onChange: (patch: Partial<ChartBlockProps>) => void }) {
  const p = { ...CHART_BLOCK_DEFAULTS, ...props } as ChartBlockProps;
  const schema = useOp<{ properties: PropertyDef[]; views: DatabaseView[] }>("databases.get", p.databaseId ? { databaseId: p.databaseId } : "skip");
  const needsGroup = p.chart !== "number" && !p.groupBy;
  const needsValue = (p.aggregate !== "count" && p.aggregate !== "percent") && !p.valueProperty;
  const ready = !!p.databaseId && !needsGroup && !needsValue;
  const q = useOp<ChartData>("analytics.query", ready ? chartQueryOf(p) : "skip");
  const [open, setOpen] = useState(!p.databaseId && editable);
  const properties = schema.data?.properties ?? [];
  const group = properties.find((x) => x.id === p.groupBy);

  const settings = (
    <div className="grid w-[300px] gap-3 p-3 text-[13px]">
      <label className="grid gap-1">
        <span className="font-medium">Title</span>
        <input className="h-8 rounded-md bg-surface-2 px-2 outline-none focus:shadow-[0_0_0_2px_var(--accent)]" value={p.title} placeholder="Chart title" onChange={(e) => onChange({ title: e.target.value.slice(0, 120) })} />
      </label>
      <Row label="Database">
        <Select label="Database" size="sm" variant="filled" value={p.databaseId} placeholder="Choose…" onChange={(v) => onChange({ databaseId: v, viewId: "", groupBy: "", seriesBy: "", valueProperty: "" })} options={databases.map((d) => ({ value: d.id, label: d.title || "Untitled" }))} />
      </Row>
      {p.databaseId && (
        <>
          <Row label="View">
            <Select label="View" size="sm" variant="filled" value={p.viewId || "__all"} onChange={(v) => onChange({ viewId: v === "__all" ? "" : v })} options={[{ value: "__all", label: "All rows" }, ...(schema.data?.views ?? []).map((v) => ({ value: v.id, label: v.name }))]} />
          </Row>
          <Row label="Chart">
            <Select label="Chart type" size="sm" variant="filled" value={p.chart} onChange={(v) => onChange({ chart: v })} options={CHARTS} />
          </Row>
          {p.chart !== "number" && (
            <Row label={p.chart === "line" || p.chart === "area" ? "X axis" : "Group by"}>
              <Select label="Group by" size="sm" variant="filled" value={p.groupBy} placeholder="Choose…" onChange={(v) => onChange({ groupBy: v })} options={properties.filter((x) => GROUPABLE.has(x.type)).map((x) => ({ value: x.id, label: x.name }))} />
            </Row>
          )}
          {group && DATES.has(group.type) && (
            <Row label="By">
              <Select label="Date grouping" size="sm" variant="filled" value={p.dateBucket} onChange={(v) => onChange({ dateBucket: v })} options={BUCKETS} />
            </Row>
          )}
          {["stacked_bar", "grouped_bar", "line", "area"].includes(p.chart) && (
            <Row label="Split by">
              <Select label="Split by" size="sm" variant="filled" value={p.seriesBy || "__none"} onChange={(v) => onChange({ seriesBy: v === "__none" ? "" : v })} options={[{ value: "__none", label: "Nothing" }, ...properties.filter((x) => GROUPABLE.has(x.type) && x.id !== p.groupBy && !DATES.has(x.type)).map((x) => ({ value: x.id, label: x.name }))]} />
            </Row>
          )}
          <Row label="Show">
            <Select label="Calculation" size="sm" variant="filled" value={p.aggregate} onChange={(v) => onChange({ aggregate: v })} options={AGGREGATES} />
          </Row>
          {p.aggregate !== "count" && p.aggregate !== "percent" && (
            <Row label="Of">
              <Select label="Measured property" size="sm" variant="filled" value={p.valueProperty} placeholder="Choose…" onChange={(v) => onChange({ valueProperty: v })} options={properties.filter((x) => (p.aggregate === "count_distinct" ? GROUPABLE.has(x.type) : NUMERIC.has(x.type))).map((x) => ({ value: x.id, label: x.name }))} />
            </Row>
          )}
          {p.chart !== "number" && (
            <>
              <Row label="Order">
                <Select label="Order" size="sm" variant="filled" value={p.sort} onChange={(v) => onChange({ sort: v })} options={SORTS} />
              </Row>
              <label className="flex items-center gap-2"><input type="checkbox" checked={p.hideEmpty} onChange={(e) => onChange({ hideEmpty: e.target.checked })} /> Hide rows with no value</label>
            </>
          )}
        </>
      )}
    </div>
  );

  const download = () => {
    if (!q.data) return;
    const url = URL.createObjectURL(new Blob([chartCsv(q.data)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(p.title || "chart").replace(/[^\w-]+/g, "-")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-chart group/chart w-full rounded-xl bg-surface px-4 py-3 shadow-[0_0_0_1px_var(--line)]" contentEditable={false}>
      <div className="mb-2 flex items-center gap-2">
        <BarChart3 className="size-4 text-fg-3" aria-hidden />
        <h3 className="min-w-0 flex-1 truncate text-[14px] font-semibold">{p.title || (group ? `By ${group.name}` : "Chart")}</h3>
        {q.data && <button type="button" aria-label="Download as CSV" title="Download as CSV" onClick={download} className="grid size-7 place-items-center rounded-md text-fg-3 opacity-0 hover:bg-hover hover:text-fg focus:opacity-100 group-hover/chart:opacity-100"><Download className="size-3.5" /></button>}
        {editable && (
          <Popover open={open} onOpenChange={setOpen} align="end" trigger={<button type="button" aria-label="Chart settings" className={cn("grid size-7 place-items-center rounded-md text-fg-3 hover:bg-hover hover:text-fg", !open && p.databaseId && "opacity-0 focus:opacity-100 group-hover/chart:opacity-100")}><Settings2 className="size-3.5" /></button>}>
            {settings}
          </Popover>
        )}
      </div>
      {!p.databaseId ? (
        <div className="grid place-items-center gap-2 py-8 text-center text-[13px] text-fg-3">
          Chart any database: pick one, then what to group by.
          {editable && <Button size="sm" onClick={() => setOpen(true)}>Set up chart</Button>}
        </div>
      ) : schema.error || q.error ? (
        <p className="py-6 text-center text-[13px] text-fg-3">{(q.error ?? schema.error)!.code === "FORBIDDEN" || (q.error ?? schema.error)!.code === "NOT_FOUND" ? "You don't have access to this chart's data." : (q.error ?? schema.error)!.message}</p>
      ) : !ready ? (
        <p className="py-6 text-center text-[13px] text-fg-3">{needsGroup ? "Choose what to group by." : "Choose which property to measure."}</p>
      ) : !q.data ? (
        <Skeleton className="h-48" />
      ) : (
        <Chart data={q.data} title={p.title} />
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[84px_1fr] items-center gap-2">
      <span className="text-fg-2">{label}</span>
      {children}
    </div>
  );
}
