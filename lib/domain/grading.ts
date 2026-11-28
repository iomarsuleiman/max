import { LAYOUT_TYPES, OTHER_OPTION, answerText, sectionsOf, type FormAnswer, type FormAnswers, type FormQuestion, type QuizSettings } from "./forms";

/**
 * Quiz scoring. Deterministic and server-authoritative: the same answers, key and manual grades
 * always give the same score. Answer keys, explanations and rubrics never leave the server until
 * results are released (see publicQuestion and resultFor).
 */

export interface QuestionScore {
  points: number;
  max: number;
  /** true/false for objective questions, null while a person still has to grade it (or it isn't graded). */
  correct: boolean | null;
  /** Scored by a person. */
  manual: boolean;
  feedback?: string | null;
  gradedBy?: string | null;
  gradedAt?: number | null;
}

export interface Score {
  points: number;
  max: number;
  percent: number;
  /** null when the quiz has no passing score, or while grading is pending. */
  passed: boolean | null;
  /** needs_review: some answers wait for a person; graded: final. */
  status: "graded" | "needs_review";
  questions: Record<string, QuestionScore>;
  /** Increments every time the score is recomputed (regrade, manual grade). */
  revision: number;
  gradedAt: number;
}

export interface ManualGrade {
  points: number;
  feedback?: string | null;
  by: string | null;
  at: number;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Case, spacing, width and trailing punctuation don't make an accepted answer wrong. */
export function normalizeAnswer(s: string, caseSensitive = false): string {
  const t = s.normalize("NFKC").trim().replace(/\s+/g, " ").replace(/[.!?;:,]+$/, "");
  return caseSensitive ? t : t.toLocaleLowerCase();
}

/** Whether a question counts toward the score (it has a key, or a person grades it). */
export function isGraded(q: FormQuestion): boolean {
  if (LAYOUT_TYPES.has(q.type)) return false;
  if (q.type === "long_text" || q.manual) return true;
  const k = q.answerKey;
  if (!k) return false;
  return !!(k.correct?.length || k.accepted?.length || (k.value !== null && k.value !== undefined) || (k.rows && Object.keys(k.rows).length));
}

export const pointsOf = (q: FormQuestion) => (isGraded(q) ? (q.points ?? 1) : 0);

/** Scores one answer. Omitted answers get 0 and are never penalized. */
export function gradeQuestion(q: FormQuestion, value: FormAnswer | undefined, manual?: ManualGrade | null): QuestionScore {
  const max = pointsOf(q);
  if (!max && !isGraded(q)) return { points: 0, max: 0, correct: null, manual: false };
  const omitted = value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length) || (typeof value === "object" && !Array.isArray(value) && !Object.keys(value).length);
  if (q.type === "long_text" || q.manual) {
    if (manual) return { points: Math.max(0, Math.min(max, manual.points)), max, correct: manual.points >= max, manual: true, feedback: manual.feedback ?? null, gradedBy: manual.by, gradedAt: manual.at };
    // An unanswered manual question needs no reviewer: it scores 0.
    return omitted ? { points: 0, max, correct: false, manual: true } : { points: 0, max, correct: null, manual: true };
  }
  if (omitted) return { points: 0, max, correct: false, manual: false };
  const k = q.answerKey ?? {};
  const penalty = q.negative ?? 0;
  const wrong = (): QuestionScore => ({ points: penalty ? -penalty : 0, max, correct: false, manual: false });
  const right = (): QuestionScore => ({ points: max, max, correct: true, manual: false });
  switch (q.type) {
    case "single_choice":
    case "dropdown":
      return value !== OTHER_OPTION && (k.correct ?? []).includes(String(value)) ? right() : wrong();
    case "true_false":
      return (k.correct ?? []).includes(String(value)) ? right() : wrong();
    case "multiple_choice": {
      const picked = new Set(value as string[]);
      const correct = new Set(k.correct ?? []);
      const exact = picked.size === correct.size && [...picked].every((x) => correct.has(x));
      if (exact) return right();
      if (!q.partialCredit || !correct.size) return wrong();
      const hits = [...picked].filter((x) => correct.has(x)).length;
      const misses = picked.size - hits;
      return { points: round(Math.max(0, ((hits - misses) / correct.size) * max)), max, correct: false, manual: false };
    }
    case "grid": {
      const rows = k.rows ?? {};
      const keys = Object.keys(rows);
      const cells = value as Record<string, string>;
      const hits = keys.filter((r) => cells[r] === rows[r]).length;
      if (hits === keys.length) return right();
      if (!q.partialCredit || !keys.length) return wrong();
      return { points: round((hits / keys.length) * max), max, correct: false, manual: false };
    }
    case "number":
    case "scale":
    case "rating": {
      const n = typeof value === "number" ? value : Number(value);
      if (k.value === null || k.value === undefined) return wrong();
      return Math.abs(n - k.value) <= (k.tolerance ?? 0) + 1e-9 ? right() : wrong();
    }
    default: {
      const given = normalizeAnswer(String(value), k.caseSensitive);
      return (k.accepted ?? []).some((a) => normalizeAnswer(a, k.caseSensitive) === given) ? right() : wrong();
    }
  }
}

