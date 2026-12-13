import { describe, expect, it } from "vitest";
import { setup } from "../unit/harness";
import { MemoryDb } from "@/lib/domain/memoryDb";
import { execute } from "@/lib/domain/ops";
import { loadPublicForm, submitPublicForm } from "@/lib/domain/formRespond";

/** Scale gates: 1,000-question forms and charts over 100,000 rows stay fast and exact. */
describe("scale", () => {
  it("handles a 1,000-question form end to end", { timeout: 60_000 }, async () => {
    const h = setup();
    const alice = h.as("user_alice");
    const questions = Array.from({ length: 1000 }, (_, i) => (i % 100 === 0 && i ? { id: `s${i}`, type: "section", title: `Part ${i / 100}` } : { id: `q${i}`, type: "single_choice", title: `Question ${i}`, options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], answerKey: { correct: ["a"] } }));
    let t = performance.now();
    const { pageId } = await alice<{ pageId: string }>("forms.create", { title: "Long", questions, settings: { quiz: { enabled: true, passPercent: null, release: "immediate", releaseAt: null, showScore: true, showCorrect: false, showExplanations: false, maxAttempts: null, scoreSelection: "best", shuffleQuestions: false } } });
    const pub = await alice<{ link: string; version: number }>("forms.publish", { pageId });
    const publishMs = performance.now() - t;
    const token = pub.link.slice(3);
    const answers = Object.fromEntries(questions.filter((q) => q.type !== "section").map((q, i) => [q.id, i % 4 ? "a" : "b"]));
    t = performance.now();
    const r = await h.db.transaction(() => submitPublicForm(h.db, h.storage, { token, version: pub.version, submissionKey: "long_attempt_1", answers }, null, Date.UTC(2026, 11, 4)));
    const submitMs = performance.now() - t;
    const answered = Object.keys(answers).length;
    expect(r.result).toMatchObject({ released: true, max: answered, points: answered - Math.ceil(answered / 4) });
    t = performance.now();
    const s = await alice<{ questions: unknown[] }>("forms.summary", { pageId });
    const summaryMs = performance.now() - t;
    expect(s.questions).toHaveLength(answered);
    // Past the database's 60 columns, answers share one "More answers" column; the official answers stay complete.
    const state = await alice<{ database: { _id: string; properties: { id: string; name: string }[] } }>("forms.get", { pageId });
    expect(state.database.properties.length).toBeLessThanOrEqual(60);
    const more = state.database.properties.find((p) => p.name === "More answers")!;
    const rows = await alice<{ records: { values: Record<string, string> }[] }>("databases.query", { databaseId: state.database._id });
    expect(rows.records[0].values[more.id]).toContain("Question 54: A");
    const [resp] = await h.db.list("formResponses", "user_alice", { field: "pageId", value: pageId });
    expect(Object.keys(resp.answers)).toHaveLength(answered);
    expect(JSON.stringify(await loadPublicForm(h.db, token, null, Date.UTC(2026, 11, 4))).length).toBeLessThan(400_000);
    console.log(`1,000-question form: publish ${Math.round(publishMs)} ms, submit+score ${Math.round(submitMs)} ms, summary ${Math.round(summaryMs)} ms`);
    expect(submitMs).toBeLessThan(2_000);
  });

  it("charts 100,000 rows exactly and quickly", { timeout: 120_000 }, async () => {
    const db = new MemoryDb();
    const OWNER = "user_alice";
    const run = <T,>(op: string, args: Record<string, unknown>) => db.transaction(() => execute(op, args, { db, storage: null, ownerId: OWNER, now: Date.UTC(2026, 11, 4), source: "ui" })) as Promise<T>;
    const { database } = await run<{ database: { _id: string; properties: { id: string; name: string; options?: { id: string; name: string }[] }[] } }>("databases.create", { title: "Big" });
    const schema = await run<{ properties: { id: string; name: string; options?: { id: string }[] }[] }>("databases.get", { databaseId: database._id });
    const status = schema.properties.find((p) => p.name === "Status")!;
    const value = (await run<{ property: { id: string } }>("properties.add", { databaseId: database._id, name: "Value", type: "number" })).property.id;
    // Rows are inserted directly (this measures the chart, not 100k separate writes).
    const N = 100_000;
    const expected = new Map<string, number>();
    await db.transaction(async () => {
      for (let i = 0; i < N; i++) {
        const opt = status.options![i % 3].id;
        expected.set(opt, (expected.get(opt) ?? 0) + i);
        await db.insert("pages", { ownerId: OWNER, kind: "page", parentId: null, databaseId: database._id, title: `Row ${i}`, icon: null, cover: null, rank: `r${String(i).padStart(7, "0")}`, favoriteRank: null, archivedAt: null, archivedRootId: null, lastOpenedAt: null, fullWidth: false, smallText: false, locked: false, isTemplate: false, createdAt: i, updatedAt: i, values: { [status.id]: opt, [value]: i } });
      }
    });
    const t = performance.now();
    const charts = await Promise.all(Array.from({ length: 5 }, () => run<{ groups: { key: string; value: number }[]; rows: number }>("analytics.query", { databaseId: database._id, groupBy: status.id, aggregate: "sum", valueProperty: value })));
    const perChart = (performance.now() - t) / charts.length;
    expect(charts[0].rows).toBe(N);
    expect(Object.fromEntries(charts[0].groups.map((g) => [g.key, g.value]))).toEqual(Object.fromEntries(expected));
    console.log(`100,000-row chart: ${Math.round(perChart)} ms per chart (5 concurrent)`);
    expect(perChart).toBeLessThan(5_000);
  });
});
