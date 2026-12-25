"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
import { ChevronDown, Globe, Link2, Lock, MoreHorizontal, Search, UserPlus, Users } from "@/components/icons";
import { toast } from "sonner";
import { ButterflyLoader } from "@/components/brand/Logo";
import { Button, Popover, Select, Skeleton, cn } from "@/components/ui";
import { useOp, useRequestScope, useShareScope, type QueryState } from "@/lib/client/data";
import { pageTitle } from "@/lib/client/format";
import { pageHref, publicHref } from "@/lib/pageUrl";
import type { sitesGet } from "@/lib/domain/ops/sites";
import type { sharesList } from "@/lib/domain/ops/shares";
import type { ShareLevel, ShareRow } from "@/lib/domain/types";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { Avatar } from "@/components/workspace/Sidebar";
import { PageIcon } from "@/components/workspace/PageIcon";
import { can, usePageAccess } from "./access";
import { OrgAccessSection } from "@/components/org/PageAccess";
import { isOrgId, useOrgDetails } from "@/lib/client/organizations";
import { activeWorkspace } from "@/lib/client/workspace";

const LEVEL_OPTIONS: { value: ShareLevel; label: string; hint: string }[] = [
  { value: "full_access", label: "Full access", hint: "Edit, comment and share with others" },
  { value: "edit", label: "Can edit", hint: "Edit content and comment" },
  { value: "comment", label: "Can comment", hint: "Read and comment" },
  { value: "view", label: "Can view", hint: "Read only" },
];
const LABEL = Object.fromEntries(LEVEL_OPTIONS.map((o) => [o.value, o.label])) as Record<ShareLevel, string>;

type ShareList = Awaited<ReturnType<typeof sharesList.run>>;
type PublishState = Awaited<ReturnType<typeof sitesGet.run>>;

interface Person {
  id: string;
  email: string;
  name: string;
  image: string | null;
}

async function findPerson(email: string): Promise<Person> {
  const res = await fetch(`/api/people?email=${encodeURIComponent(email)}`);
  const body = (await res.json().catch(() => ({}))) as { person?: Person; error?: { message: string } };
  if (!res.ok || !body.person) throw new Error(body.error?.message ?? "Couldn't find that person.");
  return body.person;
}

type SharePage = { _id: string; title: string; icon?: string | null; kind?: string; isTemplate?: boolean; teamspace?: boolean };

const SiteForm = dynamic(() => import("@/components/site/SiteForm").then((m) => m.SiteForm), { ssr: false, loading: () => <Skeleton className="h-40" /> });

export function ShareMenu({ page }: { page: SharePage }) {
  const request = useRequestScope();
  const scope = useShareScope();
  const orgId = request ? request.workspaceId : activeWorkspace();
  const key = JSON.stringify([request?.accountId, orgId, scope, page._id]);
  return <PageShareMenu key={key} page={page} orgId={orgId} />;
}

