import { describe, expect, it } from "vitest";
import { setup } from "./harness";
import { MaxError } from "@/lib/domain/errors";
import { formProblems, questionsFromBlocks, questionsFromProperties, sectionsOf, validateAnswers, visitedSections, type FormQuestion } from "@/lib/domain/forms";
import { loadPublicForm, submitPublicForm } from "@/lib/domain/formRespond";
import { executeShared, ANONYMOUS } from "@/lib/domain/sharing";
import { GALLERY } from "@/lib/domain/gallery";
import { parseContent, type Block } from "@/lib/domain/blocks";

const q = (over: Partial<FormQuestion> & Pick<FormQuestion, "id" | "type">): FormQuestion => ({ title: over.id, ...over });

/** A form that branches: role → engineering or design section, both continue to the last one. */
const branching: FormQuestion[] = [
  q({ id: "name", type: "short_text", required: true }),
  q({ id: "role", type: "single_choice", required: true, options: [{ id: "eng", label: "Engineering", goTo: "s_eng" }, { id: "des", label: "Design", goTo: "s_des" }, { id: "none", label: "Neither", goTo: "submit" }] }),
  q({ id: "s_eng", type: "section", next: "s_end" }),
  q({ id: "lang", type: "multiple_choice", required: true, options: [{ id: "ts", label: "TypeScript" }, { id: "go", label: "Go" }], allowOther: true }),
  q({ id: "s_des", type: "section", next: "s_end" }),
  q({ id: "portfolio", type: "url", required: true }),
  q({ id: "s_end", type: "section" }),
  q({ id: "years", type: "number", validation: { min: 0, max: 60, integer: true } }),
];

describe("form model", () => {
  it("splits sections and follows branching for the answers given", () => {
    expect(sectionsOf(branching).map((s) => s.id)).toEqual(["start", "s_eng", "s_des", "s_end"]);
    expect(visitedSections(branching, { role: "eng" }).map((s) => s.id)).toEqual(["start", "s_eng", "s_end"]);
    expect(visitedSections(branching, { role: "des" }).map((s) => s.id)).toEqual(["start", "s_des", "s_end"]);
    expect(visitedSections(branching, { role: "none" }).map((s) => s.id)).toEqual(["start"]);
    expect(formProblems(branching)).toEqual([]);
  });

  it("refuses branching loops and dangling targets before publishing", () => {
    const loop = [...branching.slice(0, 6), q({ id: "s_end", type: "section", next: "s_eng" }), branching[7]];
    expect(formProblems(loop).some((p) => /could never end/.test(p.message))).toBe(true);
    const dangling = branching.map((x) => (x.id === "role" ? { ...x, options: [{ id: "eng", label: "Engineering", goTo: "gone" }] } : x));
    expect(formProblems(dangling).some((p) => /no longer exists/.test(p.message))).toBe(true);
    expect(formProblems([q({ id: "s", type: "section" })]).some((p) => /at least one question/.test(p.message))).toBe(true);
  });

  it("validates only the questions on the respondent's path", () => {
    const clean = validateAnswers(branching, { name: "Ada", role: "des", portfolio: "ada.dev", lang: ["go"], years: 7 });
    // The engineering answer was never reachable, so it is dropped.
    expect(clean.answers).toEqual({ name: "Ada", role: "des", portfolio: "https://ada.dev", years: 7 });
    expect(clean.path).toEqual(["start", "s_des", "s_end"]);
    // Required questions on the path must be answered.
    expect(() => validateAnswers(branching, { name: "Ada", role: "eng" })).toThrow(/required/);
    // Values must fit the question.
    expect(() => validateAnswers(branching, { name: "Ada", role: "none", years: 7.5 })).not.toThrow();
    expect(() => validateAnswers(branching, { name: "Ada", role: "eng", lang: ["ts"], years: 7.5 })).toThrow(/whole number/);
    expect(() => validateAnswers(branching, { name: "Ada", role: "eng", lang: ["rust"] })).toThrow(/Choose from/);
    expect(() => validateAnswers(branching, { name: "Ada", role: "eng", lang: ["__other"] })).toThrow(/other answer/);
    expect(validateAnswers(branching, { name: "Ada", role: "eng", lang: ["__other"] }, { lang: "Rust" }).other).toEqual({ lang: "Rust" });
    // An option id that doesn't exist can't steer branching.
    expect(() => validateAnswers(branching, { name: "Ada", role: "bogus" })).toThrow(/Choose one/);
  });

  it("drafts questions from database properties and from page content", () => {
    const fromDb = questionsFromProperties([
      { id: "title", name: "Name", type: "title" },
      { id: "p1", name: "Stage", type: "select", options: [{ id: "a", name: "New", color: "gray" }, { id: "b", name: "Won", color: "green" }] },
      { id: "p2", name: "Score", type: "number" },
      { id: "p3", name: "Created", type: "created_time" },
    ]);
    expect(fromDb.map((x) => [x.type, x.title, x.propertyId])).toEqual([["short_text", "Name", "title"], ["single_choice", "Stage", "p1"], ["number", "Score", "p2"]]);
    expect(fromDb[1].options?.map((o) => o.label)).toEqual(["New", "Won"]);

    const text = (t: string) => [{ type: "text", text: t }];
    const blocks: Block[] = [
      { id: "1", type: "heading", props: { level: 1 }, content: text("About you"), children: [] },
      { id: "2", type: "heading", props: { level: 2 }, content: text("Favorite fruit"), children: [] },
      { id: "3", type: "bulletListItem", props: {}, content: text("Apple"), children: [] },
      { id: "4", type: "bulletListItem", props: {}, content: text("Pear"), children: [] },
      { id: "5", type: "paragraph", props: {}, content: text("What is your name?"), children: [] },
      { id: "6", type: "table", props: {}, content: { type: "tableContent", rows: [{ cells: [text("City"), text("Plan")] }, { cells: [text("Cairo"), text("Pro")] }, { cells: [text("Oslo"), text("Free")] }, { cells: [text("Lima"), text("Pro")] }] }, children: [] },
    ];
    const drafted = questionsFromBlocks(blocks);
    expect(drafted.map((x) => [x.type, x.title])).toEqual([["section", "About you"], ["single_choice", "Favorite fruit"], ["short_text", "What is your name?"], ["short_text", "City"], ["single_choice", "Plan"]]);
    expect(drafted[1].options?.map((o) => o.label)).toEqual(["Apple", "Pear"]);
  });
});

