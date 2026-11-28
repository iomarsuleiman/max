import { z } from "zod";
import { MaxError } from "./errors";
import type { Block, Inline } from "./blocks";
import type { PropertyDef, PropertyType } from "./types";

/**
 * Native Max forms: one question model shared by the builder, the respondent page, MCP and the
 * server's validation. A form is an ordinary page (`form: true`) whose definition lives in the
 * `forms` table; publishing freezes an immutable `formVersions` snapshot that respondents answer.
 * Submissions are stored authoritatively in `formResponses` and projected once into a native
 * database row (the business-facing copy people sort, filter and chart).
 */

export const QUESTION_TYPES = [
  "short_text",
  "long_text",
  "single_choice",
  "multiple_choice",
  "dropdown",
  "true_false",
  "number",
  "scale",
  "rating",
  "date",
  "time",
  "email",
  "phone",
  "url",
  "grid",
  "file",
  "section",
  "info",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

/** Items that only structure or explain the form: they never take an answer. */
export const LAYOUT_TYPES = new Set<QuestionType>(["section", "info"]);
const CHOICE_TYPES = new Set<QuestionType>(["single_choice", "multiple_choice", "dropdown"]);
/** Choice questions whose options can send the respondent to another section. */
const BRANCHING_TYPES = new Set<QuestionType>(["single_choice", "dropdown"]);

export const SUBMIT = "submit";
export const OTHER_OPTION = "__other";

export const FORM_LIMITS = {
  questions: 1_000,
  options: 200,
  gridRows: 50,
  gridColumns: 20,
  titleLength: 500,
  descriptionLength: 5_000,
  shortAnswer: 1_000,
  longAnswer: 10_000,
  /** Public submissions accepted per form per minute (spam guard). */
  submissionsPerMinute: 30,
  /** Responses read by the summary (newest first). */
  summaryResponses: 5_000,
};

export interface FormOption {
  id: string;
  label: string;
  /** Branching (single choice and dropdown): a section id, "submit", or null for "continue". */
  goTo?: string | null;
}

export interface FormQuestion {
  id: string;
  type: QuestionType;
  title: string;
  description?: string;
  required?: boolean;
  options?: FormOption[];
  /** Choice questions: adds an "Other" option with a text box. */
  allowOther?: boolean;
  /** Choice questions: options appear in a random order for each respondent. */
  shuffle?: boolean;
  /** Grid questions: one answer per row. */
  rows?: { id: string; label: string }[];
  columns?: { id: string; label: string }[];
  /** Scale (min 0 or 1 … max 2–10) and rating (1 … max 3–10). */
  scale?: { min: number; max: number; minLabel?: string; maxLabel?: string };
  validation?: { min?: number | null; max?: number | null; integer?: boolean; minLength?: number | null; maxLength?: number | null; minSelected?: number | null; maxSelected?: number | null };
  /** Sections: where to go after this section (a section id, "submit", or null for the next one). */
  next?: string | null;
  /** The response database property this question fills (stable property id). */
  propertyId?: string | null;
  /* ── Quizzes (lib/domain/grading.ts); never sent to respondents before results are released ── */
  /** Points this question is worth when the form is a quiz (default 1). */
  points?: number;
  /** The correct answer: option ids (choices; "true"/"false"), accepted texts, a number with a tolerance, or a column per grid row. */
  answerKey?: { correct?: string[]; accepted?: string[]; caseSensitive?: boolean; value?: number | null; tolerance?: number | null; rows?: Record<string, string> };
  /** Checkboxes and grids: credit for each right part instead of all or nothing. */
  partialCredit?: boolean;
  /** Points taken off for a wrong (not an omitted) answer. */
  negative?: number;
  /** Shown with the result when explanations are released. */
  explanation?: string;
  /** Graded by a person (paragraph answers always are). */
  manual?: boolean;
  /** Criteria a reviewer scores against. */
  rubric?: { id: string; label: string; points: number }[];
  /** Sections in exams: ask this many of the section's questions, chosen per attempt. */
  pick?: number | null;
  /* ── File uploads (lib/domain/formUploads.ts) ── */
  /** Which kinds of files are accepted. */
  fileTypes?: FileKind[];
  /** At most this many files (1–5) … */
  maxFiles?: number;
  /** … of at most this many megabytes each (1–10). */
  maxFileMB?: number;
}

export const FILE_KINDS = ["image", "pdf", "document", "spreadsheet", "presentation", "audio", "video", "archive", "text"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

/** Content types for each kind of upload (all within Max's stored types). */
export const FILE_KIND_TYPES: Record<FileKind, string[]> = {
  image: ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"],
  pdf: ["application/pdf"],
  document: ["application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  spreadsheet: ["application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/csv"],
  presentation: ["application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  audio: ["audio/mpeg", "audio/mp4", "audio/wav", "audio/ogg", "audio/webm"],
  video: ["video/mp4", "video/webm", "video/quicktime"],
  archive: ["application/zip"],
  text: ["text/plain", "text/markdown"],
};

export const FILE_LIMITS = { maxFiles: 5, maxFileMB: 10, perResponse: 20 };

/** The content types a file question accepts (every kind when none were chosen). */
export function acceptedTypes(q: Pick<FormQuestion, "fileTypes">): string[] {
  const kinds = q.fileTypes?.length ? q.fileTypes : FILE_KINDS;
  return [...new Set(kinds.flatMap((k) => FILE_KIND_TYPES[k] ?? []))];
}

export interface FormSettings {
  /** Classic: one continuous page per section. Focus: one question at a time. */
  mode: "classic" | "focus";
  /** Who may answer: anyone with the link, or anyone signed in to Max (recorded with their response). */
  access: "anyone" | "signed_in";
  /** Signed-in respondents only: one response each. */
  onePerPerson: boolean;
  confirmation: string;
  submitLabel: string;
  showProgress: boolean;
  /** Close automatically after this many responses (null: no limit). */
  responseLimit: number | null;
  /** Accept responses only between these times (UTC milliseconds; null: no bound). */
  opensAt: number | null;
  closesAt: number | null;
  /** Respondents may send another response after submitting. */
  allowAnother: boolean;
  /** A quiz: questions have points and answer keys (lib/domain/grading.ts). */
  quiz?: QuizSettings | null;
  /** Exam controls on a quiz: timed, server-run attempts (lib/domain/examAttempts.ts). */
  exam?: ExamSettings | null;
}

export interface QuizSettings {
  enabled: boolean;
  /** Passing score, percent of the maximum (null: no pass/fail). */
  passPercent: number | null;
  /** When respondents see results: right after submitting, when you release them, or at a set time. */
  release: "immediate" | "manual" | "scheduled";
  releaseAt: number | null;
  showScore: boolean;
  showCorrect: boolean;
  showExplanations: boolean;
  /** Signed-in respondents: how many times they may take it (null: no limit). */
  maxAttempts: number | null;
  /** Which attempt counts for each person. */
  scoreSelection: "first" | "latest" | "best" | "average";
  /** Questions within each section appear in a different order for each attempt. */
  shuffleQuestions: boolean;
}

export interface ExamSettings {
  enabled: boolean;
  /** Time allowed per attempt (null: until the form closes). */
  durationMinutes: number | null;
  /** Submitting earlier than this after starting is refused. */
  minSubmitSeconds: number | null;
  /** Answers saved this long after the deadline still count (network grace). */
  graceSeconds: number;
  /** Wait between attempts. */
  cooldownMinutes: number | null;
  /** Anyone signed in, the organization's active members (organizations only), or only the approved list (emails or account ids). */
  participants: "signed_in" | "members" | "approved";
  approved: string[];
  instructions: string;
  /** A statement participants must accept before starting (null: none). */
  consent: string | null;
  /** Ask the browser to go full screen at the start (a request, never a lock). */
  requestFullscreen: boolean;
}

export const DEFAULT_QUIZ: QuizSettings = { enabled: true, passPercent: null, release: "immediate", releaseAt: null, showScore: true, showCorrect: true, showExplanations: true, maxAttempts: null, scoreSelection: "best", shuffleQuestions: false };
export const DEFAULT_EXAM: ExamSettings = { enabled: true, durationMinutes: 60, minSubmitSeconds: null, graceSeconds: 30, cooldownMinutes: null, participants: "signed_in", approved: [], instructions: "", consent: null, requestFullscreen: false };

export const DEFAULT_SETTINGS: FormSettings = {
  mode: "classic",
  access: "anyone",
  onePerPerson: false,
  confirmation: "Your response has been recorded.",
  submitLabel: "Submit",
  showProgress: true,
  responseLimit: null,
  opensAt: null,
  closesAt: null,
  allowAnother: true,
};

export type FormAnswer = string | number | boolean | string[] | Record<string, string> | null;
export type FormAnswers = Record<string, FormAnswer>;

/* ── Schemas (shared by ops and the public endpoint) ─────────────────────── */

const idSchema = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, "Use letters, numbers, - and _ in ids.");
const label = z.string().max(500);
const optionalBound = z.number().finite().nullable().optional();

export const optionSchema = z.object({ id: idSchema, label, goTo: z.string().max(64).nullable().optional() });
export const questionSchema = z.object({
  id: idSchema,
  type: z.enum(QUESTION_TYPES),
  title: z.string().max(FORM_LIMITS.titleLength),
  description: z.string().max(FORM_LIMITS.descriptionLength).optional(),
  required: z.boolean().optional(),
  options: z.array(optionSchema).max(FORM_LIMITS.options).optional(),
  allowOther: z.boolean().optional(),
  shuffle: z.boolean().optional(),
  rows: z.array(z.object({ id: idSchema, label })).max(FORM_LIMITS.gridRows).optional(),
  columns: z.array(z.object({ id: idSchema, label })).max(FORM_LIMITS.gridColumns).optional(),
  scale: z.object({ min: z.number().int().min(0).max(1), max: z.number().int().min(2).max(10), minLabel: z.string().max(100).optional(), maxLabel: z.string().max(100).optional() }).optional(),
  validation: z
    .object({ min: optionalBound, max: optionalBound, integer: z.boolean().optional(), minLength: optionalBound, maxLength: optionalBound, minSelected: optionalBound, maxSelected: optionalBound })
    .optional(),
  next: z.string().max(64).nullable().optional(),
  propertyId: z.string().max(64).nullable().optional(),
  points: z.number().min(0).max(1000).optional(),
  answerKey: z
    .object({
      correct: z.array(z.string().max(64)).max(FORM_LIMITS.options).optional(),
      accepted: z.array(z.string().max(1000)).max(50).optional(),
      caseSensitive: z.boolean().optional(),
      value: z.number().finite().nullable().optional(),
      tolerance: z.number().min(0).nullable().optional(),
      rows: z.record(z.string().max(64), z.string().max(64)).optional(),
    })
    .optional(),
  partialCredit: z.boolean().optional(),
  negative: z.number().min(0).max(1000).optional(),
  explanation: z.string().max(FORM_LIMITS.descriptionLength).optional(),
  manual: z.boolean().optional(),
  rubric: z.array(z.object({ id: idSchema, label: z.string().max(300), points: z.number().min(0).max(1000) })).max(20).optional(),
  pick: z.number().int().min(1).max(FORM_LIMITS.questions).nullable().optional(),
  fileTypes: z.array(z.enum(FILE_KINDS)).max(FILE_KINDS.length).optional(),
  maxFiles: z.number().int().min(1).max(5).optional(),
  maxFileMB: z.number().int().min(1).max(10).optional(),
});
export const settingsSchema = z.object({
  mode: z.enum(["classic", "focus"]),
  access: z.enum(["anyone", "signed_in"]),
  onePerPerson: z.boolean(),
  confirmation: z.string().max(2_000),
  submitLabel: z.string().min(1).max(60),
  showProgress: z.boolean(),
  responseLimit: z.number().int().min(1).max(1_000_000).nullable(),
  opensAt: z.number().int().nullable(),
  closesAt: z.number().int().nullable(),
  allowAnother: z.boolean(),
  quiz: z
    .object({
      enabled: z.boolean(),
      passPercent: z.number().min(0).max(100).nullable(),
      release: z.enum(["immediate", "manual", "scheduled"]),
      releaseAt: z.number().int().nullable(),
      showScore: z.boolean(),
      showCorrect: z.boolean(),
      showExplanations: z.boolean(),
      maxAttempts: z.number().int().min(1).max(100).nullable(),
      scoreSelection: z.enum(["first", "latest", "best", "average"]),
      shuffleQuestions: z.boolean(),
    })
    .nullable()
    .optional(),
  exam: z
    .object({
      enabled: z.boolean(),
      durationMinutes: z.number().int().min(1).max(24 * 60).nullable(),
      minSubmitSeconds: z.number().int().min(0).max(24 * 3600).nullable(),
      graceSeconds: z.number().int().min(0).max(600),
      cooldownMinutes: z.number().int().min(0).max(30 * 24 * 60).nullable(),
      participants: z.enum(["signed_in", "members", "approved"]),
      approved: z.array(z.string().max(320)).max(5000),
      instructions: z.string().max(FORM_LIMITS.descriptionLength),
      consent: z.string().max(2_000).nullable(),
      requestFullscreen: z.boolean(),
    })
    .nullable()
    .optional(),
});
export const settingsPatchSchema = settingsSchema.partial();

/** Answers as sent by a respondent: bounded before any validation runs. */
export const answersSchema = z
  .record(z.string().max(64), z.union([z.string().max(FORM_LIMITS.longAnswer), z.number().finite(), z.boolean(), z.array(z.string().max(64)).max(FORM_LIMITS.options + 1), z.record(z.string().max(64), z.string().max(64)), z.null()]))
  .refine((r) => Object.keys(r).length <= FORM_LIMITS.questions, "Too many answers.");
export const otherSchema = z.record(z.string().max(64), z.string().max(FORM_LIMITS.shortAnswer)).refine((r) => Object.keys(r).length <= FORM_LIMITS.questions, "Too many answers.");

/* ── Ids ─────────────────────────────────────────────────────────────────── */

export function formId(): string {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  const buf = new Uint8Array(10);
  globalThis.crypto.getRandomValues(buf);
  return Array.from(buf, (b) => a[b % a.length]).join("");
}

/** A blank question of a type, with sensible starting options. */
export function blankQuestion(type: QuestionType, title = ""): FormQuestion {
  const q: FormQuestion = { id: formId(), type, title };
  if (CHOICE_TYPES.has(type)) q.options = [{ id: formId(), label: "Option 1" }];
  if (type === "scale") q.scale = { min: 1, max: 5 };
  if (type === "rating") q.scale = { min: 1, max: 5 };
  if (type === "file") {
    q.maxFiles = 1;
    q.maxFileMB = 10;
  }
  if (type === "grid") {
    q.rows = [{ id: formId(), label: "Row 1" }];
    q.columns = [{ id: formId(), label: "Column 1" }, { id: formId(), label: "Column 2" }];
  }
  return q;
}

/* ── Sections & branching ────────────────────────────────────────────────── */

export const START = "start";

export interface FormSection {
  /** "start" for the questions before the first section break, else the section item's id. */
  id: string;
  title: string;
  description: string;
  next: string | null;
  /** Exams: how many of this section's questions each attempt gets. */
  pick: number | null;
  questions: FormQuestion[];
}

/** Splits a form's items into sections (section items are page breaks, like Google Forms). */
export function sectionsOf(questions: FormQuestion[]): FormSection[] {
  const out: FormSection[] = [{ id: START, title: "", description: "", next: null, pick: null, questions: [] }];
  for (const q of questions) {
    if (q.type === "section") out.push({ id: q.id, title: q.title, description: q.description ?? "", next: q.next ?? null, pick: q.pick ?? null, questions: [] });
    else out[out.length - 1].questions.push(q);
  }
  // A form that starts with a section break has no separate first page.
  if (out.length > 1 && out[0].questions.length === 0) {
    const [, first, ...rest] = out;
    return [first, ...rest];
  }
  return out;
}

/** Where a section leads for a given set of answers: the next section id, or "submit". */
export function nextSection(sections: FormSection[], index: number, answers: FormAnswers): string {
  const section = sections[index];
  // The last answered branching question in the section decides, like Google Forms.
  for (let i = section.questions.length - 1; i >= 0; i--) {
    const q = section.questions[i];
    if (!BRANCHING_TYPES.has(q.type)) continue;
    const answer = answers[q.id];
    const option = typeof answer === "string" ? q.options?.find((o) => o.id === answer) : undefined;
    if (option?.goTo) return option.goTo;
  }
  if (section.next) return section.next;
  return sections[index + 1]?.id ?? SUBMIT;
}

/** The sections a respondent passes through with these answers, in order (always terminates). */
export function visitedSections(questions: FormQuestion[], answers: FormAnswers): FormSection[] {
  const sections = sectionsOf(questions);
  const byId = new Map(sections.map((s, i) => [s.id, i]));
  const out: FormSection[] = [];
  const seen = new Set<string>();
  let i: number | undefined = 0;
  while (i !== undefined && !seen.has(sections[i].id)) {
    seen.add(sections[i].id);
    out.push(sections[i]);
    const to = nextSection(sections, i, answers);
    i = to === SUBMIT ? undefined : byId.get(to);
  }
  return out;
}

/** Every structural problem a form has, for the builder and before publishing. */
export function formProblems(questions: FormQuestion[]): { questionId: string | null; message: string }[] {
  const problems: { questionId: string | null; message: string }[] = [];
  const sections = sectionsOf(questions);
  const sectionIds = new Set(sections.map((s) => s.id));
  const ids = new Set<string>();
  if (!questions.some((q) => !LAYOUT_TYPES.has(q.type))) problems.push({ questionId: null, message: "Add at least one question." });
  for (const q of questions) {
    if (ids.has(q.id)) problems.push({ questionId: q.id, message: "Two items share the same id." });
    ids.add(q.id);
    if (!q.title.trim() && q.type !== "info") problems.push({ questionId: q.id, message: q.type === "section" ? "Give this section a title." : "Give this question a title." });
    if (CHOICE_TYPES.has(q.type)) {
      const opts = q.options ?? [];
      if (!opts.length) problems.push({ questionId: q.id, message: "Add at least one option." });
      const labels = new Set<string>();
      for (const o of opts) {
        const key = o.label.trim().toLowerCase();
        if (!key) problems.push({ questionId: q.id, message: "Options can't be empty." });
        else if (labels.has(key)) problems.push({ questionId: q.id, message: `"${o.label}" appears twice.` });
        labels.add(key);
        if (o.goTo && o.goTo !== SUBMIT && !sectionIds.has(o.goTo)) problems.push({ questionId: q.id, message: `"${o.label}" goes to a section that no longer exists.` });
      }
    }
    if (q.type === "grid" && (!(q.rows ?? []).length || !(q.columns ?? []).length)) problems.push({ questionId: q.id, message: "A grid needs at least one row and one column." });
    if (q.type === "section" && q.next && q.next !== SUBMIT && !sectionIds.has(q.next)) problems.push({ questionId: q.id, message: "This section continues to a section that no longer exists." });
    const v = q.validation;
    if (v?.min != null && v?.max != null && v.min > v.max) problems.push({ questionId: q.id, message: "The minimum is larger than the maximum." });
    if (v?.minLength != null && v?.maxLength != null && v.minLength > v.maxLength) problems.push({ questionId: q.id, message: "The minimum length is larger than the maximum." });
  }
  for (const sec of sections) {
    if (sec.pick && sec.questions.some((q) => BRANCHING_TYPES.has(q.type) && q.options?.some((o) => o.goTo))) problems.push({ questionId: sec.id, message: "A section that asks a random selection of its questions can't contain branching questions." });
  }
  const cycle = branchCycle(sections);
  if (cycle) problems.push({ questionId: cycle === START ? null : cycle, message: "Branching goes back to an earlier section, so the form could never end. Point it forward or to Submit." });
  return problems;
}

/** A section that can be reached again from itself (a loop), or null when the graph is acyclic. */
function branchCycle(sections: FormSection[]): string | null {
  const order = new Map(sections.map((s, i) => [s.id, i]));
  const edges = new Map<string, string[]>();
  sections.forEach((s, i) => {
    const targets = new Set<string>([s.next ?? sections[i + 1]?.id ?? SUBMIT]);
    for (const q of s.questions) if (BRANCHING_TYPES.has(q.type)) for (const o of q.options ?? []) if (o.goTo) targets.add(o.goTo);
    edges.set(s.id, [...targets].filter((t) => t !== SUBMIT && order.has(t)));
  });
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): string | null => {
    if (state.get(id) === 2) return null;
    if (state.get(id) === 1) return id;
    state.set(id, 1);
    for (const t of edges.get(id) ?? []) {
      const found = visit(t);
      if (found) return found;
    }
    state.set(id, 2);
    return null;
  };
  for (const s of sections) {
    const found = visit(s.id);
    if (found) return found;
  }
  return null;
}

export function assertPublishable(questions: FormQuestion[]) {
  const problems = formProblems(questions);
  if (problems.length) throw new MaxError("VALIDATION", `This form can't be published yet: ${problems[0].message}`, { problems: problems.slice(0, 10) });
}

/* ── Answers ─────────────────────────────────────────────────────────────── */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^[+()\d\s.-]{3,32}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const empty = (v: FormAnswer | undefined) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v) && v !== null && !Object.keys(v).length);

