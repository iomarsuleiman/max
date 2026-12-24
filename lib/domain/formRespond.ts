import { z } from "zod";
import { MaxError } from "./errors";
import type { Db, Storage } from "./db";
import { FORM_LIMITS, acceptingState, validateAnswers, type FormAnswers, type FormQuestion } from "./forms";
import { answersSchema, otherSchema } from "./formSchemas";
import { assignQuestions, publicQuestion, resultFor } from "./grading";
import type { FormAttemptRow, FormRow, FormVersionRow, PageRow } from "./types";
import { accountOf } from "./workspaces";
import { isOrgNamespace, memberOf } from "./organizations";
import { applyScore, projectResponse, type PageBudget } from "./ops/forms";
import { noticeExamEnded, noticeReviewNeeded, runScheduledNotices } from "./formNotices";
import { attachUploads, finishUpload, startUpload, sweepUploads, uploadFinishInput, uploadStartInput } from "./formUploads";
import type { OpContext } from "./ops/define";
import { randomToken } from "./ops/helpers";

/**
 * The respondent side of forms, quizzes and exams: no workspace access at all. The link token is
 * the only key; it resolves to the latest published version (never the draft). Everything a
 * respondent sends is validated against that version before one authoritative response and one
 * database row exist. Answer keys, explanations and unreleased scores never leave this module.
 */

export interface Respondent {
  id: string;
  name: string;
  email?: string | null;
}

const NOT_AVAILABLE = () => new MaxError("NOT_FOUND", "This form doesn't exist, or its link was changed.");
const TOKEN = /^[A-Za-z0-9]{16,64}$/;

async function resolve(db: Db, token: string, writing = false): Promise<{ form: FormRow; page: PageRow; version: FormVersionRow }> {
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
  const version = await db.get("formVersions", form.publishedVersionId);
  if (!version || version.ownerId !== form.ownerId) throw NOT_AVAILABLE();
  return { form, page, version };
}

const participantKey = (form: FormRow, who: Respondent) => `${form.pageId}:${who.id}`;

/** Exams limited to an approved list (email, case-insensitive, or account id) or to the organization's active members. */
async function eligible(db: Db, form: FormRow, version: FormVersionRow, who: Respondent | null): Promise<boolean> {
  const exam = version.settings.exam;
  if (!exam?.enabled || exam.participants === "signed_in") return true;
  if (!who) return false;
  if (exam.participants === "members") {
    if (!isOrgNamespace(form.ownerId)) return false;
    const m = await memberOf(db, form.ownerId, who.id);
    return !!m && m.status === "active" && m.role !== "guest";
  }
  const ids = new Set([who.id.toLowerCase(), ...(who.email ? [who.email.toLowerCase()] : [])]);
  return exam.approved.some((a) => ids.has(a));
}

/** The deadline an attempt runs to, with extensions (null: none). */
export function deadlineOf(a: Pick<FormAttemptRow, "deadline" | "extendedMs">): number | null {
  return a.deadline === null ? null : a.deadline + a.extendedMs;
}

function publicAttempt(a: FormAttemptRow, now: number) {
  return { id: a._id, status: a.status, startedAt: a.startedAt, deadline: deadlineOf(a), now, answers: a.answers, other: a.other, revision: a.revision, seed: a.seed, assigned: a.assigned, responseId: a.responseId };
}

