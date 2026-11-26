"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Activity as ActivityIcon, Ban, Building2, CircleCheck, ExternalLink, Flag, Globe as GlobeIcon, Mail as MailIcon, PauseCircle, RotateCcw, Search, ShieldAlert, Sparkles as SparklesIcon, Users as UsersIcon } from "@/components/icons";
import { toast } from "sonner";
import { Button, Dialog, EmptyState, Segmented, Select, Skeleton, Switch, cn } from "@/components/ui";
import { Topbar } from "@/components/workspace/Topbar";
import { notifyError } from "@/components/workspace/context";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { useAdminApi, type AdminAccessInvestigation, type AdminGrowth, type ConnectionsHealth, type PlatformStaffRole, type AdminOverview, type AdminUser, type AdminUserDetail, type AuditEvent, type Report, type OrganizationAccess } from "@/lib/client/admin";
import { AdminAudit, AdminMarketplace, AdminOrganizations } from "./AdminOrganizations";
import { AdminComms } from "./AdminComms";
import { AdminUpdates } from "./AdminUpdates";
import { EventList, Pager, RoleBadge, downloadCsv, useDebounced } from "./shared";
import { dateTime, timeAgo } from "@/lib/client/format";
import { pageHref } from "@/lib/pageUrl";

type Tab = "overview" | "growth" | "users" | "organizations" | "access" | "apps" | "connections" | "comms" | "updates" | "audit" | "reports";

/**
 * Max's platform admin dashboard: how people and organizations use Max, who belongs where,
 * account and organization standing, the audit trail, incidents and reported problems.
 * Metadata only: page contents are never shown here.
 */
export function AdminDashboard() {
  const api = useAdminApi();
  const [role, setRole] = useState<PlatformStaffRole | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>("overview");
  const [data, setData] = useState<AdminOverview | null>(null);
  const [reports, setReports] = useState<Report[] | null>(null);
  const [focusOrg, setFocusOrg] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      const [o, r] = await Promise.all([api.overview(), api.reports()]);
      setData(o);
      setReports(r.reports);
    } catch (err) {
      notifyError(err, "Couldn't load the dashboard.");
    }
  }, [api]);
  useEffect(() => {
    void api.check().then((r) => {
      setRole(r.admin ? (r.role ?? "admin") : null);
      if (r.admin) void refresh();
    }, () => setRole(null));
  }, [api, refresh]);

  if (role === null) {
    return (
      <>
        <Topbar crumbs={[{ title: "Admin", href: "/admin" }]} />
        <EmptyState icon={<ShieldAlert className="size-5" />} title="This page is for Max's admins" body="Ask the person who runs Max to add your email to MAX_ADMIN_EMAILS." className="mt-24" />
      </>
    );
  }
  const readOnly = role === "support" || role === "security";
  return (
    <>
      <Topbar crumbs={[{ title: "Admin", href: "/admin" }]} />
      <div className="min-h-0 flex-1 overflow-y-auto" id="page-scroll">
        <div className="mx-auto w-full max-w-[1100px] px-4 pb-24 pt-8 sm:px-10">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-mono text-[11px] font-bold tracking-[.16em] text-fg-3">ADMIN{role && role !== "admin" ? ` · ${role.replace("_", " ").toUpperCase()}${readOnly ? " (READ-ONLY)" : ""}` : ""}</p>
              <h1 className="mt-1 text-[30px] font-bold tracking-tight">Dashboard</h1>
            </div>
            <div className="max-w-full overflow-x-auto">
              <Segmented
                label="Section"
                value={tab}
                onChange={(v) => setTab(v as Tab)}
                options={[
                  { value: "overview", label: "Overview" },
                  { value: "growth", label: "Growth" },
                  { value: "users", label: `Users${data ? ` · ${data.totals.users}` : ""}` },
                  { value: "organizations", label: `Organizations${data ? ` · ${data.totals.organizations}` : ""}` },
                  { value: "access", label: "Access check" },
                  { value: "apps", label: "Marketplace" },
                  { value: "connections", label: "Connections" },
                  { value: "updates", label: "Updates" },
                  { value: "comms", label: "Communications" },
                  { value: "audit", label: "Audit" },
                  { value: "reports", label: `Reports${data?.totals.openReports ? ` · ${data.totals.openReports}` : ""}` },
                ]}
              />
            </div>
          </div>
          {!data || !reports ? (
            <div className="mt-8 grid gap-3"><Skeleton className="h-28" /><Skeleton className="h-64" /></div>
          ) : tab === "overview" ? (
            <Overview data={data} reports={reports} onTab={setTab} />
          ) : tab === "growth" ? (
            <AdminGrowthTab onOpenOrg={(id) => (setFocusOrg(id), setTab("organizations"))} />
          ) : tab === "users" ? (
            <Users readOnly={readOnly} canManageFeatures={role === "admin" || role === "org_ops"} onChanged={refresh} onOpenOrg={(id) => (setFocusOrg(id), setTab("organizations"))} />
          ) : tab === "organizations" ? (
            <AdminOrganizations readOnly={readOnly} focus={focusOrg} onFocus={setFocusOrg} onChanged={refresh} />
          ) : tab === "access" ? (
            <AdminAccessInvestigator />
          ) : tab === "apps" ? (
            <AdminMarketplace readOnly={readOnly} />
          ) : tab === "connections" ? (
            <AdminConnections />
          ) : tab === "updates" ? (
            <AdminUpdates readOnly={readOnly} />
          ) : tab === "comms" ? (
            <AdminComms readOnly={readOnly || (role !== "admin" && role !== "comms")} />
          ) : tab === "audit" ? (
            <AdminAudit />
          ) : (
            <Reports reports={reports} onChanged={refresh} />
          )}
        </div>
      </div>
    </>
  );
}

