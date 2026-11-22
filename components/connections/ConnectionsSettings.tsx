"use client";

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { toast } from "sonner";
import { CalendarDays, Code2, ExternalLink, FileText, Hash, History, Inbox, Link2, Mail, MoreHorizontal, Pause, Play, Plug, RefreshCw, ShieldCheck, Trash2, Users } from "@/components/icons";
import { Button, Dialog, Field, IconButton, Input, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Notice, Segmented, Select, Skeleton, Switch, cn, confirmAction } from "@/components/ui";
import { notifyError } from "@/components/workspace/context";
import { activeWorkspace } from "@/lib/client/workspace";
import { timeAgo } from "@/lib/client/format";
import { pageHref } from "@/lib/pageUrl";
import { useOp } from "@/lib/client/data";
import { DIRECTION_LABEL, NOTIFY_LABEL, STATUS_LABEL, useConnectionsApi, useConnectionsRead, type Connection, type Direction, type ProviderInfo, type Sync, type SyncHistory, type SyncPresetInfo } from "@/lib/client/connections";

const MARK_ICON: Record<string, typeof Code2> = { github: Code2, google_calendar: CalendarDays, google_drive: FileText, gmail: Mail, plain: Inbox, slack: Hash, teams: Users };

const MARK_COLOR: Record<string, string> = { github: DOODLE.violet, google_calendar: DOODLE.blue, google_drive: DOODLE.mint, gmail: DOODLE.red, plain: DOODLE.amber, slack: DOODLE.pink, teams: DOODLE.lilac };

/** A service's mark in Max's hand-drawn style (components/icons/Doodle.tsx). */
export function ProviderMark({ p, size = 32 }: { p: Pick<ProviderInfo, "id"> | undefined; size?: number }) {
  const id = p?.id ?? "github";
  return <Doodle icon={MARK_ICON[id] ?? Code2} color={MARK_COLOR[id] ?? DOODLE.gray} size={Math.round(size * 0.62)} className="shrink-0" />;
}

const tone = (s: Connection["status"] | Sync["status"]) => (s === "connected" || s === "active" ? "bg-success-soft text-success" : s === "paused" ? "bg-surface-2 text-fg-2" : "bg-warning-soft text-warning");
function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex h-5 shrink-0 items-center rounded-full px-2 text-[11px] font-medium", className)}>{children}</span>;
}

