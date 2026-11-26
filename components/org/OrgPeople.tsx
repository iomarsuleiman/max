"use client";

import { useState } from "react";
import { toast } from "sonner";
import { BookOpen, Building2, CheckCheck, ClipboardList, KeyRound, LayoutTemplate, ShieldCheck, Users, UsersRound } from "@/components/icons";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { Button, Dialog, EmptyState, Field, Input, Select, Skeleton, cn } from "@/components/ui";
import { notifyError } from "@/components/workspace/context";
import { pageHref } from "@/lib/pageUrl";
import { timeAgo } from "@/lib/client/format";
import { ROLE_LABEL, useOrgApi, useOrgRead, type OrgDetails, type OrgMember, type OrgRole } from "@/lib/client/organizations";

/* Organization → Roles, Directory and Access, and the dialogs they share (lib/domain/orgAdmin.ts). */

interface Role {
  id: string;
  name: string;
  description: string;
  caps: string[];
}
interface RolesData {
  roles: Role[];
  capabilities: { cap: string; label: string; hint: string }[];
  presets: Omit<Role, "id">[];
}
interface Person {
  accountId: string;
  name: string | null;
  email: string | null;
  image: string | null;
  role: OrgRole;
  customRole: string | null;
  customRoleId: string | null;
  title: string | null;
  department: string | null;
  managerId: string | null;
  reports: string[];
  teams: string[];
}

function Heading({ icon, color, title, children }: { icon: Parameters<typeof Doodle>[0]["icon"]; color: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-center gap-2">
      <Doodle icon={icon} color={color} size={15} />
      <h3 className="flex-1 text-[14px] font-semibold">{title}</h3>
      {children}
    </div>
  );
}

