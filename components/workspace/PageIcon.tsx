"use client";

import { FileText, Sheet } from "@/components/icons";
import type { IconName } from "lucide-react/dynamic";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { cn } from "@/components/ui/cn";
import { useAssetResolver } from "@/lib/client/upload";
import { useRequestScope, useShareScope } from "@/lib/client/data";

/** Icon colors, matching Notion's icon palette (tokens --icon-*, tuned for light and dark). */
export const ICON_COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;
export type IconColor = (typeof ICON_COLORS)[number] | "default";

/** "lucide:<name>:<color>" → parts, or null for an emoji. */
export function parseLucide(icon: string | null | undefined): { name: IconName; color: IconColor } | null {
  if (!icon?.startsWith("lucide:")) return null;
  const [, name, color = "default"] = icon.split(":");
  return { name: name as IconName, color: color as IconColor };
}

export const iconColorVar = (c: IconColor) => (c === "default" ? "var(--fg)" : `var(--icon-${c})`);
export const ICON_COLOR_LABEL: Record<IconColor, string> = { default: "Default", gray: "Gray", brown: "Brown", orange: "Orange", yellow: "Yellow", green: "Green", blue: "Blue", purple: "Purple", pink: "Pink", red: "Red" };

export const isImageIcon = (icon: string) => icon.startsWith("max-asset://") || icon.startsWith("https://");

/**
 * Lucide icons by name. The name → icon table is large (every Lucide icon), so it loads only when
 * a page actually uses a Lucide icon, not on every first paint.
 */
const LucideByName = dynamic(
  () =>
    import("@/components/icons/DynamicIcon").then((m) => {
      function LucideIcon(props: { name: IconName; size: number; strokeWidth: number; color: string }) {
        return <m.DynamicIcon {...props} fallback={() => <span style={{ width: props.size, height: props.size }} />} />;
      }
      return LucideIcon;
    }),
  { ssr: false, loading: () => <span className="inline-block size-4" /> },
);

/** An uploaded or linked image used as an icon, cropped to a rounded square. */
function ImageIcon({ icon, size, className }: { icon: string; size: number; className?: string }) {
  const resolve = useAssetResolver();
  const request = useRequestScope();
  const share = useShareScope();
  const key = JSON.stringify([request?.accountId, request?.workspaceId, share?.pageId, share?.linkToken, share?.site, share?.anonymous, icon]);
  const [resolved, setResolved] = useState<{ key: string; url: string } | null>(null);
  const linked = icon.startsWith("https://");
  useEffect(() => {
    if (linked) return;
    let live = true;
    void resolve(icon)
      .then((url) => {
        if (!url || !live) return;
        setResolved({ key, url });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [icon, key, linked, resolve]);
  const src = linked ? icon : (resolved?.key === key ? resolved.url : null);
  return (
    <span className={cn("inline-grid shrink-0 place-items-center", className)} style={{ width: size + 2, height: size + 2 }} aria-hidden>
      {src ? <img src={src} alt="" width={size} height={size} decoding="async" className="size-full rounded-[3px] object-cover" draggable={false} /> : <span className="skeleton size-full rounded-[3px]" />}
    </span>
  );
}

/** A page's emoji, Lucide icon or image, or a quiet document/database glyph. */
export function PageIcon({ icon, kind, className, size = 16 }: { icon: string | null | undefined; kind?: string; className?: string; size?: number }) {
  const lucide = parseLucide(icon);
  if (lucide) {
    return (
      <span className={cn("inline-grid shrink-0 place-items-center", className)} style={{ width: size + 2, height: size + 2 }} aria-hidden>
        <LucideByName name={lucide.name} size={size} strokeWidth={size > 30 ? 1.5 : 1.9} color={iconColorVar(lucide.color)} />
      </span>
    );
  }
  if (icon && isImageIcon(icon)) return <ImageIcon icon={icon} size={size} className={className} />;
  if (icon) {
    // Color emoji glyphs are wider and taller than their font size (about 1.25 × 1.15 em). At large
    // sizes, size the box to the glyph so it doesn't spill out of the box sized for Lucide icons.
    const fontSize = size * 0.95;
    const box = size >= 32 ? { width: Math.ceil(fontSize * 1.25), height: Math.ceil(fontSize * 1.15) } : { width: size + 2, height: size + 2 };
    return (
      <span className={cn("inline-grid shrink-0 place-items-center overflow-visible leading-none", className)} style={{ ...box, fontSize }} aria-hidden>
        {icon}
      </span>
    );
  }
  const Glyph = kind === "database" ? Sheet : FileText;
  return <Glyph className={cn("shrink-0 text-fg-3", className)} style={{ width: size, height: size }} strokeWidth={1.75} aria-hidden />;
}
