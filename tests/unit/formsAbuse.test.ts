import { describe, expect, it } from "vitest";
import { setup } from "./harness";
import { MaxError } from "@/lib/domain/errors";
import { listOps } from "@/lib/domain/ops";
import { executeShared } from "@/lib/domain/sharing";
import { loadPublicForm, loadResult, logAttemptEvent, saveAttempt, startAttempt, submitAttempt, submitPublicForm } from "@/lib/domain/formRespond";

/**
 * Abuse simulation for forms, quizzes and exams (deterministic seeds, independent checks):
 * spam bursts, replays, forged ids, tampered scores and clocks, answer-key extraction,
 * revoked access, cross-workspace reads and aggregate side channels. Then a fuzz pass over every
 * forms/analytics operation: hostile inputs only ever produce typed errors, never crashes or
 * changes to someone else's data.
 */

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 2 ** 32);
}

const QUIZ = { enabled: true, passPercent: 50, release: "manual", releaseAt: null, showScore: true, showCorrect: true, showExplanations: true, maxAttempts: 1, scoreSelection: "first", shuffleQuestions: false };
const EXAM = { enabled: true, durationMinutes: 10, minSubmitSeconds: null, graceSeconds: 5, cooldownMinutes: null, participants: "approved", approved: ["user_bob"], instructions: "", consent: null, requestFullscreen: false };
const QUESTIONS = [
  { id: "q1", type: "single_choice", title: "Capital", options: [{ id: "a", label: "Paris" }, { id: "b", label: "Rome" }], answerKey: { correct: ["a"] }, explanation: "SECRET-EXPLANATION" },
  { id: "q2", type: "short_text", title: "Word", answerKey: { accepted: ["SECRET-ACCEPTED"] } },
];

async function world() {
  const h = setup();
  const alice = h.as("user_alice");
  const mallory = h.as("user_mallory");
  const { pageId, databaseId } = await alice<{ pageId: string; databaseId: string }>("forms.create", { title: "Quiz", questions: QUESTIONS, settings: { access: "signed_in", quiz: QUIZ, exam: EXAM } });
  const pub = await alice<{ link: string; version: number }>("forms.publish", { pageId });
  const token = pub.link.slice(3);
  let now = Date.UTC(2026, 11, 3, 9);
  const as = (id: string) => ({ id, name: id, email: `${id}@example.com` });
  const call = <T,>(fn: (...a: never[]) => Promise<T>, input: Record<string, unknown>, who: ReturnType<typeof as> | null) => h.db.transaction(() => (fn as (db: unknown, s: unknown, raw: unknown, who: unknown, now: number) => Promise<T>)(h.db, h.storage, { token, version: pub.version, ...input }, who, (now += 1000)));
  return { h, alice, mallory, pageId, databaseId, token, version: pub.version, call, as, tick: (ms: number) => (now += ms), at: () => now };
}

