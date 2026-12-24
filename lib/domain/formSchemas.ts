import { z } from "zod";
import { FILE_KINDS, FORM_LIMITS, QUESTION_TYPES } from "./forms";

/**
 * What the server accepts for forms and answers. Apart from lib/domain/forms.ts, which the form page
 * itself runs, so people answering a form don't download the validation library.
 */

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
