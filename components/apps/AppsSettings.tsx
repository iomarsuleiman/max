"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Activity, AlertTriangle, BadgeCheck, Blocks, Bot, ChevronRight, Code2, Copy, Plug, Trash2 } from "@/components/icons";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { BrandIcon } from "@/components/connections/BrandIcons";
import { toast } from "sonner";
import { Button, Dialog, Field, Input, Notice, Segmented, Select, Textarea, confirmAction } from "@/components/ui";
import { ResourcePicker } from "./Consent";
import { notifyError } from "@/components/workspace/context";
import { PageIcon } from "@/components/workspace/PageIcon";
import { APP_CATEGORIES, EVENT_LIST, SCOPE_LABEL, useAppsApi, useAppsRead, type AppListing, type Installation } from "@/lib/client/apps";
import { activeWorkspace } from "@/lib/client/workspace";
import { timeAgo } from "@/lib/client/format";

function AppIcon({ app, size = 20 }: { app: Pick<AppListing, "icon"> | null; size?: number }) {
  if (!app?.icon) return <span className="grid shrink-0 place-items-center rounded-lg bg-surface-2 shadow-[inset_0_0_0_1px_var(--line)]" style={{ width: size + 12, height: size + 12 }}><Blocks className="size-4 text-fg-2" /></span>;
  return <span className="grid shrink-0 place-items-center rounded-lg bg-surface-2 shadow-[inset_0_0_0_1px_var(--line)]" style={{ width: size + 12, height: size + 12 }}><PageIcon icon={app.icon} size={size} /></span>;
}

/** Settings → Connections: the marketplace, what's connected here, and apps you're building. */
export function AppsSettings() {
  return (
    <div>
      <Marketplace />
      <Connected />
      <Developer />
    </div>
  );
}