/**
 * Scores a response. Only questions on the respondent's path (and, in exams, assigned to the
 * attempt) count toward the maximum. A negative total is floored at 0.
 */
export function scoreResponse(
  questions: FormQuestion[],
  answers: FormAnswers,
  path: readonly string[],
  quiz: Pick<QuizSettings, "passPercent">,
  manual: Record<string, ManualGrade> = {},
  opts: { assigned?: ReadonlySet<string> | null; revision?: number; now: number },
): Score {
  const reached = new Set(path);
  const perQuestion: Record<string, QuestionScore> = {};
  let points = 0;
  let max = 0;
  let pending = false;
  for (const section of sectionsOf(questions)) {
    if (!reached.has(section.id)) continue;
    for (const q of section.questions) {
      if (!isGraded(q) || (opts.assigned && !opts.assigned.has(q.id))) continue;
      const s = gradeQuestion(q, answers[q.id], manual[q.id]);
      perQuestion[q.id] = s;
      points += s.points;
      max += s.max;
      if (s.manual && s.correct === null) pending = true;
    }
  }
  points = round(Math.max(0, points));
  const percent = max ? round((points / max) * 100) : 0;
  return {
    points,
    max: round(max),
    percent,
    passed: pending || quiz.passPercent === null ? null : percent >= quiz.passPercent,
    status: pending ? "needs_review" : "graded",
    questions: perQuestion,
    revision: opts.revision ?? 1,
    gradedAt: opts.now,
  };
}

/** Problems in a quiz's keys (shown in the builder, checked before publishing). */
export function quizProblems(questions: FormQuestion[]): { questionId: string; message: string }[] {
  const out: { questionId: string; message: string }[] = [];
  for (const q of questions) {
    if (LAYOUT_TYPES.has(q.type)) continue;
    const k = q.answerKey;
    if (k?.correct?.length && q.type !== "true_false") {
      const ids = new Set((q.options ?? []).map((o) => o.id));
      if (k.correct.some((c) => !ids.has(c))) out.push({ questionId: q.id, message: "The answer key points at an option that no longer exists." });
      if ((q.type === "single_choice" || q.type === "dropdown") && k.correct.length > 1) out.push({ questionId: q.id, message: "Only one option can be correct for a single-answer question." });
    }
    if (k?.rows && q.type === "grid") {
      const rows = new Set((q.rows ?? []).map((r) => r.id));
      const cols = new Set((q.columns ?? []).map((c) => c.id));
      if (Object.entries(k.rows).some(([r, c]) => !rows.has(r) || !cols.has(c))) out.push({ questionId: q.id, message: "The answer key uses a row or column that no longer exists." });
    }
    if (q.rubric?.length && q.points !== undefined && q.rubric.reduce((a, r) => a + r.points, 0) > q.points) out.push({ questionId: q.id, message: "The rubric is worth more than the question." });
  }
  return out;
}

/** What respondents may see of a question before results are released. */
export function publicQuestion(q: FormQuestion): FormQuestion {
  const { propertyId: _p, answerKey: _k, explanation: _e, rubric: _r, negative: _n, manual: _m, partialCredit: _c, points: _pts, ...rest } = q;
  // Points show only on questions that count (the key itself stays on the server).
  return isGraded(q) ? { ...rest, points: pointsOf(q) } : rest;
}

/** Whether a response's results are visible to its respondent now. */
export function released(quiz: QuizSettings, response: { releasedAt: number | null; score: Score | null }, now: number): boolean {
  return releaseTime(quiz, response, now) !== null;
}

