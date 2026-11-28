import { describe, expect, it } from "vitest";
import { setup } from "./harness";
import type { FormQuestion } from "@/lib/domain/forms";
import { assignQuestions, gradeQuestion, normalizeAnswer, scoreResponse } from "@/lib/domain/grading";
import { expireDueAttempts, loadPublicForm, loadResult, logAttemptEvent, saveAttempt, startAttempt, submitAttempt, submitPublicForm } from "@/lib/domain/formRespond";

const q = (over: Partial<FormQuestion> & Pick<FormQuestion, "id" | "type">): FormQuestion => ({ title: over.id, ...over });
const opts = (...ids: string[]) => ids.map((id) => ({ id, label: id.toUpperCase() }));

/** A small quiz covering every kind of scoring. */
const QUIZ: FormQuestion[] = [
  q({ id: "capital", type: "single_choice", options: opts("paris", "rome", "oslo"), answerKey: { correct: ["paris"] }, points: 2, negative: 1, explanation: "Paris has been the capital since 987." }),
  q({ id: "primes", type: "multiple_choice", options: opts("two", "three", "four", "five"), answerKey: { correct: ["two", "three", "five"] }, points: 3, partialCredit: true }),
  q({ id: "word", type: "short_text", answerKey: { accepted: ["Photosynthesis"] } }),
  q({ id: "pi", type: "number", answerKey: { value: 3.14, tolerance: 0.01 } }),
  q({ id: "tf", type: "true_false", answerKey: { correct: ["false"] } }),
  q({ id: "essay", type: "long_text", points: 5 }),
];

describe("scoring", () => {
  it("matches an independent oracle for every question kind", () => {
    // Oracle values worked out by hand from the rules: right = points, wrong = -negative, omitted = 0.
    const cases: [string, unknown, number, boolean | null][] = [
      ["capital", "paris", 2, true],
      ["capital", "rome", -1, false],
      ["capital", undefined, 0, false],
      ["primes", ["two", "three", "five"], 3, true],
      ["primes", ["two", "three"], 2, false], // 2 of 3 right, none wrong: 2/3 × 3
      ["primes", ["two", "four"], 0, false], // 1 right − 1 wrong = 0
      ["word", "  photosynthesis. ", 1, true],
      ["word", "photo synthesis", 0, false],
      ["pi", 3.149, 1, true],
      ["pi", 3.16, 0, false],
      ["tf", false, 1, true],
      ["tf", true, 0, false],
    ];
    for (const [id, value, points, correct] of cases) {
      const r = gradeQuestion(QUIZ.find((x) => x.id === id)!, value as never);
      expect([id, r.points, r.correct]).toEqual([id, points, correct]);
    }
    expect(normalizeAnswer("ＡＢＣ  def!")).toBe("abc def");
  });

  it("waits for a person on essays, floors totals at zero and computes pass/fail", () => {
    const now = Date.UTC(2026, 10, 28);
    const pending = scoreResponse(QUIZ, { capital: "rome", essay: "Because…" }, ["start"], { passPercent: 50 }, {}, { now });
    expect(pending).toMatchObject({ status: "needs_review", passed: null, points: 0, max: 13 });
    const graded = scoreResponse(QUIZ, { capital: "paris", primes: ["two", "three", "five"], word: "photosynthesis", pi: 3.14, tf: false, essay: "x" }, ["start"], { passPercent: 50 }, { essay: { points: 4, by: "t", at: now } }, { now });
    expect(graded).toMatchObject({ status: "graded", points: 12, max: 13, percent: 92.31, passed: true });
    // An unanswered essay needs no reviewer.
    expect(scoreResponse(QUIZ, { capital: "paris" }, ["start"], { passPercent: null }, {}, { now }).status).toBe("graded");
  });

  it("assigns pools deterministically per attempt", () => {
    const pool = [q({ id: "s", type: "section", pick: 2 }), ...["a", "b", "c", "d", "e"].map((id) => q({ id, type: "short_text" }))];
    const one = assignQuestions(pool, "seed-1");
    expect(one).toHaveLength(2);
    expect(assignQuestions(pool, "seed-1")).toEqual(one);
    const seen = new Set(Array.from({ length: 40 }, (_, i) => assignQuestions(pool, `seed-${i}`).join()));
    expect(seen.size).toBeGreaterThan(3);
  });
});

