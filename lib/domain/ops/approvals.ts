import { z } from "zod";
import { MaxError, notFound } from "../errors";
import { normalizeBlocks, parseContent } from "../blocks";
import { notify } from "../notifications";
import type { ApprovalRow, ApprovalStep } from "../types";
import { defineOp, id, type OpContext } from "./define";
import { actorOf, requirePage } from "./helpers";
import { people } from "./people";
import { writeContent } from "./documents";

/**
 * Reviews and approvals, without AI:
 *  - a review request asks chosen people to approve a page (every reviewer must approve; the
 *    person who asked can't approve their own request, a separation-of-duty rule);
 *  - a suggested edit carries proposed content made in the real editor; accepting it writes that
 *    content as a new revision (so it's in version history and can be undone).
 * Every decision is appended to the request's history; nothing in it is ever rewritten.
 */

const MAX_REVIEWERS = 10;

function me(ctx: OpContext) {
  const id = actorOf(ctx);
  if (!id) throw new MaxError("FORBIDDEN", "Sign in to request or give reviews.");
  return { id, name: ctx.actor?.name ?? null };
}

async function reviewersFor(ctx: OpContext, requested: string[], requester: string) {
  const allowed = new Set((await people(ctx)).map((p) => p.id));
  const reviewers = [...new Set(requested)].filter((r) => allowed.has(r) && r !== requester).slice(0, MAX_REVIEWERS);
  return reviewers;
}

async function requireApproval(ctx: OpContext, approvalId: string): Promise<ApprovalRow> {
  const a = await ctx.db.get("approvals", approvalId);
  if (!a || a.ownerId !== ctx.ownerId) throw notFound("review");
  return a;
}

export const approvalsList = defineOp({
  name: "approvals.list",
  kind: "query",
  title: "List reviews",
  description: "Review requests and suggested edits: on one page (pageId), or waiting for you to review (mine: true). Includes the full decision history.",
  input: z.object({ pageId: id.optional(), mine: z.boolean().optional(), includeClosed: z.boolean().optional() }),
  async run(ctx, { pageId, mine, includeClosed }) {
    const me = actorOf(ctx);
    const rows = pageId ? await ctx.db.list("approvals", ctx.ownerId, { field: "pageId", value: pageId }) : await ctx.db.list("approvals", ctx.ownerId);
    const out = [];
    for (const a of rows.sort((x, y) => y.createdAt - x.createdAt)) {
      if (!includeClosed && a.status !== "pending") continue;
      if (mine && !(me && a.reviewers.includes(me) && !a.decisions.some((d) => d.by === me && d.decision === "approved"))) continue;
      const page = await ctx.db.get("pages", a.pageId);
      if (!page) continue;
      out.push({ ...a, ownerId: undefined, proposal: undefined, hasProposal: !!a.proposal, pageTitle: page.title || "Untitled" });
      if (out.length >= 100) break;
    }
    return { approvals: out };
  },
});

export const approvalsGet = defineOp({
  name: "approvals.get",
  kind: "query",
  title: "Get a review",
  description: "One review request or suggested edit, with the proposed blocks and the page's current blocks so the two can be compared.",
  input: z.object({ id }),
  async run(ctx, { id: approvalId }) {
    const a = await requireApproval(ctx, approvalId);
    await requirePage(ctx, a.pageId, { allowArchived: true });
    const doc = (await ctx.db.list("documents", ctx.ownerId, { field: "pageId", value: a.pageId }))[0];
    return { approval: { ...a, ownerId: undefined }, current: parseContent(doc?.content ?? "[]"), currentRevision: doc?.revision ?? 0, proposed: a.proposal ? parseContent(a.proposal) : null };
  },
});

/**
 * Who reviews a stage: the people chosen, or everyone with a role when the stage starts
 * ("admins", "manager" for the requester's manager, or a custom role's id). Never the requester.
 */
async function stageReviewers(ctx: OpContext, step: ApprovalStep, requester: string): Promise<string[]> {
  if (step.role && ctx.ownerId.startsWith("org_")) {
    const members = (await ctx.db.list("orgMembers", ctx.ownerId)).filter((m) => m.status === "active" && m.accountId !== requester);
    const org = (await ctx.db.list("orgs", ctx.ownerId))[0];
    const ids =
      step.role === "admins"
        ? members.filter((m) => m.role === "owner" || m.role === "admin").map((m) => m.accountId)
        : step.role === "manager"
          ? [(await ctx.db.list("orgMembers", ctx.ownerId, { field: "accountId", value: requester }))[0]?.managerId].filter((x): x is string => !!x && members.some((m) => m.accountId === x))
          : members.filter((m) => m.customRoleId === step.role && org?.roles?.find((r) => r.id === step.role)?.caps.includes("approve")).map((m) => m.accountId);
    return ids.slice(0, MAX_REVIEWERS);
  }
  return reviewersFor(ctx, step.reviewers, requester);
}