function Marketplace() {
  const q = useAppsRead<{ apps: AppListing[] }>("marketplace", {});
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [sort, setSort] = useState<"popular" | "new" | "name">("popular");
  const all = (q.data?.apps ?? []).filter((a) => a.status === "published");
  const term = search.trim().toLowerCase();
  const listed = all
    .filter((a) => (category === "all" || a.category === category) && (!term || `${a.name} ${a.description}`.toLowerCase().includes(term)))
    .sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : sort === "new" ? (b.createdAt ?? 0) - (a.createdAt ?? 0) : b.installs - a.installs || Number(!!b.verified) - Number(!!a.verified)));
  const categories = [...new Set(all.map((a) => a.category).filter(Boolean))] as string[];
  const builtIn = [
    { name: "Notion", hint: "Import pages, databases, colors and images", icon: <BrandIcon id="notion" size={32} />, href: "#notion" },
    { name: "AI assistants (MCP)", hint: "Claude, ChatGPT, Cursor and other MCP clients", icon: <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 shadow-[inset_0_0_0_1px_var(--line)]"><Bot className="size-4 text-fg-2" /></span>, href: "#assistants" },
    { name: "Your own app (API)", hint: "Build a connector: REST API, OAuth and webhooks", icon: <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 shadow-[inset_0_0_0_1px_var(--line)]"><Code2 className="size-4 text-fg-2" /></span>, href: "#developers" },
  ];
  return (
    <section className="mb-7" aria-label="Marketplace">
      <div className="mb-2 px-1">
        <h3 className="text-[12.5px] font-medium text-fg-3">Marketplace</h3>
        <p className="mt-0.5 text-[12px] text-fg-3/80">Apps that work with Max. Every listed app is reviewed and only gets the permissions you approve.</p>
      </div>
      {all.length > 0 && (
        <div className="mb-2.5 flex flex-wrap items-center gap-2">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search apps" aria-label="Search apps" className="h-8 min-w-0 flex-1 basis-40" />
          {categories.length > 0 && <Select label="Category" size="sm" variant="filled" value={category} onChange={setCategory} options={[{ value: "all", label: "All categories" }, ...categories.map((c) => ({ value: c, label: c }))]} />}
          <Select label="Sort" size="sm" variant="filled" value={sort} onChange={(v) => setSort(v as typeof sort)} options={[{ value: "popular", label: "Most used" }, { value: "new", label: "Newest" }, { value: "name", label: "A–Z" }]} />
        </div>
      )}
      <div className="settings-card divide-y divide-line">
        {builtIn.map((b) => (
          <a key={b.name} href={b.href} className="-mx-4 flex items-center gap-3 px-4 py-3 transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-hover">
            {b.icon}
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-[13.5px] font-medium text-fg">{b.name} <span className="text-[11.5px] font-normal text-fg-3">· built in</span></span>
              <span className="block truncate text-[12.5px] text-fg-3">{b.hint}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-fg-3" aria-hidden />
          </a>
        ))}
        {listed.map((a) => (
          <Link key={a.id} href={`/apps/${a.id}`} className="-mx-4 flex items-center gap-3 px-4 py-3 transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-hover">
            <AppIcon app={a} size={20} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-[13.5px] font-medium text-fg">{a.name}{a.verified && <BadgeCheck className="size-3.5 text-accent" aria-label="Verified publisher" />}</span>
              <span className="block truncate text-[12.5px] text-fg-3">{a.description}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-fg-3" aria-hidden />
          </Link>
        ))}
      </div>
    </section>
  );
}

function Connected() {
  const api = useAppsApi();
  const ws = activeWorkspace();
  const [managing, setManaging] = useState<Installation | null>(null);
  const q = useAppsRead<{ installations: Installation[] }>("installed", { ws });
  const list = q.data?.installations ?? [];
  if (q.error || list.length === 0) return null;
  return (
    <section className="mb-7" aria-label="Connected apps">
      <h3 className="mb-2 px-1 text-[12.5px] font-medium text-fg-3">Installed apps</h3>
      <div className="settings-card divide-y divide-line">
        {list.map((i) => (
          <div key={i.id} className="flex items-center gap-3 py-3 text-[13px]">
            <AppIcon app={i.app} size={18} />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{i.app?.name ?? "Deleted app"}</span>
              <span className="block truncate text-[12px] text-fg-3">{i.resources ? `${i.resources.length} page${i.resources.length === 1 ? "" : "s"}` : "Everything"} · {i.scopes.map((s) => SCOPE_LABEL[s] ?? s).join(" · ")} · {i.lastUsedAt ? `used ${timeAgo(i.lastUsedAt)}` : i.connected ? "not used yet" : "waiting for the app"}</span>
              {i.wantsMore.length > 0 && <span className="block text-[12px] text-warning">Asks for more: {i.wantsMore.map((s) => SCOPE_LABEL[s] ?? s).join(", ")}</span>}
            </span>
            <Button size="xs" onClick={() => setManaging(i)}>Manage</Button>
            <Button
              size="xs"
              variant="ghost"
              className="text-danger hover:bg-danger-soft"
              onClick={async () => {
                if (!(await confirmAction({ title: `Disconnect ${i.app?.name ?? "this app"}?`, body: <p>It loses access immediately.</p>, confirmLabel: "Disconnect", tone: "danger" }))) return;
                api.call("revoke", { installationId: i.id }).then(() => toast.success("Disconnected"), (e) => notifyError(e));
              }}
            >
              Disconnect
            </Button>
          </div>
        ))}
      </div>
      {managing && <ManageInstall i={managing} ws={ws} onClose={() => setManaging(null)} />}
    </section>
  );
}

/** Change what an installed app may do, and where, without reconnecting it; see what it did. */
function ManageInstall({ i, ws, onClose }: { i: Installation; ws: string | null; onClose: () => void }) {
  const api = useAppsApi();
  const all = [...new Set([...(i.app?.scopes ?? []), ...i.scopes])];
  const [scopes, setScopes] = useState(new Set(i.scopes));
  const [limit, setLimit] = useState<"all" | "some">(i.resources ? "some" : "all");
  const [picked, setPicked] = useState(new Set(i.resources ?? []));
  const save = () => api.call("updateInstall", { installationId: i.id, scopes: [...scopes], resources: limit === "some" ? [...picked] : null }).then(() => (toast.success("Saved"), onClose()), notifyError);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={i.app?.name ?? "App"} description="Changes apply at once. The app doesn't need to reconnect." footer={<Button variant="primary" onClick={save} disabled={!scopes.size || (limit === "some" && !picked.size)}>Save</Button>}>
      <div className="grid gap-4 px-5 pb-4">
        {i.wantsMore.length > 0 && <Notice tone="info" title="This app asks for more">It now also wants to {i.wantsMore.map((s) => (SCOPE_LABEL[s] ?? s).toLowerCase()).join(", ")}. Tick them below to allow it, or leave them off.</Notice>}
        <ul className="grid gap-2" aria-label="Permissions">
          {all.map((s) => (
            <li key={s}>
              <label className="flex items-center gap-2.5 text-[13.5px]">
                <input type="checkbox" checked={scopes.has(s)} onChange={(e) => { const next = new Set(scopes); if (e.target.checked) next.add(s); else next.delete(s); setScopes(next); }} />
                {SCOPE_LABEL[s] ?? s}
                {i.wantsMore.includes(s) && <span className="rounded-full bg-accent-soft px-1.5 text-[11px] text-accent">New</span>}
              </label>
            </li>
          ))}
        </ul>
        <ResourcePicker ws={ws} limit={limit} onLimit={setLimit} picked={picked} onPick={setPicked} />
        <section aria-label="Recent activity">
          <h4 className="mb-1 text-[13px] font-semibold">Recent activity <span className="font-normal text-fg-3">· {i.calls} calls</span></h4>
          {i.recent.length === 0 ? (
            <p className="text-[12.5px] text-fg-3">Nothing yet.</p>
          ) : (
            <ul className="max-h-40 divide-y divide-line overflow-y-auto text-[12.5px]">
              {i.recent.map((r, n) => (
                <li key={n} className="flex gap-2 py-1">
                  <span className="w-20 shrink-0 text-fg-3">{timeAgo(r.at)}</span>
                  <code className="min-w-0 flex-1 truncate font-mono">{r.op}</code>
                  <span className={r.ok ? "text-fg-3" : "text-danger"}>{r.ok ? "ok" : "refused"}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Dialog>
  );
}

function Developer() {
  const api = useAppsApi();
  const q = useAppsRead<{ apps: AppListing[] }>("mine", {});
  const [editing, setEditing] = useState<AppListing | "new" | null>(null);
  const [dash, setDash] = useState<AppListing | null>(null);
  const [secrets, setSecrets] = useState<{ clientId?: string; clientSecret: string; signingSecret: string } | null>(null);
  const act = (action: string, appId: string, done: string) =>
    api.call<{ clientSecret?: string; signingSecret?: string }>("manage", { action, appId }).then(
      (r) => {
        toast.success(done);
        if (r.clientSecret && r.signingSecret) setSecrets({ clientId: appId, clientSecret: r.clientSecret, signingSecret: r.signingSecret });
      },
      (e) => notifyError(e),
    );
  return (
    <section id="developers" className="mb-7" aria-label="Your apps">
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <h3 className="text-[12.5px] font-medium text-fg-3">Developers</h3>
        <Button size="xs" variant="primary" onClick={() => setEditing("new")}>New app</Button>
      </div>
      <div className="settings-card divide-y divide-line">
        <p className="py-3 text-[12.5px] text-fg-3">
          Register an app to use Max&apos;s API (<code className="font-mono text-[11.5px]">POST /api/v1/ops</code>), sign people in with OAuth, and receive webhooks. <a href="/docs/api-reference" target="_blank" className="underline underline-offset-2">API reference</a> · <a href="/api/v1/openapi.json" target="_blank" className="underline underline-offset-2">OpenAPI</a> · <a href="/api/v1/sdk.ts" target="_blank" className="underline underline-offset-2">TypeScript SDK</a>
        </p>
        {(q.data?.apps ?? []).map((a) => (
          <div key={a.id} className="grid gap-1.5 py-3 text-[13px]">
            <div className="flex items-center gap-3">
              <AppIcon app={a} size={18} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{a.name} <span className="rounded-full bg-surface-2 px-1.5 py-0.5 text-[11px] font-normal capitalize text-fg-2">{a.status}</span></span>
                <span className="block truncate font-mono text-[11.5px] text-fg-3">client_id {a.clientId}</span>
              </span>
              <Button size="xs" variant="ghost" onClick={() => setDash(a)}>Dashboard</Button>
              <Button size="xs" variant="ghost" onClick={() => setEditing(a)}>Edit</Button>
              <Link href={`/apps/${a.id}`} className="rounded px-2 py-1 text-[12px] hover:bg-hover">Connect</Link>
              {(a.status === "private" || a.status === "rejected") && <Button size="xs" variant="ghost" onClick={() => act("submit", a.id, "Submitted for review")}>Submit</Button>}
              <Button size="xs" variant="ghost" onClick={() => act("rotate", a.id, "New secrets created. The old ones stop working now.")}>New secrets</Button>
              <Button size="xs" variant="ghost" aria-label={`Delete ${a.name}`} onClick={async () => (await confirmAction({ title: `Delete ${a.name}?`, body: <p>Every workspace it&apos;s connected to loses it.</p>, confirmLabel: "Delete app", tone: "danger" })) && act("delete", a.id, "App deleted")}>
                <Trash2 className="size-3.5" />
              </Button>
            </div>
            {a.reviewNote && <p className="ps-11 text-[12px] text-warning">Review: {a.reviewNote}</p>}
          </div>
        ))}
      </div>
      {dash && <DevDashboard app={dash} onClose={() => setDash(null)} />}
      {editing && (
        <AppEditor
          app={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onCreated={(s) => setSecrets(s)}
        />
      )}
      {secrets && (
        <Dialog open onOpenChange={(o) => !o && setSecrets(null)} title="Save these secrets now" description="They're shown only once. Keep them on your app's server, never in a browser or a repository.">
          <div className="grid gap-2 px-5 pb-5 pt-2 font-mono text-[12.5px]">
            {secrets.clientId && <Secret label="client_id" value={secrets.clientId} />}
            <Secret label="client_secret" value={secrets.clientSecret} />
            <Secret label="webhook signing secret" value={secrets.signingSecret} />
            <div className="flex justify-end">
              <Button variant="primary" onClick={() => setSecrets(null)}>I saved them</Button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}

function Secret({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="font-sans text-[12px] text-fg-3">{label}</p>
      <div className="flex items-center gap-2 rounded-md bg-surface-2 px-3 py-1.5">
        <span className="min-w-0 flex-1 truncate">{value}</span>
        <Button size="xs" variant="ghost" icon={<Copy className="size-3.5" />} onClick={() => navigator.clipboard.writeText(value).then(() => toast.success("Copied"))}>Copy</Button>
      </div>
    </div>
  );
}

function AppEditor({ app, onClose, onCreated }: { app: AppListing | null; onClose: () => void; onCreated: (s: { clientId: string; clientSecret: string; signingSecret: string }) => void }) {
  const api = useAppsApi();
  const [name, setName] = useState(app?.name ?? "");
  const [description, setDescription] = useState(app?.description ?? "");
  const [website, setWebsite] = useState(app?.website ?? "");
  const [scopes, setScopes] = useState<Set<string>>(new Set(app?.scopes ?? ["read_content"]));
  const [redirects, setRedirects] = useState((app?.redirectUris ?? []).join("\n"));
  const [webhook, setWebhook] = useState(app?.webhookUrl ?? "");
  const [events, setEvents] = useState<Set<string>>(new Set(app?.events ?? []));
  const [category, setCategory] = useState(app?.category ?? "Productivity");
  const [privacy, setPrivacy] = useState(app?.privacyUrl ?? "");
  const [support, setSupport] = useState(app?.supportUrl ?? "");
  const [changelog, setChangelog] = useState(app?.changelog ?? "");
  const [publicClient, setPublicClient] = useState(!!app?.publicClient);
  const [busy, setBusy] = useState(false);
  const toggle = (set: Set<string>, v: string) => {
    const n = new Set(set);
    if (n.has(v)) n.delete(v);
    else n.add(v);
    return n;
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const payload = { name, description, website: website.trim() || null, scopes: [...scopes], redirectUris: redirects.split(/\s+/).filter(Boolean), webhookUrl: webhook.trim() || null, events: [...events], category, privacyUrl: privacy.trim() || null, supportUrl: support.trim() || null, changelog: changelog.trim() || null, publicClient };
    try {
      if (app) {
        const r = await api.call<{ status: string }>("manage", { action: "update", appId: app.id, app: payload });
        toast.success(r.status === "submitted" && app.status === "published" ? "Saved. It asks for more now, so it's back in review." : "Saved");
      } else {
        const r = await api.call<{ clientId: string; clientSecret: string; signingSecret: string }>("manage", { action: "create", app: payload });
        onCreated(r);
      }
      onClose();
    } catch (err) {
      notifyError(err);
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={app ? `Edit ${app.name}` : "New app"} size="lg">
      <form onSubmit={submit} className="grid gap-3 px-5 pb-5 pt-2 text-[13px]">
        <Field label="Name" htmlFor="app-name"><Input id="app-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} required /></Field>
        <Field label="What it does" htmlFor="app-desc"><Textarea id="app-desc" rows={2} value={description} maxLength={600} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label="Website" htmlFor="app-site"><Input id="app-site" value={website} placeholder="https://example.com" onChange={(e) => setWebsite(e.target.value)} /></Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Select label="Category" variant="filled" value={category} onChange={setCategory} options={APP_CATEGORIES.map((c) => ({ value: c, label: c }))} />
          <Field label="Privacy policy" htmlFor="app-privacy"><Input id="app-privacy" value={privacy} placeholder="https://…/privacy" onChange={(e) => setPrivacy(e.target.value)} /></Field>
          <Field label="Support" htmlFor="app-support"><Input id="app-support" value={support} placeholder="https://…/support" onChange={(e) => setSupport(e.target.value)} /></Field>
        </div>
        <Field label="What's new in this version" htmlFor="app-changelog" help="Shown on the listing when Max's team approves the update."><Textarea id="app-changelog" rows={2} value={changelog} maxLength={2000} onChange={(e) => setChangelog(e.target.value)} /></Field>
        <fieldset className="grid gap-1.5">
          <legend className="mb-1 font-medium">Permissions it asks for</legend>
          {Object.entries(SCOPE_LABEL).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={scopes.has(k)} onChange={() => setScopes((s) => toggle(s, k))} /> {label}</label>
          ))}
        </fieldset>
        <Field label="OAuth redirect addresses" htmlFor="app-redirects" help="One per line. https://, or http://localhost while developing. Leave empty to connect with a token people copy.">
          <Textarea id="app-redirects" rows={2} value={redirects} onChange={(e) => setRedirects(e.target.value)} placeholder="https://example.com/oauth/max/callback" />
        </Field>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={publicClient} onChange={(e) => setPublicClient(e.target.checked)} /> <span><span className="font-medium">Public app (PKCE)</span><span className="block text-[12px] text-fg-3">A phone, desktop or browser app that can&apos;t keep a secret: it signs people in with PKCE and no client_secret.</span></span></label>
        <Field label="Webhook address" htmlFor="app-webhook" help="Max POSTs signed JSON (ids and event names, never content) here when the events below happen.">
          <Input id="app-webhook" value={webhook} placeholder="https://example.com/webhooks/max" onChange={(e) => setWebhook(e.target.value)} />
        </Field>
        <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
          <legend className="mb-1 font-medium">Events</legend>
          {EVENT_LIST.map((e) => (
            <label key={e} className="flex items-center gap-1.5 font-mono text-[12px]"><input type="checkbox" checked={events.has(e)} onChange={() => setEvents((s) => toggle(s, e))} /> {e}</label>
          ))}
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" pending={busy} disabled={!name.trim() || !scopes.size}>{app ? "Save" : "Create app"}</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** One app's developer dashboard: installs, calls, and webhook deliveries with replay and a test event. */
function DevDashboard({ app, onClose }: { app: AppListing; onClose: () => void }) {
  const api = useAppsApi();
  const [status, setStatus] = useState<"all" | "failed" | "pending" | "delivered">("all");
  const stats = useAppsRead<{ installs: number; removed: number; activeLastWeek: number; calls: number; refused: number; deliveries: { delivered: number; failed: number; pending: number } }>("stats", { appId: app.id });
  const list = useAppsRead<{ deliveries: { id: string; event: string; status: string; attempts: number; createdAt: number; lastError: string | null; payload: string }[] }>("deliveries", status === "all" ? { appId: app.id } : { appId: app.id, status });
  const [open, setOpen] = useState<string | null>(null);
  const s = stats.data;
  const tile = (label: string, value: number | undefined, icon: typeof Plug, color: string) => (
    <div className="rounded-lg bg-surface-2 px-3 py-2">
      <Doodle icon={icon} color={color} size={15} />
      <p className="text-[20px] font-bold tracking-tight">{value ?? "–"}</p>
      <p className="text-[12px] text-fg-3">{label}</p>
    </div>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${app.name} · developer`} size="lg">
      <div className="grid gap-4 px-5 pb-5">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {tile("Connected", s?.installs, Plug, DOODLE.amber)}
          {tile("Active this week", s?.activeLastWeek, Activity, DOODLE.mint)}
          {tile("API calls", s?.calls, Code2, DOODLE.teal)}
          {tile("Webhooks failed (7 days)", s?.deliveries.failed, AlertTriangle, DOODLE.red)}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="flex-1 text-[13px] font-semibold">Webhook deliveries</h4>
          <Segmented size="sm" label="Show" value={status} onChange={setStatus} options={[{ value: "all", label: "All" }, { value: "failed", label: "Failed" }, { value: "pending", label: "Retrying" }, { value: "delivered", label: "Delivered" }]} />
          <Button size="xs" disabled={!app.webhookUrl} onClick={() => api.call("testEvent", { appId: app.id }).then(() => toast.success("Test event sent"), notifyError)}>Send test event</Button>
        </div>
        {!app.webhookUrl && <p className="text-[12.5px] text-fg-3">Add a webhook address (Edit) to receive events.</p>}
        <ul className="max-h-[360px] divide-y divide-line overflow-y-auto text-[12.5px]" aria-label="Deliveries">
          {(list.data?.deliveries ?? []).length === 0 ? (
            <li className="py-3 text-fg-3">No deliveries{status === "all" ? " yet" : ""}.</li>
          ) : (
            list.data!.deliveries.map((d) => (
              <li key={d.id} className="py-1.5">
                <div className="flex items-center gap-2">
                  <span className={d.status === "delivered" ? "text-success" : d.status === "failed" ? "text-danger" : "text-warning"}>●</span>
                  <button type="button" className="min-w-0 flex-1 truncate text-start font-mono hover:underline" onClick={() => setOpen(open === d.id ? null : d.id)}>{d.event}</button>
                  <span className="shrink-0 text-fg-3">{d.attempts} {d.attempts === 1 ? "attempt" : "attempts"} · {timeAgo(d.createdAt)}</span>
                  {d.status !== "pending" && <Button size="xs" variant="ghost" onClick={() => api.call("replay", { deliveryId: d.id }).then(() => toast.success("Sending again"), notifyError)}>Replay</Button>}
                </div>
                {d.lastError && <p className="ps-5 text-danger">{d.lastError}</p>}
                {open === d.id && <pre className="mt-1 overflow-x-auto rounded-md bg-surface-2 p-2 font-mono text-[11.5px]">{JSON.stringify(JSON.parse(d.payload), null, 2)}</pre>}
              </li>
            ))
          )}
        </ul>
        <p className="text-[12px] text-fg-3">Failed deliveries retry after 1 minute, 5 minutes, 30 minutes and 2 hours. Verify each one with the Max-Signature header (see the API guide).</p>
      </div>
    </Dialog>
  );
}
