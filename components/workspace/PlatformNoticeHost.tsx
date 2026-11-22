"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ExternalLink, Info, Megaphone, Sparkles } from "@/components/icons";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { Button, Dialog } from "@/components/ui";
import { useAdminApi, type PlatformNotice } from "@/lib/client/admin";
import { useWorkspace } from "./context";
import { useWorkspaces } from "./Workspaces";

const KIND_META: Record<PlatformNotice["kind"], { label: string; color: string; icon: typeof Sparkles }> = {
  whats_new: { label: "What's new", color: DOODLE.violet, icon: Sparkles },
  update: { label: "Update", color: DOODLE.blue, icon: Megaphone },
  popup: { label: "Announcement", color: DOODLE.mint, icon: Info },
  maintenance: { label: "Maintenance", color: DOODLE.amber, icon: AlertTriangle },
};

const STORAGE_KEY = "max:dismissed-notices";

function readLocalDismissed(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeLocalDismissed(ids: string[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids.slice(-200)));
  } catch {
    // Ignore private-mode / quota errors.
  }
}

/**
 * Shows unseen platform announcements, What's New updates, and login popups published
 * by Max admins. Dismissals are saved to account settings so each popup shows once.
 */
export function PlatformNoticeHost() {
  const api = useAdminApi();
  const ws = useWorkspace();
  const router = useRouter();
  const inOrg = useWorkspaces().current?.kind === "organization";
  const [notices, setNotices] = useState<PlatformNotice[]>([]);
  const [localDismissed, setLocalDismissed] = useState<string[]>(() => readLocalDismissed());

  useEffect(() => {
    let alive = true;
    void api
      .activeNotices(inOrg)
      .then((res) => {
        if (alive) setNotices(res.notices ?? []);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [api, inOrg]);

  const dismissed = useMemo(() => {
    const set = new Set<string>(localDismissed);
    for (const id of ws.settings?.dismissedNoticeIds ?? []) set.add(id);
    return set;
  }, [localDismissed, ws.settings?.dismissedNoticeIds]);

  const unseen = useMemo(
    () => notices.filter((n) => n.showAsPopup && !dismissed.has(n._id)),
    [notices, dismissed],
  );

  // Don't compete with the first-run profile card onboarding dialog.
  const onboardingActive = !!ws.settings && !ws.settings.profileCardOnboarded && !ws.settings.profileCard;
  const current = !onboardingActive ? unseen[0] ?? null : null;

  if (!current) return null;

  const meta = KIND_META[current.kind] ?? KIND_META.whats_new;

  const dismiss = (id: string) => {
    const next = [...new Set([...dismissed, id])].slice(-200);
    setLocalDismissed(next);
    writeLocalDismissed(next);
    void ws.updateSettings({ dismissedNoticeIds: next }).catch(() => undefined);
  };

  const openCta = () => {
    const url = current.ctaUrl;
    dismiss(current._id);
    if (!url) return;
    if (url.startsWith("/")) {
      router.push(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss(current._id);
      }}
      title={current.title}
      description={meta.label}
      className="max-w-md"
    >
      <div className="space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface-2 shadow-[0_0_0_1px_var(--line)]">
            <Doodle icon={meta.icon} color={meta.color} size={18} />
          </span>
          <div className="min-w-0">
            <p className="text-[11.5px] font-medium uppercase tracking-wider text-fg-3">{meta.label}</p>
            <p className="text-[12px] text-fg-3">
              {new Date(current.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
              {unseen.length > 1 ? ` · 1 of ${unseen.length}` : ""}
            </p>
          </div>
        </div>
        <div className="whitespace-pre-line text-[13.5px] leading-relaxed text-fg-2">
          {current.body}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          {current.ctaUrl && current.ctaLabel && (
            <Button
              size="sm"
              variant="secondary"
              icon={current.ctaUrl.startsWith("/") ? undefined : <ExternalLink className="size-3.5" />}
              onClick={openCta}
            >
              {current.ctaLabel}
            </Button>
          )}
          <Button size="sm" variant="primary" onClick={() => dismiss(current._id)}>
            {unseen.length > 1 ? "Next" : "Got it"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