function Stat({ label, value, color, icon }: { label: string; value: number; color: string; icon: Parameters<typeof Doodle>[0]["icon"] }) {
  return (
    <div className="admin-stat">
      <Doodle icon={icon} color={color} size={18} />
      <p className="mt-3 text-[28px] font-bold tracking-tight">{value.toLocaleString("en-US")}</p>
      <p className="text-[13px] text-fg-2">{label}</p>
    </div>
  );
}

/** Eight weeks as small bars: a trend at a glance, the exact count on hover. */
function Trend({ title, weeks, color }: { title: string; weeks: { weekStart: number; count: number }[]; color: string }) {
  const max = Math.max(1, ...weeks.map((w) => w.count));
  const total = weeks.reduce((n, w) => n + w.count, 0);
  return (
    <section className="settings-card py-3">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-[13px] font-medium text-fg-3">{title}</h2>
        <span className="text-[12px] tabular-nums text-fg-3">{total.toLocaleString("en-US")} in 8 weeks</span>
      </div>
      <div className="flex h-20 items-end gap-1.5" role="img" aria-label={`${title}: ${weeks.map((w) => w.count).join(", ")} per week, oldest first`}>
        {weeks.map((w) => (
          <div key={w.weekStart} title={`Week of ${new Date(w.weekStart).toLocaleDateString()}: ${w.count}`} className="min-h-[3px] flex-1 rounded-t-[3px]" style={{ height: `${Math.max(4, (w.count / max) * 100)}%`, background: color, opacity: w.count ? 1 : 0.25 }} />
        ))}
      </div>
    </section>
  );
}

function Overview({ data, reports, onTab }: { data: AdminOverview; reports: Report[]; onTab: (t: Tab) => void }) {
  const t = data.totals;
  const open = reports.filter((r) => r.status === "open").slice(0, 4);
  return (
    <div className="mt-8 grid gap-8">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="People" value={t.users} color={DOODLE.pink} icon={UsersIcon} />
        <Stat label="Active this week" value={t.activeThisWeek} color={DOODLE.mint} icon={ActivityIcon} />
        <Stat label="New this week" value={t.newThisWeek} color={DOODLE.blue} icon={SparklesIcon} />
        <Stat label="Open reports" value={t.openReports} color={DOODLE.red} icon={Flag} />
        <Stat label="Organizations" value={t.organizations} color={DOODLE.violet} icon={Building2} />
        <Stat label="Active organizations" value={t.activeOrganizations} color={DOODLE.teal} icon={ActivityIcon} />
        <Stat label="Organization members" value={t.orgMembers} color={DOODLE.amber} icon={UsersIcon} />
        <Stat label="Pending invitations" value={t.pendingInvites} color={DOODLE.lilac} icon={MailIcon} />
        <Stat label="Published sites" value={t.sites} color={DOODLE.orange} icon={GlobeIcon} />
        <Stat label="Suspended or banned people" value={t.suspended} color={DOODLE.gray} icon={PauseCircle} />
        <Stat label="Suspended or locked orgs" value={t.suspendedOrgs} color={DOODLE.gray} icon={PauseCircle} />
        <Stat label="Failed operations (7 days)" value={t.failuresThisWeek} color={DOODLE.red} icon={ShieldAlert} />
      </div>
      {t.truncated && <p className="text-[12.5px] text-fg-3">Counts cover the newest 5,000 accounts and organizations.</p>}
      {data.onboarding && data.onboarding.started > 0 && <OnboardingAnswers o={data.onboarding} />}
      <div className="grid gap-6 md:grid-cols-2">
        <Trend title="New people per week" weeks={data.trends.signups} color={DOODLE.blue} />
        <Trend title="New organizations per week" weeks={data.trends.organizations} color={DOODLE.violet} />
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <section className="settings-card py-3">
          <h2 className="mb-2 text-[13px] font-medium text-fg-3">Failures this week</h2>
          {data.incidents.length === 0 ? (
            <p className="py-2 text-[13.5px] text-fg-3">No failed operations. 🎉</p>
          ) : (
            data.incidents.slice(0, 6).map((i) => (
              <div key={i.what} className="flex items-center gap-3 py-1.5 text-[13.5px]">
                <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{i.what}</span>
                <span className="tabular-nums text-fg-2">{i.count}×</span>
              </div>
            ))
          )}
          <button type="button" className="mt-2 text-[13px] text-accent-text hover:underline" onClick={() => onTab("audit")}>Audit trail →</button>
        </section>
        <section className="settings-card py-3">
          <h2 className="mb-2 text-[13px] font-medium text-fg-3">Newest reports</h2>
          {open.length === 0 ? <p className="py-2 text-[13.5px] text-fg-3">Nothing open. 🎉</p> : open.map((r) => (
            <p key={r._id} className="line-clamp-1 py-1.5 text-[13.5px]"><KindBadge kind={r.kind} /> {r.message}</p>
          ))}
          <button type="button" className="mt-2 text-[13px] text-accent-text hover:underline" onClick={() => onTab("reports")}>All reports →</button>
        </section>
      </div>
    </div>
  );
}