export interface CleanSubmission {
  answers: FormAnswers;
  other: Record<string, string>;
  /** The sections the respondent passed through. */
  path: string[];
}

/**
 * Validates a respondent's answers against a published version, exactly as the respondent page
 * does: only questions on the path they took count, required ones must be answered, and every
 * value must fit its question. Answers to questions they never reached are dropped.
 */
export function validateAnswers(allQuestions: FormQuestion[], rawAnswers: FormAnswers, rawOther: Record<string, string> = {}, assigned?: ReadonlySet<string> | null): CleanSubmission {
  // Exam attempts may get only some of a section's questions; the others don't exist for them.
  const questions = assigned ? allQuestions.filter((q) => q.type === "section" || q.type === "info" || assigned.has(q.id)) : allQuestions;
  const byId = new Map(questions.map((q) => [q.id, q]));
  // Branching is decided by valid choice answers only.
  const routing: FormAnswers = {};
  for (const [qid, v] of Object.entries(rawAnswers)) {
    const q = byId.get(qid);
    if (q && BRANCHING_TYPES.has(q.type) && typeof v === "string" && q.options?.some((o) => o.id === v)) routing[qid] = v;
  }
  const visited = visitedSections(questions, routing);
  const answers: FormAnswers = {};
  const other: Record<string, string> = {};
  const errors: { questionId: string; message: string }[] = [];
  for (const section of visited) {
    for (const q of section.questions) {
      if (LAYOUT_TYPES.has(q.type)) continue;
      const raw = rawAnswers[q.id];
      const otherText = typeof rawOther[q.id] === "string" ? rawOther[q.id].trim().slice(0, FORM_LIMITS.shortAnswer) : "";
      try {
        const value = cleanAnswer(q, raw, otherText);
        if (empty(value)) {
          if (q.required) throw new Error("This question is required.");
          continue;
        }
        answers[q.id] = value;
        if (otherText && (value === OTHER_OPTION || (Array.isArray(value) && value.includes(OTHER_OPTION)))) other[q.id] = otherText;
      } catch (err) {
        errors.push({ questionId: q.id, message: err instanceof Error ? err.message : "Check this answer." });
      }
    }
  }
  if (errors.length) {
    const first = byId.get(errors[0].questionId);
    throw new MaxError("VALIDATION", `${first?.title || "A question"}: ${errors[0].message}`, { errors: errors.slice(0, 20) });
  }
  return { answers, other, path: visited.map((s) => s.id) };
}