/** Custom roles: a name and the extra things members with it may do. Admins can always do everything. */
export function RolesTab({ d }: { d: OrgDetails }) {
  const api = useOrgApi();
  const q = useOrgRead<RolesData>("orgQuery", { orgId: d.org.id, what: "roles" });
  const [draft, setDraft] = useState<Role[] | null>(null);
  if (!q.data) return <Skeleton className="mt-6 h-48" />;
  const roles = draft ?? q.data.roles;
  const edit = (i: number, patch: Partial<Role>) => setDraft(roles.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const save = () => api.call("orgAct", { orgId: d.org.id, what: "setRoles", args: { roles } }).then(() => (toast.success("Roles saved"), setDraft(null)), notifyError);
  const unused = q.data.presets.filter((p) => !roles.some((r) => r.name.toLowerCase() === p.name.toLowerCase()));
  return (
    <div className="mt-6 grid gap-4">
      <section className="settings-card py-3">
        <Heading icon={KeyRound} color={DOODLE.amber} title="Custom roles">
          {draft && <Button size="sm" variant="primary" onClick={save}>Save roles</Button>}
        </Heading>
        <p className="mb-3 text-[12.5px] text-fg-3">Give members extra powers without making them admins. Assign a role from Members → ⋯ → Role and profile.</p>
        {roles.length === 0 && <p className="py-2 text-[13px] text-fg-3">No custom roles yet. Start from one below.</p>}
        <div className="grid gap-3">
          {roles.map((r, i) => (
            <div key={r.id || i} className="rounded-lg p-3 shadow-[0_0_0_1px_var(--line)]">
              <div className="flex flex-wrap items-center gap-2">
                <Input value={r.name} onChange={(e) => edit(i, { name: e.target.value })} aria-label="Role name" className="h-8 w-44 font-medium" maxLength={40} />
                <Input value={r.description} onChange={(e) => edit(i, { description: e.target.value })} aria-label="What it's for" placeholder="What it's for" className="h-8 min-w-0 flex-1" maxLength={200} />
                <Button size="xs" variant="ghost" className="text-danger hover:bg-danger-soft" onClick={() => setDraft(roles.filter((_, j) => j !== i))}>Remove</Button>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {q.data!.capabilities.map((c) => {
                  const on = r.caps.includes(c.cap);
                  return (
                    <button key={c.cap} type="button" title={c.hint} aria-pressed={on} onClick={() => edit(i, { caps: on ? r.caps.filter((x) => x !== c.cap) : [...r.caps, c.cap] })} className={cn("h-7 rounded-full px-2.5 text-[12.5px] shadow-[0_0_0_1px_var(--line)] transition-colors", on ? "bg-accent-soft text-accent shadow-none" : "text-fg-3 hover:bg-hover")}>
                      {c.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        {unused.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[12.5px] text-fg-3">
            Add:
            {unused.map((p) => (
              <Button key={p.name} size="xs" onClick={() => setDraft([...roles, { id: "", ...p }])}>{p.name}</Button>
            ))}
            <Button size="xs" variant="ghost" onClick={() => setDraft([...roles, { id: "", name: "New role", description: "", caps: [] }])}>Blank role</Button>
          </div>
        )}
      </section>
    </div>
  );
}

/** Role, title, department and manager for one member. */
export function ProfileDialog({ d, m, admin, onClose }: { d: OrgDetails; m: OrgMember; admin: boolean; onClose: () => void }) {
  const api = useOrgApi();
  const roles = useOrgRead<RolesData>("orgQuery", { orgId: d.org.id, what: "roles" });
  const dir = useOrgRead<{ people: Person[]; departments: string[] }>("orgQuery", { orgId: d.org.id, what: "directory" });
  const me = dir.data?.people.find((p) => p.accountId === m.accountId);
  const [role, setRole] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [dept, setDept] = useState<string | null>(null);
  const [manager, setManager] = useState<string | null>(null);
  if (!dir.data || !roles.data) return null;
  const save = () =>
    api
      .call("orgAct", { orgId: d.org.id, what: "profile", args: { accountId: m.accountId, patch: { ...(admin && m.role === "member" ? { customRoleId: (role ?? me?.customRoleId ?? "none") === "none" ? null : (role ?? me?.customRoleId) } : {}), title: title ?? me?.title ?? null, department: dept ?? me?.department ?? null, ...(admin ? { managerId: (manager ?? me?.managerId ?? "none") === "none" ? null : (manager ?? me?.managerId) } : {}) } } })
      .then(() => (toast.success("Saved"), onClose()), notifyError);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={m.name || m.email || "Member"} description={ROLE_LABEL[m.role]} footer={<Button variant="primary" onClick={save}>Save</Button>}>
      <div className="grid gap-3 px-5 pb-4">
        {admin && m.role === "member" && (
          <Select label="Custom role" variant="filled" value={role ?? me?.customRoleId ?? "none"} onChange={setRole} options={[{ value: "none", label: "None (member)" }, ...roles.data.roles.map((r) => ({ value: r.id, label: r.name }))]} />
        )}
        <Field label="Job title" htmlFor="p-title"><Input id="p-title" value={title ?? me?.title ?? ""} onChange={(e) => setTitle(e.target.value)} maxLength={80} /></Field>
        <Field label="Department" htmlFor="p-dept" help={dir.data.departments.length ? `In use: ${dir.data.departments.join(", ")}` : undefined}><Input id="p-dept" value={dept ?? me?.department ?? ""} onChange={(e) => setDept(e.target.value)} maxLength={60} /></Field>
        {admin && (
          <Select label="Reports to" variant="filled" value={manager ?? me?.managerId ?? "none"} onChange={setManager} options={[{ value: "none", label: "Nobody" }, ...dir.data.people.filter((p) => p.accountId !== m.accountId).map((p) => ({ value: p.accountId, label: p.name || p.email || p.accountId }))]} />
        )}
      </div>
    </Dialog>
  );
}

/** The company directory: people by department, titles, reporting lines, teams and department home pages. */
export function DirectoryTab({ d, admin }: { d: OrgDetails; admin: boolean }) {
  const api = useOrgApi();
  const q = useOrgRead<{ people: Person[]; departments: string[]; departmentHomes?: Record<string, { pageId: string; title: string }> }>("orgQuery", { orgId: d.org.id, what: "directory" });
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<OrgMember | null>(null);
  const [creatingDept, setCreatingDept] = useState<string | null>(null);
  if (!q.data) return <Skeleton className="mt-6 h-48" />;
  const homes = q.data.departmentHomes ?? {};
  const openOrCreateHome = async (dept: string) => {
    setCreatingDept(dept);
    try {
      const r = await api.call<{ pageId: string; created: boolean }>("orgAct", { orgId: d.org.id, what: "departmentHome", args: { department: dept } });
      toast.success(r.created ? `${dept} home page created` : `Opening ${dept} home`);
      window.location.assign(pageHref(r.pageId, `${dept} Home`));
    } catch (e) {
      notifyError(e);
    } finally {
      setCreatingDept(null);
    }
  };
  const name = new Map(q.data.people.map((p) => [p.accountId, p.name || p.email || "Someone"]));
  const term = search.trim().toLowerCase();
  const shown = q.data.people.filter((p) => !term || `${p.name} ${p.email} ${p.title} ${p.department} ${p.teams.join(" ")}`.toLowerCase().includes(term));
  const groups = new Map<string, Person[]>();
  for (const p of shown) groups.set(p.department ?? "No department", [...(groups.get(p.department ?? "No department") ?? []), p]);
  return (
    <div className="mt-6">
      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search people, titles, teams" aria-label="Search the directory" className="mb-3 h-9 max-w-[320px]" />
      {[...groups].map(([dept, people]) => {
        const home = homes[dept];
        return (
          <section key={dept} className="settings-card mb-3 py-3" aria-label={dept}>
            <Heading icon={Building2} color={DOODLE.sage} title={dept}>
              {dept !== "No department" &&
                (home ? (
                  <a href={pageHref(home.pageId, home.title)} className="text-[12px] font-medium text-accent hover:underline">
                    Open home page →
                  </a>
                ) : (
                  <Button size="xs" variant="ghost" pending={creatingDept === dept} onClick={() => void openOrCreateHome(dept)}>
                    Create home page
                  </Button>
                ))}
              <span className="text-[12px] text-fg-3">{people.length}</span>
            </Heading>
          <ul className="divide-y divide-line">
            {people.map((p) => (
              <li key={p.accountId} className="flex items-center gap-3 py-2.5 text-[13px]">
                {p.image ? <img src={p.image} alt="" className="size-8 shrink-0 rounded-full object-cover" /> : <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-2 text-xs font-semibold" aria-hidden>{(p.name || p.email || "?").charAt(0).toUpperCase()}</span>}
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{p.name || p.email}{p.customRole && <span className="ms-1.5 rounded-full bg-accent-soft px-1.5 py-0.5 text-[11px] font-normal text-accent">{p.customRole}</span>}</span>
                  <span className="block truncate text-[12px] text-fg-3">{[p.title, p.managerId ? `reports to ${name.get(p.managerId) ?? "a former member"}` : null, p.reports.length ? `${p.reports.length} report${p.reports.length === 1 ? "" : "s"}` : null, p.teams.join(", ") || null].filter(Boolean).join(" · ")}</span>
                </span>
                {(admin || p.accountId === d.me.accountId) && (
                  <Button size="xs" variant="ghost" onClick={() => setEditing(d.members.find((m) => m.accountId === p.accountId) ?? null)}>Edit</Button>
                )}
              </li>
            ))}
          </ul>
        </section>
        );
      })}
      {editing && <ProfileDialog d={d} m={editing} admin={admin} onClose={() => setEditing(null)} />}
    </div>
  );
}

interface Review {
  lastReviewAt: number | null;
  lastReviewBy: string | null;
  reviewEveryDays: number | null;
  dueAt: number | null;
  overdue: boolean;
  privatePages: { pageId: string; title: string; teamspace: boolean; people: string[]; teams: string[]; others: string; formerMembers: number }[];
  guests: { name: string; email: string | null; page: string; pageId: string; level: string; since: number }[];
  admins: { name: string; role: string }[];
  customRoles: { name: string; caps: string[]; people: number }[];
  apps: number;
  connections: { provider: string; account: string; shared: boolean; owner: string; lastUsedAt: number | null }[];
}

/** Access reviews: everything that grants access, in one place, and a record each time it's checked. */
export function AccessTab({ d }: { d: OrgDetails }) {
  const api = useOrgApi();
  const q = useOrgRead<Review>("orgQuery", { orgId: d.org.id, what: "review" });
  const [note, setNote] = useState("");
  if (!q.data) return <Skeleton className="mt-6 h-48" />;
  const r = q.data;
  const done = () => api.call("orgAct", { orgId: d.org.id, what: "completeReview", args: { note } }).then(() => (toast.success("Review recorded"), setNote("")), notifyError);
  return (
    <div className="mt-6 grid gap-4">
      <section className={cn("settings-card py-3", r.overdue && "shadow-[0_0_0_1px_var(--warning)]")}>
        <Heading icon={ShieldCheck} color={r.overdue ? DOODLE.red : DOODLE.teal} title={r.overdue ? "An access review is due" : "Access review"}>
          <Select label="How often" size="sm" variant="filled" value={String(r.reviewEveryDays ?? "never")} onChange={(v) => api.call("orgAct", { orgId: d.org.id, what: "reviewSchedule", args: { days: v === "never" ? null : Number(v) } }).then(() => toast.success("Saved"), notifyError)} options={[{ value: "never", label: "No schedule" }, ...[30, 60, 90, 180, 365].map((n) => ({ value: String(n), label: `Every ${n} days` }))]} />
        </Heading>
        <p className="text-[12.5px] text-fg-3">{r.lastReviewAt ? `Last reviewed ${timeAgo(r.lastReviewAt)}${r.lastReviewBy ? ` by ${r.lastReviewBy}` : ""}.` : "Never reviewed."} {r.dueAt ? `Next due ${new Date(r.dueAt).toLocaleDateString()}; admins get a reminder.` : ""}</p>
        <div className="mt-3 flex gap-2">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional): what you changed" aria-label="Review note" className="h-8 min-w-0 flex-1" />
          <Button size="sm" variant="primary" icon={<CheckCheck className="size-3.5" />} onClick={done}>Mark reviewed</Button>
        </div>
      </section>
      <section className="settings-card py-3" aria-label="Private pages">
        <Heading icon={KeyRound} color={DOODLE.violet} title={`Private pages · ${r.privatePages.length}`} />
        {r.privatePages.length === 0 ? <p className="py-1 text-[13px] text-fg-3">Every page is open to the whole organization.</p> : (
          <ul className="divide-y divide-line text-[13px]">
            {r.privatePages.map((p) => (
              <li key={p.pageId} className="py-2">
                <a href={pageHref(p.pageId, p.title)} className="font-medium hover:underline">{p.title}</a>{p.teamspace && <span className="text-fg-3"> · teamspace</span>}
                <p className="text-[12px] text-fg-3">{[p.people.join(", "), p.teams.length ? `teams: ${p.teams.join(", ")}` : null, p.others !== "none" ? `everyone else can ${p.others}` : null].filter(Boolean).join(" · ")}{p.formerMembers ? <span className="text-warning"> · {p.formerMembers} former member{p.formerMembers === 1 ? "" : "s"} still listed</span> : null}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="settings-card py-3" aria-label="Guests">
        <Heading icon={UsersRound} color={DOODLE.pink} title={`People outside the organization · ${r.guests.length}`} />
        {r.guests.length === 0 ? <p className="py-1 text-[13px] text-fg-3">No pages are shared outside the organization.</p> : (
          <ul className="divide-y divide-line text-[13px]">
            {r.guests.map((g, i) => (
              <li key={i} className="py-2"><span className="font-medium">{g.name}</span> <span className="text-fg-3">· {g.level} on</span> <a href={pageHref(g.pageId, g.page)} className="hover:underline">{g.page}</a> <span className="text-fg-3">· since {new Date(g.since).toLocaleDateString()}</span></li>
            ))}
          </ul>
        )}
      </section>
      <section className="settings-card py-3" aria-label="Powers">
        <Heading icon={Users} color={DOODLE.amber} title="Admins and custom roles" />
        <p className="text-[13px]">{r.admins.map((a) => `${a.name} (${a.role})`).join(", ")}</p>
        {r.customRoles.map((c) => <p key={c.name} className="text-[12.5px] text-fg-3">{c.name}: {c.people} {c.people === 1 ? "person" : "people"} · {c.caps.join(", ") || "nothing extra"}</p>)}
        <p className="mt-1 text-[12.5px] text-fg-3">{r.apps} marketplace app{r.apps === 1 ? "" : "s"} · {r.connections.length} connected service{r.connections.length === 1 ? "" : "s"}{r.connections.length ? `: ${r.connections.map((c) => `${c.provider} (${c.shared ? "shared" : c.owner})`).join(", ")}` : ""}</p>
      </section>
    </div>
  );
}

/** Everyone's access to one page, with the reason. */
export function EffectiveAccessDialog({ orgId, pageId, onClose }: { orgId: string; pageId: string; onClose: () => void }) {
  const q = useOrgRead<{ page: { title: string }; restricted: boolean; inheritedFrom: { id: string; title: string } | null; people: { accountId: string; name: string | null; email: string | null; levelLabel: string; level: string; why: string }[]; guests: { accountId: string; name: string | null; email: string | null; level: string; why: string }[] }>("orgQuery", { orgId, what: "access", pageId });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Who has access" description={q.data ? (q.data.inheritedFrom ? `Private, from “${q.data.inheritedFrom.title || "Untitled"}”` : q.data.restricted ? "Private page" : "Open to the organization") : undefined} size="lg">
      <div className="min-w-0">
        {!q.data ? <Skeleton className="h-40" /> : (
          <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto text-[13px]" aria-label="Access">
            {[...q.data.people, ...q.data.guests.map((g) => ({ ...g, levelLabel: `Guest · ${g.level}` }))].map((p) => (
              <li key={p.accountId} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1"><span className="block font-medium">{p.name || p.email}</span><span className="block truncate text-[12px] text-fg-3">{p.why}</span></span>
                <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11.5px]", p.level === "none" ? "bg-surface-2 text-fg-3" : p.level === "full" ? "bg-success-soft text-success" : "bg-accent-soft text-accent")}>{p.levelLabel}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

/** Starter structures for a new organization. */
export function StarterTemplates({ d }: { d: OrgDetails }) {
  const api = useOrgApi();
  const q = useOrgRead<{ templates: { key: string; name: string; description: string }[] }>("orgQuery", { orgId: d.org.id, what: "templates" });
  const [busy, setBusy] = useState<string | null>(null);
  const icons: Record<string, [Parameters<typeof Doodle>[0]["icon"], string]> = { "company-wiki": [BookOpen, DOODLE.blue], departments: [Building2, DOODLE.sage], onboarding: [UsersRound, DOODLE.pink], projects: [ClipboardList, DOODLE.violet], meetings: [LayoutTemplate, DOODLE.amber], sop: [ShieldCheck, DOODLE.teal] };
  if (!q.data) return null;
  if (!q.data.templates.length) return <EmptyState title="No templates" />;
  const add = async (key: string) => {
    setBusy(key);
    try {
      const r = await api.call<{ pageId: string }>("orgAct", { orgId: d.org.id, what: "template", args: { key } });
      toast.success("Added", { action: r.pageId ? { label: "Open", onClick: () => window.location.assign(pageHref(r.pageId)) } : undefined });
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="settings-card py-3" aria-label="Start from a template">
      <Heading icon={LayoutTemplate} color={DOODLE.orange} title="Start from a template" />
      <ul className="grid gap-2 sm:grid-cols-2">
        {q.data.templates.filter(t => t.key !== "product-company" || d.me.role === "owner" || d.me.role === "admin").map((t) => {
          const [icon, color] = icons[t.key] ?? [LayoutTemplate, DOODLE.gray];
          return (
            <li key={t.key} className="flex items-start gap-2.5 rounded-lg p-2.5 shadow-[0_0_0_1px_var(--line)]">
              <Doodle icon={icon} color={color} size={18} />
              <span className="min-w-0 flex-1 text-[13px]"><span className="block font-medium">{t.name}</span><span className="block text-fg-3">{t.description}</span></span>
              <Button size="xs" pending={busy === t.key} onClick={() => add(t.key)}>Add</Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