async function quizWorld(settings: Record<string, unknown>, questions: FormQuestion[] = QUIZ) {
  const h = setup();
  const alice = h.as("user_alice");
  const { pageId, databaseId } = await alice<{ pageId: string; databaseId: string }>("forms.create", { title: "Science quiz", questions, settings });
  const pub = await alice<{ link: string; version: number }>("forms.publish", { pageId });
  const token = pub.link.slice(3);
  let now = Date.UTC(2026, 10, 28, 9);
  const tick = (ms = 1000) => (now += ms);
  const submit = (answers: Record<string, unknown>, who: { id: string; name: string; email?: string } | null = null) =>
    h.db.transaction(() => submitPublicForm(h.db, h.storage, { token, version: pub.version, submissionKey: `k_${tick()}`, answers }, who, now));
  const call = <T,>(fn: (db: typeof h.db, ...rest: never[]) => Promise<T>, input: Record<string, unknown>, who: { id: string; name: string; email?: string } | null) =>
    h.db.transaction(() => (fn as (db: typeof h.db, s: typeof h.storage | unknown, raw: unknown, who: unknown, now: number) => Promise<T>)(h.db, h.storage, { token, version: pub.version, ...input }, who, now));
  return { h, alice, pageId, databaseId, token, version: pub.version, submit, tick, at: () => now, call };
}