function cleanAnswer(q: FormQuestion, raw: FormAnswer | undefined, otherText: string): FormAnswer {
  if (empty(raw)) return null;
  const v = q.validation ?? {};
  const text = (max: number) => {
    if (typeof raw !== "string") throw new Error("Enter text.");
    const s = raw.trim();
    if (s.length > max) throw new Error(`Keep it under ${max.toLocaleString("en")} characters.`);
    if (v.minLength != null && s.length < v.minLength) throw new Error(`Enter at least ${v.minLength} characters.`);
    if (v.maxLength != null && s.length > v.maxLength) throw new Error(`Enter at most ${v.maxLength} characters.`);
    return s;
  };
  const optionIds = () => new Set([...(q.options ?? []).map((o) => o.id), ...(q.allowOther ? [OTHER_OPTION] : [])]);
  switch (q.type) {
    case "short_text":
      return text(FORM_LIMITS.shortAnswer);
    case "long_text":
      return text(FORM_LIMITS.longAnswer);
    case "email": {
      const s = text(320);
      if (!EMAIL.test(s)) throw new Error("Enter an email address.");
      return s;
    }
    case "phone": {
      const s = text(32);
      if (!PHONE.test(s)) throw new Error("Enter a phone number.");
      return s;
    }
    case "url": {
      const s = text(2_000);
      const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
      if (!/^https?:\/\/[^\s/]+\.[^\s]+/i.test(withScheme)) throw new Error("Enter a web address.");
      return withScheme;
    }
    case "date": {
      const s = text(10);
      if (!DATE.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) throw new Error("Enter a date.");
      return s;
    }
    case "time": {
      const s = text(5);
      if (!TIME.test(s)) throw new Error("Enter a time like 14:30.");
      return s;
    }
    case "number": {
      const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.replace(/,/g, "")) : NaN;
      if (!Number.isFinite(n)) throw new Error("Enter a number.");
      if (v.integer && !Number.isInteger(n)) throw new Error("Enter a whole number.");
      if (v.min != null && n < v.min) throw new Error(`Enter ${v.min} or more.`);
      if (v.max != null && n > v.max) throw new Error(`Enter ${v.max} or less.`);
      return n;
    }
    case "scale":
    case "rating": {
      const n = typeof raw === "number" ? raw : Number(raw);
      const min = q.type === "rating" ? 1 : (q.scale?.min ?? 1);
      const max = q.scale?.max ?? 5;
      if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Choose a value from ${min} to ${max}.`);
      return n;
    }
    case "true_false":
      if (typeof raw !== "boolean") throw new Error("Choose true or false.");
      return raw;
    case "single_choice":
    case "dropdown": {
      if (typeof raw !== "string" || !optionIds().has(raw)) throw new Error("Choose one of the options.");
      if (raw === OTHER_OPTION && !otherText) throw new Error("Fill in your other answer.");
      return raw;
    }
    case "multiple_choice": {
      if (!Array.isArray(raw)) throw new Error("Choose from the options.");
      const allowed = optionIds();
      const picked = [...new Set(raw)];
      if (picked.some((x) => !allowed.has(x))) throw new Error("Choose from the options.");
      if (picked.includes(OTHER_OPTION) && !otherText) throw new Error("Fill in your other answer.");
      if (v.minSelected != null && picked.length < v.minSelected) throw new Error(`Choose at least ${v.minSelected}.`);
      if (v.maxSelected != null && picked.length > v.maxSelected) throw new Error(`Choose at most ${v.maxSelected}.`);
      return picked;
    }
    case "grid": {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("Choose one per row.");
      const rows = new Set((q.rows ?? []).map((r) => r.id));
      const cols = new Set((q.columns ?? []).map((c) => c.id));
      const out: Record<string, string> = {};
      for (const [r, c] of Object.entries(raw)) {
        if (!rows.has(r) || !cols.has(c)) throw new Error("Choose from the columns.");
        out[r] = c;
      }
      if (q.required && Object.keys(out).length < rows.size) throw new Error("Answer every row.");
      return out;
    }
    case "file": {
      // Upload ids; the server checks each one belongs to this respondent and question when submitting.
      if (!Array.isArray(raw) || raw.some((x) => typeof x !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(x))) throw new Error("Upload your files again.");
      const ids = [...new Set(raw)];
      if (ids.length > Math.min(q.maxFiles ?? 1, FILE_LIMITS.maxFiles)) throw new Error(`Upload at most ${q.maxFiles ?? 1} file${(q.maxFiles ?? 1) === 1 ? "" : "s"}.`);
      return ids;
    }
    case "section":
    case "info":
      return null;
  }
}

/** A human-readable answer (exports, database text columns, MCP). */
export function answerText(q: FormQuestion, value: FormAnswer | undefined, otherText?: string): string {
  if (empty(value)) return "";
  const opt = (id: string) => (id === OTHER_OPTION ? (otherText ? `Other: ${otherText}` : "Other") : (q.options?.find((o) => o.id === id)?.label ?? ""));
  switch (q.type) {
    case "single_choice":
    case "dropdown":
      return opt(String(value));
    case "multiple_choice":
      return (value as string[]).map(opt).filter(Boolean).join(", ");
    case "true_false":
      return value ? "True" : "False";
    case "grid": {
      const cells = value as Record<string, string>;
      return (q.rows ?? []).filter((r) => cells[r.id]).map((r) => `${r.label}: ${q.columns?.find((c) => c.id === cells[r.id])?.label ?? ""}`).join("; ");
    }
    case "file": {
      // File names travel with the response (`other`), the ids in the answer.
      if (otherText) return otherText;
      const n = (value as string[]).length;
      return `${n} file${n === 1 ? "" : "s"}`;
    }
    default:
      return String(value);
  }
}

/* ── Response database mapping ───────────────────────────────────────────── */

/** The property type a new response column gets for each question type. */
export function propertyTypeFor(q: FormQuestion): PropertyType | null {
  switch (q.type) {
    case "short_text":
    case "long_text":
    case "time":
    case "grid":
      return "text";
    case "file":
      return "files";
    case "email":
      return "email";
    case "phone":
      return "phone";
    case "url":
      return "url";
    case "date":
      return "date";
    case "number":
    case "scale":
    case "rating":
      return "number";
    case "single_choice":
    case "dropdown":
    case "true_false":
      return "select";
    case "multiple_choice":
      return "multi_select";
    case "section":
    case "info":
      return null;
  }
}

/** Property types a question may fill (mapping into an existing database). */
const COMPATIBLE: Record<QuestionType, PropertyType[]> = {
  short_text: ["title", "text", "email", "phone", "url", "select"],
  long_text: ["text", "title"],
  email: ["email", "text", "title"],
  phone: ["phone", "text", "title"],
  url: ["url", "text"],
  time: ["text"],
  grid: ["text"],
  file: ["files", "text"],
  date: ["date", "text"],
  number: ["number", "text"],
  scale: ["number", "text", "select"],
  rating: ["number", "text", "select"],
  single_choice: ["select", "status", "text"],
  dropdown: ["select", "status", "text"],
  true_false: ["checkbox", "select", "text"],
  multiple_choice: ["multi_select", "text"],
  section: [],
  info: [],
};

export function compatible(q: FormQuestion, prop: PropertyDef | undefined): boolean {
  return !!prop && COMPATIBLE[q.type].includes(prop.type);
}

/** Problems mapping questions into a database (missing or incompatible properties). */
export function mappingProblems(questions: FormQuestion[], properties: PropertyDef[]): { questionId: string; message: string }[] {
  const byId = new Map(properties.map((p) => [p.id, p]));
  const used = new Map<string, string>();
  const out: { questionId: string; message: string }[] = [];
  for (const q of questions) {
    if (LAYOUT_TYPES.has(q.type) || !q.propertyId) continue;
    const prop = byId.get(q.propertyId);
    if (!prop) out.push({ questionId: q.id, message: "Its response column was deleted." });
    else if (!compatible(q, prop)) out.push({ questionId: q.id, message: `Its response column "${prop.name}" is a ${prop.type.replace("_", " ")} property, which can't hold this answer.` });
    else if (used.has(prop.id)) out.push({ questionId: q.id, message: `Two questions fill the column "${prop.name}".` });
    used.set(q.propertyId, q.id);
  }
  return out;
}