function PageShareMenu({ page, orgId }: { page: SharePage; orgId: string | null }) {
  const access = usePageAccess();
  const manage = can(access, "full_access");
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"share" | "publish">("share");
  const [warmed, setWarmed] = useState(false);
  const [opened, setOpened] = useState(false);
  const [showedPublish, setShowedPublish] = useState(false);
  const warm = () => setWarmed(true);
  const changeOpen = useCallback((next: boolean) => {
    if (next) setOpened(true);
    else setShowedPublish(false);
    setOpen(next);
  }, []);
  // A passing hover expires. Once opened, reuse the page's live results until navigation.
  useEffect(() => {
    if (!warmed || opened) return;
    const expiry = window.setTimeout(() => setWarmed(false), 10_000);
    return () => window.clearTimeout(expiry);
  }, [warmed, opened]);
  useEffect(() => {
    const openShare = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail !== page._id) return;
      setTab("share");
      changeOpen(true);
    };
    document.addEventListener("max:open-share", openShare);
    return () => document.removeEventListener("max:open-share", openShare);
  }, [page._id, changeOpen]);
  const canPublish = manage && !page.isTemplate && (page.kind ?? "page") === "page";
  const args = { pageId: page._id };
  const shares = useOp<ShareList>("shares.list", (warmed || opened) && manage && !page.isTemplate ? args : "skip");
  const publishing = useOp<PublishState>("sites.get", (warmed || opened) && canPublish ? args : "skip");
  const inOrg = isOrgId(orgId);
  // Organization access is independent of both primary queries.
  const orgTeams = useOrgDetails(inOrg && open && access.level === "owner" ? orgId : null).data?.teams.filter((t) => !t.archivedAt).map((t) => ({ id: t.id, name: t.name }));
  return (
    <Popover
      open={open}
      onOpenChange={changeOpen}
      align="end"
      className="w-[min(440px,calc(100vw-24px))] p-0"
      trigger={
        <button type="button" onMouseEnter={warm} onFocus={warm} onPointerDown={warm} className="inline-flex h-7 items-center rounded-md px-2 text-[13.5px] text-fg-2 hover:bg-hover hover:text-fg" aria-haspopup="dialog">
          Share
        </button>
      }
    >
      {open && canPublish && (
        <div role="tablist" aria-label="Share or publish" className="flex gap-1 border-b border-line px-3 pt-2">
          {(["share", "publish"] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => { setTab(t); if (t === "publish") setShowedPublish(true); }} className="share-tab">
              {t === "share" ? "Share" : "Publish"}
            </button>
          ))}
        </div>
      )}
      {open && (
        <div hidden={canPublish && tab === "publish"}>
          {inOrg && access.level === "owner" && <OrgAccessSection pageId={page._id} teams={orgTeams} />}
          {manage ? <ManageShares page={page} q={shares} orgPage={inOrg} /> : <SharedWithYou page={page} />}
        </div>
      )}
      {open && canPublish && (showedPublish || tab === "publish") && (
        <div hidden={tab !== "publish"}>
          <PublishPanel page={page} shares={shares} publishing={publishing} />
        </div>
      )}
    </Popover>
  );
}

function copy(url: string, message = "Link copied") {
  void navigator.clipboard
    .writeText(url)
    .then(() => toast.success(message, { duration: 1500 }))
    .catch(() => toast.error("Couldn't copy. Copy the address from the browser instead."));
}

function SharedWithYou({ page }: { page: { _id: string; title: string } }) {
  const access = usePageAccess();
  return (
    <div className="grid gap-3 p-4">
      <p className="text-[13.5px] text-fg">
        You have <strong className="font-semibold">{access.level === "owner" ? "full access" : LABEL[access.level].toLowerCase()}</strong> access to “{pageTitle(page.title)}”.
      </p>
      <p className="text-[12.5px] text-fg-3">Only people with full access can invite others or change who can open this page.</p>
      <Button variant="secondary" icon={<Link2 className="size-4" />} onClick={() => copy(`${location.origin}${pageHref(page._id, page.title)}`)}>
        Copy link
      </Button>
    </div>
  );
}

