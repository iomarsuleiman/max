"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AtSign, Bell, CalendarClock, ClipboardCheck, CheckCheck, Inbox as InboxIcon, Megaphone, KeyRound, MessageSquare, Settings2, Plug, ShieldCheck, Sparkles, UserRoundCheck, Users, Zap } from "@/components/icons";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { Button, IconButton, Popover, Segmented, Select, Spinner, Switch, cn } from "@/components/ui";
import { useOp } from "@/lib/client/data";
import { timeAgo } from "@/lib/client/format";
import { pageHref } from "@/lib/pageUrl";
import { activeWorkspace, switchWorkspace } from "@/lib/client/workspace";
import { notifyError, useWorkspace } from "./context";
import { useWorkspaces } from "./Workspaces";
import { useMyOrgs, type OrgInvitation } from "@/lib/client/organizations";
import { Invitation } from "@/components/org/Invitations";
import { toast } from "sonner";

interface Note {
  _id: string;
  kind: string;
  scope: string | null;
  pageId: string | null;
  actorName: string | null;
  title: string;
  body: string | null;
  readAt: number | null;
  at: number;
  href?: string | null;
}
interface PageInvitation {id:string;title:string;ownerName:string|null;level:string;createdAt:number;}
interface InboxData {
  pageInvitations?:PageInvitation[];
  notifications: Note[];
  unread: number;
  reminders: { pageId: string; title: string; database: string; due: string; overdue: boolean }[];
}

const ICON: Record<string, typeof Bell> = { announcement: Megaphone, mention: AtSign, comment: MessageSquare, assigned: UserRoundCheck, approval: ShieldCheck, access: KeyRound, membership: Users, automation: Zap, reminder: CalendarClock, apps: Plug, product: Sparkles, assessments: ClipboardCheck };
/** Each kind gets its own doodle color, like Settings. */
const COLOR: Record<string, string> = { announcement: DOODLE.orange, mention: DOODLE.blue, comment: DOODLE.teal, assigned: DOODLE.violet, approval: DOODLE.mint, access: DOODLE.amber, membership: DOODLE.pink, automation: DOODLE.lilac, reminder: DOODLE.red, apps: DOODLE.sage, product: DOODLE.violet, assessments: DOODLE.blue };
const PERSONAL_KINDS = new Set(["automation", "reminder", "apps", "product", "assessments"]);

/** Which workspace a notification's page lives in, as the browser's `ws` (null: your main one). */
function wsOf(scope: string | null): string | null | undefined {
  if (!scope) return undefined;
  if (scope.startsWith("org_")) return scope;
  return scope.includes("~") ? scope.split("~")[1] : null;
}

/** The sidebar's Inbox row: unread count, and the inbox itself in a panel. */
export function InboxButton({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const q = useOp<InboxData>("inbox.list", { limit: 60 });
  const orgInvites=useMyOrgs().data?.invitations??[];
  const unread = orgInvites.length+(q.data?.pageInvitations?.length??0)+(q.data?.unread ?? 0) + (q.data?.reminders.filter((r) => r.overdue).length ?? 0);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="start"
      side={compact ? "bottom" : "right"}
      className="w-[min(400px,calc(100vw-24px))] p-0"
      trigger={
        <button type="button" className={cn("flex items-center rounded-md text-fg-2 hover:bg-hover hover:text-fg", compact ? "relative size-8 shrink-0 justify-center" : "h-7 w-full gap-2 px-2 text-[13.5px]")} aria-label={unread ? `Inbox, ${unread} unread` : "Inbox"} title={compact ? "Inbox" : undefined}>
          {compact ? <InboxIcon className="size-5" aria-hidden /> : <Doodle icon={InboxIcon} color={DOODLE.amber} size={14} />}
          {!compact && <span className="flex-1 text-start">Inbox</span>}
          {unread > 0 && <span aria-hidden className={cn("rounded-full bg-accent px-1 text-[10px] font-semibold tabular-nums text-accent-fg", compact && "absolute -end-1 -top-0.5")}>{unread > 99 ? "99+" : unread}</span>}
        </button>
      }
    >
      {open && <InboxPanel data={q.data} orgInvites={orgInvites} onClose={() => setOpen(false)} />}
    </Popover>
  );
}