describe("abuse simulation", () => {
  it("never leaks keys, explanations or unreleased scores through any respondent path", async () => {
    const w = await world();
    const { attempt } = await w.call<{ attempt: { id: string } }>(startAttempt as never, {}, w.as("user_bob"));
    await w.call(saveAttempt as never, { attemptId: attempt.id, revision: 0, answers: { q1: "a", q2: "guess" } }, w.as("user_bob"));
    const done = await w.call<{ resultKey: string }>(submitAttempt as never, { attemptId: attempt.id }, w.as("user_bob"));
    const leaks = JSON.stringify([
      await loadPublicForm(w.h.db, w.token, w.as("user_bob"), w.at()),
      await loadPublicForm(w.h.db, w.token, null, w.at()),
      await loadResult(w.h.db, w.token, done.resultKey, w.at()),
      done,
    ]);
    for (const secret of ["SECRET-EXPLANATION", "SECRET-ACCEPTED", "answerKey", "\"points\":1,\"max\"", "percent"]) expect(leaks).not.toContain(secret);
  });

  it("refuses forged ids, replays, tampered scores and clocks", async () => {
    const w = await world();
    const bob = w.as("user_bob");
    const { attempt } = await w.call<{ attempt: { id: string } }>(startAttempt as never, {}, bob);
    // Forged/borrowed attempt ids act like missing ones.
    for (const forged of [attempt.id.replace(/.$/, "x"), "../../etc", "a".repeat(64)]) {
      await expect(w.call(saveAttempt as never, { attemptId: forged, revision: 0, answers: {} }, bob)).rejects.toBeInstanceOf(MaxError);
    }
    await expect(w.call(saveAttempt as never, { attemptId: attempt.id, revision: 0, answers: {} }, w.as("user_mallory"))).rejects.toThrow(/doesn't exist/);
    await expect(w.call(logAttemptEvent as never, { attemptId: attempt.id, kind: "<script>" }, bob)).rejects.toThrow(/Unknown event/);
    // A client can't send a score, a deadline or answers to questions it wasn't given.
    await w.call(saveAttempt as never, { attemptId: attempt.id, revision: 0, answers: { q1: "a", injected: "x" }, score: 999, deadline: 9e15 }, bob);
    w.tick(20 * 60_000);
    const late = await w.call<{ status: string; receipt: string }>(submitAttempt as never, { attemptId: attempt.id, answers: { q1: "b", q2: "SECRET-ACCEPTED" } }, bob);
    expect(late.status).toBe("expired");
    const [r] = await w.h.db.list("formResponses", "user_alice", { field: "pageId", value: w.pageId });
    expect(r.answers).toEqual({ q1: "a" });
    expect(r.score).toMatchObject({ points: 1, max: 2 });
    // Replaying the finish, or starting again, never makes a second response.
    await w.call(submitAttempt as never, { attemptId: attempt.id }, bob);
    await expect(w.call(startAttempt as never, {}, bob)).rejects.toThrow(/already taken/);
    expect(await w.h.db.list("formResponses", "user_alice", { field: "pageId", value: w.pageId })).toHaveLength(1);
    // Grades can't be pushed past the maximum or onto auto-scored questions by anyone.
    await expect(w.alice("forms.grade", { pageId: w.pageId, responseId: r._id, grades: [{ questionId: "q1", points: 5 }] })).rejects.toThrow(/graded by a person/);
  });

  it("keeps other workspaces out, including through charts and counts", async () => {
    const w = await world();
    // Every read and write on Alice's form fails for another account (creating one of their own is fine).
    const ops = listOps().filter((o) => (o.name.startsWith("forms.") && o.name !== "forms.create") || o.name === "analytics.query");
    for (const op of ops) {
      const args = { pageId: w.pageId, databaseId: w.databaseId, responseId: "x", attemptId: "x", uploadId: "x", format: "json", minutes: 1, mode: "void", grades: [{ questionId: "q1", points: 1 }], confirm: true, text: "title\nx", questions: QUESTIONS };
      await expect(w.mallory(op.name, args), op.name).rejects.toBeInstanceOf(MaxError);
    }
    // A viewer of one page can't chart a database that wasn't shared with them, even to count rows.
    const { page } = await w.alice<{ page: { _id: string } }>("pages.create", { title: "Shared note" });
    const { link } = await w.alice<{ link: { token: string } }>("shares.setLink", { pageId: page._id, level: "view" });
    await expect(w.h.db.transaction(() => executeShared("analytics.query", { databaseId: w.databaseId, chart: "number" }, { db: w.h.db, storage: w.h.storage, actor: { id: "user_mallory", name: "M", image: null }, now: w.at(), scopePageId: page._id, linkToken: link.token }))).rejects.toThrow(/isn't shared/);
    // Revoking the link stops a viewer who had access.
    await w.alice("shares.setLink", { pageId: w.databaseId, level: "view" });
    const dbLink = (await w.alice<{ link: { token: string } }>("shares.setLink", { pageId: w.databaseId, level: "view" })).link.token;
    const viewer = () => w.h.db.transaction(() => executeShared("analytics.query", { databaseId: w.databaseId, chart: "number" }, { db: w.h.db, storage: w.h.storage, actor: { id: "user_carol", name: "C", image: null }, now: w.at(), scopePageId: w.databaseId, linkToken: dbLink }));
    await viewer();
    await w.alice("shares.setLink", { pageId: w.databaseId, level: null });
    await expect(viewer()).rejects.toBeInstanceOf(MaxError);
  });

  it("holds spam bursts to the per-form budget and refuses replays of public submissions", async () => {
    const h = setup();
    const alice = h.as("user_alice");
    const { pageId } = await alice<{ pageId: string }>("forms.create", { title: "Poll", questions: [{ id: "q", type: "short_text", title: "Hi" }] });
    const pub = await alice<{ link: string; version: number }>("forms.publish", { pageId });
    const token = pub.link.slice(3);
    const t = Date.UTC(2026, 11, 3, 10);
    let accepted = 0;
    let limited = 0;
    for (let i = 0; i < 100; i++) {
      try {
        await h.db.transaction(() => submitPublicForm(h.db, h.storage, { token, version: pub.version, submissionKey: `spam_${String(i).padStart(4, "0")}`, answers: { q: "x" } }, null, t + i * 100));
        accepted++;
      } catch (err) {
        expect((err as MaxError).code).toBe("LIMIT");
        limited++;
      }
    }
    expect(accepted).toBe(30);
    expect(limited).toBe(70);
    // A replayed (identical) submission is the same response.
    const replay = await h.db.transaction(() => submitPublicForm(h.db, h.storage, { token, version: pub.version, submissionKey: "spam_0000", answers: { q: "changed" } }, null, t + 120_000));
    expect(replay.duplicate).toBe(true);
    expect((await h.db.list("formResponses", "user_alice", { field: "pageId", value: pageId })).length).toBe(30);
  });
});

describe("fuzzing forms and analytics operations", () => {
  it("answers hostile input with typed errors only, and never changes another workspace", async () => {
    const w = await world();
    const random = rng(20261203);
    const pick = <T,>(xs: T[]) => xs[Math.floor(random() * xs.length)];
    const values: unknown[] = [null, undefined, "", "x", "a".repeat(5000), -1, 0, 1e308, NaN, true, [], [null], {}, { __proto__: { polluted: true } }, "<img src=x onerror=alert(1)>", "../../", w.pageId, w.databaseId, "constructor"];
    const fields = ["pageId", "databaseId", "responseId", "attemptId", "uploadId", "questions", "settings", "answers", "grades", "format", "text", "minutes", "mode", "cursor", "limit", "groupBy", "aggregate", "chart", "filters", "confirm", "baseRevision", "title"];
    const before = JSON.stringify(await w.h.db.list("formResponses", "user_alice"));
    const ops = listOps().filter((o) => o.name.startsWith("forms.") || o.name === "analytics.query");
    let calls = 0;
    for (let round = 0; round < 40; round++) {
      for (const op of ops) {
        const args: Record<string, unknown> = {};
        for (let k = 0; k < 4; k++) args[pick(fields)] = pick(values);
        calls++;
        try {
          await w.mallory(op.name, args);
        } catch (err) {
          // Only domain errors (validation, not found, forbidden…), never an internal crash.
          expect(err, `${op.name} ${JSON.stringify(args).slice(0, 200)}`).toBeInstanceOf(MaxError);
          expect((err as MaxError).code).not.toBe("INTERNAL");
        }
      }
    }
    expect(calls).toBeGreaterThan(500);
    expect(JSON.stringify(await w.h.db.list("formResponses", "user_alice"))).toBe(before);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
