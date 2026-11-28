import type { Db } from "./db";
import { notify } from "./notifications";
import { released } from "./grading";
import { isOrgNamespace } from "./organizations";
import type { FormResponseRow, FormRow, PageRow } from "./types";
import { accountOf } from "./workspaces";

/**
 * Inbox notices for forms, quizzes and exams. They go to the Max inbox only (the "assessments"
 * kind is never emailed) and are written in the same transaction as what caused them.
 *
 * Respondent notices carry no workspace scope (respondents usually aren't members of the form's
 * organization) and open the form's own link, never the workspace page.
 */

const resultHref = (form: FormRow) => (form.publicToken ? `/f/${form.publicToken}` : null);

/** Who looks after a form: the person who made the page, or the workspace's account. */
function organizers(form: FormRow, page: PageRow | null): string[] {
  if (page?.createdBy) return [page.createdBy];
  return isOrgNamespace(form.ownerId) ? [] : [accountOf(form.ownerId)];
}

/** Tell signed-in respondents their results are visible now (once per response). */
export async function noticeResults(db: Db, form: FormRow, page: PageRow | null, responses: FormResponseRow[], now: number) {
  let sent = 0;
  for (const r of responses) {
    if (!r.respondentId || !r.score) continue;
    sent += await notify(db, [r.respondentId], {
      kind: "assessments",
      ownerId: null,
      pageId: null,
      actor: null,
      title: `Your results for “${page?.title || "a quiz"}” are ready`,
      body: r.score.points !== undefined ? `You scored ${r.score.points} of ${r.score.max}${r.score.passed === null ? "" : r.score.passed ? ", a pass" : ""}.` : null,
      key: `form-result:${r._id}`,
      href: resultHref(form),
    }, now);
  }
  return sent;
}

/** "Answers wait for your review" for the form's organizers: one inbox item while it's unread. */
export async function noticeReviewNeeded(db: Db, form: FormRow, page: PageRow | null, now: number) {
  return notify(db, organizers(form, page), {
    kind: "assessments",
    ownerId: form.ownerId,
    pageId: form.pageId,
    actor: null,
    title: "New answers wait for your review",
    body: `In “${page?.title || "Untitled form"}”. Open Responses → Needs review.`,
    key: `form-review:${form.pageId}`,
  }, now);
}

/** An exam attempt ended without the participant pressing submit. */
export async function noticeExamEnded(db: Db, form: FormRow, page: PageRow | null, participantId: string, how: "time" | "organizer", now: number) {
  return notify(db, [participantId], {
    kind: "assessments",
    ownerId: null,
    pageId: null,
    actor: null,
    title: how === "time" ? `Time's up on “${page?.title || "your exam"}”` : `Your attempt on “${page?.title || "the exam"}” was ended by the organizer`,
    body: "Your last saved answers were submitted.",
    key: `exam-ended:${form.pageId}:${participantId}`,
    href: resultHref(form),
  }, now);
}

/** Account ids among an exam's approved participants (ids directly, emails through the organization's directory). */
async function participantAccounts(db: Db, form: FormRow): Promise<string[]> {
  // Members-only exams: every active member (guests excluded).
  if (form.settings.exam?.participants === "members" && isOrgNamespace(form.ownerId)) {
    return (await db.list("orgMembers", form.ownerId)).filter((m) => m.status === "active" && m.role !== "guest").map((m) => m.accountId);
  }
  if (form.settings.exam?.participants !== "approved") return [];
  const approved = form.settings.exam?.approved ?? [];
  const ids = approved.filter((a) => !a.includes("@"));
  const emails = new Set(approved.filter((a) => a.includes("@")));
  if (emails.size && isOrgNamespace(form.ownerId)) {
    for (const m of await db.list("orgMembers", form.ownerId)) if (m.status === "active" && m.email && emails.has(m.email.toLowerCase())) ids.push(m.accountId);
  }
  return [...new Set(ids)];
}

export const STARTING_SOON_MS = 15 * 60_000;

/**
 * Time-based notices, run by the minute sweep: "starting soon" for approved exam participants and
 * "results ready" when a scheduled release time passes. Each is sent once per scheduled time.
 */
export async function runScheduledNotices(db: Db, now: number) {
  let sent = 0;
  for (const form of await db.findBy("forms", "noticeState", "pending")) {
    const page = await db.get("pages", form.pageId);
    if (!page || page.archivedAt || form.status !== "published") {
      await db.patch("forms", form._id, { noticeState: null });
      continue;
    }
    const s = form.settings;
    const sentFor = { ...(form.noticesSent ?? {}) };
    let waiting = false;
    const opensAt = s.exam?.enabled ? s.opensAt : null;
    if (opensAt && sentFor.startingSoon !== opensAt) {
      if (now >= opensAt - STARTING_SOON_MS && now < opensAt) {
        sent += await notify(db, await participantAccounts(db, form), {
          kind: "assessments",
          ownerId: null,
          pageId: null,
          actor: null,
          title: `“${page.title || "An exam"}” starts soon`,
          body: `It opens at ${new Date(opensAt).toUTCString()}.`,
          key: `exam-soon:${form.pageId}`,
          href: resultHref(form),
        }, now);
        sentFor.startingSoon = opensAt;
      } else if (now < opensAt) waiting = true;
    }
    const releaseAt = s.quiz?.enabled && s.quiz.release === "scheduled" ? s.quiz.releaseAt : null;
    if (releaseAt && sentFor.release !== releaseAt) {
      if (now >= releaseAt) {
        const responses = (await db.list("formResponses", form.ownerId, { field: "pageId", value: form.pageId })).filter((r) => r.score && released(s.quiz!, { releasedAt: r.releasedAt ?? null, score: r.score }, now) && !r.releasedAt);
        sent += await noticeResults(db, form, page, responses, now);
        sentFor.release = releaseAt;
      } else waiting = true;
    }
    await db.patch("forms", form._id, { noticesSent: sentFor, noticeState: waiting ? "pending" : null });
  }
  return { sent };
}

/** Whether a form has time-based notices still to send (set on publish and settings changes). */
export function needsScheduledNotices(form: Pick<FormRow, "settings" | "noticesSent">, now: number): boolean {
  const s = form.settings;
  const opensAt = s.exam?.enabled ? s.opensAt : null;
  const releaseAt = s.quiz?.enabled && s.quiz.release === "scheduled" ? s.quiz.releaseAt : null;
  return (!!opensAt && opensAt > now && form.noticesSent?.startingSoon !== opensAt) || (!!releaseAt && form.noticesSent?.release !== releaseAt);
}
