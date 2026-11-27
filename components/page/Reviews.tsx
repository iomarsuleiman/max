"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { ClipboardCheck, FilePenLine, Megaphone, ShieldCheck } from "@/components/icons";
import { useWorkspaces } from "@/components/workspace/Workspaces";
import { useMyOrgs, useOrgDetails, useOrgRead, type MyOrgs } from "@/lib/client/organizations";
import { toast } from "sonner";
import { ButterflyLoader } from "@/components/brand/Logo";
import { Button, Dialog, Field, Menu, MenuContent, MenuItem, MenuTrigger, Select, Textarea, cn } from "@/components/ui";
import { useOp } from "@/lib/client/data";
import { timeAgo } from "@/lib/client/format";
import { useAssetResolver, useUploader } from "@/lib/client/upload";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { MemberPicker } from "@/components/org/PageAccess";
import { can, usePageAccess } from "@/components/share/access";
import { blockLines, diffLines } from "@/lib/client/diff";

const MaxEditor = dynamic(() => import("@/components/editor/MaxEditor"), { ssr: false });

interface Decision {
  by: string;
  byName: string | null;
  decision: "approved" | "changes_requested" | "cancelled";
  note: string;
  at: number;
}
interface Review {
  _id: string;
  pageId: string;
  kind: "review" | "suggestion";
  requestedBy: string;
  requestedByName: string | null;
  reviewers: string[];
  message: string;
  status: "pending" | "approved" | "changes_requested" | "cancelled";
  decisions: Decision[];
  createdAt: number;
  steps?: { name: string; mode: "all" | "any" }[];
  step?: number;
  dueAt?: number | null;
}

/** The topbar's Review menu: ask for a review, or suggest edits instead of changing the page. */
export function ReviewMenu({ pageId, inOrg: inOrgProp }: { pageId: string; inOrg?: boolean }) {
  const access = usePageAccess();
  const [dialog, setDialog] = useState<"request" | "suggest" | "announce" | null>(null);
  const current = useWorkspaces().current;
  const orgsEnabled = useMyOrgs().data?.enabled !== false;
  const inOrg = inOrgProp ?? current?.kind === "organization";
  const orgAdmin = current?.kind === "organization" && (current.role === "owner" || current.role === "admin");
  if (!orgsEnabled || !inOrg || !can(access, "comment")) return null;
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <button type="button" className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[13.5px] text-fg-2 hover:bg-hover hover:text-fg" aria-label="Review">
            <ClipboardCheck className="size-4" aria-hidden />
            <span className="max-sm:hidden">Review</span>
          </button>
        </MenuTrigger>
        <MenuContent align="end">
          {inOrg && can(access, "edit") && (
            <MenuItem icon={<ShieldCheck />} onSelect={() => setDialog("request")}>
              Request a review…
            </MenuItem>
          )}
          <MenuItem icon={<FilePenLine />} onSelect={() => setDialog("suggest")}>
            Suggest edits…
          </MenuItem>
          {orgAdmin && (
            <MenuItem icon={<Megaphone />} onSelect={() => setDialog("announce")}>
              Announce to the organization…
            </MenuItem>
          )}
        </MenuContent>
      </Menu>
      {inOrg && dialog === "request" && <RequestReview pageId={pageId} onClose={() => setDialog(null)} />}
      {dialog === "suggest" && <SuggestEdits pageId={pageId} onClose={() => setDialog(null)} />}
      {orgAdmin && dialog === "announce" && <Announce pageId={pageId} orgId={current.id} onClose={() => setDialog(null)} />}
    </>
  );
}

type StepDraft = { name: string; who: "people" | "admins" | "manager" | string; reviewers: string[]; mode: "all" | "any" };

/**
 * Ask for a review: one step of chosen people, or several steps in order (for example your
 * manager, then the admins), each approved by everyone or by any one of them, with a due date.
 */
