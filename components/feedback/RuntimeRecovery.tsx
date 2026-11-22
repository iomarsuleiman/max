"use client";

import { CloudOff, RefreshCw } from "@/components/icons";
import { PublicFrame } from "@/components/marketing/PublicFrame";
import { useOnlineStatus } from "@/lib/client/useOnlineStatus";
import { BackToPages, RecoveryPanel, recoveryLinkClass } from "./RecoveryPanel";
import dynamic from "next/dynamic";

// The offline game loads only when the recovery screen shows it.
const PaperHop = dynamic(() => import("./OfflineSupport").then((m) => m.PaperHop), { ssr: false });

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
      {!online && (
        <details className="mt-6 w-full text-sm">
          <summary className="cursor-pointer">Take a small break with Paper hop</summary>
          <div className="mt-4">
            <PaperHop />
          </div>
        </details>
      )}
    </RecoveryPanel>
  );
  return workspace ? panel : <PublicFrame>{panel}</PublicFrame>;
}