/**
 * The database values for one response (keyed by property id), using only valid mappings.
 * Select values go by option name; status values only when the option already exists.
 */
export function projectValues(questions: FormQuestion[], properties: PropertyDef[], answers: FormAnswers, other: Record<string, string>): { values: Record<string, unknown>; title: string | null; skipped: string[] } {
  const byId = new Map(properties.map((p) => [p.id, p]));
  const values: Record<string, unknown> = {};
  let title: string | null = null;
  const skipped: string[] = [];
  for (const q of questions) {
    if (LAYOUT_TYPES.has(q.type) || !q.propertyId) continue;
    const prop = byId.get(q.propertyId);
    if (!compatible(q, prop)) {
      skipped.push(q.id);
      continue;
    }
    const value = answers[q.id];
    if (empty(value)) continue;
    const text = answerText(q, value, other[q.id]);
    let out: unknown;
    switch (prop!.type) {
      case "title":
        title = text.slice(0, 500);
        continue;
      case "files":
        // The uploads themselves (by reference), so the cell previews them.
        out = q.type === "file" ? (value as string[]).map((id) => `f:${id}`) : null;
        break;
      case "number":
        out = typeof value === "number" ? value : null;
        break;
      case "checkbox":
        out = value === true;
        break;
      case "date":
        out = typeof value === "string" ? value : null;
        break;
      case "multi_select":
        out = (value as string[]).map((id) => (id === OTHER_OPTION ? other[q.id] || "Other" : q.options?.find((o) => o.id === id)?.label)).filter(Boolean);
        break;
      case "status": {
        const name = text.replace(/^Other: /, "");
        out = prop!.options?.some((o) => o.name.toLowerCase() === name.toLowerCase()) ? name : null;
        if (out === null) skipped.push(q.id);
        break;
      }
      case "select":
        out = (value === OTHER_OPTION ? other[q.id] || "Other" : text).slice(0, 100);
        break;
      default:
        out = text;
    }
    if (out !== null && out !== undefined && out !== "") values[prop!.id] = out;
  }
  return { values, title, skipped };
}

