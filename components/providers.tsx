"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useTheme } from "next-themes";
import { Tooltip } from "radix-ui";
import { Toaster } from "sonner";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { useAuth } from "@clerk/nextjs";
import { CLOUD, CONVEX_URL } from "@/lib/config";
import { AlertTriangle, CircleCheck, Info, Octagon, Sparkles } from "@/components/icons";
import { DOODLE, Doodle, DoodleDefs } from "@/components/icons/Doodle";
import { ConfirmHost } from "@/components/ui";

const convex = CLOUD ? new ConvexReactClient(CONVEX_URL) : null;

function ThemedToaster() {
  const { resolvedTheme } = useTheme();
  const [rtl, setRtl] = useState(false);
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
    const obs = new MutationObserver(() => requestAnimationFrame(checkToasts));
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, []);
  return (
    <Toaster
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      dir={rtl ? "rtl" : "ltr"}
      position={rtl ? "bottom-left" : "bottom-right"}
      visibleToasts={4}
      gap={10}
      offset={18}
      mobileOffset={{ bottom: "calc(12px + env(safe-area-inset-bottom))", left: 12, right: 12 }}
      closeButton
      icons={{
        success: <Doodle icon={CircleCheck} color={DOODLE.mint} size={15} />,
        info: <Doodle icon={Info} color={DOODLE.blue} size={15} />,
        warning: <Doodle icon={AlertTriangle} color={DOODLE.amber} size={15} />,
        error: <Doodle icon={Octagon} color={DOODLE.red} size={15} />,
        loading: <Doodle icon={Sparkles} color={DOODLE.violet} size={15} className="animate-pulse" />,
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

/** The app's pages (workspace, shared and published pages, sign-in): data, tooltips, toasts, dialogs. */
export function AppProviders({ children }: { children: ReactNode }) {
  const inner = (
    <Tooltip.Provider delayDuration={400} skipDelayDuration={200}>
      <DoodleDefs />
      {children}
      <ThemedToaster />
      <ConfirmHost />
    </Tooltip.Provider>
  );
  if (convex) {
    return (
      <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
        {inner}
      </ConvexProviderWithClerk>
    );
  }
  return inner;
}
