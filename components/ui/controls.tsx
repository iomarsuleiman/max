"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Switch as S } from "radix-ui";
import { cn } from "./cn";

export function Switch({ checked, onCheckedChange, label, disabled, id }: { checked: boolean; onCheckedChange: (v: boolean) => void; label: string; disabled?: boolean; id?: string }) {
  // Only animate toggles the person makes, never the first paint.
  const [moved, setMoved] = useState(false);
  return (
    <S.Root
      id={id}
      checked={checked}
      data-moved={moved || undefined}
      onCheckedChange={(v) => {
        setMoved(true);
        onCheckedChange(v);
      }}
      disabled={disabled}
      aria-label={label}
      className="max-switch relative inline-flex h-[30px] w-14 shrink-0 items-center rounded-full bg-line-strong p-[2px] outline-none focus-visible:ring-[3px] focus-visible:ring-accent/40 data-[state=checked]:bg-fg disabled:cursor-not-allowed disabled:opacity-50"
    >
      <S.Thumb className="max-switch-thumb block size-[26px] rounded-full bg-white shadow-[0_1px_3px_oklch(0_0_0/0.25)] data-[state=checked]:bg-canvas" />
    </S.Root>
  );
}

/** Segmented control for 2–4 exclusive options (radio semantics). A single pill springs to the chosen one. */
export function Segmented<T extends string>({ value, onChange, options, label, size = "md" }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; icon?: ReactNode }[]; label: string; size?: "sm" | "md" }) {
  const group = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  // Measured after layout (labels change width, e.g. counts): no re-render, just the pill's position.
  useLayoutEffect(() => {
    const root = group.current;
    const el = pill.current;
    if (!root || !el) return;
    const place = () => {
      const active = root.querySelector<HTMLElement>('[aria-checked="true"]');
      if (!active) {
        el.style.opacity = "0";
        return;
      }
      el.style.opacity = "1";
      el.style.width = `${active.offsetWidth}px`;
      el.style.transform = `translateX(${active.offsetLeft}px)`;
    };
    place();
    // Animate moves only after the first placement, so nothing slides in on load.
    const ready = requestAnimationFrame(() => el.setAttribute("data-ready", ""));
    const observer = new ResizeObserver(place);
    observer.observe(root);
    return () => {
      cancelAnimationFrame(ready);
      observer.disconnect();
    };
  }, [value, options]);
  return (
    <div ref={group} role="radiogroup" aria-label={label} className={cn("segmented inline-flex rounded-lg bg-surface-2 p-[3px]")}>
      <span ref={pill} className="segmented-pill" aria-hidden />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          tabIndex={value === o.value ? 0 : -1}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            const i = options.findIndex((x) => x.value === value);
            const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            const rtl = getComputedStyle(e.currentTarget).direction === "rtl" && (e.key === "ArrowRight" || e.key === "ArrowLeft");
            const next = options[(i + (rtl ? -step : step) + options.length) % options.length].value;
            onChange(next);
            requestAnimationFrame(() => group.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
          }}
          className={cn(
            "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium text-fg-2 outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent/50 aria-checked:text-fg",
            size === "sm" ? "h-[26px] px-2.5 text-[13px]" : "h-[30px] px-3 text-sm",
          )}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SettingRow({ title, description, children, htmlFor }: { title: ReactNode; description?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-60">
        <label htmlFor={htmlFor} className="block text-sm text-fg">
          {title}
        </label>
        {description && <p className="mt-0.5 text-[12.5px] leading-snug text-fg-3">{description}</p>}
      </div>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  );
}
