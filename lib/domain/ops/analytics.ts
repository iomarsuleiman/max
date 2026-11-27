import { z } from "zod";
import { MaxError } from "../errors";
import type { OptionColor, PageRow, PropertyDef } from "../types";
import { defineOp, id } from "./define";
import { displayValue, filterInput, resolveDatabaseRows } from "./databases";
import { people } from "./people";

/**
 * Charts over any database the viewer can read (the analytics editor block, dashboards, form
 * results, MCP). The query is a typed configuration of property ids, never raw code, and runs on
 * the same visibility-filtered rows as databases.query, so a chart can't count rows its viewer
 * couldn't open.
 */

export const CHART_TYPES = ["bar", "horizontal_bar", "stacked_bar", "grouped_bar", "line", "area", "donut", "number"] as const;
export const AGGREGATES = ["count", "count_distinct", "sum", "average", "min", "max", "percent"] as const;
export const DATE_BUCKETS = ["day", "week", "month", "year"] as const;
export const CHART_SORTS = ["default", "value_desc", "value_asc", "label"] as const;
export type ChartType = (typeof CHART_TYPES)[number];
export type Aggregate = (typeof AGGREGATES)[number];

export const ANALYTICS_LIMITS = { groups: 50, series: 12 };

const GROUPABLE = new Set(["title", "text", "number", "select", "multi_select", "status", "checkbox", "date", "url", "email", "phone", "person", "formula", "rollup", "created_time", "updated_time"]);
const DATE_TYPES = new Set(["date", "created_time", "updated_time"]);
const NUMERIC_FNS = new Set<Aggregate>(["sum", "average", "min", "max"]);

export const chartQueryInput = z.object({
  databaseId: id,
  viewId: z.string().max(64).nullable().optional().describe("Apply a saved view's filters first."),
  chart: z.enum(CHART_TYPES).optional(),
  groupBy: z.string().max(64).nullable().optional().describe("Property id to group rows by (bars, lines, donut). Omit for a single number."),
  seriesBy: z.string().max(64).nullable().optional().describe("Second property id to split each group (stacked and grouped bars, multi-line)."),
  dateBucket: z.enum(DATE_BUCKETS).optional().describe("How date properties group: day, week, month or year."),
  aggregate: z.enum(AGGREGATES).optional().describe("count (default), count_distinct, sum, average, min, max, or percent of rows."),
  valueProperty: z.string().max(64).nullable().optional().describe("Property id measured by count_distinct, sum, average, min and max."),
  filters: z.array(filterInput).max(20).optional(),
  sort: z.enum(CHART_SORTS).optional(),
  limit: z.number().int().min(1).max(ANALYTICS_LIMITS.groups).optional(),
  hideEmpty: z.boolean().optional().describe("Leave out the group of rows with no value."),
});
export type ChartQuery = z.infer<typeof chartQueryInput>;

interface GroupKey {
  key: string;
  label: string;
  color: OptionColor | null;
  /** Position for the default order (option order, or chronological). */
  order: number | string;
}

const EMPTY: GroupKey = { key: "__empty", label: "No value", color: "gray", order: "￿" };

function bucketDate(raw: unknown, bucket: (typeof DATE_BUCKETS)[number]): string | null {
  const t = typeof raw === "number" ? raw : typeof raw === "string" ? Date.parse(raw.length === 10 ? `${raw}T00:00:00Z` : raw) : NaN;
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  if (bucket === "year") return String(d.getUTCFullYear());
  if (bucket === "month") return d.toISOString().slice(0, 7);
  if (bucket === "week") {
    const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)));
    return monday.toISOString().slice(0, 10);
  }
  return d.toISOString().slice(0, 10);
}

