import { describe, expect, it } from "vitest";
import { setup } from "../unit/harness";
import { expireDueAttempts, saveAttempt, startAttempt, submitAttempt } from "@/lib/domain/formRespond";

/**
 * The plan's load gate: 10,000 participants start, save and then all run out of time at the same
 * moment (nobody's browser is open). The deadline sweep must finish every attempt exactly once,
 * with exactly one scored response and one database row each, in bounded time.
 */
const N = 10_000;

describe("exam load", () => {
  it(`finishes ${N.toLocaleString("en")} simultaneous attempts exactly once`, { timeout: 120_000 }, async () => {
    const h = setup();
    const alice = h.as("user_alice");
    const { pageId, databaseId } = await alice<{ pageId: string; databaseId: string }>("forms.create", {
      title: "Final",
      questions: [{ id: "q", type: "single_choice", title: "Pick A", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], answerKey: { correct: ["a"] } }],
      settings: {
        access: "signed_in",
        quiz: { enabled: true, passPercent: 50, release: "manual", releaseAt: null, showScore: true, showCorrect: false, showExplanations: false, maxAttempts: 1, scoreSelection: "first", shuffleQuestions: false },
        exam: { enabled: true, durationMinutes: 10, minSubmitSeconds: null, graceSeconds: 30, cooldownMinutes: null, participants: "signed_in", approved: [], instructions: "", consent: null, requestFullscreen: false },
      },
    });
    const pub = await alice<{ link: string; version: number }>("forms.publish", { pageId });
    const token = pub.link.slice(3);
    const t0 = Date.UTC(2026, 11, 2, 9);
    const ids: string[] = [];
    for (let i = 0; i < N; i++) {
      const who = { id: `user_${i}`, name: `P${i}` };
      const { attempt } = (await h.db.transaction(() => startAttempt(h.db, h.storage, { token, version: pub.version }, who, t0))) as { attempt: { id: string } };
      ids.push(attempt.id);
      await h.db.transaction(() => saveAttempt(h.db, h.storage, { token, attemptId: attempt.id, revision: 0, answers: { q: i % 2 ? "a" : "b" } }, who, t0 + 60_000));
    }
    // Everyone runs out of time together; sweeps finish them in batches.
    const started = performance.now();
    const deadline = t0 + 10 * 60_000 + 31_000;
    let finished = 0;
    for (let round = 0; round < 100; round++) {
      const r = await h.db.transaction(() => expireDueAttempts(h.db, h.storage, deadline, 500));
      finished += r.expired;
      if (!r.expired) break;
    }
    const elapsed = performance.now() - started;
    expect(finished).toBe(N);
    // A late "submit" from a reconnecting browser returns the same receipt, never a second response.
    const late = (await h.db.transaction(() => submitAttempt(h.db, h.storage, { token, attemptId: ids[7], answers: { q: "a" } }, { id: "user_7", name: "P7" }, deadline + 5_000))) as { receipt: string; status: string };
    expect(late.status).toBe("expired");

    const responses = await h.db.list("formResponses", "user_alice", { field: "pageId", value: pageId });
    expect(responses).toHaveLength(N);
    expect(new Set(responses.map((r) => r.attemptId)).size).toBe(N);
    expect(new Set(responses.map((r) => r.recordId)).size).toBe(N);
    expect(responses.every((r) => r.recordId && !r.projectionError)).toBe(true);
    expect(responses.filter((r) => r.score?.passed).length).toBe(N / 2);
    expect(responses.find((r) => r.attemptId === ids[7])?._id).toBe(late.receipt);
    const rows = await h.db.list("pages", "user_alice", { field: "databaseId", value: databaseId });
    expect(rows.filter((r) => !r.parentId)).toHaveLength(N);
    expect(new Set(rows.map((r) => r.rank)).size).toBe(N);
    const attempts = await h.db.list("formAttempts", "user_alice", { field: "pageId", value: pageId });
    expect(attempts.every((a) => a.status === "expired" && a.autoSubmitted && a.responseId)).toBe(true);
    console.log(`exam load: ${N} attempts finished in ${Math.round(elapsed)} ms`);
    expect(elapsed).toBeLessThan(60_000);
  });
});
