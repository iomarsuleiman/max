"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { OptionColor } from "@/lib/domain/types";

/** What analytics.query returns (lib/domain/ops/analytics.ts). */
export interface ChartData {
  chart: string;
  aggregate: string;
  value: number | null;
  groups: { key: string; label: string; color: OptionColor | null; value: number; series?: Record<string, number> }[];
  series: { key: string; label: string; color: OptionColor | null }[];
  rows: number;
  truncated: boolean;
}

/* Option colors keep their identity; groups without one take categorical slots in a fixed order. */
const OPTION_SLOT: Record<OptionColor, string> = { blue: "var(--series-1)", orange: "var(--series-2)", yellow: "var(--series-4)", pink: "var(--series-5)", green: "var(--series-6)", purple: "var(--series-7)", red: "var(--series-8)", gray: "var(--series-gray)", brown: "var(--series-brown)" };
const SLOTS = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--series-5)", "var(--series-6)", "var(--series-7)", "var(--series-8)"];

function colorFor(item: { color: OptionColor | null }, index: number) {
  return item.color ? OPTION_SLOT[item.color] : SLOTS[index % SLOTS.length];
}

export function formatValue(v: number | null | undefined, aggregate: string) {
  if (v === null || v === undefined) return "—";
  const n = Math.abs(v) >= 1000 ? v.toLocaleString("en", { maximumFractionDigits: 1 }) : String(Math.round(v * 100) / 100);
  return aggregate === "percent" ? `${n}%` : n;
}

/** Compact axis labels: 1.2k, 3.4M. */
function short(v: number) {
  const a = Math.abs(v);
  if (a >= 1e6) return `${Math.round(v / 1e5) / 10}M`;
  if (a >= 1e3) return `${Math.round(v / 100) / 10}k`;
  return String(Math.round(v * 100) / 100);
}

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

/** The element's rendered width, so SVG text stays at its real size in narrow columns. */
function useWidth<T extends HTMLElement>(fallback = 600) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(200, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

interface Tip {
  x: number;
  y: number;
  title: string;
  lines: { label: string; value: string; color?: string }[];
}

/** Renders any chart kind as SVG with hover tooltips, a legend, and a table view. */
export function Chart({ data, height = 220, title }: { data: ChartData; height?: number; title?: string }) {
  const [tip, setTip] = useState<Tip | null>(null);
  const [table, setTable] = useState(false);
  const [box, width] = useWidth<HTMLDivElement>();
  const titleId = useId();
  const multi = data.series.length > 0;
  if (data.chart === "number") {
    return (
      <div dir="ltr" className="max-chart grid gap-0.5 py-2" role="figure" aria-label={`${title ?? "Value"}: ${formatValue(data.value, data.aggregate)}`}>
        <span className="text-[34px] font-semibold leading-none tracking-tight tabular-nums">{formatValue(data.value, data.aggregate)}</span>
        <span className="text-[12px] text-fg-3">{data.rows.toLocaleString("en")} {data.rows === 1 ? "row" : "rows"}</span>
      </div>
    );
  }
  if (!data.groups.length || data.rows === 0) {
    return <div className="max-chart grid place-items-center rounded-lg text-[13px] text-fg-3" style={{ height: Math.min(height, 140) }}>No data yet</div>;
  }
  const legend = multi ? data.series.map((s, i) => ({ label: s.label, color: colorFor(s, i) })) : data.chart === "donut" ? data.groups.map((g, i) => ({ label: g.label, color: colorFor(g, i) })) : [];
  let body: ReactNode;
  switch (data.chart) {
    case "donut":
      body = <Donut data={data} height={height} onTip={setTip} />;
      break;
    case "horizontal_bar":
      body = <HBars data={data} onTip={setTip} />;
      break;
    case "line":
    case "area":
      body = <Lines data={data} width={width} height={height} area={data.chart === "area"} onTip={setTip} />;
      break;
    default:
      body = <Bars data={data} width={width} height={height} onTip={setTip} grouped={data.chart === "grouped_bar"} />;
  }
  return (
    <figure dir="ltr" className="max-chart relative m-0" aria-labelledby={title ? titleId : undefined} onMouseLeave={() => setTip(null)}>
      {title && <figcaption id={titleId} className="sr-only">{title}</figcaption>}
      <div ref={box}>{table ? <DataTable data={data} /> : body}</div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-fg-2">
        {legend.slice(0, 12).map((l) => (
          <span key={l.label} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px]" style={{ background: l.color }} aria-hidden />{l.label}</span>
        ))}
        {data.truncated && <span className="text-fg-3">Showing the top groups</span>}
        <button type="button" className="ms-auto rounded px-1 text-fg-3 underline-offset-2 hover:text-fg hover:underline" onClick={() => setTable((t) => !t)} aria-pressed={table}>{table ? "Show chart" : "View as table"}</button>
      </div>
      {tip && (
        <div role="status" className="pointer-events-none absolute z-20 min-w-32 rounded-lg bg-overlay px-2.5 py-2 text-[12px] shadow-pop" style={{ left: Math.max(0, tip.x), top: Math.max(0, tip.y - 8), transform: "translate(-50%, -100%)" }}>
          <p className="mb-1 font-medium text-fg">{tip.title}</p>
          {tip.lines.map((l) => (
            <p key={l.label} className="flex items-center gap-2 text-fg-2">
              {l.color && <span className="size-2 rounded-[2px]" style={{ background: l.color }} aria-hidden />}
              <span className="flex-1">{l.label}</span>
              <span className="tabular-nums text-fg">{l.value}</span>
            </p>
          ))}
        </div>
      )}
    </figure>
  );
}