/**
 * When a result became visible to its respondent, or null while it's hidden. The one rule for
 * respondents and organizers alike: an explicit release, else immediately once graded, else at the
 * scheduled time once graded. (`releasedAt` is stored only for explicit releases.)
 */
export function releaseTime(quiz: QuizSettings, response: { releasedAt: number | null; score: Score | null }, now: number): number | null {
  if (!response.score) return null;
  if (response.releasedAt !== null && response.releasedAt <= now) return response.releasedAt;
  if (response.score.status !== "graded") return null;
  if (quiz.release === "immediate") return response.score.gradedAt;
  if (quiz.release === "scheduled" && quiz.releaseAt !== null && now >= quiz.releaseAt) return Math.max(quiz.releaseAt, response.score.gradedAt);
  return null;
}

/** The respondent's view of their result, limited by the quiz's reveal settings. */
export function resultFor(questions: FormQuestion[], quiz: QuizSettings, response: { answers: FormAnswers; other: Record<string, string>; score: Score | null; releasedAt: number | null; submittedAt: number }, now: number) {
  const visible = released(quiz, response, now);
  if (!visible || !response.score) return { released: false as const, submittedAt: response.submittedAt, status: response.score?.status ?? "needs_review" };
  const s = response.score;
  return {
    released: true as const,
    submittedAt: response.submittedAt,
    status: s.status,
    ...(quiz.showScore ? { points: s.points, max: s.max, percent: s.percent, passed: s.passed } : {}),
    questions: questions
      .filter((q) => s.questions[q.id])
      .map((q) => {
        const qs = s.questions[q.id];
        return {
          id: q.id,
          title: q.title,
          yourAnswer: answerText(q, response.answers[q.id], response.other[q.id]),
          ...(quiz.showScore ? { points: qs.points, max: qs.max, correct: qs.correct } : {}),
          ...(quiz.showCorrect ? { correctAnswer: correctText(q) } : {}),
          ...(quiz.showExplanations && q.explanation ? { explanation: q.explanation } : {}),
          ...(qs.feedback ? { feedback: qs.feedback } : {}),
        };
      }),
  };
}

/** The answer key as text (released results, exports). */
export function correctText(q: FormQuestion): string | null {
  const k = q.answerKey;
  if (!k) return null;
  if (q.type === "true_false") return k.correct?.[0] === "true" ? "True" : k.correct?.[0] === "false" ? "False" : null;
  if (k.correct?.length) return k.correct.map((id) => q.options?.find((o) => o.id === id)?.label ?? "").filter(Boolean).join(", ");
  if (k.accepted?.length) return k.accepted.join(" / ");
  if (k.value !== null && k.value !== undefined) return k.tolerance ? `${k.value} ± ${k.tolerance}` : String(k.value);
  if (k.rows) return (q.rows ?? []).map((r) => `${r.label}: ${q.columns?.find((c) => c.id === k.rows![r.id])?.label ?? "—"}`).join("; ");
  return null;
}

/** The score that counts for a person across attempts. */
export function selectScore(scores: { percent: number; points: number; submittedAt: number }[], rule: QuizSettings["scoreSelection"]): { percent: number; points: number } | null {
  if (!scores.length) return null;
  const sorted = [...scores].sort((a, b) => a.submittedAt - b.submittedAt);
  if (rule === "first") return sorted[0];
  if (rule === "latest") return sorted[sorted.length - 1];
  if (rule === "best") return sorted.reduce((a, b) => (b.percent > a.percent ? b : a));
  return { percent: round(sorted.reduce((a, b) => a + b.percent, 0) / sorted.length), points: round(sorted.reduce((a, b) => a + b.points, 0) / sorted.length) };
}

/** A stable pseudo-random order for one attempt (questions and options). */
export function seededShuffle<T>(items: readonly T[], seed: string): T[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    const j = ((h >>> 0) % (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Exams: the questions one attempt gets (every question, except sections that pick a random few). */
export function assignQuestions(questions: FormQuestion[], seed: string): string[] {
  const out: string[] = [];
  for (const section of sectionsOf(questions)) {
    const answerable = section.questions.filter((q) => !LAYOUT_TYPES.has(q.type));
    const chosen = section.pick && section.pick < answerable.length ? seededShuffle(answerable, `${seed}:${section.id}`).slice(0, section.pick) : answerable;
    out.push(...chosen.map((q) => q.id));
  }
  return out;
}