/* ── Building forms from existing content ────────────────────────────────── */

const FROM_PROPERTY: Partial<Record<PropertyType, QuestionType>> = {
  title: "short_text",
  text: "long_text",
  number: "number",
  select: "single_choice",
  status: "dropdown",
  multi_select: "multiple_choice",
  checkbox: "true_false",
  date: "date",
  url: "url",
  email: "email",
  phone: "phone",
};

/** Questions for every fillable property of a database, each mapped to its column. */
export function questionsFromProperties(properties: PropertyDef[]): FormQuestion[] {
  const out: FormQuestion[] = [];
  for (const p of properties) {
    const type = FROM_PROPERTY[p.type];
    if (!type) continue;
    const q: FormQuestion = { id: formId(), type, title: p.name, propertyId: p.id, ...(p.type === "title" ? { required: true } : {}) };
    if (CHOICE_TYPES.has(type)) {
      q.options = (p.options ?? []).map((o) => ({ id: formId(), label: o.name }));
      if (!q.options.length) q.options = [{ id: formId(), label: "Option 1" }];
    }
    out.push(q);
  }
  return out;
}

const inlineText = (content: unknown): string =>
  Array.isArray(content)
    ? (content as Inline[]).map((i) => (typeof (i as { text?: unknown }).text === "string" ? (i as { text: string }).text : Array.isArray((i as { content?: unknown }).content) ? inlineText((i as { content: unknown }).content) : "")).join("")
    : "";

