"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Info, Megaphone, Sparkles, Trash2 } from "@/components/icons";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { Button, EmptyState, Field, Input, Select, Skeleton, Switch, Textarea, confirmAction } from "@/components/ui";
import { notifyError } from "@/components/workspace/context";
import { useAdminApi, type PlatformNotice } from "@/lib/client/admin";
import { timeAgo } from "@/lib/client/format";

const KIND_OPTIONS: { value: PlatformNotice["kind"]; label: string }[] = [
  { value: "whats_new", label: "What's new" },
  { value: "update", label: "Product update" },
  { value: "popup", label: "Login popup" },
  { value: "maintenance", label: "Maintenance notice" },
];

const AUDIENCE_OPTIONS: { value: PlatformNotice["audience"]; label: string }[] = [
  { value: "all", label: "All users" },
  { value: "personal_only", label: "Personal users" },
  { value: "org_only", label: "Organizations" },
];

const EXPIRY_OPTIONS = [
  { value: "0", label: "Never expires" },
  { value: "3", label: "3 days" },
  { value: "7", label: "7 days" },
  { value: "14", label: "14 days" },
  { value: "30", label: "30 days" },
];

const KIND_BADGE: Record<PlatformNotice["kind"], { label: string; color: string; icon: typeof Sparkles }> = {
  whats_new: { label: "What's new", color: DOODLE.violet, icon: Sparkles },
  update: { label: "Update", color: DOODLE.blue, icon: Megaphone },
  popup: { label: "Popup", color: DOODLE.mint, icon: Info },
  maintenance: { label: "Maintenance", color: DOODLE.amber, icon: AlertTriangle },
};

