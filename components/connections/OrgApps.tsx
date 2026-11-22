"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Activity, Bell, Blocks, Plug, ShieldCheck } from "@/components/icons";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { Button, Input, Select, Skeleton, Switch } from "@/components/ui";
import { notifyError } from "@/components/workspace/context";
import { timeAgo } from "@/lib/client/format";
import { STATUS_LABEL, useConnectionsApi, useConnectionsRead, type Connection, type ProviderInfo } from "@/lib/client/connections";
import { useAppsRead, type Installation } from "@/lib/client/apps";
import { ProviderMark } from "./ConnectionsSettings";

type Rule = "allowed" | "approval" | "blocked";
interface Policy {
  mode: "open" | "approved";
  allowed: string[];
  blocked: string[];
  approval: string[];
  orgRatePerMinute?: number | null;
  orgDailyQuota?: number | null;
  usedThisMinute?: number;
  usedToday?: number;
}

/** Organization → Apps: which services and apps members may connect, requests, and every connection. */
export function OrgApps({ orgId }: { orgId: string }) {
  const api = useConnectionsApi();
  const catalog = useConnectionsRead<{ providers: ProviderInfo[] }>("catalog", {});
  const policy = useConnectionsRead<Policy>("policy", { ws: orgId });
  const requests = useConnectionsRead<{ requests: { id: string; key: string; name: string; requestedByName: string | null; reason: string; status: string; createdAt: number }[] }>("requests", { ws: orgId });
  const list = useConnectionsRead<{ connections: Connection[] }>("list", { ws: orgId });
  const apps = useAppsRead<{ installations: Installation[] }>("installed", { ws: orgId });
  const p = policy.data;
  const save = (patch: Partial<Policy>) => api.call("setPolicy", { ws: orgId, patch }).then(() => toast.success("Saved"), notifyError);
  const ruleOf = (key: string): Rule => (p?.blocked.includes(key) ? "blocked" : p?.approval.includes(key) ? "approval" : p?.mode === "approved" && !p.allowed.includes(key) ? "approval" : "allowed");
  const setRule = (key: string, rule: Rule) => {
    if (!p) return;
    const without = (xs: string[]) => xs.filter((x) => x !== key);
    void save({ blocked: rule === "blocked" ? [...without(p.blocked), key] : without(p.blocked), approval: rule === "approval" ? [...without(p.approval), key] : without(p.approval), allowed: rule === "allowed" ? [...without(p.allowed), key] : without(p.allowed) });
  };
  const decide = (id: string, decision: "approved" | "denied") => api.call("decide", { id, decision }).then(() => toast.success(decision === "approved" ? "Approved" : "Denied"), notifyError);
  const pending = (requests.data?.requests ?? []).filter((r) => r.status === "pending");
  const providers = new Map((catalog.data?.providers ?? []).map((x) => [x.id, x]));
  const rules = [
    { value: "allowed", label: "Allowed" },
    { value: "approval", label: "Needs approval" },
    { value: "blocked", label: "Blocked" },
  ];
  const [rateDraft, setRateDraft] = useState<string | null>(null);
  const [dailyDraft, setDailyDraft] = useState<string | null>(null);
  const saveQuotas = () => {
    const parse = (v: string | null, fallback: number | null | undefined) => {
      if (v === null) return fallback ?? null;
      const t = v.trim();
      if (!t) return null;
      const n = Number(t);
      return Number.isInteger(n) && n > 0 ? n : null;
    };
    void save({
      orgRatePerMinute: parse(rateDraft, p?.orgRatePerMinute),
      orgDailyQuota: parse(dailyDraft, p?.orgDailyQuota),
    }).then(() => {
      setRateDraft(null);
      setDailyDraft(null);
    });
  };
  return (
    <div className="mt-6 grid gap-6">
      {pending.length > 0 && (
        <section className="settings-card py-3" aria-label="Requests">
          <h3 className="mb-1 flex items-center gap-2 text-[14px] font-semibold"><Doodle icon={Bell} color={DOODLE.amber} size={15} /> Waiting for you</h3>
          <ul className="divide-y divide-line">
            {pending.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-2.5 text-[13px]">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{r.requestedByName ?? "Someone"} wants to connect {r.name}</span>
                  <span className="block text-[12px] text-fg-3">{r.reason || "No reason given"} · {timeAgo(r.createdAt)}</span>
                </span>
                <Button size="xs" onClick={() => decide(r.id, "denied")}>Deny</Button>
                <Button size="xs" variant="primary" onClick={() => decide(r.id, "approved")}>Approve</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="settings-card divide-y divide-line py-1" aria-label="App rules">
        <div className="flex items-center gap-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 text-[13.5px] font-medium"><Doodle icon={ShieldCheck} color={DOODLE.teal} size={15} /> Approve apps before members connect them</p>
            <p className="text-[12.5px] text-fg-3">Off: members can connect anything you haven&apos;t blocked. On: only what you&apos;ve allowed, or approved for them. Admins can always connect what isn&apos;t blocked.</p>
          </div>
          {p ? <Switch checked={p.mode === "approved"} onCheckedChange={(v) => save({ mode: v ? "approved" : "open" })} label="Approve apps first" /> : <Skeleton className="h-5 w-8" />}
        </div>
        {(catalog.data?.providers ?? []).map((x) => (
          <div key={x.id} className="flex items-center gap-3 py-2.5">
            <ProviderMark p={x} size={26} />
            <p className="min-w-0 flex-1 text-[13.5px] font-medium">{x.name}</p>
            <Select label={`${x.name} rule`} size="sm" variant="filled" value={ruleOf(x.id)} onChange={(v) => setRule(x.id, v as Rule)} options={rules} />
          </div>
        ))}
        {(apps.data?.installations ?? []).filter((i) => i.app).map((i) => (
          <div key={i.id} className="flex items-center gap-3 py-2.5">
            <Doodle icon={Blocks} color={DOODLE.violet} size={16} className="shrink-0" />
            <p className="min-w-0 flex-1 text-[13.5px] font-medium">{i.app!.name} <span className="font-normal text-fg-3">· marketplace app</span></p>
            <Select label={`${i.app!.name} rule`} size="sm" variant="filled" value={ruleOf(`app:${i.app!.id}`)} onChange={(v) => setRule(`app:${i.app!.id}`, v as Rule)} options={rules} />
          </div>
        ))}
      </section>
      <section className="settings-card py-3" aria-label="Organization API limits">
        <h3 className="mb-1 flex items-center gap-2 text-[14px] font-semibold"><Doodle icon={Activity} color={DOODLE.blue} size={15} /> Organization API limits</h3>
        <p className="mb-3 text-[12.5px] text-fg-3">
          Shared rate limit and daily quota across all connected apps in this organization. Used: <span className="font-medium text-fg-2 tabular-nums">{p?.usedThisMinute ?? 0}</span>/min · <span className="font-medium text-fg-2 tabular-nums">{(p?.usedToday ?? 0).toLocaleString("en")}</span> today.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-[12.5px]">
            <span className="font-medium text-fg-2">Requests per minute (all apps)</span>
            <Input
              type="number"
              min={1}
              max={100000}
              placeholder="1000 (default)"
              value={rateDraft ?? (p?.orgRatePerMinute ? String(p.orgRatePerMinute) : "")}
              onChange={(e) => setRateDraft(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-[12.5px]">
            <span className="font-medium text-fg-2">Daily quota (all apps)</span>
            <Input
              type="number"
              min={1}
              max={10000000}
              placeholder="Unlimited"
              value={dailyDraft ?? (p?.orgDailyQuota ? String(p.orgDailyQuota) : "")}
              onChange={(e) => setDailyDraft(e.target.value)}
            />
          </label>
        </div>
        {(rateDraft !== null || dailyDraft !== null) && (
          <div className="mt-3 flex justify-end gap-2">
            <Button size="xs" variant="ghost" onClick={() => (setRateDraft(null), setDailyDraft(null))}>Cancel</Button>
            <Button size="xs" variant="primary" onClick={saveQuotas}>Save limits</Button>
          </div>
        )}
      </section>
      <section className="settings-card py-3" aria-label="Connections in this organization">
        <h3 className="mb-1 flex items-center gap-2 text-[14px] font-semibold"><Doodle icon={Plug} color={DOODLE.orange} size={15} /> Connected in this organization</h3>
        {!list.data ? (
          <Skeleton className="h-16" />
        ) : list.data.connections.length === 0 ? (
          <p className="py-2 text-[13px] text-fg-3">Nothing yet. Members connect services from Settings → Connections.</p>
        ) : (
          <ul className="divide-y divide-line">
            {list.data.connections.map((c) => (
              <li key={c.id} className="flex items-center gap-3 py-2.5 text-[13px]">
                <ProviderMark p={providers.get(c.provider)} size={26} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{providers.get(c.provider)?.name ?? c.provider} <span className="font-normal text-fg-3">{c.account}</span></span>
                  <span className="block truncate text-[12px] text-fg-3">{c.shared ? "Shared" : `${c.ownerName ?? "A member"}'s`} · {STATUS_LABEL[c.status]} · {c.syncs} sync{c.syncs === 1 ? "" : "s"} · {c.lastUsedAt ? `used ${timeAgo(c.lastUsedAt)}` : "not used yet"}</span>
                </span>
                <Button size="xs" variant="ghost" className="text-danger hover:bg-danger-soft" onClick={() => api.call("disconnect", { id: c.id }).then(() => toast.success("Disconnected"), notifyError)}>
                  Disconnect
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
