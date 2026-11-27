"use client";
import { DynamicIcon as LucideDynamicIcon } from "lucide-react/dynamic";
import type { ComponentProps } from "react";
import { ARDIA_BY_NAME } from "./index";

/** Stored Lucide names stay compatible; matching choices use the same artwork as UI controls. */
export function DynamicIcon({ name, ...props }: ComponentProps<typeof LucideDynamicIcon>) {
  const Icon = ARDIA_BY_NAME[name];
  if (!Icon) return <LucideDynamicIcon name={name} {...props} />;
  // Ardia icons render immediately; Lucide's loading fallback isn't an SVG attribute.
  const { fallback: _fallback, ...svgProps } = props;
  return <Icon {...svgProps} />;
}