function RequestReview({ pageId, onClose }: { pageId: string; onClose: () => void }) {
  const ws = useWorkspace();
  const current = useWorkspaces().current;
  const org = current?.kind === "organization" ? current.id ?? null : null;
  const roles = useOrgRead<{ roles: { id: string; name: string; caps: string[] }[] }>("orgQuery", org ? { orgId: org, what: "roles" } : "skip").data?.roles.filter((r) => r.caps.includes("approve")) ?? [];
  const [steps, setSteps] = useState<StepDraft[]>([{ name: "Review", who: "people", reviewers: [], mode: "all" }]);
  const [message, setMessage] = useState("");
  const [due, setDue] = useState("none");
  const [busy, setBusy] = useState(false);
  const edit = (i: number, patch: Partial<StepDraft>) => setSteps((l) => l.map((st, j) => (j === i ? { ...st, ...patch } : st)));
  const whoOptions = [{ value: "people", label: "People I pick" }, ...(org ? [{ value: "manager", label: "My manager" }, { value: "admins", label: "The admins" }, ...roles.map((r) => ({ value: r.id, label: `Anyone who is ${r.name}` }))] : [])];
  const ready = steps.every((st) => st.who !== "people" || st.reviewers.length);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Request a review" description="Reviewers are notified, and every decision stays in the page's review history. You can't approve your own request." size="lg">
      <div className="grid gap-3 px-5 pb-5 pt-2">
        {steps.map((st, i) => (
          <div key={i} className="grid gap-2 rounded-lg p-3 shadow-[0_0_0_1px_var(--line)]">
            <div className="flex flex-wrap items-center gap-2">
              {steps.length > 1 && <span className="grid size-5 place-items-center rounded-full bg-surface-2 text-[11px] font-semibold">{i + 1}</span>}
              <Select label="Who reviews" size="sm" variant="filled" value={st.who} onChange={(v) => edit(i, { who: v })} options={whoOptions} />
              <Select label="Approval" size="sm" variant="filled" value={st.mode} onChange={(v) => edit(i, { mode: v as "all" | "any" })} options={[{ value: "all", label: "Everyone must approve" }, { value: "any", label: "Any one is enough" }]} />
              {steps.length > 1 && <Button size="xs" variant="ghost" className="ms-auto" onClick={() => setSteps((l) => l.filter((_, j) => j !== i))}>Remove</Button>}
            </div>
            {st.who === "people" && <MemberPicker value={st.reviewers} onChange={(reviewers) => edit(i, { reviewers })} />}
          </div>
        ))}
        {org && steps.length < 6 && (
          <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setSteps((l) => [...l, { name: `Step ${l.length + 1}`, who: "admins", reviewers: [], mode: "any" }])}>
            Add a step
          </Button>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Decide by" variant="filled" value={due} onChange={setDue} options={[{ value: "none", label: "No due date" }, ...[1, 2, 3, 5, 7, 14].map((d) => ({ value: String(d), label: `Within ${d} day${d === 1 ? "" : "s"}` }))]} />
        </div>
        {due !== "none" && <p className="text-[12px] text-fg-3">When it's late, reviewers are reminded; two days later the admins are told so it can be handed to someone else.</p>}
        <Field label="Message (optional)" htmlFor="review-message">
          <Textarea id="review-message" rows={2} value={message} maxLength={1000} onChange={(e) => setMessage(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            pending={busy}
            disabled={!ready}
            onClick={async () => {
              setBusy(true);
              try {
                await ws.call("approvals.request", {
                  pageId,
                  message,
                  ...(due !== "none" ? { dueDays: Number(due) } : {}),
                  steps: steps.map((st, i) => ({ name: steps.length > 1 ? `Step ${i + 1}` : "Review", mode: st.mode, ...(st.who === "people" ? { reviewers: st.reviewers } : { role: st.who }) })),
                });
                toast.success("Review requested");
                onClose();
              } catch (err) {
                notifyError(err);
                setBusy(false);
              }
            }}
          >
            Request review
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Edit a copy of the page in the real editor; the page itself doesn't change until accepted. */
function SuggestEdits({ pageId, onClose }: { pageId: string; onClose: () => void }) {
  const ws = useWorkspace();
  const doc = useOp<{ blocks: unknown[]; revision: number }>("documents.get", { pageId });
  const upload = useUploader();
  const resolve = useAssetResolver();
  const [blocks, setBlocks] = useState<unknown[] | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Suggest edits" description="Change the copy below. The page stays as it is until a reviewer accepts your suggestion." size="lg">
      <div className="grid gap-3 px-5 pb-5 pt-2">
        <div className="max-h-[55vh] min-h-48 overflow-y-auto rounded-lg py-3 shadow-[0_0_0_1px_var(--line)]">
          {doc.data ? (
            <MaxEditor
              initialContent={doc.data.blocks}
              editable
              onChange={setBlocks}
              uploadFile={(file) => upload(file, pageId)}
              resolveFileUrl={resolve}
              onNotice={(m, tone) => (tone === "error" ? toast.error(m) : toast(m))}
              onEditImage={() => undefined}
              createSubpage={async () => null}
              pages={new Map()}
              navigate={() => undefined}
            />
          ) : (
            <p role="status" className="flex items-center gap-2 px-4 text-[13px] text-fg-3"><ButterflyLoader className="size-4" decorative />Loading the page…</p>
          )}
        </div>
        <Field label="What did you change? (optional)" htmlFor="suggest-message">
          <Textarea id="suggest-message" rows={2} value={message} maxLength={1000} onChange={(e) => setMessage(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            pending={busy}
            disabled={!blocks || !doc.data}
            onClick={async () => {
              setBusy(true);
              try {
                await ws.call("approvals.suggest", { pageId, blocks, baseRevision: doc.data!.revision, message });
                toast.success("Suggestion sent for review");
                onClose();
              } catch (err) {
                notifyError(err);
                setBusy(false);
              }
            }}
          >
            Send suggestion
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function usePageReviews(pageId: string, enabled: boolean) {
  const orgs = useOrgRead<MyOrgs>("mine", enabled ? {} : "skip");
  const q = useOp<{ approvals: Review[] }>("approvals.list", enabled && orgs.data?.enabled !== false ? { pageId } : "skip");
  return {
    pending: enabled && ((!orgs.data && !orgs.error) || q.isLoading),
    reviews: orgs.data?.enabled === false ? undefined : q.data?.approvals,
  };
}

/** Open reviews on this page, above its content, with the reviewer's actions. */
export function ReviewBanner({ reviews }: { reviews: Review[] }) {
  const access = usePageAccess();
  const [open, setOpen] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const me = access.you;
  if (!reviews.length) return null;
  return (
    <div className="grid gap-1.5 px-4 pt-3 sm:px-12">
      {reviews.map((r) => {
        const approved = new Set(r.decisions.filter((d) => d.decision === "approved").map((d) => d.by));
        const mine = !!me && r.reviewers.includes(me) && !approved.has(me);
        return (
          <div key={r._id} role="status" className={cn("mx-auto flex w-full max-w-[720px] flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-[13px] shadow-[0_0_0_1px_var(--line)]", mine ? "bg-accent-soft" : "bg-surface")}>
            {r.kind === "suggestion" ? <FilePenLine className="size-4 shrink-0 text-fg-3" aria-hidden /> : <ShieldCheck className="size-4 shrink-0 text-fg-3" aria-hidden />}
            <span className="min-w-0 flex-1">
              <b className="font-medium">{r.requestedByName ?? "Someone"}</b> {r.kind === "suggestion" ? "suggested edits" : "asked for a review"} · {timeAgo(r.createdAt)}
              {(r.steps?.length ?? 0) > 1 ? ` · step ${(r.step ?? 0) + 1} of ${r.steps!.length}` : ""}
              {r.reviewers.length > 1 && r.kind === "review" && (r.steps?.[r.step ?? 0]?.mode ?? "all") === "all" ? ` · ${r.reviewers.filter((x) => approved.has(x)).length}/${r.reviewers.length} approved` : ""}
              {r.dueAt ? <span className={r.dueAt < now ? "text-danger" : undefined}> · {r.dueAt < now ? "overdue" : `due ${new Date(r.dueAt).toLocaleDateString()}`}</span> : null}
              {r.message ? <span className="block truncate text-fg-3">“{r.message}”</span> : null}
            </span>
            <Button size="xs" variant={mine ? "primary" : "ghost"} onClick={() => setOpen(r._id)}>
              {mine ? (r.kind === "suggestion" ? "Review changes" : "Review") : "Details"}
            </Button>
          </div>
        );
      })}
      {open && <ReviewDialog id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ReviewDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const ws = useWorkspace();
  const access = usePageAccess();
  const q = useOp<{ approval: Review; current: unknown[]; currentRevision: number; proposed: unknown[] | null }>("approvals.get", { id });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const a = q.data?.approval;
  const diff = useMemo(() => (q.data?.proposed ? diffLines(blockLines(q.data.current), blockLines(q.data.proposed)) : null), [q.data]);
  if (!a) return null;
  const me = access.you;
  const isReviewer = !!me && a.reviewers.includes(me) && a.requestedBy !== me;
  const decide = async (decision: "approved" | "changes_requested" | "cancelled", force = false) => {
    setBusy(true);
    try {
      const r = await ws.call<{ status: string }>("approvals.decide", { id, decision, note, force });
      toast.success(decision === "cancelled" ? "Cancelled" : r.status === "approved" ? (a.kind === "suggestion" ? "Suggestion accepted. It's in the page's history." : "Approved") : decision === "approved" ? "Approved. Waiting for the other reviewers." : "Changes requested");
      onClose();
    } catch (err) {
      if ((err as { code?: string }).code === "CONFLICT") setStale(true);
      notifyError(err);
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={a.kind === "suggestion" ? "Suggested edits" : "Review request"} description={`From ${a.requestedByName ?? "someone"} · ${timeAgo(a.createdAt)}${a.message ? ` · “${a.message}”` : ""}`} size="lg">
      <div className="grid gap-3 px-5 pb-5 pt-2 text-[13px]">
        {diff && (
          <div className="max-h-[45vh] overflow-y-auto rounded-lg py-2 font-mono text-[12.5px] shadow-[0_0_0_1px_var(--line)]" aria-label="Changes">
            {diff.every((d) => d.type === "same") ? (
              <p className="px-3 py-2 font-sans text-fg-3">No text changes (formatting or files may differ).</p>
            ) : (
              diff.map((d, i) =>
                d.type === "same" ? (
                  <p key={i} className="truncate px-3 text-fg-3">{d.text || " "}</p>
                ) : (
                  <p key={i} className={cn("whitespace-pre-wrap px-3", d.type === "add" ? "bg-success-soft" : "bg-danger-soft line-through decoration-danger/60")}>
                    <span className="sr-only">{d.type === "add" ? "Added: " : "Removed: "}</span>
                    {d.text || " "}
                  </p>
                ),
              )
            )}
          </div>
        )}
        {a.decisions.length > 0 && (
          <ul aria-label="Review history" className="grid gap-1">
            {a.decisions.map((d, i) => (
              <li key={i} className="text-fg-2">
                <b className="font-medium text-fg">{d.byName ?? "Someone"}</b> {d.decision === "approved" ? "approved" : d.decision === "cancelled" ? "cancelled" : "requested changes"} · {timeAgo(d.at)}
                {d.note && <span className="block text-fg-3">“{d.note}”</span>}
              </li>
            ))}
          </ul>
        )}
        {a.status === "pending" && (isReviewer || a.requestedBy === me) && (
          <>
            <Textarea rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="Add a note (optional)" aria-label="Note" />
            <div className="flex flex-wrap justify-end gap-2">
              {a.requestedBy === me && <Button variant="ghost" onClick={() => decide("cancelled")}>Cancel request</Button>}
              {isReviewer && <HandOver id={a._id} from={me!} onDone={onClose} />}
              {isReviewer && (
                <>
                  <Button variant="ghost" pending={busy} onClick={() => decide("changes_requested")}>{a.kind === "suggestion" ? "Decline" : "Request changes"}</Button>
                  {stale ? (
                    <Button variant="danger" pending={busy} onClick={() => decide("approved", true)}>Accept anyway</Button>
                  ) : (
                    <Button variant="primary" pending={busy} onClick={() => decide("approved")}>{a.kind === "suggestion" ? "Accept changes" : "Approve"}</Button>
                  )}
                </>
              )}
            </div>
          </>
        )}
        {a.status !== "pending" && <p className="text-fg-3">This review is {a.status.replace("_", " ")}.</p>}
      </div>
    </Dialog>
  );
}

/** A reviewer passes their review to someone else (delegation). */
function HandOver({ id, from, onDone }: { id: string; from: string; onDone: () => void }) {
  const ws = useWorkspace();
  const [to, setTo] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  if (!open) return <Button variant="ghost" onClick={() => setOpen(true)}>Hand to someone else</Button>;
  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      <div className="min-w-0 flex-1"><MemberPicker value={to} onChange={(v) => setTo(v.slice(-1))} /></div>
      <Button size="sm" disabled={!to.length} onClick={() => ws.call("approvals.reassign", { id, from, to: to[0] }).then(() => (toast.success("Handed over"), onDone()), notifyError)}>Hand over</Button>
    </div>
  );
}

/** Admins tell everyone (or chosen teams) about a page; only people who can open it hear about it. */
function Announce({ pageId, orgId, onClose }: { pageId: string; orgId: string | null; onClose: () => void }) {
  const ws = useWorkspace();
  const teams = useOrgDetails(orgId).data?.teams.filter((t) => !t.archivedAt) ?? [];
  const [message, setMessage] = useState("");
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Announce this page" description="It lands in people's inbox with your message. People who can't open the page aren't told.">
      <div className="grid gap-3 px-5 pb-5 pt-2 text-[13px]">
        <Textarea rows={3} autoFocus value={message} maxLength={500} onChange={(e) => setMessage(e.target.value)} placeholder="What should people know?" aria-label="Message" />
        {teams.length > 0 && (
          <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
            <legend className="mb-1 font-medium">Only these teams (optional)</legend>
            {teams.map((t) => (
              <label key={t.id} className="flex items-center gap-1.5">
                <input type="checkbox" checked={teamIds.includes(t.id)} onChange={(e) => setTeamIds((ids) => (e.target.checked ? [...ids, t.id] : ids.filter((x) => x !== t.id)))} /> {t.name}
              </label>
            ))}
          </fieldset>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            pending={busy}
            disabled={!message.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await ws.call<{ sent: number }>("announcements.send", { pageId, message, ...(teamIds.length ? { teamIds } : {}) });
                toast.success(`Announced to ${r.sent} ${r.sent === 1 ? "person" : "people"}`);
                onClose();
              } catch (err) {
                notifyError(err);
                setBusy(false);
              }
            }}
          >
            Announce
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