export async function loadPublicForm(db: Db, token: string, respondent: Respondent | null, now: number) {
  const { form, page, version } = await resolve(db, token);
  const state = acceptingState(form, now);
  const s = version.settings;
  const quiz = s.quiz?.enabled ? s.quiz : null;
  const exam = s.exam?.enabled ? s.exam : null;
  const needsSignIn = s.access === "signed_in" && !respondent;
  const mine = respondent && s.access === "signed_in" ? await db.list("formResponses", form.ownerId, { field: "respondentKey", value: participantKey(form, respondent) }) : [];
  const limit = exam ? (quiz?.maxAttempts ?? 1) : (quiz?.maxAttempts ?? (s.onePerPerson ? 1 : null));
  let attempt: ReturnType<typeof publicAttempt> | null = null;
  let attemptsUsed = mine.length;
  if (exam && respondent) {
    const attempts = await db.list("formAttempts", form.ownerId, { field: "participantKey", value: participantKey(form, respondent) });
    attemptsUsed = attempts.filter((a) => a.status !== "active").length;
    const active = attempts.find((a) => a.status === "active");
    if (active) attempt = publicAttempt(active, now);
  }
  const isEligible = await eligible(db, form, version, respondent);
  return {
    form: {
      title: version.title,
      icon: page.icon && !/^(max-asset:)/.test(page.icon) ? page.icon : null,
      description: version.description,
      version: version.version,
      questions: version.questions.map(publicQuestion),
      settings: { mode: s.mode, access: s.access, onePerPerson: s.onePerPerson, confirmation: s.confirmation, submitLabel: s.submitLabel, showProgress: s.showProgress, allowAnother: s.allowAnother },
      quiz: quiz ? { showScore: quiz.showScore, release: quiz.release, shuffleQuestions: quiz.shuffleQuestions, maxAttempts: quiz.maxAttempts } : null,
      exam: exam ? { durationMinutes: exam.durationMinutes, instructions: exam.instructions, consent: exam.consent, requestFullscreen: exam.requestFullscreen, minSubmitSeconds: exam.minSubmitSeconds } : null,
    },
    accepting: state.open,
    reason: state.reason ?? (!isEligible && respondent ? "You aren't on this exam's participant list. Ask the organizer to add you." : null),
    eligible: isEligible,
    needsSignIn,
    alreadyResponded: limit !== null && attemptsUsed >= limit && !attempt,
    attemptsUsed,
    attempt,
    now,
  };
}

/* ── Shared: one response, scored and projected once ──────────────────────── */

async function createResponse(db: Db, storage: Storage | null, form: FormRow, version: FormVersionRow, input: { answers: FormAnswers; other: Record<string, string>; path: string[]; named: Respondent | null; submissionKey: string; startedAt: number | null; attemptId?: string | null; assigned?: string[] | null; lenientUploads?: boolean; budget?: PageBudget }, now: number) {
  const respondentKey = input.named ? participantKey(form, input.named) : null;
  const resultKey = version.settings.quiz?.enabled ? await randomToken(32) : null;
  const responseId = await db.insert("formResponses", {
    ownerId: form.ownerId,
    pageId: form.pageId,
    versionId: version._id,
    version: version.version,
    answers: input.answers,
    other: input.other,
    path: input.path,
    respondentId: input.named?.id ?? null,
    respondentName: input.named?.name.slice(0, 120) ?? null,
    respondentKey,
    submissionKey: input.submissionKey,
    startedAt: input.startedAt,
    submittedAt: now,
    durationMs: input.startedAt ? now - input.startedAt : null,
    recordId: null,
    projectionError: null,
    score: null,
    manualGrades: {},
    gradeHistory: [],
    releasedAt: null,
    resultKey,
    attemptId: input.attemptId ?? null,
    assigned: input.assigned ?? null,
  });
  // Files: only uploads this attempt made for each question become part of the response.
  const { files, names } = await attachUploads(db, form, version.questions, input.answers, input.attemptId ?? input.submissionKey, responseId, input.lenientUploads);
  if (Object.keys(files).length || version.questions.some((q) => q.type === "file" && input.answers[q.id])) {
    const answers = { ...input.answers };
    for (const q of version.questions) if (q.type === "file" && answers[q.id] && !files[q.id]) delete answers[q.id];
    for (const [qid, list] of Object.entries(files)) answers[qid] = list.map((f) => f.id);
    await db.patch("formResponses", responseId, { files, answers, other: { ...input.other, ...names } });
  }
  const count = form.responseCount + 1;
  await db.patch("forms", form._id, { responseCount: count });
  // Rows are written as the form's workspace, attributed to the respondent when signed in.
  const ctx: OpContext = { db, storage, ownerId: form.ownerId, now, source: "ui", actor: input.named ? { id: input.named.id, name: input.named.name, image: null } : { id: "anon", name: "Respondent", image: null } };
  await applyScore(ctx, form, version, (await db.get("formResponses", responseId))!);
  const response = (await db.get("formResponses", responseId))!;
  const result = await projectResponse(ctx, form, version, response, input.named?.name ? `Response from ${input.named.name}` : `Response ${count}`, input.budget);
  await db.patch("formResponses", responseId, { recordId: result.recordId, projectionError: result.error });
  // Auto-close at the limit so the link says so right away.
  if (version.settings.responseLimit && count >= version.settings.responseLimit) await db.patch("forms", form._id, { status: "closed", updatedAt: now });
  const final = (await db.get("formResponses", responseId))!;
  // One collapsed inbox item while unread, without counting every response.
  if (final.score?.status === "needs_review") await noticeReviewNeeded(db, form, await db.get("pages", form.pageId), now);
  return { receipt: responseId, resultKey, result: version.settings.quiz?.enabled ? resultFor(version.questions, version.settings.quiz, { ...final, score: final.score ?? null, releasedAt: final.releasedAt ?? null }, now) : null };
}