/**
 * Questions drafted from a page: headings start sections or questions, the list under a heading
 * becomes its options (checklists allow several answers), a table's header row becomes one question
 * per column, and paragraphs ending in "?" become short-answer questions.
 */
export function questionsFromBlocks(blocks: Block[]): FormQuestion[] {
  const out: FormQuestion[] = [];
  let pending: FormQuestion | null = null;
  const flush = () => {
    if (!pending) return;
    if (!pending.options?.length) {
      pending.type = "short_text";
      delete pending.options;
    }
    out.push(pending);
    pending = null;
  };
  const visit = (list: Block[]) => {
    for (const b of list) {
      const text = inlineText(b.content).trim();
      if (b.type === "heading") {
        flush();
        if ((b.props as { level?: number })?.level === 1 && text) out.push({ id: formId(), type: "section", title: text.slice(0, 500) });
        else if (text) pending = { id: formId(), type: "single_choice", title: text.slice(0, 500), options: [] };
      } else if (b.type === "bulletListItem" || b.type === "numberedListItem" || b.type === "checkListItem") {
        if (!pending) pending = { id: formId(), type: b.type === "checkListItem" ? "multiple_choice" : "single_choice", title: "Choose one", options: [] };
        if (b.type === "checkListItem") pending.type = "multiple_choice";
        if (text && (pending.options?.length ?? 0) < FORM_LIMITS.options && !pending.options?.some((o) => o.label === text.slice(0, 500))) pending.options!.push({ id: formId(), label: text.slice(0, 500) });
      } else if (b.type === "table") {
        flush();
        const rows = (b.content as { rows?: { cells: unknown[] }[] } | undefined)?.rows ?? [];
        const header = rows[0]?.cells ?? [];
        for (let col = 0; col < header.length; col++) {
          const cell = header[col] as unknown;
          const title = inlineText(Array.isArray(cell) ? cell : (cell as { content?: unknown })?.content).trim();
          if (!title) continue;
          const values = [...new Set(rows.slice(1).map((r) => {
            const c = r.cells[col] as unknown;
            return inlineText(Array.isArray(c) ? c : (c as { content?: unknown })?.content).trim();
          }).filter(Boolean))];
          // A column with a few repeated values reads as a choice; otherwise a short answer.
          const choice = values.length >= 2 && values.length <= 12 && values.length < rows.length - 1;
          out.push(choice ? { id: formId(), type: "single_choice", title: title.slice(0, 500), options: values.map((label) => ({ id: formId(), label: label.slice(0, 500) })) } : { id: formId(), type: "short_text", title: title.slice(0, 500) });
        }
      } else if (b.type === "paragraph" && text.endsWith("?")) {
        flush();
        out.push({ id: formId(), type: "short_text", title: text.slice(0, 500) });
      } else if (b.type !== "paragraph" || text) {
        flush();
      }
      if (b.children?.length && b.type !== "table") visit(b.children);
      if (out.length >= FORM_LIMITS.questions) return;
    }
  };
  visit(blocks);
  flush();
  return out.slice(0, FORM_LIMITS.questions);
}

