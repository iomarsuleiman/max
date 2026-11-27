import { z } from "zod";
import { MaxError } from "./errors";
import type { Db, Storage } from "./db";
import { FORM_LIMITS, acceptingState, answersSchema, otherSchema, validateAnswers, type FormQuestion } from "./forms";
import type { FormRow, PageRow } from "./types";
import { accountOf } from "./workspaces";
import { projectResponse } from "./ops/forms";
import type { OpContext } from "./ops/define";

/**
 * The respondent side of forms: no workspace access at all. The link token is the only key, it
 * resolves to the latest published version (never the draft), and everything a respondent sends
 * is validated against that version before one authoritative response and one database row exist.
 */

export interface Respondent {
  id: string;
  name: string;
}

const NOT_AVAILABLE = () => new MaxError("NOT_FOUND", "This form doesn't exist, or its link was changed.");
const TOKEN = /^[A-Za-z0-9]{16,64}$/;

async function resolve(db: Db, token: string, writing = false): Promise<{ form: FormRow; page: PageRow }> {
  if (!TOKEN.test(token)) throw NOT_AVAILABLE();
  const form = (await db.findBy("forms", "publicToken", token))[0];
  if (!form || form.publicToken !== token || !form.publishedVersionId) throw NOT_AVAILABLE();
  const page = await db.get("pages", form.pageId);
  if (!page || page.ownerId !== form.ownerId || !page.form || page.archivedAt || page.isTemplate) throw NOT_AVAILABLE();
  // A banned workspace's forms are gone for everyone.
  const moderation = (await db.list("moderation", accountOf(form.ownerId)))[0];
  if (moderation?.status === "banned") throw NOT_AVAILABLE();
  // A suspended workspace is read-only, so its forms can't take new responses.
  if (writing && moderation) throw new MaxError("FORBIDDEN", "This form isn't accepting responses right now.");
  return { form, page };
}

/** What a respondent needs: no column mappings, ids of the workspace, or other responses. */
function publicQuestions(questions: FormQuestion[]) {
  return questions.map(({ propertyId: _p, ...q }) => q);
}

export async function loadPublicForm(db: Db, token: string, respondent: Respondent | null, now: number) {
  const { form, page } = await resolve(db, token);
  const version = await db.get("formVersions", form.publishedVersionId!);
  if (!version || version.ownerId !== form.ownerId) throw NOT_AVAILABLE();
  const state = acceptingState(form, now);
  const s = version.settings;
  const needsSignIn = s.access === "signed_in" && !respondent;
  const alreadyResponded = !!respondent && s.onePerPerson && (await db.list("formResponses", form.ownerId, { field: "respondentKey", value: `${form.pageId}:${respondent.id}` })).length > 0;
  return {
    form: {
      title: version.title,
      icon: page.icon && !/^(max-asset:)/.test(page.icon) ? page.icon : null,
      description: version.description,
      version: version.version,
      questions: publicQuestions(version.questions),
      settings: { mode: s.mode, access: s.access, onePerPerson: s.onePerPerson, confirmation: s.confirmation, submitLabel: s.submitLabel, showProgress: s.showProgress, allowAnother: s.allowAnother },
    },
    accepting: state.open,
    reason: state.reason,
    needsSignIn,
    alreadyResponded,
  };
}

export const submissionInput = z.object({
  token: z.string().max(64),
  /** The version the respondent saw; a newer one means they must reload. */
  version: z.number().int().min(1),
  submissionKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  answers: answersSchema,
  other: otherSchema.optional(),
  startedAt: z.number().int().nullable().optional(),
  /** A field real people never see; anything in it marks a bot. */
  website: z.string().max(200).optional(),
});
export type SubmissionInput = z.infer<typeof submissionInput>;