/* ── Forms and quizzes without exam controls ──────────────────────────────── */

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
  const { form, version } = await resolve(db, input.token, true);
  // A retry of a response that already went through returns its first receipt.
  const previous = (await db.list("formResponses", form.ownerId, { field: "submissionKey", value: input.submissionKey })).find((r) => r.pageId === form.pageId);
  if (previous) return { receipt: previous._id, duplicate: true, resultKey: previous.resultKey ?? null, result: null };
  if (input.website) throw new MaxError("VALIDATION", "That response couldn't be sent.");
  if (input.version !== version.version) throw new MaxError("CONFLICT", "This form changed while you were answering. Your answers are kept: reload to see the latest questions.", { version: version.version });
  if (version.settings.exam?.enabled) throw new MaxError("VALIDATION", "Start the exam first: exams are answered in timed attempts.");
  const state = acceptingState(form, now);
  if (!state.open) throw new MaxError("FORBIDDEN", state.reason ?? "This form isn't accepting responses.");
  const s = version.settings;
  if (s.access === "signed_in" && !respondent) throw new MaxError("UNAUTHENTICATED", "Sign in to Max to answer this form.");
  const named = respondent && s.access === "signed_in" ? respondent : null;
  const limit = s.quiz?.enabled ? s.quiz.maxAttempts : s.onePerPerson ? 1 : null;
  if (named && limit !== null && (await db.list("formResponses", form.ownerId, { field: "respondentKey", value: participantKey(form, named) })).length >= limit) {
    throw new MaxError("CONFLICT", limit === 1 ? "You've already responded to this form." : `You've used all ${limit} attempts.`);
  }
  await rateLimit(db, form, now);
  const clean = validateAnswers(version.questions, input.answers, input.other ?? {});
  if (!Object.keys(clean.answers).length) throw new MaxError("VALIDATION", "Answer at least one question before submitting.");
  const startedAt = typeof input.startedAt === "number" && input.startedAt <= now && input.startedAt > now - 7 * 86_400_000 ? input.startedAt : null;
  const out = await createResponse(db, storage, form, version, { ...clean, named, submissionKey: input.submissionKey, startedAt }, now);
  return { ...out, duplicate: false };
}