/** The groups one row belongs to for a property (several for multi-select and people). */
function keysFor(prop: PropertyDef, row: PageRow, bucket: (typeof DATE_BUCKETS)[number], names: Map<string, string>): GroupKey[] {
  const raw = prop.type === "title" ? row.title : prop.type === "created_time" ? row.createdAt : prop.type === "updated_time" ? row.updatedAt : row.values?.[prop.id];
  if (raw === null || raw === undefined || raw === "" || (Array.isArray(raw) && !raw.length)) return prop.type === "checkbox" ? [{ key: "false", label: "Unchecked", color: "gray", order: 1 }] : [EMPTY];
  switch (prop.type) {
    case "select":
    case "status":
    case "multi_select": {
      const ids = Array.isArray(raw) ? raw : [String(raw)];
      return ids.map((oid) => {
        const i = prop.options?.findIndex((o) => o.id === oid) ?? -1;
        const o = i >= 0 ? prop.options![i] : null;
        return o ? { key: o.id, label: o.name, color: o.color, order: i } : EMPTY;
      });
    }
    case "person":
      return (Array.isArray(raw) ? raw : [String(raw)]).map((pid) => ({ key: pid, label: names.get(pid) ?? "Someone", color: null, order: names.get(pid) ?? pid }));
    case "checkbox":
      return raw === true ? [{ key: "true", label: "Checked", color: "green", order: 0 }] : [{ key: "false", label: "Unchecked", color: "gray", order: 1 }];
    case "date":
    case "created_time":
    case "updated_time": {
      const k = bucketDate(raw, bucket);
      return k ? [{ key: k, label: k, color: null, order: k }] : [EMPTY];
    }
    default: {
      const shown = displayValue(prop, raw as never, row);
      if (shown === null || shown === "") return [EMPTY];
      const label = String(shown).slice(0, 120);
      return [{ key: label.toLowerCase(), label, color: null, order: typeof shown === "number" ? shown : label.toLowerCase() }];
    }
  }
}

function numberOf(prop: PropertyDef | undefined, row: PageRow): number | null {
  if (!prop) return null;
  const raw = prop.type === "created_time" ? row.createdAt : prop.type === "updated_time" ? row.updatedAt : row.values?.[prop.id];
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  return Number.isFinite(n) ? n : null;
}

function distinctOf(prop: PropertyDef | undefined, row: PageRow): string[] {
  if (!prop) return [];
  const raw = prop.type === "title" ? row.title : row.values?.[prop.id];
  if (raw === null || raw === undefined || raw === "") return [];
  return (Array.isArray(raw) ? raw : [raw]).map(String);
}

/** Reduces the rows of one group to a value. */
function reduce(fn: Aggregate, rows: PageRow[], value: PropertyDef | undefined, total: number): number | null {
  switch (fn) {
    case "count":
      return rows.length;
    case "percent":
      return total ? Math.round((rows.length / total) * 1000) / 10 : 0;
    case "count_distinct":
      return new Set(rows.flatMap((r) => distinctOf(value, r))).size;
    default: {
      const nums = rows.map((r) => numberOf(value, r)).filter((n): n is number => n !== null);
      if (!nums.length) return fn === "sum" ? 0 : null;
      const round = (n: number) => Math.round(n * 100) / 100;
      if (fn === "sum") return round(nums.reduce((a, b) => a + b, 0));
      if (fn === "average") return round(nums.reduce((a, b) => a + b, 0) / nums.length);
      if (fn === "min") return Math.min(...nums);
      return Math.max(...nums);
    }
  }
}