function ManageShares({ page, q, orgPage }: { page: SharePage; q: QueryState<ShareList>; orgPage: boolean }) {
  const ws = useWorkspace();
  const access = usePageAccess();
  const [email, setEmail] = useState("");
  const [level, setLevel] = useState<ShareLevel>("edit");
  const [busy, setBusy] = useState(false);

  const invite = async (e?: FormEvent) => {
    e?.preventDefault();
    const emails = email.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
    if (!emails.length) return;
    setBusy(true);
    try {
      for (const address of emails) {
        const person = await findPerson(address);
        const r=await ws.call<{pending?:boolean}>("shares.invite", { pageId: page._id, granteeId: person.id, email: person.email, name: person.name, image: person.image, level });
        toast.success(r.pending?`Invitation sent to ${person.name}`:`Access updated for ${person.name}`, { duration: 2000 });
      }
      setEmail("");
    } catch (err) {
      notifyError(err, "Couldn't share the page.");
    } finally {
      setBusy(false);
    }
  };
  const change = (share: ShareRow, next: ShareLevel | "remove") =>
    (next === "remove" ? ws.call("shares.remove", { id: share._id }) : ws.call("shares.update", { id: share._id, level: next })).catch((err) => notifyError(err));
  const setLink = (next: ShareLevel | null, web = false) => ws.call<{ link: { token: string } | null }>("shares.setLink", { pageId: page._id, level: next, web }).catch((err) => notifyError(err));
  const link = q.data?.link ?? null;
  const linkHere = link && !link.fromTitle;
  const origin = typeof location === "undefined" ? "" : location.origin;
  // Published pages open at /s/<link>/<page> for anyone; other links open the page in Max.
  const url = link?.public ? `${origin}${publicHref(link.token, page._id, page.title)}` : `${origin}${pageHref(page._id, page.title)}${link ? `?share=${link.token}` : ""}`;
  const levels = access.level === "owner" ? LEVEL_OPTIONS : LEVEL_OPTIONS.filter((o) => o.value !== "full_access" || access.level === "full_access");

  if (page.isTemplate) return <p className="p-4 text-[13.5px] text-fg-2">Templates can't be shared. Share a page made from the template instead.</p>;

  return (
    <div className="grid">
      <form onSubmit={invite} className="flex items-center gap-2 border-b border-line p-3">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md bg-surface-2 px-2 shadow-[inset_0_0_0_1px_var(--line)] focus-within:shadow-[inset_0_0_0_1px_var(--accent)]">
          <UserPlus className="size-4 shrink-0 text-fg-3" aria-hidden />
          <input
            autoFocus
            type="text"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Max account email"
            aria-label="Invite by email"
            className="h-full min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-fg-3"
          />
        </label>
        <Select label="Access for new people" size="sm" variant="ghost" value={level} onChange={setLevel} options={levels.map((o) => ({ value: o.value, label: o.label }))} />
        <Button type="submit" size="sm" variant="primary" pending={busy} disabled={!email.trim()}>
          Invite
        </Button>
      </form>

      <div className="scroll-quiet max-h-[min(50dvh,360px)] overflow-y-auto p-2" aria-label="People with access" role="list">
        <Row name={`${ws.settings?.displayName || ws.identity.name} ${access.level === "owner" ? "(You)" : ""}`.trim()} detail={access.level === "owner" ? ws.identity.email ?? null : null} image={access.level === "owner" ? ws.identity.imageUrl ?? null : null} right={<span className="px-2 text-[12.5px] text-fg-3">{access.level === "owner" ? (orgPage ? "Member" : "Owner") : LABEL[access.level as ShareLevel]}</span>} />
        {q.error && <p role="alert" className="px-2 py-1 text-[12px] text-danger">{q.error.message}</p>}
        {q.isLoading && <p role="status" className="flex items-center gap-2 px-2 py-1 text-[12px] text-fg-3"><ButterflyLoader className="size-3.5" decorative />Loading people with access…</p>}
        {q.data?.pending?.map(i=><Row key={i._id} name={i.name||i.email||"Someone"} detail={`Pending invitation · ${LABEL[i.level]}`} image={i.image} right={<Button size="xs" variant="ghost" onClick={()=>void ws.call("shares.revokeInvitation",{id:i._id}).catch(e=>notifyError(e))}>Revoke</Button>}/>)}
        {q.data?.direct.map((s) => (
          <Row
            key={s._id}
            name={s.name || s.email || "Someone"}
            detail={s.email}
            image={s.image}
            right={
              <Select
                label={`Access for ${s.name || s.email || "this person"}`}
                size="sm"
                variant="ghost"
                value={s.level}
                onChange={(v) => void change(s, v as ShareLevel | "remove")}
                options={[...levels.map((o) => ({ value: o.value as ShareLevel | "remove", label: o.label })), { value: "remove" as const, label: "Remove" }]}
              />
            }
          />
        ))}
        {q.data && q.data.inherited.length > 0 && (
          <>
            <p className="px-2 pb-1 pt-3 text-[12px] font-medium text-fg-3">Access from a page above</p>
            {q.data.inherited.map((s) => (
              <Row key={s._id} name={s.name || s.email || "Someone"} detail={`From “${pageTitle(s.fromTitle)}”`} image={s.image} right={<span className="px-2 text-[12.5px] text-fg-3">{LABEL[s.level]}</span>} />
            ))}
          </>
        )}
      </div>

      <div className="border-t border-line p-3">
        <p className="mb-2 text-[12px] font-medium text-fg-3">General access</p>
        <div className="flex items-center gap-2.5">
          <span className={cn("grid size-8 shrink-0 place-items-center rounded-md", link ? "bg-accent-soft text-accent-text" : "bg-surface-2 text-fg-2")}>{link?.public ? <Globe className="size-4" /> : link ? <Users className="size-4" /> : <Lock className="size-4" />}</span>
          <div className="min-w-0 flex-1">
            <Select
              label="Who can open the link"
              size="sm"
              variant="ghost"
              className="-ms-2"
              value={!q.data ? "pending" : link?.public ? "web" : link ? "link" : "restricted"}
              onChange={(v) => void (v === "restricted" ? setLink(null) : setLink("view", v === "web"))}
              disabled={!q.data || (!!link && !linkHere)}
              options={[
                ...(!q.data ? [{ value: "pending", label: q.error ? "General access unavailable" : "Checking general access" }] : []),
                { value: "restricted", label: orgPage ? "The organization and people invited" : "Only people invited" },
                { value: "link", label: "Anyone in Max with the link" },
                ...(link?.public ? [{ value: "web", label: "Published to the web" }] : []),
              ]}
            />
            <p className="text-[12px] text-fg-3">
              {!q.data
                ? q.error ? "Could not check link access." : "Checking who can open this page."
                : link
                  ? link.fromTitle
                    ? `Set on “${pageTitle(link.fromTitle)}”.`
                    : link.public
                      ? "Published: anyone with the link can read it, no account needed."
                      : page.teamspace
                        ? "Anyone signed in to Max with the link can open it and join the teamspace."
                        : "Anyone signed in to Max with the link can open it and add it to their sidebar."
                  : orgPage
                    ? "People in the organization (as set above) and the people listed here can open it."
                  : "Only people listed above can open this page."}
            </p>
          </div>
          {linkHere && link.public && <span className="px-2 text-[12.5px] text-fg-3">Can view</span>}
          {linkHere && !link.public && (
            <Select
              label="Link access"
              size="sm"
              variant="ghost"
              value={link.level as "view" | "comment" | "edit"}
              onChange={(v) => void setLink(v)}
              options={LEVEL_OPTIONS.filter((o) => o.value !== "full_access").map((o) => ({ value: o.value as "view" | "comment" | "edit", label: o.label }))}
            />
          )}
        </div>
        {linkHere && (
          <div className="mt-2 flex items-center gap-2 ps-[42px] text-[12px] text-fg-3">
            <span>{link.expiresAt ? `Stops working ${new Date(link.expiresAt).toLocaleDateString()}` : "Never expires"}</span>
            <Select
              label="Link expiry"
              size="sm"
              variant="ghost"
              value={""}
              onChange={(v) => void ws.call("shares.setLink", { pageId: page._id, level: link.level, web: !!link.public, expiresInDays: v === "never" ? null : Number(v) }).catch((err) => notifyError(err))}
              options={[{ value: "", label: "Change…" }, { value: "1", label: "Expire in 1 day" }, { value: "7", label: "Expire in 7 days" }, { value: "30", label: "Expire in 30 days" }, { value: "never", label: "Never expire" }]}
            />
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2.5">
        <span className="flex items-center gap-1.5 text-[12px] text-fg-3">
          <ChevronDown className="size-3.5 -rotate-90" aria-hidden />
          Sub-pages are shared too
        </span>
        <Button size="sm" variant="secondary" icon={<Link2 className="size-3.5" />} onClick={() => copy(url, !q.data ? "Link copied" : link?.public ? "Link copied. Anyone with it can read the page." : link ? (page.teamspace ? "Invite link copied. Anyone signed in with it can join." : "Link copied. Anyone signed in with it can open the page.") : "Link copied. Only people with access can open it.")}>
          {link && !link.public ? "Copy invite link" : "Copy link"}
        </Button>
      </div>
    </div>
  );
}

function Row({ name, detail, image, right }: { name: string; detail: string | null; image: string | null; right: React.ReactNode }) {
  return (
    <div role="listitem" className="flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-hover">
      <Avatar name={name.replace(/\s*\(You\)$/, "")} url={image} size={28} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] text-fg">{name}</p>
        {detail && <p className="truncate text-[12px] text-fg-3">{detail}</p>}
      </div>
      {right}
    </div>
  );
}

function PublishPanel({ page, shares, publishing }: { page: SharePage; shares: QueryState<ShareList>; publishing: QueryState<PublishState> }) {
  const ws = useWorkspace();
  const [busy, setBusy] = useState(false);
  const link = shares.data?.link;
  const origin = typeof location === "undefined" ? "" : location.origin;
  const url = link?.public ? `${origin}${publicHref(link.token, page._id, page.title)}` : null;
  const revoke = async () => {
    setBusy(true);
    try {
      await ws.call("shares.setLink", { pageId: page._id, level: null, web: false });
      toast.success("Public page link removed");
    } catch (err) {
      notifyError(err, "Couldn't remove the public page link.");
    } finally {
      setBusy(false);
    }
  };
  const title = pageTitle(page.title);
  const legacy = url && link ? (
    <div className="grid min-w-0 gap-2">
      <p className="text-[14px] font-semibold">Public page link</p>
      {link.fromTitle && <p className="text-[12px] text-fg-3">Published from {pageTitle(link.fromTitle)}.</p>}
      <span className="break-all rounded-md bg-surface-2 px-2 py-1.5 font-mono text-[12px] text-fg-2">{url}</span>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => window.open(url, "_blank", "noopener")}>Open</Button>
        <Button size="sm" variant="ghost" onClick={() => copy(url, "Link copied")}>Copy link</Button>
        {!link.fromTitle && <Button size="sm" variant="ghost" className="ms-auto text-danger" pending={busy} onClick={() => void revoke()}>Remove link</Button>}
      </div>
    </div>
  ) : null;
  const preview = (
    <>
      <div className="text-center">
        <p className="text-[14.5px] font-semibold text-fg">Publish to web</p>
        <p className="mt-0.5 text-[12.5px] text-fg-3">Create a public webpage with Max</p>
      </div>
      <div className="overflow-hidden rounded-lg border border-line bg-canvas shadow-[0_2px_10px_rgba(0,0,0,0.08)]" aria-hidden>
        <div className="flex items-center justify-end gap-1.5 border-b border-line/70 bg-surface px-2.5 py-1.5 text-[10px] text-fg-3">
          <span className="h-[1.5px] w-2 bg-fg-3/70" />
          <span className="size-2 rounded-[1.5px] border border-fg-3/70" />
          <span className="leading-none">×</span>
        </div>
        <div className="flex items-center justify-between gap-2 border-b border-line/60 px-2.5 py-1.5 text-[10.5px]">
          <span className="flex min-w-0 items-center gap-1 truncate text-fg-2">
            {page.icon && <PageIcon icon={page.icon} kind="page" size={11} />}
            <span className="truncate">{title}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-fg-3">
            <Search className="size-2.5" />
            <MoreHorizontal className="size-2.5" />
            <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[9.5px] font-medium text-fg-2">Built with Max</span>
          </span>
        </div>
        <div className="grid gap-1.5 px-5 py-6">
          <div className="flex items-center gap-1.5">
            {page.icon && <PageIcon icon={page.icon} kind="page" size={16} />}
            <p className="truncate text-[16px] font-bold tracking-tight text-fg">{title}</p>
          </div>
          <div className="mt-1 h-1.5 w-3/4 rounded-full bg-fg-3/15" />
          <div className="h-1.5 w-1/2 rounded-full bg-fg-3/10" />
        </div>
      </div>
    </>
  );
  return (
    <section className="scroll-quiet max-h-[min(78dvh,640px)] overflow-y-auto p-4" aria-label="Publish to the web">
      <SiteForm page={page} query={publishing} preview={preview} legacy={legacy} />
      {shares.error && <p role="alert" className="mt-2 text-[12px] text-danger">Could not load the existing public link. {shares.error.message}</p>}
    </section>
  );
}