/** A respondent's result, looked up with the private key they got when submitting. */
export async function loadResult(db: Db, token: string, resultKey: string, now: number) {
  const { form, version } = await resolve(db, token);
  if (!TOKEN.test(resultKey)) throw new MaxError("NOT_FOUND", "That result doesn't exist.");
  const r = (await db.list("formResponses", form.ownerId, { field: "resultKey", value: resultKey }))[0];
  if (!r || r.pageId !== form.pageId || r.resultKey !== resultKey) throw new MaxError("NOT_FOUND", "That result doesn't exist.");
  const own = (await db.get("formVersions", r.versionId)) ?? version;
  // The live version's reveal and release settings apply to every attempt.
  const quiz = version.settings.quiz ?? own.settings.quiz;
  if (!quiz?.enabled) throw new MaxError("NOT_FOUND", "That result doesn't exist.");
  return resultFor(own.questions, quiz, { ...r, score: r.score ?? null, releasedAt: r.releasedAt ?? null }, now);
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

/* ── Exams: server-run attempts ───────────────────────────────────────────── */

async function myAttempt(db: Db, form: FormRow, who: Respondent | null, attemptId: string): Promise<FormAttemptRow> {
  if (!who) throw new MaxError("UNAUTHENTICATED", "Sign in to Max to take this exam.");
  const a = await db.get("formAttempts", attemptId);
  // Someone else's attempt id gets the same answer as a missing one.
  if (!a || a.ownerId !== form.ownerId || a.pageId !== form.pageId || a.participantId !== who.id) throw new MaxError("NOT_FOUND", "That attempt doesn't exist.");
  return a;
}

export async function startAttempt(db: Db, storage: Storage | null, raw: unknown, who: Respondent | null, now: number) {
  const input = z.object({ token: z.string().max(64), version: z.number().int().min(1), consent: z.boolean().optional() }).safeParse(raw);
  if (!input.success) throw new MaxError("VALIDATION", "That request couldn't be read.");
  const { form, version } = await resolve(db, input.data.token, true);
  const exam = version.settings.exam;
  if (!exam?.enabled) throw new MaxError("VALIDATION", "This form isn't an exam.");
  if (!who) throw new MaxError("UNAUTHENTICATED", "Sign in to Max to take this exam.");
  if (input.data.version !== version.version) throw new MaxError("CONFLICT", "This exam changed. Reload to see the latest version.", { version: version.version });
  if (!(await eligible(db, form, version, who))) throw new MaxError("FORBIDDEN", "You aren't on this exam's participant list. Ask the organizer to add you.");
  const key = participantKey(form, who);
  for (const a of await db.list("formAttempts", form.ownerId, { field: "participantKey", value: key })) if (a.status === "active") await expireIfDue(db, storage, a, now);
  const attempts = await db.list("formAttempts", form.ownerId, { field: "participantKey", value: key });
  // One active attempt per person: starting again resumes it (another tab, a reload).
  const active = attempts.find((a) => a.status === "active");
  if (active) return { attempt: publicAttempt(active, now), resumed: true, expiresAt: null };
  const state = acceptingState(form, now);
  if (!state.open) throw new MaxError("FORBIDDEN", state.reason ?? "This exam isn't open.");
  const finished = attempts.filter((a) => a.status !== "active");
  const limit = version.settings.quiz?.maxAttempts ?? 1;
  if (finished.length >= limit) throw new MaxError("CONFLICT", limit === 1 ? "You've already taken this exam." : `You've used all ${limit} attempts.`);
  const last = finished.reduce((m, a) => Math.max(m, a.finishedAt ?? 0), 0);
  if (exam.cooldownMinutes && last && now < last + exam.cooldownMinutes * 60_000) {
    throw new MaxError("CONFLICT", `You can start another attempt at ${new Date(last + exam.cooldownMinutes * 60_000).toUTCString()}.`, { availableAt: last + exam.cooldownMinutes * 60_000 });
  }
  if (exam.consent && input.data.consent !== true) throw new MaxError("VALIDATION", "Accept the statement before starting.");
  // The deadline is the earliest of the time allowed and the form's closing time.
  const limits = [exam.durationMinutes ? now + exam.durationMinutes * 60_000 : null, version.settings.closesAt].filter((x): x is number => typeof x === "number");
  const seed = await randomToken(16);
  const attemptId = await db.insert("formAttempts", {
    ownerId: form.ownerId,
    pageId: form.pageId,
    versionId: version._id,
    version: version.version,
    participantId: who.id,
    participantName: who.name.slice(0, 120),
    participantEmail: who.email?.toLowerCase() ?? null,
    participantKey: key,
    status: "active",
    startedAt: now,
    deadline: limits.length ? Math.min(...limits) : null,
    extendedMs: 0,
    seed,
    assigned: assignQuestions(version.questions, seed),
    answers: {},
    other: {},
    revision: 0,
    savedAt: null,
    events: [],
    log: [],
    finishedAt: null,
    autoSubmitted: false,
    responseId: null,
  });
  const attempt = (await db.get("formAttempts", attemptId))!;
  const deadline = deadlineOf(attempt);
  return { attempt: publicAttempt(attempt, now), resumed: false, expiresAt: deadline === null ? null : deadline + exam.graceSeconds * 1000 };
}

const saveInput = z.object({ token: z.string().max(64), attemptId: z.string().max(64), revision: z.number().int().min(0), answers: answersSchema, other: otherSchema.optional() });

/** Autosave: only the latest acknowledged revision may be replaced, and only before the deadline. */
export async function saveAttempt(db: Db, storage: Storage | null, raw: unknown, who: Respondent | null, now: number) {
  const input = saveInput.safeParse(raw);
  if (!input.success) throw new MaxError("VALIDATION", "Those answers couldn't be read.");
  const { form } = await resolve(db, input.data.token, true);
  const a = await myAttempt(db, form, who, input.data.attemptId);
  if (a.status !== "active") throw new MaxError("CONFLICT", "This attempt has already ended.", { status: a.status });
  if (await expireIfDue(db, storage, a, now)) throw new MaxError("CONFLICT", "Time is up. Your last saved answers were submitted.", { status: "expired" });
  if (input.data.revision !== a.revision) throw new MaxError("CONFLICT", "These answers were changed in another tab. Showing the latest saved answers.", { revision: a.revision, answers: a.answers, other: a.other });
  const allowed = new Set(a.assigned);
  const answers = Object.fromEntries(Object.entries(input.data.answers).filter(([qid]) => allowed.has(qid)));
  await db.patch("formAttempts", a._id, { answers, other: input.data.other ?? {}, revision: a.revision + 1, savedAt: now });
  return { revision: a.revision + 1, savedAt: now, deadline: deadlineOf(a), now };
}

const EVENT_KINDS = new Set(["hidden", "visible", "blur", "focus", "fullscreen_exit", "fullscreen_enter", "offline", "online"]);

/** Browser signals for the organizer's monitor. Informational, never proof of anything. */
export async function logAttemptEvent(db: Db, _storage: Storage | null, raw: unknown, who: Respondent | null, now: number) {
  const input = z.object({ token: z.string().max(64), attemptId: z.string().max(64), kind: z.string().max(32) }).safeParse(raw);
  if (!input.success || !EVENT_KINDS.has(input.data.kind)) throw new MaxError("VALIDATION", "Unknown event.");
  const { form } = await resolve(db, input.data.token);
  const a = await myAttempt(db, form, who, input.data.attemptId);
  if (a.status !== "active" || a.events.length >= 300) return { ok: true };
  await db.patch("formAttempts", a._id, { events: [...a.events, { at: now, kind: input.data.kind }] });
  return { ok: true };
}

const submitInput = z.object({ token: z.string().max(64), attemptId: z.string().max(64), revision: z.number().int().min(0).optional(), answers: answersSchema.optional(), other: otherSchema.optional() });

export async function submitAttempt(db: Db, storage: Storage | null, raw: unknown, who: Respondent | null, now: number) {
  const input = submitInput.safeParse(raw);
  if (!input.success) throw new MaxError("VALIDATION", "Those answers couldn't be read.");
  const { form, version } = await resolve(db, input.data.token, true);
  const a = await myAttempt(db, form, who, input.data.attemptId);
  // Finishing twice returns the first result.
  if (a.status !== "active") return finishedResult(db, version, a, now);
  const exam = version.settings.exam;
  if (exam?.minSubmitSeconds && now < a.startedAt + exam.minSubmitSeconds * 1000) {
    throw new MaxError("VALIDATION", `You can submit after ${Math.ceil((a.startedAt + exam.minSubmitSeconds * 1000 - now) / 1000)} more seconds.`);
  }
  if (await expireIfDue(db, storage, a, now)) return finishedResult(db, version, (await db.get("formAttempts", a._id))!, now);
  // Answers sent with the submit replace the saved ones only if nothing newer was saved meanwhile.
  const fresh = !!input.data.answers && (input.data.revision === undefined || input.data.revision === a.revision);
  await finalizeAttempt(db, storage, a, now, { auto: false, answers: fresh ? input.data.answers : undefined, other: fresh ? input.data.other : undefined });
  return finishedResult(db, version, (await db.get("formAttempts", a._id))!, now);
}

async function finishedResult(db: Db, version: FormVersionRow, a: FormAttemptRow, now: number) {
  const response = a.responseId ? await db.get("formResponses", a.responseId) : null;
  const quiz = version.settings.quiz;
  const own = response ? await db.get("formVersions", response.versionId) : null;
  return {
    status: a.status,
    receipt: a.responseId,
    resultKey: response?.resultKey ?? null,
    autoSubmitted: a.autoSubmitted,
    result: response && quiz?.enabled ? resultFor(own?.questions ?? version.questions, quiz, { ...response, score: response.score ?? null, releasedAt: response.releasedAt ?? null }, now) : null,
  };
}

/**
 * Ends an attempt exactly once and records its response. Auto-submits (deadline, organizer)
 * keep every valid saved answer and never fail on unanswered required questions.
 */
export async function finalizeAttempt(db: Db, storage: Storage | null, a: FormAttemptRow, now: number, opts: { auto: boolean; answers?: FormAnswers; other?: Record<string, string>; status?: FormAttemptRow["status"]; budget?: PageBudget }) {
  if (a.status !== "active" || a.responseId) return;
  const form = (await db.list("forms", a.ownerId, { field: "pageId", value: a.pageId }))[0];
  const version = await db.get("formVersions", a.versionId);
  if (!form || !version) {
    await db.patch("formAttempts", a._id, { status: "terminated", finishedAt: now });
    return;
  }
  const allowed = new Set(a.assigned);
  const answers = Object.fromEntries(Object.entries(opts.answers ?? a.answers).filter(([qid]) => allowed.has(qid)));
  const other = opts.other ?? a.other;
  let clean;
  if (opts.auto) {
    const lenient: FormQuestion[] = version.questions.map((q) => ({ ...q, required: false }));
    try {
      clean = validateAnswers(lenient, answers, other, allowed);
    } catch (err) {
      const bad = new Set(((err as MaxError).details?.errors as { questionId: string }[] | undefined)?.map((e) => e.questionId) ?? []);
      clean = validateAnswers(lenient, Object.fromEntries(Object.entries(answers).filter(([qid]) => !bad.has(qid))), other, allowed);
    }
  } else clean = validateAnswers(version.questions, answers, other, allowed);
  const named = { id: a.participantId, name: a.participantName };
  const out = await createResponse(db, storage, form, version, { ...clean, named, submissionKey: `attempt_${a._id}`.slice(0, 64), startedAt: a.startedAt, attemptId: a._id, assigned: a.assigned, lenientUploads: opts.auto, budget: opts.budget }, now);
  await db.patch("formAttempts", a._id, { status: opts.status ?? (opts.auto ? "expired" : "submitted"), finishedAt: now, autoSubmitted: opts.auto, responseId: out.receipt, answers: clean.answers, other: clean.other });
  if (opts.auto) await noticeExamEnded(db, form, await db.get("pages", form.pageId), a.participantId, opts.status === "terminated" ? "organizer" : "time", now);
}

/** Lazy expiry: an attempt past its deadline (plus grace) is submitted with its saved answers. */
export async function expireIfDue(db: Db, storage: Storage | null, a: FormAttemptRow, now: number, budget?: PageBudget): Promise<boolean> {
  if (a.status !== "active") return false;
  const deadline = deadlineOf(a);
  if (deadline === null) return false;
  const version = await db.get("formVersions", a.versionId);
  const grace = (version?.settings.exam?.graceSeconds ?? 0) * 1000;
  if (now <= deadline + grace) return false;
  await finalizeAttempt(db, storage, a, now, { auto: true, budget });
  return true;
}

/** The durable sweep (scheduled and cron): finishes every attempt whose time is up, then sends time-based inbox notices. */
export async function expireDueAttempts(db: Db, storage: Storage | null, now: number, limit = 200) {
  let done = 0;
  // One page count per workspace for the whole sweep, not one per finished attempt.
  const budget: PageBudget = { remaining: new Map() };
  for (const a of await db.findBy("formAttempts", "status", "active")) {
    if (done >= limit) break;
    if (await expireIfDue(db, storage, a, now, budget)) done++;
  }
  const notices = await runScheduledNotices(db, now);
  const uploads = await sweepUploads(db, storage, now);
  return { expired: done, notices: notices.sent, uploadsRemoved: uploads };
}

/* ── File uploads ─────────────────────────────────────────────────────────── */

/** The attempt an upload belongs to: an exam's active attempt (its owner only), else the respondent's submission key. */
async function uploadHolder(db: Db, form: FormRow, version: FormVersionRow, holder: string, who: Respondent | null) {
  if (version.settings.access === "signed_in" && !who) throw new MaxError("UNAUTHENTICATED", "Sign in to Max to upload files to this form.");
  if (!version.settings.exam?.enabled) return;
  const a = await myAttempt(db, form, who, holder);
  if (a.status !== "active") throw new MaxError("CONFLICT", "This attempt has already ended.");
}

export async function startPublicUpload(db: Db, storage: Storage | null, raw: unknown, who: Respondent | null, now: number) {
  const input = uploadStartInput.safeParse(raw);
  if (!input.success) throw new MaxError("VALIDATION", "That upload couldn't be read.");
  const { form, version } = await resolve(db, input.data.token, true);
  if (input.data.version !== version.version) throw new MaxError("CONFLICT", "This form changed. Reload to see the latest version.", { version: version.version });
  const state = acceptingState(form, now);
  if (!state.open) throw new MaxError("FORBIDDEN", state.reason ?? "This form isn't accepting responses.");
  await uploadHolder(db, form, version, input.data.holder, who);
  // Anonymous uploads share the form's spam budget.
  if (!who || version.settings.access !== "signed_in") await rateLimit(db, form, now);
  return startUpload(db, storage, form, version, input.data, who && version.settings.access === "signed_in" ? who.id : null, now);
}

export async function finishPublicUpload(db: Db, storage: Storage | null, raw: unknown, who: Respondent | null, _now: number) {
  const input = uploadFinishInput.safeParse(raw);
  if (!input.success) throw new MaxError("VALIDATION", "That upload couldn't be read.");
  const { form, version } = await resolve(db, input.data.token, true);
  await uploadHolder(db, form, version, input.data.holder, who);
  return finishUpload(db, storage, form, input.data);
}