const stepInput = z.object({ name: z.string().max(60).optional(), reviewers: z.array(z.string().max(256)).max(MAX_REVIEWERS).optional(), role: z.string().max(40).nullable().optional(), mode: z.enum(["all", "any"]).optional() });

export const approvalsRequest = defineOp({
  name: "approvals.request",
  kind: "mutation",
  title: "Request a review",
  description:
    "Asks people to review and approve a page. Simple: `reviewers` (ids from people.list), who must all approve. Multi-step: `steps`, in order, each with chosen `reviewers` or a `role` (in organizations: \"admins\", \"manager\" for your manager, or a custom role id with the Approve power) and `mode` all or any. Optional `dueDays` (reviewers are reminded when it's late, then `escalateTo` or the admins are told) .",
  input: z.object({ pageId: id, reviewers: z.array(z.string().max(256)).max(MAX_REVIEWERS).optional(), steps: z.array(stepInput).max(6).optional(), message: z.string().max(1000).optional(), dueDays: z.number().int().min(1).max(90).optional(), escalateTo: z.array(z.string().max(256)).max(5).optional() }),
  async run(ctx, { pageId, reviewers = [], steps: rawSteps, message = "", dueDays, escalateTo = [] }) {
    const page = await requirePage(ctx, pageId);
    const who = me(ctx);
    const steps: ApprovalStep[] = (rawSteps?.length ? rawSteps : [{ reviewers }]).map((st, i) => ({ name: st.name?.trim() || `Step ${i + 1}`, reviewers: st.reviewers ?? [], role: st.role ?? null, mode: st.mode ?? "all" }));
    const list = await stageReviewers(ctx, steps[0], who.id);
    if (!list.length) throw new MaxError("VALIDATION", steps[0].role ? "Nobody has that role yet (other than you)." : "Pick at least one reviewer other than yourself.");
    for (const st of steps.slice(1)) if (!st.role && !(await reviewersFor(ctx, st.reviewers, who.id)).length) throw new MaxError("VALIDATION", `${st.name}: pick at least one reviewer other than yourself.`);
    const escalation = await reviewersFor(ctx, escalateTo, who.id);
    const row = { ownerId: ctx.ownerId, pageId, kind: "review" as const, requestedBy: who.id, requestedByName: who.name, reviewers: list, message: message.trim(), status: "pending" as const, decisions: [], proposal: null, baseRevision: null, createdAt: ctx.now, updatedAt: ctx.now, steps, step: 0, dueAt: dueDays ? ctx.now + dueDays * 86_400_000 : null, escalateTo: escalation, remindedAt: null, escalatedAt: null };
    const approvalId = await ctx.db.insert("approvals", row);
    await notify(ctx.db, list, { kind: "approval", ownerId: ctx.ownerId, pageId, actor: who, title: `${who.name ?? "Someone"} asked you to review “${page.title || "Untitled"}”${steps.length > 1 ? ` (${steps[0].name})` : ""}`, body: message || null }, ctx.now);
    return { approval: { _id: approvalId, ...row } };
  },
});

export const approvalsReassign = defineOp({
  name: "approvals.reassign",
  kind: "mutation",
  title: "Hand a review to someone else",
  description: "Replaces a reviewer on the current step with someone else: the reviewer themself (delegating), the person who asked, or an admin. The new reviewer is notified.",
  input: z.object({ id, from: z.string().max(256), to: z.string().max(256) }),
  async run(ctx, { id: approvalId, from, to }) {
    const a = await requireApproval(ctx, approvalId);
    const who = me(ctx);
    if (a.status !== "pending") throw new MaxError("CONFLICT", "That review is already closed.");
    const admin = !!ctx.org && (ctx.org.role === "owner" || ctx.org.role === "admin");
    if (who.id !== from && who.id !== a.requestedBy && !admin) throw new MaxError("FORBIDDEN", "Only the reviewer, the person who asked, or an admin can hand it over.");
    if (!a.reviewers.includes(from)) throw new MaxError("VALIDATION", "They aren't reviewing this step.");
    const [next] = await reviewersFor(ctx, [to], a.requestedBy);
    if (!next || a.reviewers.includes(next)) throw new MaxError("VALIDATION", "Pick someone else in this workspace (not the person who asked).");
    const reviewers = a.reviewers.map((r) => (r === from ? next : r));
    await ctx.db.patch("approvals", a._id, { reviewers, updatedAt: ctx.now });
    const page = await ctx.db.get("pages", a.pageId);
    await notify(ctx.db, [next], { kind: "approval", ownerId: ctx.ownerId, pageId: a.pageId, actor: who, title: `${who.name ?? "Someone"} asked you to review “${page?.title || "Untitled"}”`, body: a.message || null }, ctx.now);
    return { reviewers };
  },
});