const PAGE = 50;

function Users({ readOnly, canManageFeatures, onChanged, onOpenOrg }: { readOnly: boolean; canManageFeatures: boolean; onChanged: () => void; onOpenOrg: (id: string) => void }) {
  const api = useAdminApi();
  const [q, setQ] = useState("");
  const search = useDebounced(q);
  const [offset, setOffset] = useState(0);
  const [filter, setFilter] = useState<"all" | "active" | "suspended" | "banned">("all");
  const [page, setPage] = useState<{ users: AdminUser[]; total: number } | null>(null);
  const [acting, setActing] = useState<{ user: AdminUser; status: AdminUser["status"] } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [selfAccess, setSelfAccess] = useState<OrganizationAccess | null>(null);
  const [selfError, setSelfError] = useState(false);
  const [selfBusy, setSelfBusy] = useState(false);
  const loadSelf = useCallback(async () => {
    if (!canManageFeatures) return;
    try { setSelfAccess(await api.myOrganizationAccess()); setSelfError(false); }
    catch { setSelfError(true); }
  }, [api, canManageFeatures]);
  useEffect(() => { void loadSelf(); }, [loadSelf]);
  const load = useCallback(async () => {
    try {
      setPage(await api.users({ search, offset, limit: PAGE }));
    } catch (err) {
      notifyError(err, "Couldn't load people.");
    }
  }, [api, search, offset]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => setOffset(0), [search]);
  const shown = useMemo(() => (page?.users ?? []).filter((u) => filter === "all" || u.status === filter), [page, filter]);
  return (
    <div className="mt-8">
      {canManageFeatures && (
        <div className="settings-card mb-4 flex items-center justify-between gap-3 py-3">
          <div className="min-w-0">
            <p className="text-[14px] font-medium">Organizations for your account</p>
            <p className="text-xs text-fg-3">{selfError ? "Couldn't verify your access. Refresh and try again." : !selfAccess ? "Checking access…" : !selfAccess.enabled ? "Disabled server-wide. Check the Convex MAX_ORGANIZATIONS setting." : selfAccess.canCreate ? "You can create organizations." : "Enable to create organizations from More."}</p>
          </div>
          <Switch label="Organizations for my account" checked={selfAccess?.canCreate ?? false} disabled={selfBusy || selfError || !selfAccess?.enabled}
            onCheckedChange={async (on) => {
              setSelfBusy(true);
              try {
                const result = await api.setOrganizations(undefined, on);
                setSelfAccess(result);
                toast.success(result.canCreate ? "Organizations enabled for your account" : "Organizations disabled for your account");
                await load();
                onChanged();
              } catch (err) { notifyError(err); await loadSelf(); }
              finally { setSelfBusy(false); }
            }} />
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="flex h-9 min-w-[220px] flex-1 items-center gap-2 rounded-lg bg-surface px-3 shadow-[0_0_0_1px_var(--line)]">
          <Search className="size-4 text-fg-3" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, email or id" aria-label="Search users" className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none" />
        </label>
        <Segmented label="Status" value={filter} onChange={(v) => setFilter(v as typeof filter)} options={[{ value: "all", label: "All" }, { value: "active", label: "Active" }, { value: "suspended", label: "Suspended" }, { value: "banned", label: "Banned" }]} />
        <Button size="sm" variant="ghost" disabled={!shown.length} onClick={() => downloadCsv("max-people", shown.map(({ reason: _r, ...u }) => u))}>Export CSV</Button>
      </div>
      {!page ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="overflow-x-auto rounded-xl shadow-[0_0_0_1px_var(--line)]">
          <table className="w-full min-w-[980px] border-collapse text-[13.5px]" aria-label="Users">
            <thead>
              <tr className="text-start text-[12px] text-fg-3">
                {["Person", "Pages", "Databases", "Orgs", "Organizations", "Sites", "Shared", "Invited", "Joined", "Last active", "Status", ""].map((h) => (
                  <th key={h} className="border-b border-line px-3 py-2 text-start font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((u) => (
                <tr key={u.id} className="hover:bg-hover">
                  <td className="border-b border-line px-3 py-2">
                    <button type="button" className="text-start hover:underline" onClick={() => setOpen(u.id)}>
                      <span className="block font-medium">{u.name || "No name"}</span>
                      <span className="block text-[12px] text-fg-3">{u.email || u.id}</span>
                      {u.onboarding?.done && !u.onboarding.skipped && (
                        <span className="block max-w-[260px] truncate text-[11.5px] text-fg-3" title={u.onboarding.uses.map((x) => USE_LABEL[x] ?? x).join(", ")}>
                          {[AUDIENCE_LABEL[u.onboarding.audience ?? ""], u.onboarding.teamSize ? `${u.onboarding.teamSize} people` : null, u.onboarding.role ? ROLE_LABEL[u.onboarding.role] ?? u.onboarding.role : null, u.onboarding.uses.map((x) => USE_LABEL[x] ?? x).join(", ")].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </button>
                  </td>
                  <td className="border-b border-line px-3 py-2 tabular-nums">{u.pages}{u.rows ? <span className="text-fg-3"> + {u.rows} rows</span> : null}</td>
                  <td className="border-b border-line px-3 py-2 tabular-nums">{u.databases}</td>
                  <td className="border-b border-line px-3 py-2 tabular-nums">{u.organizations}</td>
                  <td className="border-b border-line px-3 py-2">
                    <Switch
                      checked={u.orgsOn}
                      disabled={!canManageFeatures || selfAccess?.enabled === false}
                      label={`Organizations for ${u.name || u.email || u.id}`}
                      onCheckedChange={async (on) => {
                        try {
                          const result = await api.setOrganizations(u.id, on);
                          toast.success(result.canCreate ? "Organizations switched on: they can create and invite" : "Organizations switched off for them");
                          await Promise.all([load(), loadSelf()]);
                        } catch (err) {
                          notifyError(err);
                        }
                      }}
                    />
                  </td>
                  <td className="border-b border-line px-3 py-2 tabular-nums">{u.sites}</td>
                  <td className="border-b border-line px-3 py-2 tabular-nums">{u.shares}</td>
                  <td className="border-b border-line px-3 py-2 tabular-nums" title="People who joined Max through their link">{u.invited}</td>
                  <td className="border-b border-line px-3 py-2 text-fg-2">{u.joinedAt ? timeAgo(u.joinedAt) : "—"}</td>
                  <td className="border-b border-line px-3 py-2 text-fg-2">{u.lastActive ? timeAgo(u.lastActive) : "—"}</td>
                  <td className="border-b border-line px-3 py-2"><StatusBadge status={u.status} reason={u.reason} /></td>
                  <td className="border-b border-line px-3 py-2 text-end">
                    {readOnly ? null : u.status === "active" ? (
                      <div className="flex justify-end gap-1">
                        <Button size="xs" variant="ghost" icon={<PauseCircle className="size-3.5" />} onClick={() => setActing({ user: u, status: "suspended" })}>Suspend</Button>
                        <Button size="xs" variant="ghost" className="text-danger hover:bg-danger-soft" icon={<Ban className="size-3.5" />} onClick={() => setActing({ user: u, status: "banned" })}>Ban</Button>
                      </div>
                    ) : (
                      <Button size="xs" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => setActing({ user: u, status: "active" })}>Restore</Button>
                    )}
                  </td>
                </tr>
              ))}
              {!shown.length && (
                <tr><td colSpan={12} className="px-3 py-10 text-center text-fg-3">No one matches.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {page && <Pager offset={offset} total={page.total} size={PAGE} onOffset={setOffset} noun="people" />}
      {open && <UserDetail userId={open} onClose={() => setOpen(null)} onOpenOrg={onOpenOrg} />}
      {acting && (
        <Moderate
          acting={acting}
          onClose={() => setActing(null)}
          onConfirm={async (reason) => {
            try {
              await api.setStatus(acting.user.id, acting.status, reason);
              toast.success(acting.status === "active" ? "Account restored" : acting.status === "suspended" ? "Account suspended" : "Account banned");
              setActing(null);
              void load();
              onChanged();
            } catch (err) {
              notifyError(err);
            }
          }}
        />
      )}
    </div>
  );
}

/** One person: which organizations they belong to (and as what), invitations and admin history. */
function UserDetail({ userId, onClose, onOpenOrg }: { userId: string; onClose: () => void; onOpenOrg: (id: string) => void }) {
  const api = useAdminApi();
  const [d, setD] = useState<AdminUserDetail | null>(null);
  useEffect(() => {
    api.user(userId).then(setD, (err) => (notifyError(err), onClose()));
  }, [api, userId, onClose]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={d?.user.name || d?.user.email || "Person"} description={d ? `${d.user.email ?? d.user.id} · joined ${d.user.joinedAt ? timeAgo(d.user.joinedAt) : "—"}` : undefined} size="lg">
      {!d ? (
        <div className="p-5"><Skeleton className="h-40" /></div>
      ) : (
        <div className="grid max-h-[70vh] gap-5 overflow-y-auto px-5 pb-5 pt-1 text-[13.5px]">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={d.user.status} reason={d.user.reason} />
            <span className="text-fg-3">{d.user.workspaces.length} personal workspace{d.user.workspaces.length === 1 ? "" : "s"}: {d.user.workspaces.map((w) => w.name).join(", ")}</span>
          </div>
          <section>
            <h3 className="mb-1.5 text-[12px] font-medium text-fg-3">Organizations</h3>
            {d.organizations.length === 0 ? <p className="text-fg-3">Not in any organization.</p> : (
              <ul className="grid gap-1" aria-label="Their organizations">
                {d.organizations.map((o) => (
                  <li key={o.id} className="flex items-center gap-2">
                    <button type="button" className="min-w-0 flex-1 truncate text-start hover:underline" onClick={() => (onClose(), onOpenOrg(o.id))}>{o.name}</button>
                    <RoleBadge role={o.role} />
                    {o.status !== "active" && <span className="text-[12px] text-warning">suspended</span>}
                    <span className="text-[12px] text-fg-3">since {timeAgo(o.joinedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {d.invitations.length > 0 && (
            <section>
              <h3 className="mb-1.5 text-[12px] font-medium text-fg-3">Invitations</h3>
              <ul className="grid gap-1">
                {d.invitations.map((i) => (
                  <li key={i.id} className="flex items-center gap-2 text-[13px]">
                    <span className="min-w-0 flex-1 truncate">{i.orgName ?? i.orgId} · as {i.role}{i.invitedByName ? ` · from ${i.invitedByName}` : ""}</span>
                    <span className="text-fg-3">{i.status} · {timeAgo(i.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <EventList events={d.events} empty="No admin or organization activity about this person yet." />
        </div>
      )}
    </Dialog>
  );
}

function Moderate({ acting, onClose, onConfirm }: { acting: { user: AdminUser; status: AdminUser["status"] }; onClose: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const who = acting.user.name || acting.user.email || "this person";
  const copy = {
    suspended: { title: `Suspend ${who}?`, body: "They can still sign in and read their pages, but can't change anything until you restore them.", cta: "Suspend" },
    banned: { title: `Ban ${who}?`, body: "They lose access to Max entirely, their published sites go offline, and pages shared from them stop opening. Nothing is deleted; you can restore them later.", cta: "Ban" },
    active: { title: `Restore ${who}?`, body: "They get full access back.", cta: "Restore" },
  }[acting.status];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={copy.title} description={copy.body}>
      <div className="grid gap-3 px-5 pb-5 pt-2">
        {acting.status !== "active" && (
          <label className="grid gap-1.5 text-[13px]">
            Reason (they&apos;ll see this when they open Max)
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={3} className="rounded-md bg-surface px-3 py-2 shadow-[0_0_0_1px_var(--line)] outline-none focus:shadow-[0_0_0_1.5px_var(--accent)]" />
          </label>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant={acting.status === "active" ? "primary" : "danger"} pending={busy} onClick={async () => { setBusy(true); await onConfirm(reason); setBusy(false); }}>{copy.cta}</Button>
        </div>
      </div>
    </Dialog>
  );
}

function Reports({ reports, onChanged }: { reports: Report[]; onChanged: () => void }) {
  const api = useAdminApi();
  const [filter, setFilter] = useState<"open" | "resolved" | "all">("open");
  const shown = reports.filter((r) => filter === "all" || r.status === filter);
  return (
    <div className="mt-8">
      <div className="mb-3 flex justify-end">
        <Segmented label="Show" value={filter} onChange={(v) => setFilter(v as typeof filter)} options={[{ value: "open", label: "Open" }, { value: "resolved", label: "Resolved" }, { value: "all", label: "All" }]} />
      </div>
      {shown.length === 0 ? (
        <EmptyState icon={<Flag className="size-5" />} title={filter === "open" ? "No open reports" : "No reports here"} body="Reports people send from Max, and from published pages and sites, land here." />
      ) : (
        <ul className="grid gap-3" aria-label="Reports">
          {shown.map((r) => (
            <li key={r._id} className={cn("settings-card py-4", r.status === "resolved" && "opacity-70")}>
              <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-fg-3">
                <KindBadge kind={r.kind} />
                <span>{r.reporterName || r.reporterEmail || "A visitor"}{r.reporterEmail && r.reporterName ? ` · ${r.reporterEmail}` : ""}</span>
                <span title={dateTime(r.createdAt)}>· {timeAgo(r.createdAt)}</span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-[14px]">{r.message}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {r.siteSlug && <Link href={`/site/${r.siteSlug}`} target="_blank" className="inline-flex items-center gap-1 text-[13px] text-accent-text hover:underline">Site: {r.siteSlug} <ExternalLink className="size-3.5" /></Link>}
                {r.url && <a href={r.url} target="_blank" rel="noreferrer" className="inline-flex max-w-[360px] items-center gap-1 truncate text-[13px] text-accent-text hover:underline">{r.url} <ExternalLink className="size-3.5 shrink-0" /></a>}
                {r.pageId && !r.url && <Link href={pageHref(r.pageId)} className="text-[13px] text-accent-text hover:underline">Open page</Link>}
                <Button
                  size="xs"
                  className="ms-auto"
                  variant={r.status === "open" ? "primary" : "ghost"}
                  icon={r.status === "open" ? <CircleCheck className="size-3.5" /> : <RotateCcw className="size-3.5" />}
                  onClick={async () => {
                    try {
                      await api.setReport(r._id, r.status === "open" ? "resolved" : "open");
                      onChanged();
                    } catch (err) {
                      notifyError(err);
                    }
                  }}
                >
                  {r.status === "open" ? "Resolve" : "Reopen"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function KindBadge({ kind }: { kind: Report["kind"] }) {
  const label = { bug: "Problem", content: "Content", other: "Other" }[kind];
  return <span className={cn("rounded-full px-2 py-0.5 text-[11.5px] font-medium", kind === "content" ? "bg-danger-soft text-danger" : kind === "bug" ? "bg-warning-soft text-fg" : "bg-surface-2 text-fg-2")}>{label}</span>;
}

function StatusBadge({ status, reason }: { status: AdminUser["status"]; reason: string | null }) {
  return (
    <span title={reason ?? undefined} className={cn("rounded-full px-2 py-0.5 text-[12px] font-medium", status === "active" ? "bg-success-soft text-fg" : status === "suspended" ? "bg-warning-soft text-fg" : "bg-danger-soft text-danger")}>
      {status === "active" ? "Active" : status === "suspended" ? "Suspended" : "Banned"}
    </span>
  );
}


/** Dedicated Growth dashboard: 12-week trends, WoW rates, activation funnel, and fastest-growing orgs. */
function AdminGrowthTab({ onOpenOrg }: { onOpenOrg: (id: string) => void }) {
  const api = useAdminApi();
  const [g, setG] = useState<AdminGrowth | null>(null);
  useEffect(() => {
    void api.growth().then(setG, (err) => notifyError(err, "Couldn't load growth data."));
  }, [api]);
  if (!g) return <div className="mt-8 grid gap-3"><Skeleton className="h-28" /><Skeleton className="h-64" /></div>;
  const pct = (v: number) => `${v >= 0 ? "+" : ""}${v}% WoW`;
  return (
    <div className="mt-8 grid gap-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="admin-stat">
          <p className="text-[12px] text-fg-3">Total people</p>
          <p className="mt-1 text-[26px] font-bold tabular-nums">{g.kpis.totalUsers.toLocaleString("en-US")}</p>
          <p className="text-[12px] text-fg-2">{pct(g.kpis.signupsWowPct)}</p>
        </div>
        <div className="admin-stat">
          <p className="text-[12px] text-fg-3">Active (30 days)</p>
          <p className="mt-1 text-[26px] font-bold tabular-nums">{g.kpis.active30d.toLocaleString("en-US")}</p>
          <p className="text-[12px] text-fg-2">{g.kpis.totalUsers ? Math.round((g.kpis.active30d / g.kpis.totalUsers) * 100) : 0}% of accounts</p>
        </div>
        <div className="admin-stat">
          <p className="text-[12px] text-fg-3">Activation (≥1 / ≥3 pages)</p>
          <p className="mt-1 text-[26px] font-bold tabular-nums">{g.kpis.activation1Pct}% / {g.kpis.activation3Pct}%</p>
          <p className="text-[12px] text-fg-2">{g.kpis.totalPages.toLocaleString("en-US")} live pages</p>
        </div>
        <div className="admin-stat">
          <p className="text-[12px] text-fg-3">Organizations</p>
          <p className="mt-1 text-[26px] font-bold tabular-nums">{g.kpis.totalOrgs.toLocaleString("en-US")}</p>
          <p className="text-[12px] text-fg-2">{pct(g.kpis.orgsWowPct)} · {g.kpis.totalSites} sites</p>
        </div>
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <Trend title="Signups (12 weeks)" weeks={g.series.signups} color={DOODLE.blue} />
        <Trend title="New organizations (12 weeks)" weeks={g.series.organizations} color={DOODLE.violet} />
        <Trend title="Pages created (12 weeks)" weeks={g.series.pages} color={DOODLE.mint} />
        <Trend title="Published sites (12 weeks)" weeks={g.series.sites} color={DOODLE.orange} />
      </div>
      <section className="settings-card py-4">
        <h2 className="mb-2 text-[14px] font-semibold">Fastest-growing organizations (30 days)</h2>
        {g.topOrgs.length === 0 ? (
          <p className="text-[13px] text-fg-3">No organizations yet.</p>
        ) : (
          <ul className="divide-y divide-line text-[13.5px]">
            {g.topOrgs.map((o) => (
              <li key={o.id} className="flex items-center gap-3 py-2">
                <button type="button" className="min-w-0 flex-1 truncate text-start font-medium hover:underline" onClick={() => onOpenOrg(o.id)}>
                  {o.name}
                </button>
                <span className="text-[12.5px] text-fg-2 tabular-nums">{o.members} members</span>
                {o.added30d > 0 && <span className="rounded-full bg-success-soft px-2 py-0.5 text-[11.5px] text-success tabular-nums">+{o.added30d} / 30d</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Platform admin access investigator: inspect why a person has (or doesn't have) access to an org or page. */
function AdminAccessInvestigator() {
  const api = useAdminApi();
  const [orgs, setOrgs] = useState<{ id: string; name: string }[]>([]);
  const [orgId, setOrgId] = useState("");
  const [userId, setUserId] = useState("");
  const [pageId, setPageId] = useState("");
  const [result, setResult] = useState<AdminAccessInvestigation | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.organizations({ limit: 100 }).then((r) => {
      setOrgs(r.organizations.map((o) => ({ id: o.id, name: o.name })));
      if (r.organizations[0]) setOrgId(r.organizations[0].id);
    }, notifyError);
  }, [api]);

  const run = async (nextOrg = orgId, nextUser = userId, nextPage = pageId) => {
    if (!nextOrg) return;
    setBusy(true);
    try {
      setResult(await api.investigateAccess({ orgId: nextOrg, userId: nextUser.trim() || null, pageId: nextPage.trim() || null }));
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-8 grid gap-4">
      <section className="settings-card grid gap-3 py-4">
        <h2 className="text-[14px] font-semibold">Investigate access</h2>
        <p className="text-[12.5px] text-fg-3">Check why someone can (or cannot) open a page or teamspace in any organization. Shows access rules and roles only — never page content.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="grid gap-1 text-[12.5px]">
            <span className="font-medium text-fg-2">Organization</span>
            <Select
              label="Organization"
              placeholder="Pick an organization…"
              value={orgId}
              onChange={(v) => {
                setOrgId(v);
                setUserId("");
                setPageId("");
                void run(v, "", "");
              }}
              options={orgs.map((o) => ({ value: o.id, label: o.name }))}
              className="w-full"
            />
          </div>
          <label className="grid gap-1 text-[12.5px]">
            <span className="font-medium text-fg-2">User ID (optional)</span>
            <input
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              placeholder="e.g. user_…"
              className="h-9 rounded-md bg-surface px-2.5 text-[13px] shadow-[0_0_0_1px_var(--line)]"
            />
          </label>
          <label className="grid gap-1 text-[12.5px]">
            <span className="font-medium text-fg-2">Page ID (optional)</span>
            <input
              value={pageId}
              onChange={(e) => setPageId(e.target.value)}
              placeholder="Page or teamspace ID"
              className="h-9 rounded-md bg-surface px-2.5 text-[13px] shadow-[0_0_0_1px_var(--line)]"
            />
          </label>
        </div>
        <div className="flex justify-end">
          <Button size="sm" variant="primary" pending={busy} disabled={!orgId} onClick={() => void run()}>
            Investigate
          </Button>
        </div>
      </section>

      {result && (
        <section className="settings-card grid gap-3 py-4">
          <h3 className="text-[14px] font-semibold">
            {result.org.name}
            {result.page ? ` · ${result.page.title}` : result.user ? ` · ${result.user.name || result.user.email || result.user.accountId}` : " · Restricted pages & members"}
          </h3>
          {result.entries && (
            <ul className="divide-y divide-line text-[13px]">
              {result.entries.map((e) => (
                <li key={e.accountId} className="flex items-center gap-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{e.name || e.email || e.accountId}</span>
                    <span className="block text-[12px] text-fg-3">{e.why}</span>
                  </span>
                  <span className={cn("rounded-full px-2 py-0.5 text-[11.5px]", e.level === "none" ? "bg-surface-2 text-fg-3" : "bg-accent-soft text-accent")}>{e.label}</span>
                </li>
              ))}
            </ul>
          )}
          {result.user && result.pages && (
            <>
              <p className="text-[12.5px] text-fg-2">
                Role: <b>{result.user.role}</b> ({result.user.status}){result.user.teams.length ? ` · Teams: ${result.user.teams.join(", ")}` : ""}
              </p>
              <ul className="divide-y divide-line text-[13px]">
                {result.pages.map((p) => (
                  <li key={p.pageId} className="flex items-center gap-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{p.title}{p.teamspace ? " (teamspace)" : ""}</span>
                      <span className="block text-[12px] text-fg-3">{p.why}</span>
                    </span>
                    <span className={cn("rounded-full px-2 py-0.5 text-[11.5px]", p.level === "none" ? "bg-surface-2 text-fg-3" : "bg-accent-soft text-accent")}>{p.label}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {!result.entries && !result.user && result.members && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="mb-1.5 text-[12px] font-medium text-fg-3">Click a member to inspect their access</p>
                <ul className="divide-y divide-line text-[13px]">
                  {result.members.map((m) => (
                    <li key={m.accountId} className="py-1.5">
                      <button type="button" className="text-start hover:underline" onClick={() => (setUserId(m.accountId), setPageId(""), void run(orgId, m.accountId, ""))}>
                        {m.name || m.email || m.accountId} <span className="text-fg-3">({m.role})</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="mb-1.5 text-[12px] font-medium text-fg-3">Click a restricted page / teamspace</p>
                <ul className="divide-y divide-line text-[13px]">
                  {(result.pages ?? []).map((p) => (
                    <li key={p.pageId} className="py-1.5">
                      <button type="button" className="text-start hover:underline" onClick={() => (setPageId(p.pageId), setUserId(""), void run(orgId, "", p.pageId))}>
                        {p.title} {p.restricted ? <span className="text-fg-3">(restricted)</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/** Connected services across Max: setup, failing syncs and posts. Never credentials or content. */
function AdminConnections() {
  const api = useAdminApi();
  const [data, setData] = useState<ConnectionsHealth | null>(null);
  useEffect(() => {
    let live = true;
    api.connections().then((d) => live && setData(d), notifyError);
    return () => {
      live = false;
    };
  }, [api]);
  if (!data) return <Skeleton className="mt-8 h-64" />;
  return (
    <div className="mt-8 grid gap-6">
      {!data.keyReady && (
        <p role="alert" className="rounded-lg bg-warning-soft px-3 py-2 text-[13px]">
          Set <code className="font-mono">MAX_CONNECTIONS_KEY</code> in Convex (openssl rand -base64 32) to turn connections on. Until then nobody can connect a service.
        </p>
      )}
      <section className="settings-card py-3" aria-label="Providers">
        <h2 className="mb-1 flex items-center gap-2 text-[14px] font-semibold"><Doodle icon={GlobeIcon} color={DOODLE.blue} size={15} /> Providers</h2>
        <ul className="divide-y divide-line text-[13px]">
          {data.providers.map((p) => (
            <li key={p.id} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1 font-medium">{p.name}</span>
              {p.ready ? (
                <span className="text-success">{p.oauthEnv ? "Sign-in ready" : "Ready (key or webhook)"}</span>
              ) : (
                <span className="text-fg-3">
                  Keys only · set <code className="font-mono">MAX_{p.oauthEnv}_CLIENT_ID</code> and <code className="font-mono">_SECRET</code> for sign-in
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Active syncs" value={data.activeSyncs} color={DOODLE.mint} icon={RotateCcw} />
        <Stat label="Syncs with errors" value={data.failing.length} color={DOODLE.red} icon={ShieldAlert} />
        <Stat label="Slack/Teams posts that failed" value={data.failedPosts} color={DOODLE.amber} icon={Flag} />
      </div>
      <section className="settings-card py-3" aria-label="Failing syncs">
        <h2 className="mb-1 flex items-center gap-2 text-[14px] font-semibold"><Doodle icon={ShieldAlert} color={DOODLE.red} size={15} /> Syncs with errors</h2>
        {data.failing.length === 0 ? (
          <p className="py-2 text-[13px] text-fg-3">Everything is syncing.</p>
        ) : (
          <ul className="divide-y divide-line text-[13px]">
            {data.failing.map((s) => (
              <li key={s.id} className="py-2">
                <p className="font-medium">{s.name} <span className="font-normal text-fg-3">· {s.provider} · {s.ownerId.startsWith("org_") ? s.ownerId : "personal"} · {s.failures} failed runs</span></p>
                <p className="text-[12px] text-warning">{s.lastError ?? "Needs attention"}{s.lastSuccessAt ? ` · last worked ${timeAgo(s.lastSuccessAt)}` : ""}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const USE_LABEL: Record<string, string> = { notes: "Notes", tasks: "Tasks", projects: "Projects", wiki: "Docs and wiki", writing: "Writing", planning: "Planning", meetings: "Meetings", studying: "Studying", reading: "Reading", website: "Website" };
const AUDIENCE_LABEL: Record<string, string> = { personal: "Just me", team: "Team or company", school: "School" };
const ROLE_LABEL: Record<string, string> = { student: "Student", engineering: "Engineering", design: "Design", product: "Product", marketing: "Marketing", sales: "Sales", operations: "Operations", founder: "Founder", teacher: "Teacher", freelance: "Freelance", other: "Other" };

/** What people said in onboarding: who Max is for and what they use it for (counts only). */
function OnboardingAnswers({ o }: { o: NonNullable<AdminOverview["onboarding"]> }) {
  const bars = (title: string, rows: { key: string; n: number }[], labels: Record<string, string>, color: string, icon: Parameters<typeof Doodle>[0]["icon"]) => {
    const max = Math.max(1, ...rows.map((r) => r.n));
    return (
      <section className="settings-card py-3" aria-label={title}>
        <h2 className="mb-2 flex items-center gap-2 text-[13px] font-medium text-fg-3"><Doodle icon={icon} color={color} size={14} /> {title}</h2>
        {rows.length === 0 ? <p className="py-1 text-[13px] text-fg-3">No answers yet.</p> : rows.slice(0, 8).map((r) => (
          <div key={r.key} className="flex items-center gap-3 py-1 text-[13px]">
            <span className="w-32 shrink-0 truncate">{labels[r.key] ?? r.key}</span>
            <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-2"><span className="block h-full rounded-full" style={{ width: `${(r.n / max) * 100}%`, background: color }} /></span>
            <span className="w-8 shrink-0 text-end tabular-nums text-fg-2">{r.n}</span>
          </div>
        ))}
      </section>
    );
  };
  return (
    <div className="grid gap-3">
      <p className="text-[13px] text-fg-3">Onboarding: {o.finished} answered · {o.skipped} skipped · {Math.max(0, o.started - o.finished - o.skipped)} in progress</p>
      <div className="grid gap-6 md:grid-cols-3">
        {bars("Who it's for", o.audience, AUDIENCE_LABEL, DOODLE.violet, UsersIcon)}
        {bars("Used for", o.uses, USE_LABEL, DOODLE.amber, SparklesIcon)}
        {bars("What they do", o.roles, ROLE_LABEL, DOODLE.teal, ActivityIcon)}
      </div>
    </div>
  );
}
