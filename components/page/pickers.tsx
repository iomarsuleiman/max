"use client";

import { useState, type ComponentProps, type ComponentType, type ReactNode } from "react";
import { Slot } from "radix-ui";
import { notifyError } from "@/components/workspace/context";

/**
 * A picker whose code (the emoji list, every icon, the artwork gallery) arrives when you reach for
 * it: pointing at or focusing the trigger starts loading, and pressing it opens it.
 */
function onDemand<P extends { trigger: ReactNode; defaultOpen?: boolean }>(load: () => Promise<ComponentType<P>>) {
  let ready: ComponentType<P> | null = null;
  const warm = () => load().then((picker) => (ready = picker));
  return function OnDemandPicker(props: Omit<P, "defaultOpen">) {
    const [Picker, setPicker] = useState<ComponentType<P> | null>(null);
    if (Picker) return <Picker {...(props as P)} defaultOpen />;
    const prepare = () => void warm().catch(() => undefined);
    return (
      <Slot.Root
        aria-haspopup="dialog"
        aria-expanded={false}
        onPointerEnter={prepare}
        onFocus={prepare}
        onClick={() => {
          if (ready) return setPicker(() => ready);
          warm().then((picker) => setPicker(() => picker), () => notifyError(null, "Couldn't open that. Check your connection and try again."));
        }}
      >
        {props.trigger}
      </Slot.Root>
    );
  };
}

export const IconPicker = onDemand<ComponentProps<typeof import("./IconPicker").IconPicker>>(() =>
  import("./IconPicker").then((m) => {
    void m.preloadEmojiData().catch(() => undefined);
    return m.IconPicker;
  }),
);
export const CoverPicker = onDemand<ComponentProps<typeof import("./CoverPicker").CoverPicker>>(() => import("./CoverPicker").then((m) => m.CoverPicker));