export const approvalsSuggest = defineOp({
  name: "approvals.suggest",
  kind: "mutation",
  title: "Suggest edits",
  description: "Proposes new content for a page (blocks, made from the page's current blocks) for review instead of changing it directly. Reviewers can accept it (it becomes the page's content, in version history) or decline.",
  input: z.object({ pageId: id, blocks: z.array(z.record(z.string(), z.unknown())).max(20_000), baseRevision: z.number().int().min(0), reviewers: z.array(z.string().max(256)).max(MAX_REVIEWERS).optional(), message: z.string().max(1000).optional() }),
  async run(ctx, { pageId, blocks, baseRevision, reviewers = [], message = "" }) {
    const page = await requirePage(ctx, pageId);
    const who = me(ctx);
    const proposal = JSON.stringify(normalizeBlocks(blocks));
    if (proposal.length > 900_000) throw new MaxError("LIMIT", "That suggestion is too large.");
    let list = await reviewersFor(ctx, reviewers, who.id);
    // Nobody picked: whoever last edited the page, else its creator, reviews it.
    if (!list.length) list = [page.updatedBy, page.createdBy].filter((x): x is string => !!x && x !== who.id).slice(0, 1);
    const row = { ownerId: ctx.ownerId, pageId, kind: "suggestion" as const, requestedBy: who.id, requestedByName: who.name, reviewers: list, message: message.trim(), status: "pending" as const, decisions: [], proposal, baseRevision, createdAt: ctx.now, updatedAt: ctx.now };
    const approvalId = await ctx.db.insert("approvals", row);
    await notify(ctx.db, list, { kind: "approval", ownerId: ctx.ownerId, pageId, actor: who, title: `${who.name ?? "Someone"} suggested edits to “${page.title || "Untitled"}”`, body: message || null }, ctx.now);
    return { approval: { _id: approvalId, ...row, proposal: undefined } };
  },
});