function tipFor(data: ChartData, g: ChartData["groups"][number], x: number, y: number): Tip {
  const fmt = (v: number) => formatValue(v, data.aggregate);
  return data.series.length
    ? { x, y, title: g.label, lines: [...data.series.map((s, i) => ({ label: s.label, value: fmt(g.series?.[s.key] ?? 0), color: colorFor(s, i) })), { label: "Total", value: fmt(g.value) }] }
    : { x, y, title: g.label, lines: [{ label: "Value", value: fmt(g.value) }] };
}

/** Container-relative point for a tooltip, from a mouse event over the SVG. */
function at(e: React.MouseEvent, fallback?: { x: number; y: number }) {
  const fig = (e.currentTarget as Element).closest("figure");
  const r = fig?.getBoundingClientRect();
  if (!r) return fallback ?? { x: 0, y: 0 };
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function Bars({ data, width: W, height, onTip, grouped }: { data: ChartData; width: number; height: number; onTip: (t: Tip | null) => void; grouped: boolean }) {
  const pad = { l: 36, r: 8, t: 8, b: 34 };
  const stacked = data.series.length > 0 && !grouped;
  const max = niceMax(Math.max(...data.groups.map((g) => (data.series.length && grouped ? Math.max(0, ...Object.values(g.series ?? {})) : g.value)), 0));
  const plotH = height - pad.t - pad.b;
  const band = (W - pad.l - pad.r) / data.groups.length;
  const barW = Math.max(4, Math.min(48, band * 0.62));
  const y = (v: number) => pad.t + plotH - (v / max) * plotH;
  const ticks = [0, max / 2, max];
  const labelEvery = Math.ceil(data.groups.length / Math.max(2, Math.floor(W / 56)));
  return (
    <svg viewBox={`0 0 ${W} ${height}`} className="block h-auto w-full overflow-visible" role="img" aria-label={data.groups.map((g) => `${g.label}: ${formatValue(g.value, data.aggregate)}`).join(", ")}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" />
          <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="fill-fg-3 text-[11px] tabular-nums">{short(t)}</text>
        </g>
      ))}
      {data.groups.map((g, i) => {
        const cx = pad.l + band * i + band / 2;
        const segments = data.series.length
          ? data.series.map((s, si) => ({ value: g.series?.[s.key] ?? 0, color: colorFor(s, si) }))
          : [{ value: g.value, color: colorFor(g, data.groups.every((x) => !x.color) ? 0 : i) }];
        let acc = 0;
        const w = grouped && segments.length > 1 ? barW / segments.length : barW;
        return (
          <g key={g.key} onMouseMove={(e) => onTip(tipFor(data, g, at(e).x, y(g.value)))} onFocus={() => onTip(tipFor(data, g, cx, y(g.value)))} tabIndex={0} role="img" aria-label={`${g.label}: ${formatValue(g.value, data.aggregate)}`}>
            <rect x={pad.l + band * i} y={pad.t} width={band} height={plotH} fill="transparent" />
            {segments.map((s, si) => {
              if (stacked) {
                const top = y(acc + s.value);
                const h = Math.max(0, y(acc) - top - (acc > 0 ? 2 : 0));
                acc += s.value;
                return s.value > 0 ? <rect key={si} x={cx - barW / 2} y={top} width={barW} height={h} rx={si === segments.length - 1 || segments.slice(si + 1).every((x) => !x.value) ? 4 : 0} fill={s.color} /> : null;
              }
              const x = cx - barW / 2 + si * w;
              const top = y(s.value);
              return <rect key={si} x={x + (grouped ? 1 : 0)} y={top} width={Math.max(1, w - (grouped ? 2 : 0))} height={Math.max(0, y(0) - top)} rx={Math.min(4, w / 2)} fill={s.color} />;
            })}
            {i % labelEvery === 0 && <text x={cx} y={height - pad.b + 16} textAnchor="middle" className="fill-fg-2 text-[11px]">{g.label.length > 14 ? `${g.label.slice(0, 13)}…` : g.label}</text>}
          </g>
        );
      })}
    </svg>
  );
}

