"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { useTheme } from "next-themes";
import { Toaster } from "sonner";
import { AlertTriangle, CircleCheck, Info, Octagon } from "@/components/icons";
import { ButterflyLoader } from "@/components/brand/Logo";
import { DOODLE, Doodle } from "@/components/icons/Doodle";

export function ThemedToaster() {
  const { resolvedTheme } = useTheme();
  const [rtl, setRtl] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [viewport, setViewport] = useState({ height: 0, bottom: 0 });
  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px), (max-width: 1024px) and (pointer: coarse)");
    const vv = window.visualViewport;
    const update = () => {
      setMobile(media.matches);
      const height = Math.floor(vv?.height ?? window.innerHeight);
      const bottom = Math.max(0, Math.ceil(window.innerHeight - height - (vv?.offsetTop ?? 0)));
      setViewport((prev) => prev.height === height && prev.bottom === bottom ? prev : { height, bottom });
    };
    update();
    media.addEventListener("change", update);
    window.addEventListener("resize", update);
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    return () => {
      media.removeEventListener("change", update);
      window.removeEventListener("resize", update);
      vv?.removeEventListener("resize", update);
      vv?.removeEventListener("scroll", update);
    };
  }, []);
  useEffect(() => {
    const read = () => setRtl(document.documentElement.dir === "rtl");
    read();
    const obs = new MutationObserver(read);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["dir"] });
    return () => obs.disconnect();
  }, []);

  // Attach an expand/collapse chevron button to any toast whose text overflows its compact preview.
  useEffect(() => {
    const checkToasts = () => {
      const toasts = document.querySelectorAll<HTMLElement>("[data-sonner-toast].max-toast");
      for (const toastEl of toasts) {
        if (toastEl.querySelector(".max-toast-expand")) continue;
        const title = toastEl.querySelector<HTMLElement>(".max-toast-title");
        const desc = toastEl.querySelector<HTMLElement>(".max-toast-description");
        const overflows =
          (title && title.scrollHeight > title.clientHeight + 2) ||
          (desc && desc.scrollHeight > desc.clientHeight + 2);
        if (!overflows) continue;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "max-toast-expand";
        btn.setAttribute("aria-label", "Expand notification");
        btn.setAttribute("aria-expanded", "false");
        btn.title = "Show more";
        btn.innerHTML =
          '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const next = toastEl.getAttribute("data-expanded-content") !== "true";
          toastEl.setAttribute("data-expanded-content", String(next));
          btn.setAttribute("aria-expanded", String(next));
          btn.setAttribute("aria-label", next ? "Collapse notification" : "Expand notification");
          btn.title = next ? "Show less" : "Show more";
        });
        toastEl.appendChild(btn);
      }
    };
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(checkToasts);
    };
    const obs = new MutationObserver(schedule);
    obs.observe(document.body, { childList: true, characterData: true, subtree: true });
    window.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    schedule();
    return () => {
      obs.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
    };
  }, []);
  return (
    <Toaster
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      dir={rtl ? "rtl" : "ltr"}
      className="max-toaster"
      position={mobile ? "bottom-center" : rtl ? "bottom-left" : "bottom-right"}
      visibleToasts={mobile ? 1 : 4}
      style={viewport.height > 0 ? { "--max-toast-visible-height": `${viewport.height}px`, "--max-toast-keyboard-inset": `${viewport.bottom}px` } as CSSProperties : undefined}
      gap={10}
      offset={18}
      mobileOffset={{ bottom: "calc(12px + env(safe-area-inset-bottom))", left: 12, right: 12 }}
      closeButton
      icons={{
        success: <Doodle icon={CircleCheck} color={DOODLE.mint} size={15} />,
        info: <Doodle icon={Info} color={DOODLE.blue} size={15} />,
        warning: <Doodle icon={AlertTriangle} color={DOODLE.amber} size={15} />,
        error: <Doodle icon={Octagon} color={DOODLE.red} size={15} />,
        loading: <ButterflyLoader className="size-4" style={{ color: DOODLE.violet }} decorative />,
      }}
      toastOptions={{
        unstyled: false,
        classNames: {
          toast: "max-toast",
          title: "max-toast-title",
          description: "max-toast-description",
          actionButton: "max-toast-action",
          cancelButton: "max-toast-cancel",
          closeButton: "max-toast-close",
          icon: "max-toast-icon",
        },
      }}
    />
  );
}