export async function submitPublicForm(db: Db, storage: Storage | null, raw: unknown, respondent: Respondent | null, now: number) {
  const parsed = submissionInput.safeParse(raw);
  if (!parsed.success) throw new MaxError("VALIDATION", "That response couldn't be read. Reload the form and try again.");
  const input = parsed.data;
  const { form } = await resolve(db, input.token, true);
  // A retry of a response that already went through returns its first receipt.
  const previous = (await db.list("formResponses", form.ownerId, { field: "submissionKey", value: input.submissionKey })).find((r) => r.pageId === form.pageId);
  if (previous) return { receipt: previous._id, duplicate: true };
  if (input.website) throw new MaxError("VALIDATION", "That response couldn't be sent.");
  const version = await db.get("formVersions", form.publishedVersionId!);
  if (!version || version.ownerId !== form.ownerId) throw NOT_AVAILABLE();
  if (input.version !== version.version) throw new MaxError("CONFLICT", "This form changed while you were answering. Your answers are kept: reload to see the latest questions.", { version: version.version });
  const state = acceptingState(form, now);
  if (!state.open) throw new MaxError("FORBIDDEN", state.reason ?? "This form isn't accepting responses.");
  const s = version.settings;
  if (s.access === "signed_in" && !respondent) throw new MaxError("UNAUTHENTICATED", "Sign in to Max to answer this form.");
  const respondentKey = respondent && s.access === "signed_in" ? `${form.pageId}:${respondent.id}` : null;
  if (respondentKey && s.onePerPerson && (await db.list("formResponses", form.ownerId, { field: "respondentKey", value: respondentKey })).length) {
    throw new MaxError("CONFLICT", "You've already responded to this form.");
  }
  await rateLimit(db, form, now);
  const clean = validateAnswers(version.questions, input.answers, input.other ?? {});
  if (!Object.keys(clean.answers).length) {
    throw new MaxError("VALIDATION", "Answer at least one question before submitting.");
  }
  const startedAt = typeof input.startedAt === "number" && input.startedAt <= now && input.startedAt > now - 7 * 86_400_000 ? input.startedAt : null;
  const named = respondent && s.access === "signed_in" ? respondent : null;
  const responseId = await db.insert("formResponses", {
    ownerId: form.ownerId,
    pageId: form.pageId,
    versionId: version._id,
    version: version.version,
    answers: clean.answers,
    other: clean.other,
    path: clean.path,
    respondentId: named?.id ?? null,
    respondentName: named?.name.slice(0, 120) ?? null,
    respondentKey,
    submissionKey: input.submissionKey,
    startedAt,
    submittedAt: now,
    durationMs: startedAt ? now - startedAt : null,
    recordId: null,
    projectionError: null,
  });
  const count = form.responseCount + 1;
  await db.patch("forms", form._id, { responseCount: count });
  // The row is written as the form's workspace, attributed to the respondent when signed in.
  const ctx: OpContext = { db, storage, ownerId: form.ownerId, now, source: "ui", actor: named ? { id: named.id, name: named.name, image: null } : { id: "anon", name: "Respondent", image: null } };
  const response = (await db.get("formResponses", responseId))!;
  const result = await projectResponse(ctx, form, version, response, named?.name ? `Response from ${named.name}` : `Response ${count}`);
  await db.patch("formResponses", responseId, { recordId: result.recordId, projectionError: result.error });
  // Auto-close at the limit so the link says so right away.
  if (s.responseLimit && count >= s.responseLimit) await db.patch("forms", form._id, { status: "closed", updatedAt: now });
  return { receipt: responseId, duplicate: false };
}

/** At most FORM_LIMITS.submissionsPerMinute responses per form per minute. */
async function rateLimit(db: Db, form: FormRow, now: number) {
  const minute = Math.floor(now / 60_000);
  const rows = await db.list("formRate", form.ownerId, { field: "pageId", value: form.pageId });
  let current = null as (typeof rows)[number] | null;
  for (const r of rows) {
    if (r.minute === minute) current = r;
    else if (r.minute < minute - 1) await db.delete("formRate", r._id);
  }
  if (current && current.count >= FORM_LIMITS.submissionsPerMinute) throw new MaxError("LIMIT", "This form is getting a lot of responses right now. Wait a minute and submit again; your answers are kept.");
  if (current) await db.patch("formRate", current._id, { count: current.count + 1 });
  else await db.insert("formRate", { ownerId: form.ownerId, pageId: form.pageId, minute, count: 1 });
}