/** Stable JSON for comparing a draft with its published version. */
export function definitionKey(def: { title: string; description: string; questions: FormQuestion[]; settings: FormSettings }): string {
  return JSON.stringify([def.title, def.description, def.questions, def.settings]);
}

/** Whether a published form accepts a response right now, and why not. */
export function acceptingState(form: { status: string; responseCount: number; settings: FormSettings }, now: number): { open: boolean; reason: string | null } {
  if (form.status !== "published") return { open: false, reason: form.status === "closed" ? "This form is no longer accepting responses." : "This form isn't published yet." };
  const s = form.settings;
  if (s.opensAt && now < s.opensAt) return { open: false, reason: `This form opens on ${new Date(s.opensAt).toUTCString()}.` };
  if (s.closesAt && now >= s.closesAt) return { open: false, reason: "This form closed." };
  if (s.responseLimit && form.responseCount >= s.responseLimit) return { open: false, reason: "This form has reached its response limit." };
  return { open: true, reason: null };
}

/** Right-to-left when the text is mostly Arabic, Hebrew or another RTL script (title and description of a form). */
export function textDirection(...texts: (string | null | undefined)[]): "rtl" | "ltr" {
  const t = texts.filter(Boolean).join(" ");
  const rtl = (t.match(/[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/g) ?? []).length;
  const ltr = (t.match(/[A-Za-z\u00C0-\u024F\u0400-\u04FF]/g) ?? []).length;
  return rtl > ltr ? "rtl" : "ltr";
}
