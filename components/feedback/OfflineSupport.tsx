"use client";

import { useOnlineStatus } from "@/lib/client/useOnlineStatus";

export { OfflineRegistration } from "./OfflineRegistration";

export function OfflineNotice() {
  const online = useOnlineStatus();
  if (online) return null;
  return (
    <div role="status" className="border-line bg-surface-2 text-fg-2 flex flex-wrap items-center justify-center gap-3 border-b px-4 py-2 text-xs">
      <span>You&rsquo;re offline. Keep this tab open and check the save status before leaving.</span>
    </div>
  );
}