async function publishedForm(questions: FormQuestion[] = branching, settings: Record<string, unknown> = {}) {
  const h = setup();
  const alice = h.as("user_alice");
  const { pageId, databaseId } = await alice<{ pageId: string; databaseId: string }>("forms.create", { title: "Applications", questions, settings });
  const pub = await alice<{ link: string; version: number }>("forms.publish", { pageId });
  const token = pub.link.slice(3);
  let now = Date.UTC(2026, 10, 27, 9);
  const submit = (input: Record<string, unknown>, who: { id: string; name: string } | null = null) => h.db.transaction(() => submitPublicForm(h.db, h.storage, { token, version: pub.version, submissionKey: `key_${(now += 1000)}`, ...input }, who, now));
  const load = (who: { id: string; name: string } | null = null) => loadPublicForm(h.db, token, who, now);
  return { h, alice, pageId, databaseId, token, version: pub.version, submit, load };
}

describe("forms end to end", () => {
  it("publishes, takes a response once, and projects exactly one database row", async () => {
    const { h, alice, pageId, databaseId, token, version, load } = await publishedForm();
    const live = await load();
    expect(live.accepting).toBe(true);
    // Respondents never see column mappings.
    expect(JSON.stringify(live.form.questions)).not.toContain("propertyId");

    const input = { token, version, submissionKey: "attempt_0001", answers: { name: "Ada", role: "eng", lang: ["ts", "__other"], years: 9 }, other: { lang: "Zig" } };
    const first = await h.db.transaction(() => submitPublicForm(h.db, h.storage, input, null, Date.UTC(2026, 10, 27, 10)));
    const retry = await h.db.transaction(() => submitPublicForm(h.db, h.storage, input, null, Date.UTC(2026, 10, 27, 10, 1)));
    expect(retry).toMatchObject({ receipt: first.receipt, duplicate: true });

    const rows = await alice<{ records: { title: string; values: Record<string, unknown> }[]; total: number }>("databases.query", { databaseId });
    expect(rows.total).toBe(1);
    const schema = await alice<{ properties: { id: string; name: string; type: string; options?: { id: string; name: string }[] }[] }>("databases.get", { databaseId });
    const col = (name: string) => schema.properties.find((p) => p.name === name)!;
    expect(rows.records[0].title).toBe("Ada");
    expect(rows.records[0].values[col("years").id]).toBe(9);
    const langs = (rows.records[0].values[col("lang").id] as string[]).map((oid) => col("lang").options!.find((o) => o.id === oid)!.name);
    expect(langs.sort()).toEqual(["TypeScript", "Zig"]);

    const { responses, total } = await alice<{ responses: { recordId: string; answers: { questionId: string; text: string }[] }[]; total: number }>("forms.responses", { pageId });
    expect(total).toBe(1);
    expect(responses[0].recordId).toBeTruthy();
    expect(responses[0].answers.find((a) => a.questionId === "lang")!.text).toBe("TypeScript, Other: Zig");
  });

  it("maps the title column to the first short answer and keeps drafts off the live form", async () => {
    const { alice, pageId, load } = await publishedForm();
    await alice("forms.editQuestions", { pageId, add: [{ question: { type: "short_text", title: "Draft only" } }] });
    const state = await alice<{ unpublishedChanges: boolean }>("forms.get", { pageId });
    expect(state.unpublishedChanges).toBe(true);
    expect((await load()).form.questions.some((x) => x.title === "Draft only")).toBe(false);
  });

  it("rejects stale versions, closed forms, bots, and spam bursts", async () => {
    const { h, alice, pageId, token, version, submit } = await publishedForm([q({ id: "a", type: "short_text" })]);
    const at = Date.UTC(2026, 10, 27, 12);
    await expect(h.db.transaction(() => submitPublicForm(h.db, h.storage, { token, version: version + 1, submissionKey: "stale_0001", answers: { a: "x" } }, null, at))).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(submit({ answers: { a: "x" }, website: "spam.example" })).rejects.toThrow(/couldn't be sent/);
    await expect(submit({ answers: {} })).rejects.toThrow(/at least one/);
    for (let i = 0; i < 30; i++) await h.db.transaction(() => submitPublicForm(h.db, h.storage, { token, version, submissionKey: `burst_${String(i).padStart(4, "0")}`, answers: { a: "x" } }, null, at));
    await expect(h.db.transaction(() => submitPublicForm(h.db, h.storage, { token, version, submissionKey: "burst_9999", answers: { a: "x" } }, null, at))).rejects.toMatchObject({ code: "LIMIT" });
    await alice("forms.close", { pageId });
    await expect(submit({ answers: { a: "x" } })).rejects.toThrow(/no longer accepting/);
    // A reset link retires the old one.
    await alice("forms.publish", { pageId });
    await alice("forms.rotateLink", { pageId });
    await expect(loadPublicForm(h.db, token, null, at)).rejects.toThrow(/doesn't exist/);
  });

  it("enforces sign-in, one response per person and the response limit", async () => {
    const { submit, load, alice, pageId } = await publishedForm([q({ id: "a", type: "short_text" })], { access: "signed_in", onePerPerson: true, responseLimit: 2 });
    const bob = { id: "user_bob", name: "Bob" };
    expect((await load()).needsSignIn).toBe(true);
    await expect(submit({ answers: { a: "hi" } })).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    await submit({ answers: { a: "hi" } }, bob);
    expect((await load(bob)).alreadyResponded).toBe(true);
    await expect(submit({ answers: { a: "again" } }, bob)).rejects.toThrow(/already responded/);
    await submit({ answers: { a: "hello" } }, { id: "user_cara", name: "Cara" });
    // The limit closes the form.
    expect((await alice<{ form: { status: string } }>("forms.get", { pageId })).form.status).toBe("closed");
    const { responses } = await alice<{ responses: { respondent: string }[] }>("forms.responses", { pageId });
    expect(responses.map((r) => r.respondent).sort()).toEqual(["Bob", "Cara"]);
  });

  it("fills an existing database, reports schema drift and repairs it", async () => {
    const h = setup();
    const alice = h.as("user_alice");
    const { database } = await alice<{ database: { _id: string } }>("databases.create", { title: "Leads" });
    const { pageId, databaseId } = await alice<{ pageId: string; databaseId: string }>("forms.create", { fromDatabaseId: database._id });
    expect(databaseId).toBe(database._id);
    const { form } = await alice<{ form: { questions: FormQuestion[] } }>("forms.get", { pageId });
    expect(form.questions.map((x) => x.title)).toEqual(["Name", "Status", "Tags", "Date"]);
    const pub = await alice<{ link: string; version: number }>("forms.publish", { pageId });
    const token = pub.link.slice(3);
    const status = form.questions.find((x) => x.title === "Status")!;
    await h.db.transaction(() => submitPublicForm(h.db, h.storage, { token, version: pub.version, submissionKey: "lead_00001", answers: { [form.questions[0].id]: "Initech", [status.id]: status.options![1].id, [form.questions[3].id]: "2026-12-01" } }, null, Date.UTC(2026, 10, 27)));
    const rows = await alice<{ records: { title: string; values: Record<string, unknown> }[] }>("databases.query", { databaseId });
    expect(rows.records.map((r) => r.title)).toEqual(["Initech"]);

    // Someone deletes a mapped column: the builder reports it, repair restores it and re-projects rows that are missing.
    await alice("properties.delete", { databaseId, propertyId: form.questions[3].propertyId, confirm: true });
    const drift = await alice<{ mappingProblems: { questionId: string }[] }>("forms.get", { pageId });
    expect(drift.mappingProblems.map((p) => p.questionId)).toEqual([form.questions[3].id]);
    await alice("forms.repair", { pageId });
    expect((await alice<{ mappingProblems: unknown[] }>("forms.get", { pageId })).mappingProblems).toEqual([]);
    // The whole database goes to the trash: repair makes a new one and re-projects every response, once.
    await alice("pages.archive", { id: databaseId });
    const repaired = await alice<{ projected: number; databaseId: string }>("forms.repair", { pageId });
    expect(repaired.databaseId).not.toBe(databaseId);
    expect(repaired.projected).toBe(1);
    expect((await alice<{ projected: number }>("forms.repair", { pageId })).projected).toBe(0);
    const again = await alice<{ records: { title: string }[] }>("databases.query", { databaseId: repaired.databaseId });
    expect(again.records.map((r) => r.title)).toEqual(["Initech"]);
  });

  it("copies forms as drafts without responses (duplicate, templates, another workspace)", async () => {
    const { h, alice, pageId, submit } = await publishedForm([q({ id: "a", type: "short_text" })]);
    await submit({ answers: { a: "secret answer" } });
    const { id: copyId } = await alice<{ id: string }>("pages.duplicate", { id: pageId });
    const copy = await alice<{ form: { status: string; responseCount: number; publicToken: string | null; questions: FormQuestion[] } }>("forms.get", { pageId: copyId });
    expect(copy.form).toMatchObject({ status: "draft", responseCount: 0, publicToken: null });
    expect((await alice<{ total: number }>("forms.responses", { pageId: copyId })).total).toBe(0);

    // Another person duplicates the shared form into their own workspace: no responses, no link, and a database of their own on publish.
    const share = await alice<{ link: { token: string } }>("shares.setLink", { pageId, level: "view" });
    const { duplicateShared } = await import("@/lib/domain/sharing");
    const bob = { id: "user_bob", name: "Bob", image: null };
    const res = (await h.db.transaction(() => duplicateShared(h.db, bob, pageId, Date.UTC(2026, 10, 28), share.link.token))) as { id: string };
    const bobCall = h.as("user_bob");
    const theirs = await bobCall<{ form: { status: string; databaseId: string | null; questions: FormQuestion[] } }>("forms.get", { pageId: res.id });
    expect(theirs.form.status).toBe("draft");
    const published = await bobCall<{ databaseId: string }>("forms.publish", { pageId: res.id });
    const rows = await bobCall<{ total: number }>("databases.query", { databaseId: published.databaseId });
    expect(rows.total).toBe(0);
    expect(JSON.stringify(await bobCall("forms.export", { pageId: res.id, format: "json" }))).not.toContain("secret answer");
  });

  it("summarizes responses, including skipped questions on the path", async () => {
    const { alice, pageId, submit } = await publishedForm([
      q({ id: "pick", type: "single_choice", options: [{ id: "x", label: "X" }, { id: "y", label: "Y" }] }),
      q({ id: "rate", type: "rating", scale: { min: 1, max: 5 } }),
      q({ id: "note", type: "long_text" }),
    ]);
    await submit({ answers: { pick: "x", rate: 5, note: "Great" } });
    await submit({ answers: { pick: "x", rate: 3 } });
    await submit({ answers: { pick: "y" } });
    const s = await alice<{ total: number; questions: { questionId: string; answered: number; skipped: number; detail: any }[] }>("forms.summary", { pageId });
    expect(s.total).toBe(3);
    const pick = s.questions.find((x) => x.questionId === "pick")!;
    expect(pick.detail.counts.map((c: { label: string; count: number }) => [c.label, c.count])).toEqual([["X", 2], ["Y", 1]]);
    const rate = s.questions.find((x) => x.questionId === "rate")!;
    expect(rate).toMatchObject({ answered: 2, skipped: 1 });
    expect(rate.detail.average).toBe(4);
    const csv = await alice<{ text: string }>("forms.export", { pageId, format: "csv" });
    expect(csv.text.split("\n")).toHaveLength(4);
  });
});

describe("analytics.query", () => {
  async function deals() {
    const h = setup();
    const alice = h.as("user_alice");
    const { database } = await alice<{ database: { _id: string } }>("databases.create", { title: "Deals" });
    const stage = await alice<{ property: { id: string } }>("properties.add", { databaseId: database._id, name: "Stage", type: "select", options: [{ name: "Lead" }, { name: "Won" }, { name: "Lost" }] });
    const value = await alice<{ property: { id: string } }>("properties.add", { databaseId: database._id, name: "Value", type: "number" });
    const date = (await alice<{ properties: { id: string; name: string }[] }>("databases.get", { databaseId: database._id })).properties.find((p) => p.name === "Date")!;
    const data = [
      ["A", "Lead", 100, "2026-01-05"],
      ["B", "Won", 250, "2026-01-20"],
      ["C", "Won", 50, "2026-02-03"],
      ["D", "Lost", 75, "2026-03-11"],
      ["E", "Won", 125, null],
    ] as const;
    for (const [t, s, v, d] of data) await alice("records.create", { databaseId: database._id, title: t, values: { Stage: s, Value: v, ...(d ? { Date: d } : {}) } });
    return { h, alice, databaseId: database._id, stage: stage.property.id, value: value.property.id, date: date.id, data };
  }

  it("matches an independent oracle for counts, sums, averages and date buckets", async () => {
    const { alice, databaseId, stage, value, date, data } = await deals();
    const byStage = await alice<{ groups: { label: string; value: number }[] }>("analytics.query", { databaseId, groupBy: stage, aggregate: "sum", valueProperty: value });
    const oracle = new Map<string, number>();
    for (const [, s, v] of data) oracle.set(s, (oracle.get(s) ?? 0) + v);
    expect(Object.fromEntries(byStage.groups.map((g) => [g.label, g.value]))).toEqual(Object.fromEntries(oracle));
    // Default order follows the select's options.
    expect(byStage.groups.map((g) => g.label)).toEqual(["Lead", "Won", "Lost"]);

    const kpi = await alice<{ value: number }>("analytics.query", { databaseId, chart: "number", aggregate: "average", valueProperty: value });
    expect(kpi.value).toBe(data.reduce((a, d) => a + d[2], 0) / data.length);
    const pct = await alice<{ groups: { label: string; value: number }[] }>("analytics.query", { databaseId, groupBy: stage, aggregate: "percent" });
    expect(pct.groups.find((g) => g.label === "Won")!.value).toBe(60);

    const months = await alice<{ groups: { label: string; value: number; series?: Record<string, number> }[]; series: { label: string }[] }>("analytics.query", { databaseId, chart: "stacked_bar", groupBy: date, dateBucket: "month", seriesBy: stage, hideEmpty: true });
    expect(months.groups.map((g) => [g.label, g.value])).toEqual([["2026-01", 2], ["2026-02", 1], ["2026-03", 1]]);
    expect(months.series.map((s) => s.label)).toEqual(["Lead", "Won", "Lost"]);

    const filtered = await alice<{ value: number }>("analytics.query", { databaseId, chart: "number", filters: [{ propertyId: value, operator: "gt", value: 90 }] });
    expect(filtered.value).toBe(data.filter((d) => d[2] > 90).length);
    await expect(alice("analytics.query", { databaseId, aggregate: "sum" })).rejects.toThrow(/which property/);
  });

  it("is only available where the database is, and never to anonymous visitors", async () => {
    const { h, alice, databaseId } = await deals();
    const other = h.as("user_mallory");
    await expect(other("analytics.query", { databaseId })).rejects.toThrow();
    const { link } = await alice<{ link: { token: string } }>("shares.setLink", { pageId: databaseId, level: "view", web: true });
    const now = Date.UTC(2026, 10, 27);
    // Published pages don't expose aggregates.
    await expect(h.db.transaction(() => executeShared("analytics.query", { databaseId }, { db: h.db, storage: h.storage, actor: { id: ANONYMOUS, name: "Visitor", image: null }, now, scopePageId: databaseId, linkToken: link.token }))).rejects.toThrow(/published page/);
    // Someone the database is shared with can chart it.
    const viewer = await h.db.transaction(() => executeShared("analytics.query", { databaseId, chart: "number" }, { db: h.db, storage: h.storage, actor: { id: "user_bob", name: "Bob", image: null }, now, scopePageId: databaseId, linkToken: link.token }));
    expect((viewer as { value: number }).value).toBe(5);
  });
});

describe("form & dashboard templates", () => {
  it("installs every gallery template, with charts pointing at the installed data", async () => {
    const h = setup();
    const alice = h.as("user_alice");
    for (const tpl of GALLERY.filter((t) => t.category === "Forms" || t.category === "Analytics")) {
      const { id } = await alice<{ id: string }>("gallery.install", { key: tpl.key });
      const ids = new Set<string>();
      const stack = [id];
      while (stack.length) {
        const pid = stack.pop()!;
        ids.add(pid);
        for (const c of (await alice<{ pages: { _id: string }[] }>("pages.children", { parentId: pid })).pages) stack.push(c._id);
      }
      let charts = 0;
      for (const pid of ids) {
        const page = await alice<{ page: { form?: boolean; kind: string } }>("pages.get", { id: pid });
        if (page.page.form) {
          const state = await alice<{ problems: unknown[]; form: { status: string } }>("forms.get", { pageId: pid });
          expect(state.problems, tpl.key).toEqual([]);
          expect(state.form.status).toBe("draft");
        }
        if (page.page.kind !== "page" || page.page.form) continue;
        const doc = await h.db.list("documents", "user_alice", { field: "pageId", value: pid });
        const walk = (bs: Block[]): Block[] => bs.flatMap((b) => [b, ...walk(b.children)]);
        for (const b of walk(parseContent(doc[0].content)).filter((b) => b.type === "chart")) {
          charts++;
          const props = b.props as Record<string, string | boolean>;
          // Each chart runs against its installed database.
          await alice("analytics.query", { databaseId: props.databaseId, chart: props.chart, groupBy: props.chart === "number" ? undefined : props.groupBy || undefined, seriesBy: props.seriesBy || undefined, aggregate: props.aggregate, valueProperty: props.valueProperty || undefined, dateBucket: props.dateBucket });
        }
      }
      expect(charts, tpl.key).toBeGreaterThan(0);
    }
  });

  it("rejects malformed questions with a clear validation error", async () => {
    const h = setup();
    const alice = h.as("user_alice");
    await expect(alice("forms.create", { questions: [{ id: "bad id!", type: "short_text", title: "x" }] })).rejects.toBeInstanceOf(MaxError);
    const { pageId } = await alice<{ pageId: string }>("forms.create", { title: "Blank" });
    await expect(alice("forms.update", { pageId, baseRevision: 99, description: "x" })).rejects.toMatchObject({ code: "CONFLICT" });
    const imported = await alice<{ added: number }>("forms.importQuestions", { pageId, format: "csv", text: 'type,title,required,options\nsingle_choice,"Pick, one",yes,A|B|C\nemail,Email,,\n' });
    expect(imported.added).toBe(2);
    const { form } = await alice<{ form: { questions: FormQuestion[] } }>("forms.get", { pageId });
    expect(form.questions.slice(-2).map((x) => [x.type, x.title, x.required ?? false, x.options?.length ?? 0])).toEqual([["single_choice", "Pick, one", true, 3], ["email", "Email", false, 0]]);
  });
});

describe("export and import", () => {
  it("carries form definitions through a Max JSON export as drafts", async () => {
    const h = setup();
    const alice = h.as("user_alice");
    const { pageId } = await alice<{ pageId: string }>("forms.create", { title: "Exported", questions: [{ id: "q", type: "single_choice", title: "Pick", options: [{ id: "a", label: "A" }], answerKey: { correct: ["a"] } }] });
    await alice("forms.publish", { pageId });
    const { content } = await alice<{ content: string }>("export.all", { format: "json" });
    const bob = h.as("user_bob");
    const out = await bob<{ forms: number }>("import.maxExport", { data: content });
    expect(out.forms).toBe(1);
    const tree = await bob<{ pages: { _id: string; title: string; form?: boolean }[] }>("pages.tree", {});
    const imported = JSON.stringify(tree).includes("Exported");
    expect(imported).toBe(true);
    const bobsForm = (await h.db.list("forms", "user_bob"))[0];
    expect(bobsForm).toMatchObject({ status: "draft", publicToken: null, responseCount: 0 });
    expect(bobsForm.questions[0].answerKey).toEqual({ correct: ["a"] });
  });
});