function HBars({ data, onTip }: { data: ChartData; onTip: (t: Tip | null) => void }) {
  const max = niceMax(Math.max(...data.groups.map((g) => g.value), 0));
  return (
    <div className="grid gap-1.5" role="list">
      {data.groups.map((g, i) => (
        <div key={g.key} role="listitem" tabIndex={0} className="grid grid-cols-[minmax(80px,32%)_1fr_auto] items-center gap-2 rounded text-[12.5px] outline-none focus-visible:ring-2 focus-visible:ring-accent" onMouseMove={(e) => onTip(tipFor(data, g, at(e).x, at(e).y))} aria-label={`${g.label}: ${formatValue(g.value, data.aggregate)}`}>
          <span className="truncate text-fg-2" title={g.label}>{g.label}</span>
          <span className="h-3.5 overflow-hidden rounded-e-[4px]">
            <span className="block h-full rounded-e-[4px]" style={{ width: `${(g.value / max) * 100}%`, minWidth: g.value > 0 ? 2 : 0, background: colorFor(g, data.groups.every((x) => !x.color) ? 0 : i) }} />
          </span>
          <span className="tabular-nums text-fg">{formatValue(g.value, data.aggregate)}</span>
        </div>
      ))}
    </div>
  );
}

function Lines({ data, width: W, height, area, onTip }: { data: ChartData; width: number; height: number; area: boolean; onTip: (t: Tip | null) => void }) {
  const pad = { l: 36, r: 12, t: 10, b: 34 };
  const lines = data.series.length ? data.series.map((s, i) => ({ key: s.key, label: s.label, color: colorFor(s, i), values: data.groups.map((g) => g.series?.[s.key] ?? 0) })) : [{ key: "v", label: "Value", color: "var(--series-1)", values: data.groups.map((g) => g.value) }];
  const max = niceMax(Math.max(0, ...lines.flatMap((l) => l.values)));
  const plotW = W - pad.l - pad.r;
  const plotH = height - pad.t - pad.b;
  const x = (i: number) => pad.l + (data.groups.length === 1 ? plotW / 2 : (i / (data.groups.length - 1)) * plotW);
  const y = (v: number) => pad.t + plotH - (v / max) * plotH;
  const [hover, setHover] = useState<number | null>(null);
  const labelEvery = Math.ceil(data.groups.length / Math.max(2, Math.floor(W / 90)));
  return (
    <svg
      viewBox={`0 0 ${W} ${height}`}
      className="block h-auto w-full overflow-visible"
      role="img"
      aria-label={data.groups.map((g) => `${g.label}: ${formatValue(g.value, data.aggregate)}`).join(", ")}
      onMouseMove={(e) => {
        const svg = e.currentTarget.getBoundingClientRect();
        const px = ((e.clientX - svg.left) / svg.width) * W;
        const i = Math.max(0, Math.min(data.groups.length - 1, Math.round(((px - pad.l) / plotW) * (data.groups.length - 1))));
        setHover(i);
        onTip(tipFor(data, data.groups[i], (x(i) / W) * svg.width, (y(data.groups[i].value) / W) * svg.width));
      }}
      onMouseLeave={() => setHover(null)}
    >
      {[0, max / 2, max].map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" />
          <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="fill-fg-3 text-[11px] tabular-nums">{short(t)}</text>
        </g>
      ))}
      {lines.map((l) => {
        const d = l.values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ");
        return (
          <g key={l.key}>
            {area && <path d={`${d} L${x(l.values.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill={l.color} opacity={lines.length > 1 ? 0.12 : 0.18} />}
            <path d={d} fill="none" stroke={l.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {data.groups.length <= 40 && l.values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={hover === i ? 4.5 : 2.5} fill={l.color} stroke="var(--chart-surface)" strokeWidth={2} />)}
          </g>
        );
      })}
      {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + plotH} stroke="var(--line-strong)" strokeDasharray="3 3" />}
      {data.groups.map((g, i) => (i % labelEvery === 0 ? <text key={g.key} x={x(i)} y={height - pad.b + 16} textAnchor="middle" className="fill-fg-2 text-[11px]">{g.label}</text> : null))}
    </svg>
  );
}

function Donut({ data, height, onTip }: { data: ChartData; height: number; onTip: (t: Tip | null) => void }) {
  const total = data.groups.reduce((a, g) => a + Math.max(0, g.value), 0);
  const size = Math.min(height, 200);
  const r = size / 2 - 4;
  const inner = r * 0.62;
  const arcs = useMemo(() => {
    let start = -Math.PI / 2;
    return data.groups.map((g, i) => {
      const angle = total ? (Math.max(0, g.value) / total) * Math.PI * 2 : 0;
      const end = start + angle;
      const gap = data.groups.filter((x) => x.value > 0).length > 1 ? 0.012 : 0;
      const a0 = start + gap;
      const a1 = Math.max(a0, end - gap);
      start = end;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (rad: number, a: number) => `${size / 2 + rad * Math.cos(a)},${size / 2 + rad * Math.sin(a)}`;
      const full = angle >= Math.PI * 2 - 1e-6;
      const d = full
        ? `M${p(r, 0)} A${r},${r} 0 1 1 ${p(r, Math.PI)} A${r},${r} 0 1 1 ${p(r, 0)} M${p(inner, 0)} A${inner},${inner} 0 1 0 ${p(inner, Math.PI)} A${inner},${inner} 0 1 0 ${p(inner, 0)} Z`
        : `M${p(r, a0)} A${r},${r} 0 ${large} 1 ${p(r, a1)} L${p(inner, a1)} A${inner},${inner} 0 ${large} 0 ${p(inner, a0)} Z`;
      return { g, d, color: colorFor(g, i), angle };
    });
  }, [data.groups, inner, r, size, total]);
  return (
    <div className="flex items-center justify-center gap-6">
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label={data.groups.map((g) => `${g.label}: ${formatValue(g.value, data.aggregate)}`).join(", ")}>
        {arcs.map((a) => a.angle > 0 && (
          <path key={a.g.key} d={a.d} fill={a.color} fillRule="evenodd" tabIndex={0} role="img" aria-label={`${a.g.label}: ${formatValue(a.g.value, data.aggregate)}`} onMouseMove={(e) => onTip({ ...tipFor(data, a.g, 0, 0), ...at(e) })} />
        ))}
        <text x={size / 2} y={size / 2 + 2} textAnchor="middle" className="fill-fg text-[22px] font-semibold tabular-nums">{formatValue(data.aggregate === "percent" ? 100 : total, data.aggregate)}</text>
        <text x={size / 2} y={size / 2 + 20} textAnchor="middle" className="fill-fg-3 text-[11px]">total</text>
      </svg>
    </div>
  );
}

function DataTable({ data }: { data: ChartData }) {
  return (
    <div className="max-h-72 overflow-auto rounded-md shadow-[0_0_0_1px_var(--line)]">
      <table className="w-full text-[13px]">
        <thead className="sticky top-0 bg-surface text-start text-fg-2">
          <tr>
            <th className="px-3 py-1.5 font-medium">Group</th>
            {data.series.map((s) => <th key={s.key} className="px-3 py-1.5 text-end font-medium">{s.label}</th>)}
            <th className="px-3 py-1.5 text-end font-medium">{data.series.length ? "Total" : "Value"}</th>
          </tr>
        </thead>
        <tbody>
          {data.groups.map((g) => (
            <tr key={g.key} className="border-t border-line">
              <td className="px-3 py-1.5">{g.label}</td>
              {data.series.map((s) => <td key={s.key} className="px-3 py-1.5 text-end tabular-nums">{formatValue(g.series?.[s.key] ?? 0, data.aggregate)}</td>)}
              <td className="px-3 py-1.5 text-end tabular-nums">{formatValue(g.value, data.aggregate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** CSV of a chart's groups (what the table view shows). */
export function chartCsv(data: ChartData): string {
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  if (data.chart === "number") return `Value\n${data.value ?? ""}`;
  const head = ["Group", ...data.series.map((s) => s.label), data.series.length ? "Total" : "Value"];
  return [head, ...data.groups.map((g) => [g.label, ...data.series.map((s) => String(g.series?.[s.key] ?? 0)), String(g.value)])].map((r) => r.map(cell).join(",")).join("\n");
}