export const approvalsDecide = defineOp({
  name: "approvals.decide",
  kind: "mutation",
  title: "Approve or request changes",
  description: "A reviewer approves, or requests changes with a note. A review is approved once every reviewer approves. Accepting a suggested edit writes its content to the page. The requester can cancel with decision: cancelled.",
  input: z.object({ id, decision: z.enum(["approved", "changes_requested", "cancelled"]), note: z.string().max(1000).optional(), force: z.boolean().optional().describe("Accept a suggestion even though the page changed since it was made.") }),
  async run(ctx, { id: approvalId, decision, note = "", force }) {
    const a = await requireApproval(ctx, approvalId);
    const who = me(ctx);
    if (a.status !== "pending") throw new MaxError("CONFLICT", "That review is already closed.");
    if (decision === "cancelled") {
      if (a.requestedBy !== who.id) throw new MaxError("FORBIDDEN", "Only the person who asked can cancel it.");
    } else {
      if (!a.reviewers.includes(who.id)) throw new MaxError("FORBIDDEN", "Only the chosen reviewers can decide.");
      if (a.requestedBy === who.id) throw new MaxError("FORBIDDEN", "You can't approve your own request.");
    }
    const decisions = [...a.decisions, { by: who.id, byName: who.name, decision, note: note.trim(), at: ctx.now }];
    // Approvals count toward the current step only (decisions since it started).
    const stepStart = a.stepStartedAt ?? 0;
    const approvedBy = new Set(decisions.filter((d) => d.decision === "approved" && d.at >= stepStart).map((d) => d.by));
    const mode = a.steps?.[a.step ?? 0]?.mode ?? "all";
    const stepDone = decision === "approved" && (mode === "any" ? a.reviewers.some((r) => approvedBy.has(r)) : a.reviewers.every((r) => approvedBy.has(r)));
    const nextStep = stepDone && a.kind === "review" && a.steps && (a.step ?? 0) + 1 < a.steps.length ? (a.step ?? 0) + 1 : null;
    let status: ApprovalRow["status"] =
      decision === "cancelled" ? "cancelled" : decision === "changes_requested" ? "changes_requested" : a.kind === "suggestion" || stepDone ? "approved" : "pending";
    if (nextStep !== null) {
      // On to the next stage: its reviewers are worked out now (roles may have changed).
      status = "pending";
      const reviewers = await stageReviewers(ctx, a.steps![nextStep], a.requestedBy);
      if (!reviewers.length) throw new MaxError("CONFLICT", `Nobody can review “${a.steps![nextStep].name}” right now. Ask an admin to assign the role.`);
      await ctx.db.patch("approvals", a._id, { decisions, status, step: nextStep, stepStartedAt: ctx.now + 1, reviewers, remindedAt: null, updatedAt: ctx.now });
      const page = await ctx.db.get("pages", a.pageId);
      await notify(ctx.db, reviewers, { kind: "approval", ownerId: ctx.ownerId, pageId: a.pageId, actor: who, title: `Your review: “${page?.title || "Untitled"}” (${a.steps![nextStep].name})`, body: a.message || null }, ctx.now);
      await notify(ctx.db, [a.requestedBy], { kind: "approval", ownerId: ctx.ownerId, pageId: a.pageId, actor: who, title: `“${page?.title || "Untitled"}” passed ${a.steps![a.step ?? 0].name}`, body: null }, ctx.now);
      return { status, step: nextStep };
    }
    if (a.kind === "suggestion" && status === "approved") {
      const doc = (await ctx.db.list("documents", ctx.ownerId, { field: "pageId", value: a.pageId }))[0];
      if (!force && (doc?.revision ?? 0) !== a.baseRevision) throw new MaxError("CONFLICT", "The page changed since this suggestion was made. Compare again, then accept anyway if it still fits.", { currentRevision: doc?.revision ?? 0 });
      await writeContent(ctx, a.pageId, parseContent(a.proposal ?? "[]") as never);
    }
    await ctx.db.patch("approvals", a._id, { decisions, status, updatedAt: ctx.now });
    const page = await ctx.db.get("pages", a.pageId);
    if (decision !== "cancelled") {
      const what = status === "approved" ? (a.kind === "suggestion" ? "accepted your suggested edits to" : "approved") : decision === "approved" ? "approved (others still reviewing)" : "requested changes on";
      await notify(ctx.db, [a.requestedBy], { kind: "approval", ownerId: ctx.ownerId, pageId: a.pageId, actor: who, title: `${who.name ?? "Someone"} ${what} “${page?.title || "Untitled"}”`, body: note || null }, ctx.now);
    }
    return { status };
  },
});

/**
 * Late reviews: once past due, reviewers are reminded; two days later the escalation list (or the
 * organization's admins) is told. Called by the hourly sweep. Each happens once per review.
 */
export async function approvalSweep(db: import("../db").Db, now: number) {
  let sent = 0;
  // Reviews involve other people, so they live in organizations.
  for (const ns of (await db.listAll("orgs", 2000)).map((o) => o.ownerId)) {
    for (const a of await db.list("approvals", ns)) {
      if (a.status !== "pending" || !a.dueAt || a.dueAt > now) continue;
      const page = await db.get("pages", a.pageId);
      const title = page?.title || "Untitled";
      if (!a.remindedAt) {
        sent += await notify(db, a.reviewers, { kind: "approval", ownerId: ns, pageId: a.pageId, actor: null, title: `Review overdue: “${title}”`, body: "It was due for a decision. Approve, request changes, or hand it to someone else.", key: `late:${a._id}` }, now);
        await db.patch("approvals", a._id, { remindedAt: now });
      } else if (!a.escalatedAt && now - a.dueAt > 2 * 86_400_000) {
        const to = a.escalateTo?.length ? a.escalateTo : (await db.list("orgMembers", ns)).filter((m) => m.status === "active" && (m.role === "owner" || m.role === "admin")).map((m) => m.accountId);
        sent += await notify(db, to, { kind: "approval", ownerId: ns, pageId: a.pageId, actor: null, title: `Escalated: “${title}” is waiting for a review`, body: `${a.requestedByName ?? "Someone"} asked for it; it's more than two days late. You can hand it to someone else.`, key: `escalated:${a._id}` }, now);
        await db.patch("approvals", a._id, { escalatedAt: now });
      }
    }
  }
  return sent;
}
