"use client";

import { useEffect, useRef, useState } from "react";

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type Early = { el: Field; value: string; checked: boolean };

const isToggle = (el: Field): el is HTMLInputElement => el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio");
const isFile = (el: Field): el is HTMLInputElement => el instanceof HTMLInputElement && el.type === "file";

function touched(el: Field): boolean {
  if (isFile(el)) return !!el.files?.length;
  if (isToggle(el)) return el.checked !== el.defaultChecked;
  if (el instanceof HTMLSelectElement) return [...el.options].some((o) => o.selected !== o.defaultSelected && (o.selected || o.defaultSelected)) && el.selectedIndex > 0;
  return el.value !== el.defaultValue;
}

/** Repeats what the visitor did, as the browser would have reported it had the page been ready. */
function repeat({ el, value, checked }: Early) {
  if (!el.isConnected) return;
  if (isFile(el)) {
    if (el.files?.length) el.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (isToggle(el)) {
    if (el.checked !== checked) el.click();
  } else if (el.value !== value) {
    // React watches the element's own `value`; setting it through the prototype leaves the change for the event to report.
    const proto = Object.getPrototypeOf(el) as Field;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  }
}

/**
 * Keeps what people enter on a server-rendered page before its scripts have loaded. On a slow phone
 * that can be the first answer or two; React would otherwise put every field back to empty.
 *
 * `selector` finds the server's markup, read while this first renders and before React takes it over.
 * It's repeated once `ready`, over anything restored from a draft: it's the newer of the two.
 */
export function useEarlyInput(selector: string, ready: boolean) {
  const [early] = useState<Early[]>(() => {
    if (typeof document === "undefined") return [];
    const root = document.querySelector(selector);
    if (!root) return [];
    return [...root.querySelectorAll<Field>("input, textarea, select")].filter(touched).map((el) => ({ el, value: el.value, checked: isToggle(el) && el.checked }));
  });
  const at = useRef(0);
  useEffect(() => {
    if (!ready) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // One per task: choosing two options is two answers, and the second has to see the first.
    const next = () => {
      const field = early[at.current++];
      if (!field) return;
      repeat(field);
      timer = setTimeout(next);
    };
    timer = setTimeout(next);
    return () => clearTimeout(timer);
  }, [early, ready]);
}