describe("quizzes", () => {
  it("never sends answer keys before release, and scores on the server", async () => {
    const { h, token, submit, at } = await quizWorld({ quiz: { enabled: true, passPercent: 60, release: "immediate", releaseAt: null, showScore: true, showCorrect: true, showExplanations: true, maxAttempts: null, scoreSelection: "best", shuffleQuestions: false } });
    const live = JSON.stringify(await loadPublicForm(h.db, token, null, at()));
    for (const secret of ["answerKey", "Paris has been", "photosynthesis", "3.14", "negative", "partialCredit"]) expect(live).not.toContain(secret);
    // A client can't send its own score: unknown fields are dropped, answers are scored by the server.
    const r = await submit({ capital: "paris", primes: ["two", "three", "five"], word: "Photosynthesis", pi: 3.14, tf: false });
    // The unanswered essay still counts toward the maximum (it scores 0 without review).
    expect(r.result).toMatchObject({ released: true, points: 8, max: 13, percent: 61.54, passed: true });
    const res = r.result as { questions: { id: string; explanation?: string; correctAnswer?: string | null }[] };
    expect(res.questions.find((x) => x.id === "capital")).toMatchObject({ correctAnswer: "PARIS", explanation: "Paris has been the capital since 987." });
    // The private result key works only for its own form.
    expect((await loadResult(h.db, token, r.resultKey!, at())).released).toBe(true);
    await expect(loadResult(h.db, token, "Z".repeat(32), at())).rejects.toThrow(/doesn't exist/);
  });

  it("holds results until released, grades essays by hand and keeps grade history", async () => {
    const { h, alice, pageId, databaseId, token, submit, at } = await quizWorld({ quiz: { enabled: true, passPercent: 50, release: "manual", releaseAt: null, showScore: true, showCorrect: false, showExplanations: false, maxAttempts: null, scoreSelection: "best", shuffleQuestions: false } });
    const r = await submit({ capital: "paris", essay: "Light becomes sugar." });
    // Embargoed: no score at all, before or after grading, until release.
    expect(r.result).toEqual({ released: false, submittedAt: at(), status: "needs_review" });
    const queue = await alice<{ responses: { _id: string }[] }>("forms.responses", { pageId, needsReview: true });
    expect(queue.responses.map((x) => x._id)).toEqual([r.receipt]);
    // An assistant's grade is a draft until a person approves.
    const mcp = h.as("user_alice", "mcp");
    await mcp("forms.grade", { pageId, responseId: r.receipt, grades: [{ questionId: "essay", points: 5 }] });
    expect((await alice<{ responses: { score: { status: string } }[] }>("forms.responses", { pageId })).responses[0].score.status).toBe("needs_review");
    await expect(alice("forms.grade", { pageId, responseId: r.receipt, grades: [{ questionId: "essay", points: 9 }] })).rejects.toThrow(/at most 5/);
    await expect(alice("forms.grade", { pageId, responseId: r.receipt, grades: [{ questionId: "capital", points: 2 }] })).rejects.toThrow(/graded by a person/);
    await alice("forms.grade", { pageId, responseId: r.receipt, grades: [{ questionId: "essay", points: 3, feedback: "Good start." }] });
    expect((await loadResult(h.db, token, r.resultKey!, at())).released).toBe(false);
    const rel = await alice<{ released: number }>("forms.release", { pageId });
    expect(rel.released).toBe(1);
    const shown = await loadResult(h.db, token, r.resultKey!, at());
    expect(shown).toMatchObject({ released: true, points: 5, max: 13 });
    // Correct answers stay hidden when the quiz doesn't reveal them.
    expect(JSON.stringify(shown)).not.toContain("correctAnswer");
    // The row mirrors the official score.
    const schema = await alice<{ properties: { id: string; name: string }[] }>("databases.get", { databaseId });
    const rows = await alice<{ records: { values: Record<string, unknown> }[] }>("databases.query", { databaseId });
    expect(rows.records[0].values[schema.properties.find((p) => p.name === "Score")!.id]).toBe(5);
    // Regrading after a key change keeps the earlier score in history.
    const { form } = await alice<{ form: { questions: FormQuestion[] } }>("forms.get", { pageId });
    await alice("forms.update", { pageId, questions: form.questions.map((x) => (x.id === "capital" ? { ...x, points: 4 } : x)) });
    await alice("forms.publish", { pageId });
    await alice("forms.regrade", { pageId });
    const after = h.db.list("formResponses", "user_alice", { field: "pageId", value: pageId });
    const row = (await after)[0];
    expect(row.score).toMatchObject({ points: 7, max: 15 });
    expect(row.gradeHistory!.map((g) => g.points)).toEqual([2, 2, 5]);
  });

  it("limits attempts and picks the counted score", async () => {
    const { alice, pageId, submit } = await quizWorld({ access: "signed_in", quiz: { enabled: true, passPercent: null, release: "immediate", releaseAt: null, showScore: true, showCorrect: false, showExplanations: false, maxAttempts: 2, scoreSelection: "best", shuffleQuestions: false } }, QUIZ.slice(0, 1));
    const bob = { id: "user_bob", name: "Bob" };
    await submit({ capital: "rome" }, bob);
    await submit({ capital: "paris" }, bob);
    await expect(submit({ capital: "paris" }, bob)).rejects.toThrow(/all 2 attempts/);
    const p = await alice<{ people: { name: string; counted: { percent: number } }[] }>("forms.participants", { pageId });
    expect(p.people).toEqual([expect.objectContaining({ name: "Bob", counted: expect.objectContaining({ percent: 100 }) })]);
  });
});

const EXAM_QUIZ = { enabled: true, passPercent: 50, release: "manual", releaseAt: null, showScore: true, showCorrect: false, showExplanations: false, maxAttempts: 1, scoreSelection: "best", shuffleQuestions: true };
const exam = (over: Record<string, unknown> = {}) => ({ enabled: true, durationMinutes: 30, minSubmitSeconds: null, graceSeconds: 30, cooldownMinutes: null, participants: "approved", approved: ["bob@example.com"], instructions: "No notes.", consent: "I'll work alone.", requestFullscreen: true, ...over });
const bob = { id: "user_bob", name: "Bob", email: "Bob@Example.com" };
const eve = { id: "user_eve", name: "Eve", email: "eve@example.com" };

describe("exams", () => {
  it("enforces sign-in, the participant list and consent, and resumes one active attempt", async () => {
    const w = await quizWorld({ quiz: EXAM_QUIZ, exam: exam() }, QUIZ.slice(0, 3));
    await expect(w.call(startAttempt as never, {}, null)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    await expect(w.call(startAttempt as never, { consent: true }, eve)).rejects.toThrow(/participant list/);
    await expect(w.call(startAttempt as never, {}, bob)).rejects.toThrow(/Accept the statement/);
    // Exams are only answered through attempts.
    await expect(w.submit({ capital: "paris" }, bob)).rejects.toThrow(/Start the exam/);
    const first = await w.call<{ attempt: { id: string; deadline: number }; resumed: boolean }>(startAttempt as never, { consent: true }, bob);
    expect(first.attempt.deadline).toBe(w.at() + 30 * 60_000);
    w.tick(5_000);
    const again = await w.call<{ attempt: { id: string }; resumed: boolean }>(startAttempt as never, { consent: true }, bob);
    expect(again).toMatchObject({ resumed: true, attempt: { id: first.attempt.id } });
    // Someone else can't touch Bob's attempt.
    await expect(w.call(saveAttempt as never, { attemptId: first.attempt.id, revision: 0, answers: {} }, { id: "user_eve", name: "Eve" })).rejects.toThrow(/doesn't exist/);
  });

  it("saves revision-safely and auto-submits the last saved answers at the deadline", async () => {
    const w = await quizWorld({ quiz: EXAM_QUIZ, exam: exam({ participants: "signed_in", consent: null }) }, QUIZ.slice(0, 3));
    const { attempt } = await w.call<{ attempt: { id: string } }>(startAttempt as never, {}, bob);
    const saved = await w.call<{ revision: number }>(saveAttempt as never, { attemptId: attempt.id, revision: 0, answers: { capital: "paris" } }, bob);
    expect(saved.revision).toBe(1);
    // A stale tab can't overwrite newer answers.
    await expect(w.call(saveAttempt as never, { attemptId: attempt.id, revision: 0, answers: { capital: "rome" } }, bob)).rejects.toMatchObject({ code: "CONFLICT" });
    await w.call(logAttemptEvent as never, { attemptId: attempt.id, kind: "hidden" }, bob);
    // Past the deadline and the grace period, nothing new is accepted; the sweep submits what was saved.
    w.tick(30 * 60_000 + 31_000);
    await expect(w.call(saveAttempt as never, { attemptId: attempt.id, revision: 1, answers: { capital: "rome" } }, bob)).rejects.toThrow(/Time is up/);
    const finished = await w.call<{ status: string; autoSubmitted: boolean; receipt: string }>(submitAttempt as never, { attemptId: attempt.id, answers: { capital: "rome", word: "late" } }, bob);
    expect(finished).toMatchObject({ status: "expired", autoSubmitted: true });
    const responses = await w.h.db.list("formResponses", "user_alice", { field: "pageId", value: w.pageId });
    expect(responses).toHaveLength(1);
    expect(responses[0].answers).toEqual({ capital: "paris" });
    const monitor = await w.alice<{ attempts: { status: string; signals: { leftTab: number } }[] }>("forms.attempts", { pageId: w.pageId });
    expect(monitor.attempts[0]).toMatchObject({ status: "expired", signals: { leftTab: 1 } });
    // One attempt only.
    await expect(w.call(startAttempt as never, {}, bob)).rejects.toThrow(/already taken/);
  });

  it("finishes exactly once, honors minimum time, extensions, cooldowns and organizer actions", async () => {
    const w = await quizWorld({ quiz: { ...EXAM_QUIZ, maxAttempts: 3 }, exam: exam({ participants: "signed_in", consent: null, minSubmitSeconds: 60, cooldownMinutes: 10 }) }, QUIZ.slice(0, 3));
    const { attempt } = await w.call<{ attempt: { id: string } }>(startAttempt as never, {}, bob);
    await expect(w.call(submitAttempt as never, { attemptId: attempt.id, answers: { capital: "paris" } }, bob)).rejects.toThrow(/more seconds/);
    await w.alice("forms.extendAttempt", { pageId: w.pageId, attemptId: attempt.id, minutes: 15, reason: "Accommodation" });
    w.tick(40 * 60_000);
    // Still inside the extended deadline.
    const done = await w.call<{ status: string; receipt: string }>(submitAttempt as never, { attemptId: attempt.id, revision: 0, answers: { capital: "paris" } }, bob);
    expect(done.status).toBe("submitted");
    const twice = await w.call<{ receipt: string }>(submitAttempt as never, { attemptId: attempt.id, answers: { capital: "rome" } }, bob);
    expect(twice.receipt).toBe(done.receipt);
    await expect(w.call(startAttempt as never, {}, bob)).rejects.toThrow(/start another attempt at/);
    w.tick(11 * 60_000);
    const second = await w.call<{ attempt: { id: string } }>(startAttempt as never, {}, bob);
    await w.alice("forms.endAttempt", { pageId: w.pageId, attemptId: second.attempt.id, mode: "void", reason: "Wrong person", confirm: true });
    w.tick(11 * 60_000);
    const third = await w.call<{ attempt: { id: string } }>(startAttempt as never, {}, bob);
    await w.call(saveAttempt as never, { attemptId: third.attempt.id, revision: 0, answers: { word: "photosynthesis" } }, bob);
    await w.alice("forms.endAttempt", { pageId: w.pageId, attemptId: third.attempt.id, mode: "submit", confirm: true });
    const all = await w.h.db.list("formResponses", "user_alice", { field: "pageId", value: w.pageId });
    expect(all).toHaveLength(2);
    const log = (await w.alice<{ attempts: { log: { action: string }[] }[] }>("forms.attempts", { pageId: w.pageId })).attempts.flatMap((a) => a.log.map((l) => l.action)).sort();
    expect(log).toEqual(["ended", "extended", "voided"]);
  });

  it("the sweep finishes abandoned attempts with no browser open", async () => {
    const w = await quizWorld({ quiz: EXAM_QUIZ, exam: exam({ participants: "signed_in", consent: null, durationMinutes: 5 }) }, QUIZ.slice(0, 1));
    const { attempt } = await w.call<{ attempt: { id: string } }>(startAttempt as never, {}, bob);
    await w.call(saveAttempt as never, { attemptId: attempt.id, revision: 0, answers: { capital: "paris" } }, bob);
    expect((await w.h.db.transaction(() => expireDueAttempts(w.h.db, w.h.storage, w.at() + 60_000))).expired).toBe(0);
    expect((await w.h.db.transaction(() => expireDueAttempts(w.h.db, w.h.storage, w.at() + 6 * 60_000))).expired).toBe(1);
    const responses = await w.h.db.list("formResponses", "user_alice", { field: "pageId", value: w.pageId });
    expect(responses.map((r) => [r.answers, r.score?.points])).toEqual([[{ capital: "paris" }, 2]]);
  });
});

describe("quiz & exam templates", () => {
  it("installs the knowledge quiz with working keys: take it, auto-score, hand-grade, release", async () => {
    const h = setup();
    const alice = h.as("user_alice");
    const { id } = await alice<{ id: string }>("gallery.install", { key: "knowledge-quiz" });
    const [formPage] = (await alice<{ pages: { _id: string }[] }>("pages.children", { parentId: id })).pages;
    const pub = await alice<{ link: string; version: number }>("forms.publish", { pageId: formPage._id });
    const token = pub.link.slice(3);
    const now = Date.UTC(2026, 10, 29);
    const live = await loadPublicForm(h.db, token, null, now);
    const byTitle = (t: string) => live.form.questions.find((x) => x.title.startsWith(t))!;
    const opt = (t: string, label: string) => byTitle(t).options!.find((o) => o.label === label)!.id;
    const r = await h.db.transaction(() =>
      submitPublicForm(h.db, h.storage, {
        token,
        version: pub.version,
        submissionKey: "tpl_quiz_0001",
        answers: {
          [byTitle("Which planet").id]: opt("Which planet", "Mercury"),
          [byTitle("Which of these").id]: [opt("Which of these", "Helium"), opt("Which of these", "Neon")],
          [byTitle("Sound travels").id]: true,
          [byTitle("What process").id]: "Photosynthesis",
          [byTitle("What is the boiling").id]: 100,
          [byTitle("In two or three").id]: "Rayleigh scattering of shorter wavelengths.",
        },
      }, null, now),
    );
    // 1 + 2 (two of three noble gases) + 1 + 2 + 1 = 7 of 12; the essay waits for a reviewer.
    expect(r.result).toMatchObject({ released: false, status: "needs_review" });
    await alice("forms.grade", { pageId: formPage._id, responseId: r.receipt, grades: [{ questionId: byTitle("In two or three").id, points: 4 }] });
    const shown = await loadResult(h.db, token, r.resultKey!, now);
    expect(shown).toMatchObject({ released: true, points: 11, max: 12, passed: true });
  });
});

describe("inbox notices (never email)", () => {
  it("tells organizers about reviews and respondents about results, exam endings and start times", async () => {
    const { runScheduledNotices } = await import("@/lib/domain/formNotices");
    const w = await quizWorld({ access: "signed_in", quiz: { ...EXAM_QUIZ, maxAttempts: null, shuffleQuestions: false } }, QUIZ);
    const inbox = async (who: string) => (await w.h.as(who)<{ notifications: { kind: string; title: string; href?: string | null; scope: string | null }[] }>("inbox.list", {})).notifications;
    const r = await w.submit({ capital: "paris", essay: "Light → sugar" }, bob);
    expect((await inbox("user_alice")).map((n) => n.title)).toEqual(["New answers wait for your review"]);
    await w.alice("forms.grade", { pageId: w.pageId, responseId: r.receipt, grades: [{ questionId: "essay", points: 5 }] });
    expect(await inbox("user_bob")).toEqual([]);
    await w.alice("forms.release", { pageId: w.pageId });
    const bobs = await inbox("user_bob");
    expect(bobs).toEqual([expect.objectContaining({ kind: "assessments", href: `/f/${w.token}`, scope: null })]);
    expect(bobs[0].title).toMatch(/results for “Science quiz” are ready/);

    // Exams: an auto-submitted attempt tells its participant; approved ids hear before it opens.
    const opensAt = w.at() + 60 * 60_000;
    const x = await quizWorld({ quiz: EXAM_QUIZ, exam: exam({ approved: ["user_bob", "nobody@example.com"], consent: null, durationMinutes: 5 }), opensAt }, QUIZ.slice(0, 1));
    expect((await x.h.db.transaction(() => runScheduledNotices(x.h.db, opensAt - 30 * 60_000))).sent).toBe(0);
    expect((await x.h.db.transaction(() => runScheduledNotices(x.h.db, opensAt - 10 * 60_000))).sent).toBe(1);
    expect((await x.h.db.transaction(() => runScheduledNotices(x.h.db, opensAt - 5 * 60_000))).sent).toBe(0);
    x.tick(opensAt - x.at() + 1000);
    await x.call(startAttempt as never, {}, bob);
    await x.h.db.transaction(() => expireDueAttempts(x.h.db, x.h.storage, x.at() + 10 * 60_000));
    const titles = (await x.h.as("user_bob")<{ notifications: { title: string }[] }>("inbox.list", {})).notifications.map((n) => n.title);
    expect(titles).toEqual(expect.arrayContaining(["“Science quiz” starts soon", "Time's up on “Science quiz”"]));
    // Nothing about forms, quizzes or exams is ever queued as email.
    expect(await w.h.db.findBy("emails", "status", "pending")).toEqual([]);
    expect(await x.h.db.findBy("emails", "status", "pending")).toEqual([]);
  });
});