/** Settings → Connections: Max's own connectors (GitHub, Google, Plain, Slack, Teams) and their syncs. */
export function ConnectionsSettings() {
  const ws = activeWorkspace();
  const catalog = useConnectionsRead<{ keyReady: boolean; providers: ProviderInfo[]; presets?: SyncPresetInfo[] }>("catalog", {});
  const list = useConnectionsRead<{ admin: boolean; connections: Connection[] }>("list", { ws });
  const syncs = useConnectionsRead<{ syncs: Sync[] }>("syncs", { ws }, true);
  const [open, setOpen] = useState<ProviderInfo | null>(null);
  const [newSync, setNewSync] = useState<{ c: Connection; preset?: SyncPresetInfo } | null>(null);
  const providers = useMemo(() => new Map((catalog.data?.providers ?? []).map((p) => [p.id, p])), [catalog.data]);
  const presets = catalog.data?.presets ?? [];

  // Coming back from GitHub/Google/Slack: say how it went, then tidy the address.
  useEffect(() => {
    const url = new URL(window.location.href);
    const ok = url.searchParams.get("connected");
    const bad = url.searchParams.get("connection_error");
    if (!ok && !bad) return;
    if (ok) toast.success(`${providers.get(ok)?.name ?? "The service"} is connected`);
    if (bad) toast.error(bad);
    url.searchParams.delete("connected");
    url.searchParams.delete("connection_error");
    window.history.replaceState(null, "", url.toString());
  }, [providers]);

  const connections = list.data?.connections ?? [];
  return (
    <div className="mb-6 grid gap-4">
      <section className="settings-card py-4" aria-label="Connect a service">
        <h3 className="mb-1 flex items-center gap-2 text-[14px] font-semibold"><Doodle icon={Plug} color={DOODLE.orange} size={15} /> Connect a service</h3>
        <p className="mb-3 text-[12.5px] text-fg-3">Bring issues, events, files and support threads into Max databases, send changes back, or post updates to a channel. Each one only gets what you choose.</p>
        {catalog.data && !catalog.data.keyReady && (
          <Notice tone="warning" className="mb-3" title="Connections aren't set up on this server yet">
            Max&apos;s operator needs to set <code className="font-mono">MAX_CONNECTIONS_KEY</code> (32 random bytes, base64) so credentials can be stored encrypted.
          </Notice>
        )}
        {!catalog.data ? (
          <Skeleton className="h-32" />
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {catalog.data.providers.map((p) => {
              const n = connections.filter((c) => c.provider === p.id).length;
              return (
                <li key={p.id}>
                  <button type="button" onClick={() => setOpen(p)} className="flex w-full items-start gap-2.5 rounded-lg p-2.5 text-left shadow-[0_0_0_1px_var(--line)] transition-colors hover:bg-hover">
                    <ProviderMark p={p} />
                    <span className="min-w-0 flex-1 text-[13px]">
                      <span className="flex items-center gap-1.5 font-medium">
                        {p.name}
                        {n > 0 && <Chip className="bg-success-soft text-success">{n === 1 ? "Connected" : `${n} connected`}</Chip>}
                      </span>
                      <span className="line-clamp-2 block text-fg-3">{p.description}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {connections.length > 0 && (
        <section className="settings-card py-4" aria-label="Your connections">
          <h3 className="mb-2 flex items-center gap-2 text-[14px] font-semibold"><Doodle icon={Link2} color={DOODLE.teal} size={15} /> Connected here</h3>
          <ul className="divide-y divide-line">
            {connections.map((c) => (
              <ConnectionRow key={c.id} c={c} p={providers.get(c.provider)} admin={!!list.data?.admin} onSync={() => setNewSync({ c })} />
            ))}
          </ul>
        </section>
      )}

      {presets.length > 0 && connections.some((c) => c.status === "connected" && presets.some((pr) => pr.provider === c.provider)) && (
        <section className="settings-card py-4" aria-label="Quick sync presets">
          <h3 className="mb-1 flex items-center gap-2 text-[14px] font-semibold"><Doodle icon={RefreshCw} color={DOODLE.blue} size={15} /> One-click sync presets</h3>
          <p className="mb-3 text-[12.5px] text-fg-3">Start a ready-made sync with recommended fields and direction.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {presets
              .filter((pr) => connections.some((c) => c.status === "connected" && c.provider === pr.provider))
              .map((pr) => {
                const conn = connections.find((c) => c.status === "connected" && c.provider === pr.provider)!;
                return (
                  <button
                    key={pr.id}
                    type="button"
                    onClick={() => setNewSync({ c: conn, preset: pr })}
                    className="flex items-start gap-2.5 rounded-lg p-2.5 text-left shadow-[0_0_0_1px_var(--line)] transition-colors hover:bg-hover"
                  >
                    <ProviderMark p={providers.get(pr.provider)} size={26} />
                    <span className="min-w-0 flex-1 text-[13px]">
                      <span className="block font-medium">{pr.name}</span>
                      <span className="line-clamp-2 block text-[12px] text-fg-3">{pr.description}</span>
                    </span>
                  </button>
                );
              })}
          </div>
        </section>
      )}

      {(syncs.data?.syncs.length ?? 0) > 0 && (
        <section className="settings-card py-4" aria-label="Syncs">
          <h3 className="mb-2 flex items-center gap-2 text-[14px] font-semibold"><Doodle icon={RefreshCw} color={DOODLE.mint} size={15} /> Syncs</h3>
          <ul className="divide-y divide-line">
            {syncs.data!.syncs.map((s) => (
              <SyncRow key={s.id} s={s} p={providers.get(s.provider)} />
            ))}
          </ul>
        </section>
      )}

      {open && <ProviderDialog p={open} ws={ws} admin={!!list.data?.admin} existing={connections.filter((c) => c.provider === open.id)} onClose={() => setOpen(null)} onSync={(c) => (setOpen(null), setNewSync({ c }))} />}
      {newSync && providers.get(newSync.c.provider) && <NewSyncDialog c={newSync.c} p={providers.get(newSync.c.provider)!} preset={newSync.preset} onClose={() => setNewSync(null)} />}
    </div>
  );
}

function Disclosure({ p }: { p: ProviderInfo }) {
  const rows: [string, string[]][] = [
    ["Max reads", p.reads],
    ["Max writes", p.writes],
    ["Never", p.never],
  ];
  return (
    <dl className="grid gap-2 rounded-lg bg-surface-2 p-3 text-[12.5px]">
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[84px_1fr] gap-2">
          <dt className="font-medium text-fg-2">{k}</dt>
          <dd className="text-fg-3">{v.join(". ")}.</dd>
        </div>
      ))}
    </dl>
  );
}

function ProviderDialog({ p, ws, admin, existing, onClose, onSync }: { p: ProviderInfo; ws: string | null; admin: boolean; existing: Connection[]; onClose: () => void; onSync: (c: Connection) => void }) {
  const api = useConnectionsApi();
  const org = !!ws?.startsWith("org_");
  const [shared, setShared] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [needsApproval, setNeedsApproval] = useState(false);
  const keyLabel = p.auth === "oauth" ? p.alt?.label : p.authLabel;
  const keyHint = p.auth === "oauth" ? p.alt?.hint : p.authHint;
  const fail = (e: unknown) => {
    if ((e as { details?: { needsApproval?: boolean } }).details?.needsApproval) setNeedsApproval(true);
    notifyError(e);
  };
  const signIn = async () => {
    setBusy(true);
    try {
      const { url } = await api.call<{ url: string }>("start", { provider: p.id, ws, shared });
      window.location.assign(url);
    } catch (e) {
      setBusy(false);
      fail(e);
    }
  };
  const withKey = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { connection } = await api.call<{ connection: Connection }>("connectKey", { provider: p.id, ws, shared, key });
      toast.success(`${p.name} is connected`);
      setKey("");
      if (p.objects.length) onSync({ ...connection, mine: true, syncs: 0 });
      else onClose();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };
  const ask = async () => {
    try {
      await api.call("request", { ws, key: p.id, reason: `To connect ${p.name}` });
      toast.success("Asked your organization's admins");
      onClose();
    } catch (e) {
      notifyError(e);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={p.name} description={p.description}>
      <div className="grid gap-4 px-5 pb-5">
        {p.status && (
          <div className="flex items-center gap-2 text-[12.5px]">
            <Chip className={p.status.state === "operational" ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}>
              {p.status.state === "operational" ? "Operational" : p.status.state === "degraded" ? "Degraded" : "Maintenance"}
            </Chip>
            {p.status.message && <span className="text-fg-2">{p.status.message}</span>}
          </div>
        )}
        <Disclosure p={p} />
        {existing.length > 0 && (
          <div className="grid gap-1.5">
            <p className="text-[12.5px] font-medium text-fg-2">Already connected</p>
            {existing.map((c) => (
              <div key={c.id} className="flex items-center gap-2 text-[13px]">
                <span className="min-w-0 flex-1 truncate">{c.account}</span>
                <Chip className={tone(c.status)}>{STATUS_LABEL[c.status]}</Chip>
                {p.objects.length > 0 && c.status === "connected" && (
                  <Button size="xs" onClick={() => onSync(c)}>
                    New sync
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
        {org && admin && (
          <label className="flex items-center gap-3 text-[13px]">
            <span className="min-w-0 flex-1">
              <span className="block font-medium">Shared with the organization</span>
              <span className="block text-[12px] text-fg-3">Any admin can manage it, members can use it in syncs, and it stays when you leave.</span>
            </span>
            <Switch checked={shared} onCheckedChange={setShared} label="Shared with the organization" />
          </label>
        )}
        {needsApproval && (
          <Notice tone="info" title="Your organization approves this app first" action={<Button size="xs" variant="primary" onClick={ask}>Ask for approval</Button>}>
            An admin will get a notification. You can connect once they approve.
          </Notice>
        )}
        {p.auth === "oauth" && (
          <div className="grid gap-1.5">
            <Button variant="primary" onClick={signIn} pending={busy} disabled={!p.ready}>
              Connect with {p.name}
            </Button>
            {!p.ready && <p className="text-[12px] text-fg-3">Signing in with {p.name} isn&apos;t set up on this Max server yet.{keyLabel ? " You can use the option below instead." : ""}</p>}
          </div>
        )}
        {keyLabel && (
          <form className="grid gap-2" onSubmit={withKey}>
            <Field label={p.auth === "oauth" ? `Or use ${/^[aeiou]/i.test(keyLabel) ? "an" : "a"} ${keyLabel.toLowerCase()}` : keyLabel} help={keyHint} htmlFor="conn-key">
              <Input id="conn-key" value={key} onChange={(e) => setKey(e.target.value)} type={p.auth === "webhook" || p.alt?.kind === "webhook" || p.id === "slack" ? "url" : "password"} autoComplete="off" spellCheck={false} placeholder={p.auth === "webhook" || p.alt?.kind === "webhook" || p.id === "slack" ? "https://…" : "Paste it here"} />
            </Field>
            <div className="flex justify-end">
              <Button type="submit" variant={p.auth === "oauth" ? "secondary" : "primary"} pending={busy} disabled={!key.trim()}>
                Connect
              </Button>
            </div>
          </form>
        )}
        {!!p.changelog?.length && (
          <details className="rounded-lg bg-surface-2 px-3 py-2 text-[12.5px]">
            <summary className="cursor-pointer font-medium text-fg-2">What&apos;s new ({p.changelog[0].version})</summary>
            <ul className="mt-2 grid gap-1.5 text-fg-3">
              {p.changelog.map((c) => (
                <li key={c.version}>
                  <span className="font-mono text-[11.5px] text-fg-2">v{c.version}</span> · {c.date} — {c.summary}
                </li>
              ))}
            </ul>
          </details>
        )}
        <p className="text-[12px] text-fg-3">
          Credentials are encrypted and only used by Max&apos;s server. <a href={`/docs/connected-apps#${p.docs}`} target="_blank" className="underline underline-offset-2">How {p.name} works with Max</a>
        </p>
      </div>
    </Dialog>
  );
}

function ConnectionRow({ c, p, admin, onSync }: { c: Connection; p: ProviderInfo | undefined; admin: boolean; onSync: () => void }) {
  const api = useConnectionsApi();
  const [notifyOpen, setNotifyOpen] = useState(false);
  const act = (fn: string, args: Record<string, unknown>, done: string) => api.call(fn, args).then(() => toast.success(done), notifyError);
  const reconnect = () => api.call<{ url: string }>("start", { provider: c.provider, ws: activeWorkspace(), reconnect: c.id }).then((r) => window.location.assign(r.url), notifyError);
  const remove = async () => {
    let cleanup: string = "keep";
    const ok = await confirmAction({
      title: `Disconnect ${p?.name ?? "this service"}?`,
      body: (
        <div className="grid gap-3">
          <p>Max erases its credentials now and stops every sync that uses it.</p>
          {c.syncs > 0 && (
            <label className="grid gap-1 text-[13px]">
              <span className="font-medium">Synced rows cleanup</span>
              <select
                defaultValue="keep"
                onChange={(e) => (cleanup = e.target.value as typeof cleanup)}
                className="h-9 rounded-md bg-surface px-2.5 text-[13px] shadow-[0_0_0_1px_var(--line)]"
              >
                <option value="keep">Keep synced rows in Max</option>
                <option value="trash_now">Move synced rows to the trash now</option>
                <option value="trash_7">Move synced rows to the trash after 7 days</option>
                <option value="trash_30">Move synced rows to the trash after 30 days</option>
                <option value="trash_90">Move synced rows to the trash after 90 days</option>
              </select>
            </label>
          )}
        </div>
      ),
      confirmLabel: "Disconnect",
      tone: "danger",
    });
    if (ok) {
      const removeRows = cleanup === "trash_now";
      const retentionDays = cleanup === "trash_7" ? 7 : cleanup === "trash_30" ? 30 : cleanup === "trash_90" ? 90 : null;
      await act("disconnect", { id: c.id, removeRows, retentionDays }, "Disconnected");
    }
  };
  return (
    <li className="flex items-center gap-3 py-2.5 text-[13px]">
      <ProviderMark p={p} size={28} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5 font-medium">
          {p?.name ?? c.provider} <span className="font-normal text-fg-3">{c.account}</span>
          <Chip className={tone(c.status)}>{STATUS_LABEL[c.status]}</Chip>
          {c.shared && <Chip className="bg-accent-soft text-accent">Shared</Chip>}
        </span>
        <span className="block truncate text-[12px] text-fg-3">
          {c.lastError && c.status !== "connected" ? c.lastError : [c.ownerName && !c.mine ? `by ${c.ownerName}` : null, p?.objects.length ? `${c.syncs} sync${c.syncs === 1 ? "" : "s"}` : c.notify ? `posts ${c.notify.events.map((e) => NOTIFY_LABEL[e]?.toLowerCase() ?? e).join(", ") || "nothing yet"}` : null, c.lastUsedAt ? `used ${timeAgo(c.lastUsedAt)}` : "not used yet"].filter(Boolean).join(" · ")}
        </span>
      </span>
      {c.status === "expired" && c.authKind === "oauth" ? (
        <Button size="xs" variant="primary" onClick={reconnect}>Reconnect</Button>
      ) : p?.objects.length && c.status === "connected" ? (
        <Button size="xs" onClick={onSync}>New sync</Button>
      ) : null}
      <Menu>
        <MenuTrigger asChild>
          <IconButton label={`Manage ${p?.name ?? "connection"}`} size="sm"><MoreHorizontal className="size-4" /></IconButton>
        </MenuTrigger>
        <MenuContent align="end">
          {p?.notify && <MenuItem icon={<Hash />} onSelect={() => setNotifyOpen(true)}>What to post…</MenuItem>}
          {c.status === "paused" ? <MenuItem icon={<Play />} onSelect={() => act("update", { id: c.id, patch: { paused: false } }, "Resumed")}>Resume</MenuItem> : <MenuItem icon={<Pause />} onSelect={() => act("update", { id: c.id, patch: { paused: true } }, "Paused")}>Pause</MenuItem>}
          {c.authKind === "oauth" && <MenuItem icon={<RefreshCw />} onSelect={reconnect}>Reconnect</MenuItem>}
          {admin && activeWorkspace()?.startsWith("org_") && !c.shared && <MenuItem icon={<ShieldCheck />} onSelect={() => act("update", { id: c.id, patch: { shared: true } }, "Shared with the organization")}>Share with the organization</MenuItem>}
          <MenuSeparator />
          <MenuItem icon={<Trash2 />} danger onSelect={remove}>Disconnect…</MenuItem>
        </MenuContent>
      </Menu>
      {notifyOpen && <NotifyDialog c={c} p={p} onClose={() => setNotifyOpen(false)} />}
    </li>
  );
}

function NotifyDialog({ c, p, onClose }: { c: Connection; p: ProviderInfo | undefined; onClose: () => void }) {
  const api = useConnectionsApi();
  const [events, setEvents] = useState<string[]>(c.notify?.events ?? []);
  const dbs = useOp<{ databases: { _id: string; title: string }[] }>("databases.list", {});
  const [only, setOnly] = useState<string>(c.notify?.databaseIds?.[0] ?? "all");
  const save = () => api.call("update", { id: c.id, patch: { notify: { events, databaseIds: only === "all" ? null : [only] } } }).then(() => (toast.success("Saved"), onClose()), notifyError);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Post to ${p?.name ?? "the channel"}`} description="A short line with a link back to Max. Private pages are never posted." size="sm" footer={<Button variant="primary" onClick={save}>Save</Button>}>
      <div className="grid gap-3 px-5 pb-4">
        {Object.entries(NOTIFY_LABEL).map(([k, label]) => (
          <label key={k} className="flex items-center justify-between gap-3 text-[13px]">
            {label}
            <Switch checked={events.includes(k)} onCheckedChange={(v) => setEvents((xs) => (v ? [...xs, k] : xs.filter((x) => x !== k)))} label={label} />
          </label>
        ))}
        <Select label="From" variant="filled" value={only} onChange={setOnly} options={[{ value: "all", label: "Everywhere in this workspace" }, ...(dbs.data?.databases ?? []).map((d) => ({ value: d._id, label: d.title || "Untitled database" }))]} />
      </div>
    </Dialog>
  );
}

const FREQUENCIES = [
  { value: "5", label: "Every 5 minutes" },
  { value: "15", label: "Every 15 minutes" },
  { value: "60", label: "Every hour" },
  { value: "360", label: "Every 6 hours" },
  { value: "1440", label: "Once a day" },
];
const DIRECTION_HINT: Record<Direction, string> = {
  import: "Changes come into Max. Editing a row in Max doesn't change the original.",
  two_way: "Changes go both ways. When both sides change the same row, you decide.",
  export: "Max rows are sent out, and new rows are created there.",
};

function NewSyncDialog({ c, p, preset, onClose }: { c: Connection; p: ProviderInfo; preset?: SyncPresetInfo; onClose: () => void }) {
  const api = useConnectionsApi();
  const [objectId, setObjectId] = useState(preset?.object ?? p.objects[0]?.id ?? "");
  const o = p.objects.find((x) => x.id === objectId) ?? p.objects[0];
  const [config, setConfig] = useState<Record<string, string>>(preset?.configDefaults ?? {});
  const [direction, setDirection] = useState<Direction>(preset?.direction ?? o?.directions[0] ?? "import");
  const [fields, setFields] = useState<string[]>(preset?.fields ?? o?.fields.map((f) => f.key) ?? []);
  const [customMap, setCustomMap] = useState<Record<string, string>>({});
  const [notifyInbox, setNotifyInbox] = useState(true);
  const [policy, setPolicy] = useState<"ask" | "max" | "external">("ask");
  const [interval, setInterval] = useState(String(preset?.intervalMinutes ?? 15));
  const [target, setTarget] = useState("new");
  const [name, setName] = useState(preset?.databaseName ?? "");
  const [preview, setPreview] = useState<{ items: { externalId: string; values: Record<string, unknown> }[]; more: boolean } | null>(null);
  const [busy, setBusy] = useState<"preview" | "create" | null>(null);
  const dbs = useOp<{ databases: { _id: string; title: string }[] }>("databases.list", {});
  const targetDb = useOp<{ database: { properties?: { id: string; name: string; type: string }[] } }>("databases.get", target !== "new" ? { databaseId: target } : "skip");
  const targetProps = targetDb.data?.database?.properties ?? [];
  if (!o) return null;
  const missing = o.config.some((f) => f.required && !config[f.key]?.trim());
  const look = async () => {
    setBusy("preview");
    try {
      setPreview(await api.call("preview", { connectionId: c.id, object: o.id, config }));
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(null);
    }
  };
  const create = async () => {
    setBusy("create");
    try {
      const customFieldMap =
        target !== "new"
          ? fields
              .map((field) => ({ field, propertyId: customMap[field] }))
              .filter((m) => !!m.propertyId)
          : undefined;
      await api.call("createSync", {
        input: {
          connectionId: c.id,
          object: o.id,
          direction,
          config,
          fields,
          customFieldMap: customFieldMap?.length ? customFieldMap : undefined,
          notifyInbox,
          conflictPolicy: policy,
          intervalMinutes: Number(interval),
          databaseId: target === "new" ? null : target,
          name: name.trim() || undefined,
        },
      });
      toast.success("Syncing — rows appear in a moment");
      onClose();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(null);
    }
  };
  const shown = o.fields.filter((f) => fields.includes(f.key));
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={`Sync ${p.name} ${o.name.toLowerCase()}`}
      description={`Each ${o.one} becomes a row in a Max database. Nothing is deleted in Max if it's removed in ${p.name}.`}
      size="lg"
      footer={
        <>
          <Button onClick={look} pending={busy === "preview"} disabled={missing}>Preview</Button>
          <Button variant="primary" onClick={create} pending={busy === "create"} disabled={missing}>Start syncing</Button>
        </>
      }
    >
      <div className="grid gap-4 px-5 pb-4">
        {p.objects.length > 1 && <Segmented label="What to sync" value={objectId} onChange={setObjectId} options={p.objects.map((x) => ({ value: x.id, label: x.name }))} />}
        {o.config.map((f) => (
          <Field key={f.key} label={f.label} help={f.hint} htmlFor={`cfg-${f.key}`}>
            <Input id={`cfg-${f.key}`} value={config[f.key] ?? ""} onChange={(e) => setConfig((x) => ({ ...x, [f.key]: e.target.value }))} placeholder={f.placeholder} spellCheck={false} />
          </Field>
        ))}
        {o.directions.length > 1 && (
          <div className="grid gap-1.5">
            <p className="text-[13px] font-medium">Direction</p>
            <Segmented label="Direction" value={direction} onChange={setDirection} options={o.directions.map((d) => ({ value: d, label: DIRECTION_LABEL[d] }))} />
            <p className="text-[12px] text-fg-3">{DIRECTION_HINT[direction]}</p>
          </div>
        )}
        {direction === "two_way" && (
          <Select label="When both sides change a row" variant="filled" value={policy} onChange={(v) => setPolicy(v as typeof policy)} options={[{ value: "ask", label: "Ask me which to keep" }, { value: "max", label: "Keep Max's version" }, { value: "external", label: `Keep ${p.name}'s version` }]} />
        )}
        <div className="grid gap-1.5">
          <p className="text-[13px] font-medium">Fields</p>
          <div className="flex flex-wrap gap-1.5">
            {o.fields.map((f) => {
              const on = fields.includes(f.key);
              return (
                <button key={f.key} type="button" disabled={f.title} aria-pressed={on} onClick={() => setFields((xs) => (on ? xs.filter((x) => x !== f.key) : [...xs, f.key]))} className={cn("h-7 rounded-full px-2.5 text-[12.5px] shadow-[0_0_0_1px_var(--line)] transition-colors", on ? "bg-accent-soft text-accent shadow-none" : "text-fg-3 hover:bg-hover", f.title && "opacity-80")}>
                  {f.label}
                  {direction !== "import" && f.writable && <span className="ml-1 text-[10.5px] opacity-70">↔</span>}
                </button>
              );
            })}
          </div>
          {direction !== "import" && <p className="text-[12px] text-fg-3">↔ fields can be changed from Max. Others come from {p.name} only.</p>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Into" variant="filled" value={target} onChange={(v) => (setTarget(v), setCustomMap({}))} options={[{ value: "new", label: "A new database" }, ...(dbs.data?.databases ?? []).map((d) => ({ value: d._id, label: d.title || "Untitled database" }))]} />
          <Select label="How often" variant="filled" value={interval} onChange={setInterval} options={FREQUENCIES} />
        </div>
        {target !== "new" && targetProps.length > 0 && (
          <div className="grid gap-2 rounded-lg p-3 shadow-[0_0_0_1px_var(--line)]">
            <p className="text-[12.5px] font-medium text-fg-2">Field mapping</p>
            <p className="text-[12px] text-fg-3">Map each {p.name} field to an existing column, or let Max create a new column.</p>
            <div className="grid gap-1.5">
              {shown.map((f) => (
                <div key={f.key} className="grid grid-cols-[140px_1fr] items-center gap-2 text-[12.5px]">
                  <span className="truncate font-medium text-fg-2">{f.label}</span>
                  <Select
                    label={`Map ${f.label}`}
                    size="sm"
                    variant="filled"
                    value={customMap[f.key] ?? ""}
                    onChange={(v) => setCustomMap((m) => ({ ...m, [f.key]: v }))}
                    options={[
                      { value: "", label: "Auto-match by name & type" },
                      { value: "new", label: `Create new “${f.label}” column` },
                      ...targetProps.map((tp) => ({ value: tp.id, label: `${tp.name} (${tp.type})` })),
                    ]}
                  />
                </div>
              ))}
            </div>
          </div>
        )}
        <label className="flex items-center justify-between gap-3 text-[13px]">
          <span>
            <span className="block font-medium">Notify inbox on new {o.one}s</span>
            <span className="block text-[12px] text-fg-3">Show newly arrived {p.name} items in your Max inbox.</span>
          </span>
          <Switch checked={notifyInbox} onCheckedChange={setNotifyInbox} label="Notify inbox on new items" />
        </label>
        {target === "new" && <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={`Name, e.g. ${p.name} · ${Object.values(config)[0] || o.name}`} aria-label="Database name" />}
        {preview && (
          <div className="overflow-x-auto rounded-lg shadow-[0_0_0_1px_var(--line)]">
            <table className="w-full text-left text-[12.5px]" aria-label="Preview">
              <thead className="bg-surface-2 text-fg-3">
                <tr>{shown.map((f) => <th key={f.key} className="whitespace-nowrap px-2.5 py-1.5 font-medium">{f.label}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-line">
                {preview.items.length === 0 ? (
                  <tr><td className="px-2.5 py-3 text-fg-3" colSpan={shown.length}>Nothing here yet. New {o.one}s will appear as they&apos;re made.</td></tr>
                ) : (
                  preview.items.slice(0, 8).map((it) => (
                    <tr key={it.externalId}>{shown.map((f) => <td key={f.key} className="max-w-[220px] truncate px-2.5 py-1.5">{format(it.values[f.key])}</td>)}</tr>
                  ))
                )}
              </tbody>
            </table>
            {preview.more && <p className="bg-surface-2 px-2.5 py-1.5 text-[11.5px] text-fg-3">And more. Everything comes in over the first few runs.</p>}
          </div>
        )}
      </div>
    </Dialog>
  );
}

const format = (v: unknown) => (Array.isArray(v) ? v.join(", ") : v === null || v === undefined || v === "" ? "—" : String(v));

function SyncRow({ s, p }: { s: Sync; p: ProviderInfo | undefined }) {
  const api = useConnectionsApi();
  const [details, setDetails] = useState(false);
  const act = (patch: Record<string, unknown>, done: string) => api.call("updateSync", { id: s.id, patch }).then(() => toast.success(done), notifyError);
  const remove = async () => {
    if (!(await confirmAction({ title: `Stop syncing “${s.name}”?`, body: <p>The database and its rows stay in Max as ordinary rows. Nothing changes in {p?.name ?? "the service"}.</p>, confirmLabel: "Stop syncing", tone: "danger" }))) return;
    api.call("deleteSync", { id: s.id }).then(() => toast.success("Sync removed"), notifyError);
  };
  const state = s.running ? "Syncing now…" : s.status === "paused" ? "Paused" : s.lastError ? s.lastError : s.lastSuccessAt ? `Synced ${timeAgo(s.lastSuccessAt)}` : "Waiting for its first run";
  return (
    <li className="flex items-center gap-3 py-2.5 text-[13px]">
      <ProviderMark p={p} size={28} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5 font-medium">
          <a href={pageHref(s.databaseId)} className="hover:underline">{s.name}</a>
          <Chip className="bg-surface-2 text-fg-2">{DIRECTION_LABEL[s.direction]}</Chip>
          {s.status !== "active" && <Chip className={tone(s.status)}>{s.status === "error" ? "Needs attention" : "Paused"}</Chip>}
          {s.openConflicts > 0 && (
            <button type="button" onClick={() => setDetails(true)}>
              <Chip className="bg-warning-soft text-warning">{s.openConflicts} to review</Chip>
            </button>
          )}
        </span>
        <span className={cn("block truncate text-[12px]", s.lastError ? "text-warning" : "text-fg-3")}>
          {state} · {s.stats.created + s.stats.updated} in{s.direction !== "import" ? ` · ${s.stats.pushed} out` : ""}
        </span>
      </span>
      <Button size="xs" onClick={() => act({ runNow: true }, "Syncing")} disabled={s.status === "paused" || s.running} icon={<RefreshCw className="size-3.5" />}>
        Sync now
      </Button>
      <Menu>
        <MenuTrigger asChild>
          <IconButton label={`Manage ${s.name}`} size="sm"><MoreHorizontal className="size-4" /></IconButton>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem icon={<History />} onSelect={() => setDetails(true)}>History and changes…</MenuItem>
          <MenuItem icon={<ExternalLink />} onSelect={() => window.location.assign(pageHref(s.databaseId))}>Open database</MenuItem>
          {s.status === "paused" ? <MenuItem icon={<Play />} onSelect={() => act({ paused: false }, "Resumed")}>Resume</MenuItem> : <MenuItem icon={<Pause />} onSelect={() => act({ paused: true }, "Paused")}>Pause</MenuItem>}
          <MenuSeparator />
          <MenuItem icon={<Trash2 />} danger onSelect={remove}>Stop syncing…</MenuItem>
        </MenuContent>
      </Menu>
      {details && <SyncDetails s={s} p={p} onClose={() => setDetails(false)} />}
    </li>
  );
}

function SyncDetails({ s, p, onClose }: { s: Sync; p: ProviderInfo | undefined; onClose: () => void }) {
  const api = useConnectionsApi();
  const q = useConnectionsRead<SyncHistory>("history", { syncId: s.id }, true);
  const hook = useConnectionsRead<{ secret: string; path: string }>("hookSecret", s.hookUrl ? { syncId: s.id } : "skip");
  const set = (patch: Record<string, unknown>) => api.call("updateSync", { id: s.id, patch }).then(() => toast.success("Saved"), notifyError);
  const keep = (id: string, k: "max" | "external") => api.call("resolve", { id, keep: k }).then(() => toast.success(k === "max" ? "Kept Max's version" : `Kept ${p?.name ?? "the other"} version`), notifyError);
  const h = q.data;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={s.name} description={`${DIRECTION_LABEL[s.direction]} with ${p?.name ?? s.provider}${Object.values(s.config).length ? ` · ${Object.values(s.config).join(" · ")}` : ""}`} size="lg">
      <div className="grid gap-5 px-5 pb-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="How often" variant="filled" value={String(s.intervalMinutes)} onChange={(v) => set({ intervalMinutes: Number(v) })} options={FREQUENCIES.some((f) => f.value === String(s.intervalMinutes)) ? FREQUENCIES : [...FREQUENCIES, { value: String(s.intervalMinutes), label: `Every ${s.intervalMinutes} minutes` }]} />
          {s.direction === "two_way" && <Select label="When both sides change" variant="filled" value={s.conflictPolicy} onChange={(v) => set({ conflictPolicy: v })} options={[{ value: "ask", label: "Ask me" }, { value: "max", label: "Keep Max's version" }, { value: "external", label: `Keep ${p?.name ?? "their"} version` }]} />}
        </div>
        {!h ? (
          <Skeleton className="h-40" />
        ) : (
          <>
            {h.conflicts.length > 0 && (
              <section aria-label="Changes to review" className="grid gap-2">
                <h4 className="text-[13px] font-semibold">Both sides changed</h4>
                {h.conflicts.map((x) => (
                  <div key={x.id} className="rounded-lg p-3 shadow-[0_0_0_1px_var(--line)]">
                    <a href={pageHref(x.recordId, x.title)} className="text-[13px] font-medium hover:underline">{x.title || "Untitled"}</a>
                    <table className="mt-2 w-full text-[12.5px]">
                      <thead className="text-left text-fg-3"><tr><th className="w-1/4 font-medium" /><th className="font-medium">In Max</th><th className="font-medium">In {p?.name}</th></tr></thead>
                      <tbody>
                        {x.fields.map((f) => (
                          <tr key={f.field}><td className="py-0.5 text-fg-3">{f.label}</td><td className="py-0.5">{format(f.max)}</td><td className="py-0.5">{format(f.external)}</td></tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="mt-2 flex justify-end gap-2">
                      <Button size="xs" onClick={() => keep(x.id, "external")}>Keep {p?.name}&apos;s</Button>
                      <Button size="xs" variant="primary" onClick={() => keep(x.id, "max")}>Keep Max&apos;s</Button>
                    </div>
                  </div>
                ))}
              </section>
            )}
            <p className="text-[12.5px] text-fg-3">
              {h.linked} rows linked{h.removedExternally ? ` · ${h.removedExternally} removed in ${p?.name} (kept in Max)` : ""} · next run {s.status === "paused" ? "when resumed" : timeAgo(s.nextRunAt).replace(" ago", "") === "just now" ? "soon" : new Date(s.nextRunAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
            </p>
            <section aria-label="Sync history">
              <h4 className="mb-1 text-[13px] font-semibold">History</h4>
              {h.runs.length === 0 ? (
                <p className="text-[12.5px] text-fg-3">No changes yet.</p>
              ) : (
                <ul className="divide-y divide-line text-[12.5px]">
                  {h.runs.map((r) => (
                    <li key={r.id} className="flex items-center gap-2 py-1.5">
                      <span className="w-24 shrink-0 text-fg-3">{timeAgo(r.finishedAt)}</span>
                      <span className={cn("min-w-0 flex-1 truncate", r.error && "text-warning")}>{r.error ?? [r.created && `${r.created} new`, r.updated && `${r.updated} updated`, r.pushed && `${r.pushed} sent`, r.conflicts && `${r.conflicts} to review`].filter(Boolean).join(" · ")}</span>
                      <span className="shrink-0 text-fg-3">{r.trigger === "hook" ? "on change" : r.trigger === "manual" ? "by hand" : "scheduled"}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {hook.data && (
              <section aria-label="Instant updates" className="grid gap-1.5 rounded-lg bg-surface-2 p-3 text-[12.5px]">
                <h4 className="font-semibold">Instant updates (optional)</h4>
                <p className="text-fg-3">In GitHub → the repository → Settings → Webhooks, add a webhook with this address and secret, content type JSON, for Issues and Pull requests. Max then syncs right after each change.</p>
                <Input readOnly value={`${window.location.origin}${hook.data.path}`} aria-label="Webhook address" onFocus={(e) => e.currentTarget.select()} />
                <Input readOnly value={hook.data.secret} aria-label="Webhook secret" onFocus={(e) => e.currentTarget.select()} />
              </section>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
