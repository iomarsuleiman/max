/**
 * The analytics editor block ("chart"): a typed query over one database, stored as block props
 * (database, view and property ids, never data), and run by analytics.query for each viewer.
 */
export const CHART_BLOCK_DEFAULTS = {
  title: "",
  databaseId: "",
  viewId: "",
  chart: "bar",
  groupBy: "",
  seriesBy: "",
  dateBucket: "month",
  aggregate: "count",
  valueProperty: "",
  sort: "default",
  hideEmpty: false,
} as const;

export type ChartBlockProps = { -readonly [K in keyof typeof CHART_BLOCK_DEFAULTS]: (typeof CHART_BLOCK_DEFAULTS)[K] extends boolean ? boolean : string };

/** The analytics.query arguments a chart block's props describe (empty strings mean unset). */
export function chartQueryOf(p: ChartBlockProps) {
  const opt = (v: string) => (v ? v : undefined);
  return {
    databaseId: p.databaseId,
    viewId: opt(p.viewId),
    chart: p.chart,
    groupBy: p.chart === "number" ? undefined : opt(p.groupBy),
    seriesBy: p.chart === "stacked_bar" || p.chart === "grouped_bar" || p.chart === "line" || p.chart === "area" ? opt(p.seriesBy) : undefined,
    dateBucket: p.dateBucket,
    aggregate: p.aggregate,
    valueProperty: p.aggregate === "count" || p.aggregate === "percent" ? undefined : opt(p.valueProperty),
    sort: p.sort,
    hideEmpty: p.hideEmpty || undefined,
  };
}
