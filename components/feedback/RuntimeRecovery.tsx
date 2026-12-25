"use client";

import { useState, type ComponentType } from "react";
import type { ProductFeedbackDialog } from "./ProductFeedback";
import { CloudOff, RefreshCw } from "@/components/icons";
import { PublicFrame } from "@/components/marketing/PublicFrame";
import { useOnlineStatus } from "@/lib/client/useOnlineStatus";
import { BackToPages, RecoveryPanel, recoveryLinkClass, recoverySecondaryClass } from "./RecoveryPanel";

/**
 * This screen is part of every page's code, so the report form loads only when asked for. If it can't
 * (the thing that broke may be loading code), the standalone feedback page opens instead.
 */
function ReportError() {
  const [Form, setForm] = useState<ComponentType<Parameters<typeof ProductFeedbackDialog>[0]> | null>(null);
  const open = () => import("./ProductFeedback").then((m) => setForm(() => m.ProductFeedbackDialog), () => window.location.assign("/feedback"));
  return (
    <>
      <button type="button" className={recoverySecondaryClass} onClick={() => void open()}>
        Report this error
      </button>
      {Form && <Form area="Recovery" crash onClose={() => setForm(null)} />}
    </>
  );
}

export function RuntimeRecovery({ retry, workspace = false }: { retry: () => void; workspace?: boolean }) {
  const online = useOnlineStatus();
  const panel = (
    <RecoveryPanel
      eyebrow={online ? "A little interruption" : "Connection lost"}
      title={online ? "We could not load this page." : "You are offline."}
      body={
        online
          ? "Try loading the page again. If it still does not open, return to your pages and try again in a moment."
          : "Check your internet connection, then try again. Keep this tab open if you have unsaved edits."
      }
      icon={online ? <RefreshCw /> : <CloudOff />}
      footnote="If you were editing, check the save status when your page reopens before closing the tab."
    >
      <button type="button" className={recoveryLinkClass} onClick={retry}>
        <RefreshCw className="size-4" aria-hidden="true" />
        Try again
      </button>
      <BackToPages />
      {online && <ReportError />}
    </RecoveryPanel>
  );
  return workspace ? panel : <PublicFrame>{panel}</PublicFrame>;
}
