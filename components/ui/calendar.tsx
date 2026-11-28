"use client";

import { useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Clock, X } from "@/components/icons";
import { cn } from "./cn";
import { Popover } from "./overlays";
import { Button } from "./primitives";

const DAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function monthGrid(year: number, month: number): { date: Date; outside: boolean }[] {
  const first = new Date(year, month, 1);
  const startOffset = first.getDay();
  const cells: { date: Date; outside: boolean }[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(year, month, 1 - startOffset + i);
    cells.push({ date: d, outside: d.getMonth() !== month });
  }
  return cells;
}

/** shadcn-style Calendar grid matching Max's light/dark theme tokens. */
export function Calendar({
  selected,
  onSelect,
  className,
}: {
  selected: Date | null;
  onSelect: (date: Date) => void;
  className?: string;
}) {
  const initial = selected ?? new Date();
  const [view, setView] = useState(() => ({ year: initial.getFullYear(), month: initial.getMonth() }));
  const today = useMemo(() => new Date(), []);
  const cells = useMemo(() => monthGrid(view.year, view.month), [view.year, view.month]);

  const shift = (delta: number) => {
    setView(({ year, month }) => {
      const next = new Date(year, month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  return (
    <div className={cn("w-[272px] select-none p-3", className)}>
      <div className="mb-2.5 flex items-center justify-between">
        <button
          type="button"
          aria-label="Previous month"
          onClick={() => shift(-1)}
          className="inline-grid size-7 place-items-center rounded-md border border-line bg-transparent text-fg-2 transition-colors hover:bg-hover hover:text-fg"
        >
          <ChevronLeft className="size-4" />
        </button>
        <span className="text-[13.5px] font-semibold text-fg">
          {MONTHS[view.month]} {view.year}
        </span>
        <button
          type="button"
          aria-label="Next month"
          onClick={() => shift(1)}
          className="inline-grid size-7 place-items-center rounded-md border border-line bg-transparent text-fg-2 transition-colors hover:bg-hover hover:text-fg"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
      <div className="mb-1 grid grid-cols-7 text-center">
        {DAYS.map((d) => (
          <span key={d} className="py-1 text-[11.5px] font-medium text-fg-3">{d}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-y-0.5">
        {cells.map(({ date, outside }) => {
          const isSelected = !!selected && sameDay(date, selected);
          const isToday = sameDay(date, today);
          return (
            <button
              key={date.toISOString()}
              type="button"
              onClick={() => onSelect(date)}
              aria-pressed={isSelected}
              className={cn(
                "mx-auto grid size-8 place-items-center rounded-md text-[13px] tabular-nums transition-colors",
                outside ? "text-fg-3/50 hover:bg-hover" : "text-fg hover:bg-hover",
                isToday && !isSelected && "bg-surface-2 font-semibold text-fg",
                isSelected && "bg-accent font-semibold text-accent-fg hover:bg-accent-hover",
              )}
            >
              {date.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function formatDateTime(ms: number) {
  const d = new Date(ms);
  return d.toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

function formatIsoDate(iso: string) {
  const [y, m, day] = iso.split("-").map(Number);
  if (!y || !m || !day) return iso;
  return new Date(y, m - 1, day).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** shadcn-style Popover Date & Time picker (replaces native datetime-local inputs). */
export function DateTimePicker({
  id,
  value,
  onChange,
  placeholder = "Pick date & time",
  disabled = false,
  className,
}: {
  id?: string;
  value: number | null;
  onChange: (ms: number | null) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = useMemo(() => (value ? new Date(value) : null), [value]);
  const hours = selected ? String(selected.getHours()).padStart(2, "0") : "09";
  const minutes = selected ? String(selected.getMinutes()).padStart(2, "0") : "00";

  const pickDate = (day: Date) => {
    const next = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Number(hours), Number(minutes), 0, 0);
    onChange(next.getTime());
  };

  const updateTime = (hh: string, mm: string) => {
    const base = selected ?? new Date();
    const h = Math.min(23, Math.max(0, Number(hh) || 0));
    const m = Math.min(59, Math.max(0, Number(mm) || 0));
    const next = new Date(base.getFullYear(), base.getMonth(), base.getDate(), h, m, 0, 0);
    onChange(next.getTime());
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => !disabled && setOpen(o)}
      align="end"
      trigger={
        <button
          id={id}
          type="button"
          disabled={disabled}
          className={cn(
            "inline-flex h-8 min-w-[210px] items-center justify-between gap-2 rounded-md border border-line-strong bg-surface-2/60 px-2.5 text-[13px] transition-colors hover:bg-hover focus-visible:border-accent focus-visible:outline-none disabled:opacity-60",
            value ? "text-fg" : "text-fg-3",
            className,
          )}
        >
          <span className="inline-flex items-center gap-2 truncate">
            <CalendarDays className="size-3.5 shrink-0 text-fg-3" aria-hidden />
            <span className="truncate tabular-nums">{value ? formatDateTime(value) : placeholder}</span>
          </span>
          {value && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              aria-label="Clear date"
              onClick={(e) => {
                e.stopPropagation();
                onChange(null);
              }}
              className="grid size-4 shrink-0 place-items-center rounded text-fg-3 hover:bg-hover hover:text-fg"
            >
              <X className="size-3" />
            </span>
          )}
        </button>
      }
    >
      <div className="grid">
        <Calendar selected={selected} onSelect={pickDate} />
        <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-[12.5px] text-fg-2">
            <Clock className="size-3.5 text-fg-3" aria-hidden />
            <input
              type="number"
              aria-label="Hour"
              min={0}
              max={23}
              value={hours}
              onChange={(e) => updateTime(e.target.value, minutes)}
              className="h-7 w-12 rounded-md border border-line-strong bg-surface px-1.5 text-center text-[13px] tabular-nums text-fg outline-none focus:border-accent"
            />
            <span className="text-fg-3">:</span>
            <input
              type="number"
              aria-label="Minute"
              min={0}
              max={59}
              value={minutes}
              onChange={(e) => updateTime(hours, e.target.value)}
              className="h-7 w-12 rounded-md border border-line-strong bg-surface px-1.5 text-center text-[13px] tabular-nums text-fg outline-none focus:border-accent"
            />
          </div>
          <div className="flex items-center gap-1">
            {value && (
              <Button size="xs" variant="ghost" onClick={() => { onChange(null); setOpen(false); }}>Clear</Button>
            )}
            <Button size="xs" variant="primary" onClick={() => setOpen(false)}>Done</Button>
          </div>
        </div>
      </div>
    </Popover>
  );
}

/** shadcn-style Popover Date picker for YYYY-MM-DD strings (replaces native date inputs). */
export function DatePicker({
  id,
  value,
  onChange,
  placeholder = "Pick a date",
  disabled = false,
  invalid = false,
  className,
}: {
  id?: string;
  value: string;
  onChange: (iso: string | null) => void;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = useMemo(() => {
    if (!value) return null;
    const [y, m, d] = value.split("-").map(Number);
    return y && m && d ? new Date(y, m - 1, d) : null;
  }, [value]);

  const pick = (day: Date) => {
    const pad = (n: number) => String(n).padStart(2, "0");
    onChange(`${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`);
    setOpen(false);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => !disabled && setOpen(o)}
      align="start"
      trigger={
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-invalid={invalid || undefined}
          className={cn(
            "inline-flex h-10 w-full max-w-60 items-center justify-between gap-2 rounded-lg border border-line bg-surface-2/40 px-3 text-[15px] transition-colors hover:border-line-strong hover:bg-hover focus-visible:border-accent focus-visible:outline-none disabled:opacity-60",
            invalid && "border-danger",
            value ? "text-fg" : "text-fg-3",
            className,
          )}
        >
          <span className="inline-flex items-center gap-2 truncate">
            <CalendarDays className="size-4 shrink-0 text-fg-3" aria-hidden />
            <span className="truncate">{value ? formatIsoDate(value) : placeholder}</span>
          </span>
          {value && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              aria-label="Clear date"
              onClick={(e) => {
                e.stopPropagation();
                onChange(null);
              }}
              className="grid size-4 shrink-0 place-items-center rounded text-fg-3 hover:bg-hover hover:text-fg"
            >
              <X className="size-3.5" />
            </span>
          )}
        </button>
      }
    >
      <Calendar selected={selected} onSelect={pick} />
    </Popover>
  );
}