function InboxPanel({ data, orgInvites, onClose }: { data: InboxData | undefined; orgInvites:OrgInvitation[]; onClose: () => void }) {
  const ws = useWorkspace();
  const inOrg = useWorkspaces().current?.kind === "organization";
  const router = useRouter();
  const [show, setShow] = useState<"all" | "unread">("all");
  const [type, setType] = useState<"all" | "mentions" | "assigned" | "updates" | "product">("all");
  const [prefs, setPrefs] = useState(false);
  const [cursor, setCursor] = useState(0);
  const open = async (n: { _id?: string; kind?: string; scope?: string | null; pageId: string | null; title: string; href?: string | null }) => {
    if (n._id) void ws.call("inbox.markRead", { ids: [n._id] }).catch(() => undefined);
    onClose();
    if (n.kind === "product") return router.push("/whats-new");
    // Results and exams open their respondent page (/f/…), which isn't a page in your workspace.
    if (n.href?.startsWith("/f/")) return router.push(n.href);
    if (!n.pageId) return;
    const href = pageHref(n.pageId);
    const target = wsOf(n.scope ?? null);
    if (target !== undefined && target !== activeWorkspace()) switchWorkspace(target, href);
    else router.push(href);
  };
  const TYPES: Record<typeof type, (k: string) => boolean> = {
    all: () => true,
    mentions: (k) => k === "mention" || k === "comment",
    assigned: (k) => k === "assigned" || k === "reminder",
    updates: (k) => !["mention", "comment", "assigned", "reminder", "product"].includes(k),
    product: (k) => k === "product",
  };
  const list = (data?.notifications ?? []).filter((n) => (show === "all" || !n.readAt) && TYPES[type](n.kind));
  // Keyboard: j/k (or ↓/↑) to move, Enter to open, e to mark read. Hovering never marks anything read.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (prefs || e.target instanceof HTMLInputElement || (e.target instanceof HTMLElement && e.target.closest("[data-invitation-actions]"))) return;
    const n = list[Math.min(cursor, list.length - 1)];
    if (e.key === "j" || e.key === "ArrowDown") (e.preventDefault(), setCursor((c) => Math.min(c + 1, list.length - 1)));
    else if (e.key === "k" || e.key === "ArrowUp") (e.preventDefault(), setCursor((c) => Math.max(c - 1, 0)));
    else if (e.key === "Enter" && n) (e.preventDefault(), void open(n));
    else if (e.key === "e" && n && !n.readAt) (e.preventDefault(), void ws.call("inbox.markRead", { ids: [n._id] }).catch(() => undefined));
  };
  return (
    <div className="grid max-h-[min(560px,80vh)] grid-rows-[auto_auto_1fr] outline-none" tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <h2 className="flex-1 text-[13.5px] font-semibold">Inbox</h2>
        <Segmented label="Show" size="sm" value={show} onChange={(v) => setShow(v as typeof show)} options={[{ value: "all", label: "All" }, { value: "unread", label: "Unread" }]} />
        <IconButton label="Mark all read" size="sm" onClick={() => ws.call("inbox.markRead", { all: true }).catch((e) => notifyError(e))}>
          <CheckCheck className="size-4" />
        </IconButton>
        <IconButton label="Notification settings" size="sm" onClick={() => setPrefs((p) => !p)}>
          <Settings2 className="size-4" />
        </IconButton>
      </div>
      {!prefs && (
        <div className="scroll-none flex gap-1 overflow-x-auto border-b border-line px-2 py-1.5" role="radiogroup" aria-label="Filter">
          {([
            ["all", "All"],
            ["mentions", "Mentions"],
            ["assigned", "Assigned"],
            ["updates", "Updates"],
            ["product", "Max updates"],
          ] as const).map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={type === v} onClick={() => (setType(v), setCursor(0))} className={cn("h-6 shrink-0 rounded-full px-2.5 text-[12px] transition-colors", type === v ? "bg-accent-soft font-medium text-accent-text" : "text-fg-3 hover:bg-hover")}>
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="overflow-y-auto">
        {prefs ? (
          <Preferences inOrg={inOrg} notifications={data?.notifications} />
        ) : (
          <>
            {(type==="all"||type==="updates")&&(orgInvites.length>0||!!data?.pageInvitations?.length)&&<section aria-label="Invitations" data-invitation-actions className="grid gap-2 border-b border-line p-3"><h3 className="text-xs font-medium text-fg-3">Invitations</h3>{orgInvites.map(i=><Invitation key={i.id} invite={i}/>)}{data?.pageInvitations?.map(i=><PageInvitationCard key={i.id} invite={i}/>)}</section>}
            {!!data?.reminders.length && (
              <section aria-label="Due soon" className="border-b border-line px-1 py-1">
                <h3 className="px-2 pb-1 pt-1.5 text-[12px] font-medium text-fg-3">Due soon</h3>
                {data.reminders.map((r) => (
                  <button key={r.pageId} type="button" onClick={() => open({ pageId: r.pageId, title: r.title })} className="flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-start hover:bg-hover">
                    <CalendarClock className={cn("mt-0.5 size-4 shrink-0", r.overdue ? "text-danger" : "text-fg-3")} aria-hidden />
                    <span className="min-w-0 flex-1 text-[13px]">
                      <span className="block truncate font-medium">{r.title}</span>
                      <span className={cn("block text-[12px]", r.overdue ? "text-danger" : "text-fg-3")}>{r.overdue ? "Overdue" : "Due"} {r.due.slice(0, 10)} · {r.database}</span>
                    </span>
                  </button>
                ))}
              </section>
            )}
            {list.length === 0 ? ((type==="all"||type==="updates")&&(orgInvites.length>0||!!data?.pageInvitations?.length)?null:(
              <div className="grid place-items-center gap-1 px-6 py-12 text-center">
                <Doodle icon={Bell} color={DOODLE.amber} size={20} />
                <p className="text-[13.5px] font-medium">{show === "unread" ? "You're all caught up" : "Nothing here yet"}</p>
                <p className="text-[12.5px] text-fg-3">
                  {inOrg
                    ? "Mentions, replies, assignments, reviews and access requests land here."
                    : "Reminders, automation notifications and connected app updates land here."}
                </p>
              </div>
            )) : (
              <ul className="px-1 py-1" aria-label="Notifications">
                {list.map((n, i) => {
                  const Icon = ICON[n.kind] ?? Bell;
                  return (
                    <li key={n._id}>
                      <button type="button" onClick={() => open(n)} onFocus={() => setCursor(i)} className={cn("flex w-full items-start gap-2.5 rounded-md px-2 py-2 text-start hover:bg-hover", i === cursor && "bg-hover")}>
                        <Doodle icon={Icon} color={COLOR[n.kind] ?? DOODLE.gray} size={15} className="mt-0.5" />
                        <span className="min-w-0 flex-1 text-[13px]">
                          <span className={cn("block", !n.readAt && "font-medium")}>{n.title}</span>
                          {n.body && <span className="line-clamp-2 block text-[12.5px] text-fg-2">{n.body}</span>}
                          <span className="block text-[12px] text-fg-3">{timeAgo(n.at)}</span>
                        </span>
                        {!n.readAt && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" aria-label="Unread" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}

type Kind = { kind: string; label: string; hint: string; on: boolean; email: boolean | null };

function Preferences({ inOrg, notifications }: { inOrg: boolean; notifications?: Note[] }) {
  const { call } = useWorkspace();
  const [kinds, setKinds] = useState<Kind[] | null>(null);
  const [emailReady, setEmailReady] = useState(false);
  const [quiet, setQuiet] = useState<{ from: number; to: number; tz: string } | null>(null);
  const [digest, setDigest] = useState(false);
  const [muted, setMuted] = useState(0);
  type Prefs = { kinds: Kind[]; emailReady: boolean; quietHours: { from: number; to: number; tz: string } | null; emailDigest: boolean; mutedPages: number };
  const apply = (r: Prefs) => (setKinds(r.kinds), setEmailReady(r.emailReady), setQuiet(r.quietHours), setDigest(r.emailDigest), setMuted(r.mutedPages));
  const savePrefs = (patch: Record<string, unknown>) => call<Prefs>("inbox.preferences", patch).then(apply, (e) => notifyError(e));
  useEffect(() => {
    let live = true;
    call<Prefs>("inbox.preferences", {}).then((r) => live && apply(r), (e) => notifyError(e));
    return () => {
      live = false;
    };
  }, [call]);
  if (!kinds) return <div className="flex items-center gap-2 px-4 py-6 text-[13px] text-fg-3"><Spinner label="Loading notification preferences" /><span>Loading…</span></div>;
  const hours = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, "0")}:00` }));
  const existingKinds = new Set(notifications?.map((note) => note.kind));
  const visibleKinds = inOrg ? kinds : kinds.filter((k) => PERSONAL_KINDS.has(k.kind) || existingKinds.has(k.kind));
  return (
    <>
    <div className="grid gap-2 border-b border-line px-3 py-2.5 text-[13px]">
      <label className="flex items-center gap-3">
        <span className="min-w-0 flex-1"><span className="block font-medium">Quiet hours</span><span className="block text-[12px] text-fg-3">Emails wait and Max&apos;s popups don&apos;t interrupt until they end.</span></span>
        <Switch checked={!!quiet} label="Quiet hours" onCheckedChange={(on) => void savePrefs({ quietHours: on ? { from: 22, to: 7, tz: Intl.DateTimeFormat().resolvedOptions().timeZone } : null })} />
      </label>
      {quiet && (
        <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-fg-3">
          From <Select label="From" size="sm" variant="filled" value={String(quiet.from)} onChange={(v) => void savePrefs({ quietHours: { ...quiet, from: Number(v) } })} options={hours} />
          to <Select label="To" size="sm" variant="filled" value={String(quiet.to)} onChange={(v) => void savePrefs({ quietHours: { ...quiet, to: Number(v) } })} options={hours} />
          <span>{quiet.tz}</span>
        </div>
      )}
      {emailReady && (
        <label className="flex items-center gap-3">
          <span className="min-w-0 flex-1"><span className="block font-medium">Daily email digest</span><span className="block text-[12px] text-fg-3">One email at 08:00 instead of one per notification.</span></span>
          <Switch checked={digest} label="Daily email digest" onCheckedChange={(on) => void savePrefs({ emailDigest: on })} />
        </label>
      )}
      {muted > 0 && <p className="text-[12px] text-fg-3">{muted} muted page{muted === 1 ? "" : "s"}. Unmute from a page&apos;s ⋯ menu.</p>}
    </div>
    <ul className="divide-y divide-line px-3 py-1" aria-label="Notification settings">
      {visibleKinds.map((k) => (
        <li key={k.kind} className="flex items-center gap-3 py-2.5">
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium">{k.label}</span>
            <span className="block text-[12px] text-fg-3">
              {!inOrg && k.kind === "apps" ? "A connection needs attention or a sync has updates" : k.hint}
            </span>
          </span>
          {emailReady && k.email !== null && (
            <label className="flex items-center gap-1.5 text-[12px] text-fg-3">
              Email
              <Switch
                checked={k.email && k.on}
                disabled={!k.on}
                label={`Email for ${k.label}`}
                onCheckedChange={async (on) => {
                  try {
                    setKinds((await call<{ kinds: Kind[] }>("inbox.preferences", { email: { [k.kind]: on } })).kinds);
                  } catch (err) {
                    notifyError(err);
                  }
                }}
              />
            </label>
          )}
          <Switch
            checked={k.on}
            label={k.label}
            onCheckedChange={async (on) => {
              try {
                setKinds((await call<{ kinds: Kind[] }>("inbox.preferences", { set: { [k.kind]: on } })).kinds);
              } catch (err) {
                notifyError(err);
              }
            }}
          />
        </li>
      ))}
    </ul>
    </>
  );
}

function PageInvitationCard({invite}:{invite:PageInvitation}){const ws=useWorkspace();const [busy,setBusy]=useState<"accept"|"decline"|null>(null);const answer=async(action:"accept"|"decline")=>{setBusy(action);try{await ws.call("inbox.answerPageInvitation",{id:invite.id,action});toast.success(action==="accept"?"Page added to Shared":"Invitation declined");}catch(e){notifyError(e,"Could not answer invitation.");}finally{setBusy(null);}};return <div className="rounded-lg bg-surface p-3 text-[13px] shadow-[0_0_0_1px_var(--line)]"><div className="flex items-start gap-2"><Doodle icon={Users} color={DOODLE.blue} size={16}/><div className="min-w-0 flex-1"><p className="font-medium break-words">{invite.title||"Untitled page"}</p><p className="text-fg-3 break-words">{invite.ownerName||"Someone"} invited you · {invite.level.replaceAll("_"," ")} access</p><p className="text-xs text-fg-3">{timeAgo(invite.createdAt)}</p></div></div><div className="mt-2 flex gap-2"><Button size="sm" variant="ghost" disabled={!!busy} pending={busy==="decline"} onClick={()=>void answer("decline")}>Decline</Button><Button size="sm" variant="primary" disabled={!!busy} pending={busy==="accept"} onClick={()=>void answer("accept")}>Accept</Button></div></div>;}