export async function runChartQuery(ctx: Parameters<typeof resolveDatabaseRows>[0], input: ChartQuery) {
  const { props, rows } = await resolveDatabaseRows(ctx, { databaseId: input.databaseId, viewId: input.viewId ?? undefined, filters: input.filters });
  const propById = new Map(props.map((p) => [p.id, p]));
  const fn = input.aggregate ?? "count";
  const chart = input.chart ?? (input.groupBy ? "bar" : "number");
  const bucket = input.dateBucket ?? "month";
  const value = input.valueProperty ? propById.get(input.valueProperty) : undefined;
  if ((NUMERIC_FNS.has(fn) || fn === "count_distinct") && !value) throw new MaxError("VALIDATION", "Choose which property to measure for that calculation.");
  if (NUMERIC_FNS.has(fn) && value && !["number", "formula", "rollup", "created_time", "updated_time"].includes(value.type)) throw new MaxError("VALIDATION", `"${value.name}" isn't a number property.`);
  const groupProp = input.groupBy ? propById.get(input.groupBy) : undefined;
  if (input.groupBy && (!groupProp || !GROUPABLE.has(groupProp.type))) throw new MaxError("VALIDATION", "That property can't group a chart.");
  const seriesProp = input.seriesBy ? propById.get(input.seriesBy) : undefined;
  if (input.seriesBy && (!seriesProp || !GROUPABLE.has(seriesProp.type))) throw new MaxError("VALIDATION", "That property can't split a chart.");
  const needsNames = groupProp?.type === "person" || seriesProp?.type === "person";
  const names = new Map<string, string>(needsNames ? (await people(ctx).catch(() => [])).map((p) => [p.id, p.name]) : []);
  const total = rows.length;
  if (chart === "number" || !groupProp) {
    return { chart, aggregate: fn, value: reduce(fn, rows, value, total), groups: [], series: [], rows: total, truncated: false };
  }
  const groups = new Map<string, { key: GroupKey; rows: PageRow[] }>();
  for (const row of rows) {
    for (const k of keysFor(groupProp, row, bucket, names)) {
      if (input.hideEmpty && k.key === EMPTY.key) continue;
      const g = groups.get(k.key) ?? { key: k, rows: [] };
      g.rows.push(row);
      groups.set(k.key, g);
    }
  }
  // Every option shows (even at zero) so a choice nobody picked still appears.
  if (groupProp.type === "select" || groupProp.type === "status" || groupProp.type === "multi_select") {
    groupProp.options?.forEach((o, i) => {
      if (!groups.has(o.id)) groups.set(o.id, { key: { key: o.id, label: o.name, color: o.color, order: i }, rows: [] });
    });
  }
  const sort = input.sort ?? "default";
  const chronological = DATE_TYPES.has(groupProp.type);
  let list = [...groups.values()].map((g) => ({ ...g, value: reduce(fn, g.rows, value, total) ?? 0 }));
  list.sort((a, b) => {
    if (sort === "value_desc") return b.value - a.value;
    if (sort === "value_asc") return a.value - b.value;
    if (sort === "label") return a.key.label.localeCompare(b.key.label, undefined, { numeric: true });
    if (a.key.key === EMPTY.key) return 1;
    if (b.key.key === EMPTY.key) return -1;
    if (chronological || typeof a.key.order === "number") return a.key.order < b.key.order ? -1 : a.key.order > b.key.order ? 1 : 0;
    return b.value - a.value;
  });
  const limit = input.limit ?? (chronological ? ANALYTICS_LIMITS.groups : 20);
  const truncated = list.length > limit;
  if (truncated) list = chronological ? list.slice(-limit) : list.slice(0, limit);
  let series: GroupKey[] = [];
  const bySeries = new Map<string, Map<string, number>>();
  if (seriesProp) {
    const seen = new Map<string, GroupKey>();
    for (const g of list) {
      const buckets = new Map<string, PageRow[]>();
      for (const row of g.rows) {
        for (const k of keysFor(seriesProp, row, bucket, names)) {
          seen.set(k.key, seen.get(k.key) ?? k);
          buckets.set(k.key, [...(buckets.get(k.key) ?? []), row]);
        }
      }
      bySeries.set(g.key.key, new Map([...buckets].map(([k, r]) => [k, reduce(fn, r, value, total) ?? 0])));
    }
    series = [...seen.values()].sort((a, b) => (a.key === EMPTY.key ? 1 : b.key === EMPTY.key ? -1 : a.order < b.order ? -1 : a.order > b.order ? 1 : 0)).slice(0, ANALYTICS_LIMITS.series);
  }
  return {
    chart,
    aggregate: fn,
    value: reduce(fn, rows, value, total),
    groups: list.map((g) => ({
      key: g.key.key,
      label: g.key.label,
      color: g.key.color,
      value: g.value,
      ...(seriesProp ? { series: Object.fromEntries(series.map((s) => [s.key, bySeries.get(g.key.key)?.get(s.key) ?? 0])) } : {}),
    })),
    series: series.map((s) => ({ key: s.key, label: s.label, color: s.color })),
    rows: total,
    truncated,
  };
}

export const analyticsQuery = defineOp({
  name: "analytics.query",
  kind: "query",
  title: "Chart a database",
  description:
    "Aggregates a database for a chart: groups rows by a property (date properties by day/week/month/year), optionally splits them by a second property, and counts or sums/averages/min/max a number property, or gives each group's percent of rows. Applies a saved view (viewId) and extra filters first. Only rows the caller can read are counted.",
  input: chartQueryInput,
  async run(ctx, input) {
    return runChartQuery(ctx, input);
  },
});
