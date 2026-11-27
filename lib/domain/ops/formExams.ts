import { z } from "zod";
import { MaxError } from "../errors";
import { deadlineOf, expireIfDue, finalizeAttempt } from "../formRespond";
import { LAYOUT_TYPES } from "../forms";
import type { FormAttemptRow } from "../types";
import { confirm, defineOp, id, type OpContext } from "./define";
import { assertWritable, requirePage } from "./helpers";
import { requireFormRow } from "./formStore";

/*
 * Organizer controls for exams: watch attempts live, give extra time, end or void an attempt.
 * Every action is written to the attempt's log with who did it.
 */

async function requireExam(ctx: OpContext, pageId: string) {
  const page = await requirePage(ctx, pageId, { allowArchived: true });
  const form = await requireFormRow(ctx, page);
  return { page, form };
}

async function requireAttempt(ctx: OpContext, pageId: string, attemptId: string): Promise<FormAttemptRow> {
  const a = await ctx.db.get("formAttempts", attemptId);
  if (!a || a.ownerId !== ctx.ownerId || a.pageId !== pageId) throw new MaxError("NOT_FOUND", "That attempt doesn't exist.");
  return a;
}

const actorName = (ctx: OpContext) => ctx.actor?.name ?? ctx.actor?.id ?? "Owner";

export const formsAttempts = defineOp({
  name: "forms.attempts",
  kind: "query",
  title: "Monitor exam attempts",
  description:
    "Live exam monitor: each attempt's participant, status, progress (answered of assigned), start, deadline, time left, browser signals (leaving the tab or full screen: informational only, never proof of anything) and the organizer's actions.",
  input: z.object({ pageId: id }),
  async run(ctx, { pageId }) {
    const { form } = await requireExam(ctx, pageId);
    const version = form.publishedVersionId ? await ctx.db.get("formVersions", form.publishedVersionId) : null;
    const grace = (version?.settings.exam?.graceSeconds ?? 0) * 1000;
    const attempts = (await ctx.db.list("formAttempts", ctx.ownerId, { field: "pageId", value: pageId })).sort((a, b) => b.startedAt - a.startedAt);
    return {
      now: ctx.now,
      attempts: attempts.slice(0, 1000).map((a) => {
        const deadline = deadlineOf(a);
        const counted = a.assigned.length;
        const answered = Object.keys(a.answers).filter((k) => a.assigned.includes(k)).length;
        return {
          id: a._id,
          participant: a.participantName,
          email: a.participantEmail,
          status: a.status === "active" && deadline !== null && ctx.now > deadline + grace ? ("overdue" as const) : a.status,
          startedAt: a.startedAt,
          deadline,
          extendedMinutes: Math.round(a.extendedMs / 60_000),
          answered,
          total: counted,
          savedAt: a.savedAt,
          finishedAt: a.finishedAt,
          autoSubmitted: a.autoSubmitted,
          responseId: a.responseId,
          signals: { leftTab: a.events.filter((e) => e.kind === "hidden" || e.kind === "blur").length, leftFullscreen: a.events.filter((e) => e.kind === "fullscreen_exit").length, offline: a.events.filter((e) => e.kind === "offline").length },
          events: a.events.slice(-20),
          log: a.log,
        };
      }),
      questions: version ? version.questions.filter((q) => !LAYOUT_TYPES.has(q.type)).length : 0,
    };
  },
});

export const formsExtendAttempt = defineOp({
  name: "forms.extendAttempt",
  kind: "mutation",
  title: "Give extra time",
  description: "Adds minutes to an active exam attempt's deadline (an accommodation or a technical problem). Recorded in the attempt's log.",
  input: z.object({ pageId: id, attemptId: id, minutes: z.number().int().min(1).max(24 * 60), reason: z.string().max(300).optional() }),
  async run(ctx, { pageId, attemptId, minutes, reason }) {
    const { page } = await requireExam(ctx, pageId);
    assertWritable(page);
    const a = await requireAttempt(ctx, pageId, attemptId);
    if (a.status !== "active") throw new MaxError("VALIDATION", "Only an attempt that's still running can get more time.");
    if (deadlineOf(a) === null) throw new MaxError("VALIDATION", "This attempt has no time limit.");
    // Time can't be added to an attempt that already ran out: it's submitted first.
    if (await expireIfDue(ctx.db, ctx.storage, a, ctx.now)) throw new MaxError("CONFLICT", "That attempt's time had already run out, so it was submitted.");
    const extendedMs = a.extendedMs + minutes * 60_000;
    await ctx.db.patch("formAttempts", a._id, { extendedMs, log: [...a.log, { at: ctx.now, by: actorName(ctx), action: "extended", detail: `${minutes} min${reason ? ` · ${reason}` : ""}` }] });
    return { deadline: deadlineOf({ deadline: a.deadline, extendedMs }) };
  },
});

export const formsEndAttempt = defineOp({
  name: "forms.endAttempt",
  kind: "mutation",
  title: "End an exam attempt",
  destructive: true,
  description:
    "Ends an active exam attempt now. `submit` records its saved answers as the response (they're graded as usual); `void` discards it without a response, and it still counts as an attempt. Recorded in the attempt's log.",
  input: z.object({ pageId: id, attemptId: id, mode: z.enum(["submit", "void"]), reason: z.string().max(300).optional(), confirm }),
  async run(ctx, { pageId, attemptId, mode, reason }) {
    const { page } = await requireExam(ctx, pageId);
    assertWritable(page);
    const a = await requireAttempt(ctx, pageId, attemptId);
    if (a.status !== "active") throw new MaxError("VALIDATION", "That attempt has already ended.");
    const log = [...a.log, { at: ctx.now, by: actorName(ctx), action: mode === "submit" ? "ended" : "voided", detail: reason ?? null }];
    await ctx.db.patch("formAttempts", a._id, { log });
    if (mode === "submit") await finalizeAttempt(ctx.db, ctx.storage, { ...a, log }, ctx.now, { auto: true, status: "terminated" });
    else await ctx.db.patch("formAttempts", a._id, { status: "terminated", finishedAt: ctx.now });
    const after = (await ctx.db.get("formAttempts", a._id))!;
    return { status: after.status, responseId: after.responseId };
  },
});