export function AdminUpdates({ readOnly }: { readOnly: boolean }) {
  const api = useAdminApi();
  const [now] = useState(() => Date.now());
  const [notices, setNotices] = useState<PlatformNotice[] | null>(null);
  const [kind, setKind] = useState<PlatformNotice["kind"]>("whats_new");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [ctaLabel, setCtaLabel] = useState("");
  const [ctaUrl, setCtaUrl] = useState("");
  const [audience, setAudience] = useState<PlatformNotice["audience"]>("all");
  const [showAsPopup, setShowAsPopup] = useState(true);
  const [expiresInDays, setExpiresInDays] = useState("14");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.notices();
      setNotices(res.notices);
    } catch (err) {
      notifyError(err, "Couldn't load updates.");
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const publish = async () => {
    if (!title.trim() || !body.trim()) {
      toast.error("Add both a title and a message.");
      return;
    }
    setSaving(true);
    try {
      const days = Number(expiresInDays);
      await api.createNotice({
        kind,
        title: title.trim(),
        body: body.trim(),
        ctaLabel: ctaLabel.trim() || null,
        ctaUrl: ctaUrl.trim() || null,
        audience,
        showAsPopup,
        expiresInDays: days > 0 ? days : null,
      });
      toast.success("Update published — users will see it on next login.");
      setTitle("");
      setBody("");
      setCtaLabel("");
      setCtaUrl("");
      await load();
    } catch (err) {
      notifyError(err, "Couldn't publish update.");
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (n: PlatformNotice, active: boolean) => {
    try {
      await api.updateNotice(n._id, { active });
      toast.success(active ? "Update resumed" : "Update paused");
      await load();
    } catch (err) {
      notifyError(err, "Couldn't update status.");
    }
  };

  const remove = async (n: PlatformNotice) => {
    const ok = await confirmAction({
      title: `Delete “${n.title}”?`,
      body: <p>Users who haven&apos;t seen this update yet will no longer see it.</p>,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await api.deleteNotice(n._id);
      toast.success("Update deleted");
      await load();
    } catch (err) {
      notifyError(err, "Couldn't delete update.");
    }
  };

  return (
    <div className="mt-8 space-y-8">
      {!readOnly && (
        <section className="rounded-xl bg-overlay p-5 shadow-[0_0_0_1px_var(--line)]">
          <div className="flex items-center gap-2.5">
            <Doodle icon={Megaphone} color={DOODLE.violet} size={18} />
            <div>
              <h2 className="text-[15px] font-semibold">Send an update or login popup</h2>
              <p className="text-[12.5px] text-fg-3">Show a What&apos;s New card or announcement popup the next time users open Max.</p>
            </div>
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <Field label="Type">
              <Select label="Type" value={kind} onChange={(v) => setKind(v as PlatformNotice["kind"])} options={KIND_OPTIONS} />
            </Field>
            <Field label="Audience">
              <Select label="Audience" value={audience} onChange={(v) => setAudience(v as PlatformNotice["audience"])} options={AUDIENCE_OPTIONS} />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Headline">
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Connect Google Calendar, Drive & GitHub in Max" maxLength={120} />
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label="Message">
                <Textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Share what's new, highlights, or what users should try next..." maxLength={2000} />
              </Field>
            </div>
            <Field label="Button label (optional)">
              <Input value={ctaLabel} onChange={(e) => setCtaLabel(e.target.value)} placeholder="e.g. Open Connections" maxLength={60} />
            </Field>
            <Field label="Button link (optional)">
              <Input value={ctaUrl} onChange={(e) => setCtaUrl(e.target.value)} placeholder="e.g. /home?settings=connections or https://..." maxLength={400} />
            </Field>
            <Field label="Auto-expire">
              <Select label="Auto-expire" value={expiresInDays} onChange={setExpiresInDays} options={EXPIRY_OPTIONS} />
            </Field>
            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2.5 text-[13px] text-fg">
                <Switch label="Show popup on login" checked={showAsPopup} onCheckedChange={setShowAsPopup} />
                <span>Show popup on login</span>
              </label>
            </div>
          </div>

          <div className="mt-5 flex justify-end">
            <Button variant="primary" disabled={saving || !title.trim() || !body.trim()} onClick={publish}>
              {saving ? "Publishing…" : "Publish update"}
            </Button>
          </div>
        </section>
      )}

      <section>
        <h2 className="mb-3 text-[13px] font-medium text-fg-3">Published updates &amp; popups</h2>
        {!notices ? (
          <div className="grid gap-2"><Skeleton className="h-20" /><Skeleton className="h-20" /></div>
        ) : notices.length === 0 ? (
          <EmptyState icon={<Megaphone className="size-5" />} title="No updates published yet" body="Publish a What's New card or login popup above to reach everyone in Max." />
        ) : (
          <div className="divide-y divide-line rounded-xl bg-overlay shadow-[0_0_0_1px_var(--line)]">
            {notices.map((n) => {
              const badge = KIND_BADGE[n.kind] ?? KIND_BADGE.whats_new;
              const expired = !!n.expiresAt && n.expiresAt <= now;
              return (
                <div key={n._id} className="flex flex-wrap items-start justify-between gap-4 p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Doodle icon={badge.icon} color={badge.color} size={15} />
                      <span className="text-[14px] font-medium text-fg">{n.title}</span>
                      <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-fg-2">{badge.label}</span>
                      <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-fg-3">
                        {n.audience === "all" ? "All users" : n.audience === "org_only" ? "Organizations" : "Personal"}
                      </span>
                      {expired ? (
                        <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[11px] text-fg">Expired</span>
                      ) : n.active ? (
                        <span className="rounded-full bg-success-soft px-2 py-0.5 text-[11px] text-fg">Live</span>
                      ) : (
                        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-fg-3">Paused</span>
                      )}
                    </div>
                    <p className="mt-1.5 whitespace-pre-line text-[13px] text-fg-2">{n.body}</p>
                    <p className="mt-2 text-[11.5px] text-fg-3">
                      Sent {timeAgo(n.createdAt)}
                      {n.createdByName ? ` by ${n.createdByName}` : ""}
                      {n.ctaUrl ? ` · CTA: ${n.ctaLabel ?? "Link"} (${n.ctaUrl})` : ""}
                    </p>
                  </div>
                  {!readOnly && (
                    <div className="flex items-center gap-2">
                      <Switch label={`Toggle ${n.title}`} checked={n.active} onCheckedChange={(v) => void toggleActive(n, v)} />
                      <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => void remove(n)}>
                        Delete
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
