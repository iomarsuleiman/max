import { z } from "zod";
import { MaxError } from "../errors";
import { parseContent } from "../blocks";
import { getOrg, isOrgNamespace } from "../organizations";
import {
  DEFAULT_EXAM,
  DEFAULT_QUIZ,
  DEFAULT_SETTINGS,
  FORM_LIMITS,
  LAYOUT_TYPES,
  QUESTION_TYPES,
  acceptingState,
  answerText,
  assertPublishable,
  blankQuestion,
  compatible,
  definitionKey,
  formId,
  formProblems,
  mappingProblems,
  projectValues,
  propertyTypeFor,
  questionsFromBlocks,
  questionsFromProperties,
  sectionsOf,
  type FormQuestion,
  type FormSettings,
  type QuizSettings,
  type QuestionType,
} from "../forms";
import { questionSchema, settingsPatchSchema } from "../formSchemas";
import type { FormResponseRow, FormRow, FormVersionRow, PageRow, PropertyDef, SelectOption } from "../types";
import { confirm, defineOp, icon, id, title, type OpContext } from "./define";
import { assertWritable, cleanTitle, pageLimit, randomToken, requireDatabase, requirePage, summary } from "./helpers";
import { pagesArchive, pagesCreate } from "./pages";
import { insertRecord, recordsUpdate } from "./databases";
import { ranksAfter } from "../rank";
import { quizProblems, releaseTime, released, scoreResponse, selectScore, type Score } from "../grading";
import { needsScheduledNotices, noticeResults } from "../formNotices";
import { removeUploads } from "../formUploads";
import { TITLE_PROPERTY_ID, defaultView, shortId } from "./databaseDefaults";
import { requireFormRow } from "./formStore";
import { cleanFormSlug, formLinkOwner, formLinkPath, setFormSlug } from "../formLinks";

const questionsInput = z.array(questionSchema).max(FORM_LIMITS.questions);
/** New choice options follow the chart palette order, so a form's first choices get distinct colors. */
const COLORS = ["blue", "orange", "green", "yellow", "pink", "purple", "red", "brown", "gray"] as const;

async function requireForm(ctx: OpContext, pageId: string, opts: { allowArchived?: boolean } = {}) {
  const page = await requirePage(ctx, pageId, opts);
  const form = await requireFormRow(ctx, page);
  return { page, form };
}

async function publishedVersion(ctx: OpContext, form: FormRow): Promise<FormVersionRow | null> {
  if (!form.publishedVersionId) return null;
  const v = await ctx.db.get("formVersions", form.publishedVersionId);
  return v && v.ownerId === ctx.ownerId ? v : null;
}

/** The response database, when it still exists and belongs to this workspace. */
async function responseDatabase(ctx: OpContext, form: FormRow): Promise<PageRow | null> {
  if (!form.databaseId) return null;
  const db = await ctx.db.get("pages", form.databaseId);
  return db && db.ownerId === ctx.ownerId && db.kind === "database" && !db.archivedAt ? db : null;
}

/** Everything the builder shows about a form. */
async function formState(ctx: OpContext, page: PageRow, form: FormRow) {
  const [version, database, linkOwner] = await Promise.all([publishedVersion(ctx, form), responseDatabase(ctx, form), formLinkOwner(ctx.db, form.ownerId)]);
  const draftKey = definitionKey({ title: page.title, description: form.description, questions: form.questions, settings: form.settings });
  const liveKey = version ? definitionKey({ title: version.title, description: version.description, questions: version.questions, settings: version.settings }) : null;
  return {
    form: {
      pageId: page._id,
      title: page.title,
      icon: page.icon,
      description: form.description,
      questions: form.questions,
      settings: form.settings,
      status: form.status,
      revision: form.revision,
      version: form.version,
      publicToken: form.publicToken,
      slug: form.slug ?? null,
      /** The readable address when one is set, else null; `handle` is what an address would start with. */
      customLink: form.slug && linkOwner ? formLinkPath(linkOwner.handle, form.slug) : null,
      linkHandle: linkOwner?.handle ?? null,
      responseCount: form.responseCount,
      publishedAt: form.publishedAt,
      databaseId: form.databaseId,
      updatedAt: form.updatedAt,
    },
    database: database ? { ...summary(database), properties: database.properties ?? [] } : null,
    unpublishedChanges: !!version && draftKey !== liveKey,
    accepting: acceptingState(form, ctx.now),
    problems: [...formProblems(form.questions), ...(form.settings.quiz?.enabled ? quizProblems(form.questions) : [])],
    mappingProblems: database ? mappingProblems(form.questions, database.properties ?? []) : [],
  };
}

function normalizeSettings(patch: Partial<FormSettings> | undefined, base: FormSettings = DEFAULT_SETTINGS): FormSettings {
  const s = { ...DEFAULT_SETTINGS, ...base, ...(patch ?? {}) };
  if (s.quiz) s.quiz = { ...DEFAULT_QUIZ, ...s.quiz };
  if (s.exam) {
    s.exam = { ...DEFAULT_EXAM, ...s.exam, approved: [...new Set((s.exam.approved ?? []).map((a) => a.trim().toLowerCase()).filter(Boolean))] };
    // Exams are quizzes taken by identified people.
    if (s.exam.enabled) {
      s.quiz = { ...DEFAULT_QUIZ, ...(s.quiz ?? {}), enabled: true };
      s.access = "signed_in";
    }
  }
  if (s.access === "anyone") s.onePerPerson = false;
  if (s.opensAt && s.closesAt && s.opensAt >= s.closesAt) throw new MaxError("VALIDATION", "A form has to open before it closes.");
  return s;
}

/** Normalizes builder questions: unique ids, trimmed labels, layout items carry no answer settings. */
function normalizeQuestions(questions: FormQuestion[]): FormQuestion[] {
  const seen = new Set<string>();
  return questions.map((q) => {
    const out: FormQuestion = { ...q, id: seen.has(q.id) ? formId() : q.id, title: q.title.slice(0, FORM_LIMITS.titleLength) };
    seen.add(out.id);
    if (LAYOUT_TYPES.has(q.type)) {
      delete out.required;
      delete out.propertyId;
      delete out.options;
    }
    if (q.type !== "section") delete out.next;
    return out;
  });
}

/* ── Creation ────────────────────────────────────────────────────────────── */

export interface CreateFormInput {
  parentId?: string | null;
  title?: string;
  icon?: string | null;
  index?: number;
  description?: string;
  questions?: FormQuestion[];
  settings?: Partial<FormSettings>;
  /** Fill an existing database: one question per fillable property, mapped to it. */
  fromDatabaseId?: string;
  /** Draft questions from a page's headings, lists and tables. */
  fromPageId?: string;
}

/** Creates a form page with its response database (shared by forms.create and the gallery). */
export async function createForm(ctx: OpContext, input: CreateFormInput) {
  let questions = input.questions ? normalizeQuestions(input.questions) : null;
  let databaseId: string | null = null;
  let parentId = input.parentId ?? null;
  let formTitle = input.title;
  if (input.fromDatabaseId) {
    const db = await requireDatabase(ctx, input.fromDatabaseId);
    databaseId = db._id;
    questions ??= questionsFromProperties(db.properties ?? []);
    if (input.parentId === undefined) parentId = db.parentId;
    formTitle ??= db.title ? `${db.title} form` : "Form";
  } else if (input.fromPageId) {
    const source = await requirePage(ctx, input.fromPageId);
    if (source.kind === "database") throw new MaxError("VALIDATION", "To build a form from a database, pass fromDatabaseId.");
    const doc = (await ctx.db.list("documents", ctx.ownerId, { field: "pageId", value: source._id }))[0];
    questions ??= questionsFromBlocks(parseContent(doc?.content ?? "[]"));
    if (input.parentId === undefined) parentId = source._id;
    formTitle ??= source.title ? `${source.title} form` : "Form";
  }
  if (!questions?.length) questions = [blankQuestion("single_choice", "Untitled question")];
  const { page } = await pagesCreate.run(ctx, { parentId, title: formTitle ?? "Untitled form", icon: input.icon ?? "lucide:clipboard-pen-line", index: input.index });
  await ctx.db.patch("pages", page._id, { form: true });
  if (!databaseId) databaseId = await createResponseDatabase(ctx, page._id, page.title);
  const row: Omit<FormRow, "_id"> = {
    ownerId: ctx.ownerId,
    pageId: page._id,
    description: (input.description ?? "").slice(0, FORM_LIMITS.descriptionLength),
    questions,
    settings: normalizeSettings(input.settings),
    status: "draft",
    revision: 1,
    publishedVersionId: null,
    version: 0,
    publicToken: null,
    databaseId,
    responseCount: 0,
    publishedAt: null,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  await ctx.db.insert("forms", row);
  return { pageId: page._id, databaseId };
}

/** A fresh response database inside the form page: Name, Submitted, then a column per question. */
async function createResponseDatabase(ctx: OpContext, formPageId: string, formTitle: string): Promise<string> {
  const { page } = await pagesCreate.run(ctx, { parentId: formPageId, title: `${formTitle || "Form"} responses`, kind: "database", icon: "lucide:sheet" });
  const properties: PropertyDef[] = [
    { id: TITLE_PROPERTY_ID, name: "Response", type: "title" },
    { id: shortId(), name: "Submitted", type: "created_time" },
  ];
  await ctx.db.patch("pages", page._id, { properties, views: [defaultView(properties, "All responses")] });
  return page._id;
}

/**
 * Makes sure every answerable question fills a compatible column, adding columns (and choice
 * options) as needed. Returns the questions with their property ids filled in.
 */
/** Columns kept free for the quiz score columns and the shared "More answers" column. */
const COLUMN_BUDGET = 60 - 5;

async function ensureMapping(ctx: OpContext, db: PageRow, questions: FormQuestion[], overflowColumn: string | null = null): Promise<{ questions: FormQuestion[]; overflowColumn: string | null }> {
  const properties = [...(db.properties ?? [])];
  let needOverflow = false;
  const used = new Set<string>();
  let changed = false;
  const names = new Set(properties.map((p) => p.name.toLowerCase()));
  const uniqueName = (base: string) => {
    const root = (base.trim() || "Question").slice(0, 90);
    let name = root;
    for (let n = 2; names.has(name.toLowerCase()); n++) name = `${root} (${n})`;
    names.add(name.toLowerCase());
    return name;
  };
  // The rows' names come from the first short answer (like a name or a subject), until something
  // else fills the title column.
  const titleProp = properties.find((p) => p.type === "title");
  const titleTaken = questions.some((q) => q.propertyId === titleProp?.id);
  const titleQuestion = titleProp && !titleTaken ? questions.find((q) => (q.type === "short_text" || q.type === "email") && !properties.some((p) => p.id === q.propertyId && compatible(q, p))) : undefined;
  if (titleProp && titleQuestion && titleProp.name === "Response") {
    const idx = properties.findIndex((p) => p.id === titleProp.id);
    names.delete(titleProp.name.toLowerCase());
    properties[idx] = { ...titleProp, name: uniqueName(titleQuestion.title) };
    changed = true;
  }
  const out = questions.map((q) => {
    if (LAYOUT_TYPES.has(q.type)) return q;
    let prop = q.propertyId ? properties.find((p) => p.id === q.propertyId) : q === titleQuestion ? titleProp : undefined;
    if (!prop || !compatible(q, prop) || used.has(prop.id) || prop.id === overflowColumn) {
      const type = propertyTypeFor(q)!;
      // A database holds 60 columns: past that, answers share one "More answers" column.
      if (properties.length >= COLUMN_BUDGET) {
        needOverflow = true;
        const { propertyId: _p, ...rest } = q;
        return rest;
      }
      prop = { id: shortId(), name: uniqueName(q.title), type };
      properties.push(prop);
      changed = true;
    }
    used.add(prop.id);
    // Choice labels become options, so boards and charts list every choice from the start.
    const labels = q.type === "true_false" ? ["True", "False"] : q.type === "scale" || q.type === "rating" ? [] : (q.options ?? []).map((o) => o.label.trim()).filter(Boolean);
    if ((prop.type === "select" || prop.type === "multi_select") && labels.length) {
      const options: SelectOption[] = [...(prop.options ?? [])];
      for (const name of labels) {
        if (options.length >= 200 || options.some((o) => o.name.toLowerCase() === name.toLowerCase())) continue;
        options.push({ id: shortId(), name: name.slice(0, 100), color: COLORS[options.length % COLORS.length] });
        changed = true;
      }
      const idx = properties.findIndex((p) => p.id === prop!.id);
      properties[idx] = { ...prop, options };
    }
    return q.propertyId === prop.id ? q : { ...q, propertyId: prop.id };
  });
  if (needOverflow && !properties.some((p) => p.id === overflowColumn && p.type === "text")) {
    const prop: PropertyDef = { id: shortId(), name: uniqueName("More answers"), type: "text" };
    properties.push(prop);
    overflowColumn = prop.id;
    changed = true;
  }
  if (changed) {
    const views = (db.views ?? []).map((v) => ({ ...v, propertyOrder: [...v.propertyOrder, ...properties.map((p) => p.id).filter((pid) => !v.propertyOrder.includes(pid))] }));
    await ctx.db.patch("pages", db._id, { properties, views, updatedAt: ctx.now });
    db.properties = properties;
    db.views = views;
  }
  return { questions: out, overflowColumn: needOverflow ? overflowColumn : null };
}

/** Adds the response columns a form's questions need and saves the mapping (templates, publish). */
export async function prepareResponseColumns(ctx: OpContext, pageId: string) {
  const { form } = await requireForm(ctx, pageId);
  const db = await responseDatabase(ctx, form);
  if (!db) throw new MaxError("NOT_FOUND", "This form has no response database.");
  const { questions, overflowColumn } = await ensureMapping(ctx, db, form.questions, form.overflowColumn ?? null);
  const quizColumns = form.settings.quiz?.enabled ? await ensureQuizColumns(ctx, db, form) : (form.quizColumns ?? null);
  await ctx.db.patch("forms", form._id, { questions, quizColumns, overflowColumn, updatedAt: ctx.now });
  return { questions, properties: db.properties ?? [] };
}

const createInput = z.object({
  parentId: id.nullable().optional(),
  title: title.optional(),
  icon: icon.optional(),
  index: z.number().int().min(0).optional(),
  description: z.string().max(FORM_LIMITS.descriptionLength).optional(),
  questions: questionsInput.optional(),
  settings: settingsPatchSchema.optional(),
  fromDatabaseId: id.optional().describe("Build the form from this database: one question per fillable property, and responses become its rows."),
  fromPageId: id.optional().describe("Draft questions from this page: headings become questions (level-1 headings become sections), lists become their options, table headers become questions."),
});

export const formsCreate = defineOp({
  name: "forms.create",
  kind: "mutation",
  title: "Create form",
  description:
    "Creates a form page (like Google Forms) with its own response database, or one that fills an existing database (fromDatabaseId), or drafts questions from a page (fromPageId). Question types: " +
    QUESTION_TYPES.join(", ") +
    ". Sections are page breaks; choice options may set goTo (a section id or \"submit\") for branching. Publish with forms.publish to get a respondent link.",
  input: createInput,
  async run(ctx, input) {
    return createForm(ctx, input as CreateFormInput);
  },
});

/* ── Reading & editing ───────────────────────────────────────────────────── */

export const formsGet = defineOp({
  name: "forms.get",
  kind: "query",
  title: "Get form",
  description: "Returns a form's questions, settings, status, respondent link token, response database and any problems that block publishing.",
  input: z.object({ pageId: id }),
  async run(ctx, { pageId }) {
    const { page, form } = await requireForm(ctx, pageId, { allowArchived: true });
    return formState(ctx, page, form);
  },
});

export const formsUpdate = defineOp({
  name: "forms.update",
  kind: "mutation",
  title: "Update form",
  description:
    "Changes a form's draft: title, description, the full question list and/or settings. Pass baseRevision from forms.get to avoid overwriting newer edits (CONFLICT means read again). Published forms keep serving their last published version until forms.publish.",
  input: z.object({
    pageId: id,
    baseRevision: z.number().int().optional(),
    title: title.optional(),
    description: z.string().max(FORM_LIMITS.descriptionLength).optional(),
    questions: questionsInput.optional(),
    settings: settingsPatchSchema.optional(),
  }),
  async run(ctx, input) {
    const { page, form } = await requireForm(ctx, input.pageId);
    assertWritable(page);
    if (input.baseRevision !== undefined && input.baseRevision !== form.revision) {
      throw new MaxError("CONFLICT", "This form changed since you opened it. Load the latest version and try again.", { revision: form.revision });
    }
    const patch: Partial<FormRow> = { revision: form.revision + 1, updatedAt: ctx.now };
    if (input.description !== undefined) patch.description = input.description;
    if (input.questions) patch.questions = normalizeQuestions(input.questions as FormQuestion[]);
    if (input.settings) {
      patch.settings = normalizeSettings(input.settings, form.settings);
      if (form.status === "published") patch.noticeState = needsScheduledNotices({ ...form, settings: patch.settings }, ctx.now) ? "pending" : null;
    }
    if (input.settings?.access === "anyone" && isOrgNamespace(ctx.ownerId) && form.status === "published") await assertPublicFormsAllowed(ctx);
    await ctx.db.patch("forms", form._id, patch);
    if (input.title !== undefined) await ctx.db.patch("pages", page._id, { title: cleanTitle(input.title), updatedAt: ctx.now });
    return { revision: patch.revision };
  },
});

const questionPatch = questionSchema.partial().omit({ id: true });

export const formsEditQuestions = defineOp({
  name: "forms.editQuestions",
  kind: "mutation",
  title: "Edit form questions",
  description:
    "Adds, changes, removes or moves individual questions without resending the whole form. `add` items take a full question (id optional) and optional index; `update` items take an id and the fields to change; `move` items take an id and a new index.",
  input: z.object({
    pageId: id,
    baseRevision: z.number().int().optional(),
    add: z.array(z.object({ question: questionSchema.partial({ id: true }), index: z.number().int().min(0).optional() })).max(FORM_LIMITS.questions).optional(),
    update: z.array(z.object({ id: z.string(), patch: questionPatch })).max(FORM_LIMITS.questions).optional(),
    remove: z.array(z.string()).max(FORM_LIMITS.questions).optional(),
    move: z.array(z.object({ id: z.string(), index: z.number().int().min(0) })).max(FORM_LIMITS.questions).optional(),
  }),
  async run(ctx, input) {
    const { page, form } = await requireForm(ctx, input.pageId);
    assertWritable(page);
    if (input.baseRevision !== undefined && input.baseRevision !== form.revision) throw new MaxError("CONFLICT", "This form changed since you opened it. Load the latest version and try again.", { revision: form.revision });
    let list = [...form.questions];
    const find = (qid: string) => {
      const i = list.findIndex((q) => q.id === qid);
      if (i < 0) throw new MaxError("NOT_FOUND", `No question with id "${qid}".`);
      return i;
    };
    for (const qid of input.remove ?? []) list.splice(find(qid), 1);
    for (const u of input.update ?? []) {
      const i = find(u.id);
      list[i] = { ...list[i], ...(u.patch as Partial<FormQuestion>) };
    }
    for (const a of input.add ?? []) {
      const q = { ...blankQuestion(a.question.type ?? "short_text"), ...(a.question as Partial<FormQuestion>) } as FormQuestion;
      list.splice(a.index === undefined ? list.length : Math.min(a.index, list.length), 0, q);
    }
    for (const m of input.move ?? []) {
      const [q] = list.splice(find(m.id), 1);
      list.splice(Math.min(m.index, list.length), 0, q);
    }
    if (list.length > FORM_LIMITS.questions) throw new MaxError("LIMIT", `A form can have up to ${FORM_LIMITS.questions} items.`);
    list = normalizeQuestions(questionsInput.parse(list) as FormQuestion[]);
    await ctx.db.patch("forms", form._id, { questions: list, revision: form.revision + 1, updatedAt: ctx.now });
    return { revision: form.revision + 1, questions: list.map((q) => ({ id: q.id, type: q.type, title: q.title })) };
  },
});

/** CSV columns: type, title, required, options (separated by |), description. */
function parseCsvQuestions(text: string): FormQuestion[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  const header = rows.shift()?.map((h) => h.trim().toLowerCase()) ?? [];
  const col = (name: string) => header.indexOf(name);
  if (col("title") < 0) throw new MaxError("VALIDATION", "The CSV needs a header row with at least a \"title\" column (and optionally type, required, options, description).");
  return rows
    .filter((r) => r.some((c) => c.trim()))
    .map((r) => {
      const get = (name: string) => (col(name) >= 0 ? (r[col(name)] ?? "").trim() : "");
      const rawType = get("type").toLowerCase().replace(/[\s-]+/g, "_") || "short_text";
      const type = (QUESTION_TYPES as readonly string[]).includes(rawType) ? (rawType as QuestionType) : "short_text";
      const q = blankQuestion(type, get("title").slice(0, FORM_LIMITS.titleLength));
      const options = get("options").split("|").map((o) => o.trim()).filter(Boolean);
      if (q.options && options.length) q.options = options.slice(0, FORM_LIMITS.options).map((label) => ({ id: formId(), label: label.slice(0, 500) }));
      if (/^(true|yes|1|required)$/i.test(get("required"))) q.required = true;
      if (get("description")) q.description = get("description").slice(0, FORM_LIMITS.descriptionLength);
      return q;
    });
}

export const formsImportQuestions = defineOp({
  name: "forms.importQuestions",
  kind: "mutation",
  title: "Import form questions",
  description: "Appends questions from CSV (header: type,title,required,options,description; options separated by |) or a JSON array of questions.",
  input: z.object({ pageId: id, format: z.enum(["csv", "json"]), text: z.string().max(500_000) }),
  async run(ctx, { pageId, format, text }) {
    const { page, form } = await requireForm(ctx, pageId);
    assertWritable(page);
    let incoming: FormQuestion[];
    if (format === "json") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new MaxError("VALIDATION", "That isn't valid JSON.");
      }
      const items = (Array.isArray(parsed) ? parsed : (parsed as { questions?: unknown })?.questions) as unknown;
      const result = z.array(questionSchema.partial({ id: true })).max(FORM_LIMITS.questions).safeParse(items);
      if (!result.success) throw new MaxError("VALIDATION", `Invalid question ${result.error.issues[0].path.join(".")}: ${result.error.issues[0].message}`);
      incoming = result.data.map((q) => ({ ...blankQuestion(q.type), ...q, id: formId() }) as FormQuestion);
    } else incoming = parseCsvQuestions(text);
    // Imported questions never carry column mappings from elsewhere.
    incoming = incoming.map(({ propertyId: _p, ...q }) => q);
    const questions = normalizeQuestions([...form.questions, ...incoming]);
    if (questions.length > FORM_LIMITS.questions) throw new MaxError("LIMIT", `A form can have up to ${FORM_LIMITS.questions} items.`);
    await ctx.db.patch("forms", form._id, { questions, revision: form.revision + 1, updatedAt: ctx.now });
    return { added: incoming.length, revision: form.revision + 1 };
  },
});

/* ── Publishing ──────────────────────────────────────────────────────────── */

/** Organizations that turned off public links can't take answers from people outside them. */
async function assertPublicFormsAllowed(ctx: OpContext) {
  const org = await getOrg(ctx.db, ctx.ownerId);
  if (org && !org.policies.allowPublicLinks) throw new MaxError("FORBIDDEN", "This organization doesn't allow public links. Set who can respond to “Signed-in people”.");
}

export const formsPublish = defineOp({
  name: "forms.publish",
  kind: "mutation",
  title: "Publish form",
  description:
    "Publishes the form's current draft as a new immutable version and starts (or resumes) accepting responses. Adds any missing response columns. Returns the respondent link path (/f/<token>).",
  input: z.object({ pageId: id }),
  async run(ctx, { pageId }) {
    const { page, form } = await requireForm(ctx, pageId);
    assertWritable(page);
    assertPublishable(form.questions);
    if (form.settings.quiz?.enabled) {
      const problems = quizProblems(form.questions);
      if (problems.length) throw new MaxError("VALIDATION", `This quiz can't be published yet: ${problems[0].message}`, { problems });
      if (form.settings.quiz.release === "scheduled" && !form.settings.quiz.releaseAt) throw new MaxError("VALIDATION", "Choose when scheduled results are released.");
    }
    if (form.settings.exam?.enabled && form.settings.exam.participants === "approved" && !form.settings.exam.approved.length) throw new MaxError("VALIDATION", "Add the approved participants, or let anyone signed in take the exam.");
    if (form.settings.exam?.enabled && form.settings.exam.participants === "members" && !isOrgNamespace(ctx.ownerId)) throw new MaxError("VALIDATION", "Only an organization's exams can be limited to its members.");
    if (form.settings.access === "anyone" && isOrgNamespace(ctx.ownerId)) await assertPublicFormsAllowed(ctx);
    let db = await responseDatabase(ctx, form);
    let databaseId = form.databaseId;
    if (!db) {
      databaseId = await createResponseDatabase(ctx, page._id, page.title);
      db = (await ctx.db.get("pages", databaseId))!;
    }
    const { questions, overflowColumn } = await ensureMapping(ctx, db, form.questions, form.overflowColumn ?? null);
    await upgradeFileColumns(ctx, db, questions, () => responsesOf(ctx, pageId));
    const quizColumns = form.settings.quiz?.enabled ? await ensureQuizColumns(ctx, db, form) : (form.quizColumns ?? null);
    const current = await publishedVersion(ctx, form);
    const def = { title: page.title, description: form.description, questions, settings: form.settings };
    let versionId = current?._id ?? null;
    let version = form.version;
    if (!current || definitionKey(def) !== definitionKey(current)) {
      version = form.version + 1;
      versionId = await ctx.db.insert("formVersions", { ownerId: ctx.ownerId, pageId, version, ...def, createdAt: ctx.now });
    }
    const publicToken = form.publicToken ?? (await randomToken(32));
    await ctx.db.patch("forms", form._id, {
      questions,
      databaseId,
      quizColumns,
      overflowColumn,
      noticeState: needsScheduledNotices(form, ctx.now) ? "pending" : null,
      status: "published",
      publishedVersionId: versionId,
      version,
      publicToken,
      publishedAt: form.publishedAt ?? ctx.now,
      revision: form.revision + 1,
      updatedAt: ctx.now,
    });
    return { version, link: `/f/${publicToken}`, databaseId, accepting: acceptingState({ status: "published", responseCount: form.responseCount, settings: form.settings }, ctx.now) };
  },
});

export const formsClose = defineOp({
  name: "forms.close",
  kind: "mutation",
  title: "Stop accepting responses",
  description: "Closes a published form: its link shows that it no longer accepts responses. forms.publish opens it again.",
  input: z.object({ pageId: id }),
  async run(ctx, { pageId }) {
    const { page, form } = await requireForm(ctx, pageId);
    assertWritable(page);
    if (form.status !== "published") throw new MaxError("VALIDATION", "Only a published form can be closed.");
    await ctx.db.patch("forms", form._id, { status: "closed", updatedAt: ctx.now, revision: form.revision + 1 });
    return { status: "closed" as const };
  },
});

export const formsRotateLink = defineOp({
  name: "forms.rotateLink",
  kind: "mutation",
  title: "Reset form link",
  description: "Gives a published form a new respondent link. The old link stops working immediately.",
  input: z.object({ pageId: id }),
  async run(ctx, { pageId }) {
    const { page, form } = await requireForm(ctx, pageId);
    assertWritable(page);
    if (!form.publicToken) throw new MaxError("VALIDATION", "Publish the form first.");
    const publicToken = await randomToken(32);
    // Resetting is how access is revoked, so the readable address stops working too.
    await ctx.db.patch("forms", form._id, { publicToken, slug: null, linkKey: null, updatedAt: ctx.now, revision: form.revision + 1 });
    return { link: `/f/${publicToken}` };
  },
});

export const formsSetLink = defineOp({
  name: "forms.setLink",
  kind: "mutation",
  title: "Set form address",
  description: "Gives a form, quiz or exam a readable address, /<username or organization>/form/<slug>, alongside its /f/ link. Pass slug null to remove it. Works once the form is published.",
  input: z.object({ pageId: id, slug: z.string().max(60).nullable() }),
  async run(ctx, { pageId, slug }) {
    const { page, form } = await requireForm(ctx, pageId);
    assertWritable(page);
    return setFormSlug(ctx.db, form, slug === null || slug.trim() === "" ? null : cleanFormSlug(slug), ctx.now);
  },
});

/* ── Responses ───────────────────────────────────────────────────────────── */

async function versionsOf(ctx: OpContext, pageId: string): Promise<Map<string, FormVersionRow>> {
  return new Map((await ctx.db.list("formVersions", ctx.ownerId, { field: "pageId", value: pageId })).map((v) => [v._id, v]));
}

async function responsesOf(ctx: OpContext, pageId: string): Promise<FormResponseRow[]> {
  return (await ctx.db.list("formResponses", ctx.ownerId, { field: "pageId", value: pageId })).sort((a, b) => b.submittedAt - a.submittedAt || (a._id < b._id ? 1 : -1));
}

function responseView(r: FormResponseRow, questions: FormQuestion[], quiz: QuizSettings | null | undefined, now: number) {
  const releasedAt = quiz?.enabled ? releaseTime(quiz, { releasedAt: r.releasedAt ?? null, score: r.score ?? null }, now) : null;
  return {
    _id: r._id,
    version: r.version,
    submittedAt: r.submittedAt,
    durationMs: r.durationMs,
    respondent: r.respondentName,
    recordId: r.recordId,
    projectionError: r.projectionError,
    score: r.score ? { points: r.score.points, max: r.score.max, percent: r.score.percent, passed: r.score.passed, status: r.score.status, revision: r.score.revision } : null,
    /** Whether the respondent can see their result, and since when (immediate and scheduled releases included). */
    released: releasedAt !== null,
    releasedAt,
    attemptId: r.attemptId ?? null,
    answers: questions
      .filter((q) => !LAYOUT_TYPES.has(q.type) && (!r.assigned || r.assigned.includes(q.id)))
      .map((q) => {
        const qs = r.score?.questions[q.id];
        const draft = r.manualGrades?.[`draft:${q.id}`];
        return {
          questionId: q.id,
          title: q.title,
          value: r.answers[q.id] ?? null,
          text: answerText(q, r.answers[q.id], r.other[q.id]),
          ...(qs ? { points: qs.points, max: qs.max, correct: qs.correct, manual: qs.manual, feedback: qs.feedback ?? null, gradedBy: qs.gradedBy ?? null } : {}),
          ...(draft ? { draft: { points: draft.points, feedback: draft.feedback ?? null } } : {}),
          ...(qs?.manual ? { rubric: q.rubric ?? [] } : {}),
          ...(q.type === "file" ? { files: r.files?.[q.id] ?? [] } : {}),
        };
      }),
  };
}

export const formsResponses = defineOp({
  name: "forms.responses",
  kind: "query",
  title: "List form responses",
  description: "Returns a form's submitted responses, newest first, with each answer as stored and as text. Paginate with cursor (an offset) and limit (max 100).",
  input: z.object({ pageId: id, cursor: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(100).optional(), needsReview: z.boolean().optional().describe("Only quiz responses waiting for a person to grade them.") }),
  async run(ctx, { pageId, cursor = 0, limit = 25, needsReview }) {
    await requireForm(ctx, pageId, { allowArchived: true });
    const [everything, versions] = await Promise.all([responsesOf(ctx, pageId), versionsOf(ctx, pageId)]);
    const all = needsReview ? everything.filter((r) => r.score?.status === "needs_review") : everything;
    const slice = all.slice(cursor, cursor + limit);
    return {
      responses: slice.map((r) => { const v = versions.get(r.versionId); return responseView(r, v?.questions ?? [], v?.settings.quiz, ctx.now); }),
      total: all.length,
      nextCursor: cursor + limit < all.length ? cursor + limit : null,
    };
  },
});

type QuestionSummary =
  | { kind: "choice"; counts: { id: string; label: string; count: number }[] }
  | { kind: "numeric"; average: number | null; min: number | null; max: number | null; distribution: { value: number; count: number }[] }
  | { kind: "grid"; rows: { id: string; label: string; counts: { id: string; label: string; count: number }[] }[] }
  | { kind: "text"; recent: string[] };

export const formsSummary = defineOp({
  name: "forms.summary",
  kind: "query",
  title: "Summarize form responses",
  description:
    "Form analytics from the authoritative responses: total, responses per day (last 30 days), average completion time, and per question the answered/skipped counts with choice distributions, numeric stats or recent text answers.",
  input: z.object({ pageId: id }),
  async run(ctx, { pageId }) {
    const { form } = await requireForm(ctx, pageId, { allowArchived: true });
    const [all, version] = await Promise.all([responsesOf(ctx, pageId), publishedVersion(ctx, form)]);
    const responses = all.slice(0, FORM_LIMITS.summaryResponses);
    const questions = (version?.questions ?? form.questions).filter((q) => q.type !== "info");
    const sectionOf = new Map<string, string>();
    for (const s of sectionsOf(version?.questions ?? form.questions)) for (const q of s.questions) sectionOf.set(q.id, s.id);
    const perQuestion = questions
      .filter((q) => q.type !== "section")
      .map((q) => {
        // Skipped: the respondent reached the question's section but left it blank.
        const reached = responses.filter((r) => r.path.includes(sectionOf.get(q.id) ?? ""));
        const answered = reached.filter((r) => r.answers[q.id] !== undefined && r.answers[q.id] !== null);
        let detail: QuestionSummary;
        if (q.type === "single_choice" || q.type === "dropdown" || q.type === "multiple_choice" || q.type === "true_false") {
          const options = q.type === "true_false" ? [{ id: "true", label: "True" }, { id: "false", label: "False" }] : [...(q.options ?? []).map((o) => ({ id: o.id, label: o.label })), ...(q.allowOther ? [{ id: "__other", label: "Other" }] : [])];
          const counts = new Map(options.map((o) => [o.id, 0]));
          for (const r of answered) {
            const v = r.answers[q.id];
            for (const key of Array.isArray(v) ? v : [String(v)]) if (counts.has(key)) counts.set(key, counts.get(key)! + 1);
          }
          detail = { kind: "choice", counts: options.map((o) => ({ ...o, count: counts.get(o.id) ?? 0 })) };
        } else if (q.type === "number" || q.type === "scale" || q.type === "rating") {
          const nums = answered.map((r) => r.answers[q.id]).filter((v): v is number => typeof v === "number");
          const dist = new Map<number, number>();
          if (q.type !== "number") for (let n = q.type === "rating" ? 1 : (q.scale?.min ?? 1); n <= (q.scale?.max ?? 5); n++) dist.set(n, 0);
          for (const n of nums) dist.set(n, (dist.get(n) ?? 0) + 1);
          detail = {
            kind: "numeric",
            average: nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100 : null,
            min: nums.length ? Math.min(...nums) : null,
            max: nums.length ? Math.max(...nums) : null,
            distribution: [...dist.entries()].sort((a, b) => a[0] - b[0]).slice(0, 50).map(([value, count]) => ({ value, count })),
          };
        } else if (q.type === "grid") {
          detail = {
            kind: "grid",
            rows: (q.rows ?? []).map((row) => ({
              id: row.id,
              label: row.label,
              counts: (q.columns ?? []).map((c) => ({ id: c.id, label: c.label, count: answered.filter((r) => (r.answers[q.id] as Record<string, string> | undefined)?.[row.id] === c.id).length })),
            })),
          };
        } else {
          detail = { kind: "text", recent: answered.slice(0, 20).map((r) => answerText(q, r.answers[q.id])) };
        }
        return { questionId: q.id, title: q.title, type: q.type, answered: answered.length, skipped: reached.length - answered.length, detail };
      });
    const day = (t: number) => new Date(t).toISOString().slice(0, 10);
    const perDay = new Map<string, number>();
    for (let i = 29; i >= 0; i--) perDay.set(day(ctx.now - i * 86_400_000), 0);
    for (const r of responses) if (perDay.has(day(r.submittedAt))) perDay.set(day(r.submittedAt), perDay.get(day(r.submittedAt))! + 1);
    const durations = responses.map((r) => r.durationMs).filter((d): d is number => typeof d === "number").sort((a, b) => a - b);
    const scored = responses.filter((r) => r.score);
    const quiz = scored.length
      ? {
          averagePercent: Math.round((scored.reduce((a, r) => a + r.score!.percent, 0) / scored.length) * 10) / 10,
          passRate: scored.some((r) => r.score!.passed !== null) ? Math.round((scored.filter((r) => r.score!.passed).length / scored.filter((r) => r.score!.passed !== null).length) * 1000) / 10 : null,
          needsReview: scored.filter((r) => r.score!.status === "needs_review").length,
          unreleased: scored.filter((r) => { const q = version?.settings.quiz ?? form.settings.quiz; return !q || !released(q, { releasedAt: r.releasedAt ?? null, score: r.score ?? null }, ctx.now); }).length,
          // Ten bands of the score, 0–9% … 90–100%.
          distribution: Array.from({ length: 10 }, (_, i) => ({ from: i * 10, count: scored.filter((r) => Math.min(9, Math.floor(r.score!.percent / 10)) === i).length })),
          // Item difficulty: the share of people who got each question fully right.
          accuracy: (version?.questions ?? form.questions)
            .filter((q) => scored.some((r) => r.score!.questions[q.id]))
            .map((q) => {
              const graded = scored.map((r) => r.score!.questions[q.id]).filter((x) => x && x.correct !== null);
              return { questionId: q.id, title: q.title, attempts: graded.length, correctPercent: graded.length ? Math.round((graded.filter((x) => x.correct).length / graded.length) * 1000) / 10 : null, averagePoints: graded.length ? Math.round((graded.reduce((a, x) => a + x.points, 0) / graded.length) * 100) / 100 : null, max: graded[0]?.max ?? null };
            }),
        }
      : null;
    return {
      total: all.length,
      summarized: responses.length,
      quiz,
      perDay: [...perDay.entries()].map(([date, count]) => ({ date, count })),
      medianDurationMs: durations.length ? durations[Math.floor(durations.length / 2)] : null,
      projectionErrors: all.filter((r) => !r.recordId).length,
      questions: perQuestion,
    };
  },
});

function csvCell(v: string) {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export const formsExport = defineOp({
  name: "forms.export",
  kind: "query",
  title: "Export form responses",
  description: "Exports up to 5,000 responses (newest first) as CSV or JSON text, one column per question of the published version.",
  input: z.object({ pageId: id, format: z.enum(["csv", "json"]) }),
  async run(ctx, { pageId, format }) {
    const { form } = await requireForm(ctx, pageId, { allowArchived: true });
    const [all, versions, version] = await Promise.all([responsesOf(ctx, pageId), versionsOf(ctx, pageId), publishedVersion(ctx, form)]);
    const questions = (version?.questions ?? form.questions).filter((q) => !LAYOUT_TYPES.has(q.type));
    const rows = all.slice(0, FORM_LIMITS.summaryResponses);
    if (format === "json") {
      return { text: JSON.stringify(rows.map((r) => { const v = versions.get(r.versionId); return responseView(r, v?.questions ?? questions, v?.settings.quiz ?? form.settings.quiz, ctx.now); }), null, 2), count: rows.length };
    }
    const graded = rows.some((r) => r.score);
    const header = ["Submitted", "Respondent", ...(graded ? ["Score", "Max", "Percent", "Passed", "Grade status"] : []), ...questions.map((q) => q.title || "Untitled")];
    const lines = [header.map(csvCell).join(",")];
    for (const r of rows) {
      const qs = new Map((versions.get(r.versionId)?.questions ?? questions).map((q) => [q.id, q]));
      const sc = r.score;
      lines.push([new Date(r.submittedAt).toISOString(), r.respondentName ?? "", ...(graded ? [String(sc?.points ?? ""), String(sc?.max ?? ""), String(sc?.percent ?? ""), sc?.passed === null || !sc ? "" : sc.passed ? "Yes" : "No", sc?.status ?? ""] : []), ...questions.map((q) => answerText(qs.get(q.id) ?? q, r.answers[q.id], r.other[q.id]))].map(csvCell).join(","));
    }
    return { text: lines.join("\n"), count: rows.length };
  },
});

export const formsDeleteResponses = defineOp({
  name: "forms.deleteResponses",
  kind: "mutation",
  title: "Delete form responses",
  destructive: true,
  description: "Permanently deletes responses (the given ids, or all of them with all: true). Their database rows move to the trash when alsoTrashRows is true.",
  input: z.object({ pageId: id, ids: z.array(id).max(500).optional(), all: z.boolean().optional(), alsoTrashRows: z.boolean().optional(), confirm }),
  async run(ctx, { pageId, ids, all, alsoTrashRows }) {
    const { page, form } = await requireForm(ctx, pageId);
    assertWritable(page);
    if (!all && !ids?.length) throw new MaxError("VALIDATION", "Pass the response ids to delete, or all: true.");
    const wanted = all ? null : new Set(ids);
    const targets = (await ctx.db.list("formResponses", ctx.ownerId, { field: "pageId", value: pageId })).filter((r) => !wanted || wanted.has(r._id));
    for (const r of targets) {
      await removeUploads(ctx.db, ctx.storage, (await ctx.db.list("formUploads", ctx.ownerId, { field: "holder", value: r.attemptId ?? r.submissionKey })).filter((u) => u.responseId === r._id));
      await ctx.db.delete("formResponses", r._id);
      if (alsoTrashRows && r.recordId) {
        const row = await ctx.db.get("pages", r.recordId);
        if (row && row.ownerId === ctx.ownerId && !row.archivedAt && row.databaseId === form.databaseId) await pagesArchive.run(ctx, { id: row._id });
      }
    }
    await ctx.db.patch("forms", form._id, { responseCount: Math.max(0, form.responseCount - targets.length), updatedAt: ctx.now });
    return { deleted: targets.length };
  },
});

/** Projects one response into its database row (used on submit and by repair). Never throws. */
/**
 * How many more pages a workspace may hold, counted once and shared by everything one transaction
 * projects (the exam deadline sweep finishes many attempts at once without recounting each time).
 */
export interface PageBudget {
  remaining: Map<string, number>;
}

async function takePage(ctx: OpContext, budget?: PageBudget): Promise<boolean> {
  let left = budget?.remaining.get(ctx.ownerId);
  if (left === undefined) {
    left = (await pageLimit(ctx)) - (await ctx.db.list("pages", ctx.ownerId)).length;
  }
  if (left <= 0) return false;
  budget?.remaining.set(ctx.ownerId, left - 1);
  return true;
}

/**
 * Projects one response into its database row (used on submit and by repair). Never throws.
 * Rows go after the last projected one (a cursor on the form), so projecting doesn't scan the
 * database or the workspace; the page quota is still enforced.
 */
export async function projectResponse(ctx: OpContext, form: FormRow, version: FormVersionRow, response: FormResponseRow, title: string, budget?: PageBudget): Promise<{ recordId: string | null; error: string | null }> {
  const db = await responseDatabase(ctx, form);
  if (!db) return { recordId: null, error: "The response database is missing or in the trash." };
  const { values, title: mappedTitle, skipped } = projectValues(version.questions, db.properties ?? [], response.answers, response.other);
  Object.assign(values, scoreValues(form, db, response.score ?? null));
  // Questions past the column limit share one text column.
  const fresh0 = (await ctx.db.get("forms", form._id)) ?? form;
  if (fresh0.overflowColumn && (db.properties ?? []).some((p) => p.id === fresh0.overflowColumn)) {
    const lines = version.questions.filter((q) => !LAYOUT_TYPES.has(q.type) && !q.propertyId && response.answers[q.id] !== undefined).map((q) => `${q.title || "Question"}: ${answerText(q, response.answers[q.id], response.other[q.id])}`);
    if (lines.length) values[fresh0.overflowColumn] = lines.join("\n").slice(0, 10_000);
  }
  try {
    if (!(await takePage(ctx, budget))) return { recordId: null, error: "The workspace has reached its page limit. Make room, then repair the form." };
    const fresh = (await ctx.db.get("forms", form._id)) ?? form;
    let last = fresh.projectionRank ?? null;
    if (last === null || fresh.databaseId !== db._id) {
      // First row (or a new database): start after the rows already there.
      for (const r of await ctx.db.list("pages", ctx.ownerId, { field: "databaseId", value: db._id })) if (!r.parentId && (last === null || r.rank > last)) last = r.rank;
    }
    const rank = ranksAfter(last, 1)[0]!;
    const record = await insertRecord(ctx, db, { values, title: mappedTitle || title }, rank);
    await ctx.db.patch("forms", form._id, { projectionRank: rank });
    return { recordId: record._id, error: skipped.length ? `${skipped.length} answer(s) had no matching column; repair the form to add them.` : null };
  } catch (err) {
    return { recordId: null, error: err instanceof Error ? err.message.slice(0, 300) : "Couldn't add the row." };
  }
}

/* ── Quiz scores in the response database ────────────────────────────────── */

const STATUS_LABEL = { graded: "Graded", needs_review: "Needs review" } as const;

/** Score, Percent, Passed and Grade status columns, created once and remembered by id. */
async function ensureQuizColumns(ctx: OpContext, db: PageRow, form: FormRow): Promise<NonNullable<FormRow["quizColumns"]>> {
  const props = [...(db.properties ?? [])];
  const existing = form.quizColumns;
  const has = (pid?: string, type?: string) => props.some((p) => p.id === pid && p.type === type);
  if (existing && has(existing.score, "number") && has(existing.percent, "number") && has(existing.passed, "checkbox") && has(existing.status, "select")) return existing;
  const add = (name: string, type: PropertyDef["type"], extra: Partial<PropertyDef> = {}) => {
    const taken = new Set(props.map((p) => p.name.toLowerCase()));
    let n = name;
    for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${name} (${i})`;
    const prop: PropertyDef = { id: shortId(), name: n, type, ...extra };
    props.push(prop);
    return prop.id;
  };
  const cols = {
    score: existing && has(existing.score, "number") ? existing.score : add("Score", "number"),
    percent: existing && has(existing.percent, "number") ? existing.percent : add("Percent", "number", { numberFormat: "percent" }),
    passed: existing && has(existing.passed, "checkbox") ? existing.passed : add("Passed", "checkbox"),
    status: existing && has(existing.status, "select") ? existing.status : add("Grade status", "select", { options: [{ id: shortId(), name: "Graded", color: "green" }, { id: shortId(), name: "Needs review", color: "orange" }, { id: shortId(), name: "Released", color: "blue" }] }),
  };
  const views = (db.views ?? []).map((v) => ({ ...v, propertyOrder: [...v.propertyOrder, ...props.map((p) => p.id).filter((pid) => !v.propertyOrder.includes(pid))] }));
  await ctx.db.patch("pages", db._id, { properties: props, views, updatedAt: ctx.now });
  db.properties = props;
  db.views = views;
  return cols;
}

/** The score as row values (a copy for views and charts; the official score stays on the response). */
function scoreValues(form: FormRow, db: PageRow, score: Score | null, isReleased = false): Record<string, unknown> {
  const c = form.quizColumns;
  if (!c || !score) return {};
  const present = new Set((db.properties ?? []).map((p) => p.id));
  const out: Record<string, unknown> = {};
  if (present.has(c.score)) out[c.score] = score.points;
  // Percent columns show numbers as percentages of 1.
  if (present.has(c.percent)) out[c.percent] = Math.round(score.percent * 100) / 10000;
  if (present.has(c.passed)) out[c.passed] = score.passed === true;
  if (present.has(c.status)) out[c.status] = isReleased ? "Released" : STATUS_LABEL[score.status];
  return out;
}

/**
 * Recomputes a response's official score from its version's key and the manual grades, keeps the
 * previous score in its history, and mirrors it to the database row.
 */
export async function applyScore(ctx: OpContext, form: FormRow, version: FormVersionRow, response: FormResponseRow, manualGrades = response.manualGrades ?? {}, by: string | null = null) {
  const quiz = version.settings.quiz ?? form.settings.quiz;
  if (!quiz?.enabled) return null;
  const previous = response.score ?? null;
  const score = scoreResponse(version.questions, response.answers, response.path, quiz, manualGrades, { assigned: response.assigned ? new Set(response.assigned) : null, revision: (previous?.revision ?? 0) + 1, now: ctx.now });
  const history = [...(response.gradeHistory ?? []), ...(previous ? [{ revision: previous.revision, points: previous.points, max: previous.max, status: previous.status, at: previous.gradedAt, by }] : [])].slice(-50);
  await ctx.db.patch("formResponses", response._id, { score, manualGrades, gradeHistory: history });
  if (response.recordId) {
    const db = await responseDatabase(ctx, form);
    const row = db ? await ctx.db.get("pages", response.recordId) : null;
    if (db && row && row.ownerId === ctx.ownerId && !row.archivedAt) {
      const values = scoreValues(form, db, score, released(quiz, { releasedAt: response.releasedAt ?? null, score }, ctx.now));
      if (Object.keys(values).length) await recordsUpdate.run(ctx, { id: row._id, values }).catch(() => undefined);
    }
  }
  return score;
}

async function requireResponse(ctx: OpContext, pageId: string, responseId: string) {
  const r = await ctx.db.get("formResponses", responseId);
  if (!r || r.ownerId !== ctx.ownerId || r.pageId !== pageId) throw new MaxError("NOT_FOUND", "That response doesn't exist.");
  return r;
}

async function versionOrThrow(ctx: OpContext, versionId: string) {
  const v = await ctx.db.get("formVersions", versionId);
  if (!v || v.ownerId !== ctx.ownerId) throw new MaxError("NOT_FOUND", "That form version doesn't exist.");
  return v;
}

export const formsGrade = defineOp({
  name: "forms.grade",
  kind: "mutation",
  title: "Grade a response",
  description: "Records a reviewer's points (and optional feedback) for questions graded by a person, such as paragraph answers, then recomputes the official score. `aiDraft: true` marks the grade as an assistant's draft until a person approves it with aiDraft false.",
  input: z.object({ pageId: id, responseId: id, grades: z.array(z.object({ questionId: z.string().max(64), points: z.number().min(0).max(1000), feedback: z.string().max(5_000).nullable().optional() })).min(1).max(FORM_LIMITS.questions), aiDraft: z.boolean().optional() }),
  async run(ctx, { pageId, responseId, grades, aiDraft }) {
    const { page, form } = await requireForm(ctx, pageId);
    assertWritable(page);
    const response = await requireResponse(ctx, pageId, responseId);
    const version = await versionOrThrow(ctx, response.versionId);
    if (!version.settings.quiz?.enabled) throw new MaxError("VALIDATION", "That form isn't a quiz.");
    const byId = new Map(version.questions.map((q) => [q.id, q]));
    const manual = { ...(response.manualGrades ?? {}) };
    // Grades sent through an assistant are labeled as such, and are drafts unless explicitly approved.
    const by = `${ctx.source === "mcp" ? "assistant:" : ""}${ctx.actor?.id ?? ctx.ownerId}`;
    const draft = aiDraft ?? ctx.source === "mcp";
    for (const g of grades) {
      const q = byId.get(g.questionId);
      if (!q || !(q.type === "long_text" || q.manual)) throw new MaxError("VALIDATION", "Only questions graded by a person take manual points.");
      const max = q.points ?? 1;
      if (g.points > max) throw new MaxError("VALIDATION", `"${q.title}" is worth at most ${max} points.`);
      // Assistants may only draft: drafts don't count until a person confirms them.
      if (draft) {
        manual[`draft:${q.id}`] = { points: g.points, feedback: g.feedback ?? null, by, at: ctx.now };
        continue;
      }
      manual[q.id] = { points: g.points, feedback: g.feedback ?? null, by, at: ctx.now };
      delete manual[`draft:${q.id}`];
    }
    const before = response.score?.status;
    const score = await applyScore(ctx, form, version, response, manual, by);
    // Immediate (or past scheduled) release: grading the last answer makes the result visible.
    const quiz = version.settings.quiz;
    if (score && before === "needs_review" && score.status === "graded" && quiz && released(quiz, { releasedAt: response.releasedAt ?? null, score }, ctx.now)) {
      await noticeResults(ctx.db, form, page, [{ ...response, score }], ctx.now);
    }
    return { score };
  },
});

export const formsRegrade = defineOp({
  name: "forms.regrade",
  kind: "mutation",
  title: "Regrade quiz responses",
  description: "Recomputes every response's score (or the given ones) with the latest published answer key, keeping manual grades and each previous score in the response's grade history.",
  input: z.object({ pageId: id, responseIds: z.array(id).max(500).optional() }),
  async run(ctx, { pageId, responseIds }) {
    const { page, form } = await requireForm(ctx, pageId);
    assertWritable(page);
    const live = await publishedVersion(ctx, form);
    if (!live?.settings.quiz?.enabled) throw new MaxError("VALIDATION", "Publish the quiz first.");
    const wanted = responseIds ? new Set(responseIds) : null;
    let regraded = 0;
    for (const r of await responsesOf(ctx, pageId)) {
      if (wanted && !wanted.has(r._id)) continue;
      // The latest key applies question by question; questions removed since keep their old scoring.
      const own = await ctx.db.get("formVersions", r.versionId);
      const latest = new Map(live.questions.map((q) => [q.id, q]));
      const questions = (own?.questions ?? live.questions).map((q) => latest.get(q.id) ?? q);
      await applyScore(ctx, form, { ...(own ?? live), questions, settings: { ...(own ?? live).settings, quiz: live.settings.quiz } }, r, r.manualGrades ?? {}, ctx.actor?.id ?? ctx.ownerId);
      regraded++;
    }
    return { regraded };
  },
});

export const formsRelease = defineOp({
  name: "forms.release",
  kind: "mutation",
  title: "Release quiz results",
  description: "Lets respondents see their results now (all graded responses, or the given ones). Responses still waiting for a reviewer are skipped and reported.",
  input: z.object({ pageId: id, responseIds: z.array(id).max(1000).optional() }),
  async run(ctx, { pageId, responseIds }) {
    const { page, form } = await requireForm(ctx, pageId);
    assertWritable(page);
    const wanted = responseIds ? new Set(responseIds) : null;
    let releasedCount = 0;
    let pending = 0;
    const releasedNow: FormResponseRow[] = [];
    const db = await responseDatabase(ctx, form);
    for (const r of await responsesOf(ctx, pageId)) {
      if (wanted && !wanted.has(r._id)) continue;
      if (!r.score || r.score.status !== "graded") {
        pending++;
        continue;
      }
      if (r.releasedAt) continue;
      await ctx.db.patch("formResponses", r._id, { releasedAt: ctx.now });
      releasedNow.push(r);
      releasedCount++;
      const row = db && r.recordId ? await ctx.db.get("pages", r.recordId) : null;
      if (db && row && row.ownerId === ctx.ownerId && !row.archivedAt) {
        const values = scoreValues(form, db, r.score, true);
        if (Object.keys(values).length) await recordsUpdate.run(ctx, { id: row._id, values }).catch(() => undefined);
      }
    }
    await noticeResults(ctx.db, form, page, releasedNow, ctx.now);
    return { released: releasedCount, waitingForReview: pending };
  },
});

export const formsParticipants = defineOp({
  name: "forms.participants",
  kind: "query",
  title: "Quiz results by person",
  description: "For quizzes answered by signed-in people: each person's attempts and the score that counts under the quiz's score rule (first, latest, best or average).",
  input: z.object({ pageId: id }),
  async run(ctx, { pageId }) {
    const { form } = await requireForm(ctx, pageId, { allowArchived: true });
    const rule = form.settings.quiz?.scoreSelection ?? "best";
    const people = new Map<string, { name: string; attempts: { responseId: string; points: number; percent: number; status: string; submittedAt: number }[] }>();
    for (const r of await responsesOf(ctx, pageId)) {
      if (!r.respondentId || !r.score) continue;
      const p = people.get(r.respondentId) ?? { name: r.respondentName ?? "Someone", attempts: [] };
      p.attempts.push({ responseId: r._id, points: r.score.points, percent: r.score.percent, status: r.score.status, submittedAt: r.submittedAt });
      people.set(r.respondentId, p);
    }
    return {
      rule,
      people: [...people.entries()].map(([pid, p]) => ({ id: pid, name: p.name, attempts: p.attempts.sort((a, b) => a.submittedAt - b.submittedAt), counted: selectScore(p.attempts, rule) })).sort((a, b) => a.name.localeCompare(b.name)),
    };
  },
});

export const formsFileUrl = defineOp({
  name: "forms.fileUrl",
  kind: "query",
  title: "Download a response's file",
  description: "Returns a short-lived download link for a file a respondent uploaded with their response.",
  input: z.object({ pageId: id, uploadId: id }),
  async run(ctx, { pageId, uploadId }) {
    await requireForm(ctx, pageId, { allowArchived: true });
    const u = await ctx.db.get("formUploads", uploadId);
    // Only files that are part of a submitted response on this form.
    if (!u || u.ownerId !== ctx.ownerId || u.pageId !== pageId || u.status !== "attached" || !u.storageId) throw new MaxError("NOT_FOUND", "That file doesn't exist.");
    const url = await ctx.storage?.getUrl(u.storageId);
    if (!url) throw new MaxError("NOT_FOUND", "That file isn't available.");
    return { url, name: u.name, type: u.type, size: u.size };
  },
});

export const formsRepair = defineOp({
  name: "forms.repair",
  kind: "mutation",
  title: "Repair form responses",
  description:
    "Reconnects a form to its response database: adds missing columns for the draft's questions, then adds a row for every response whose row is missing (retry-safe: responses that already have a row are left alone).",
  input: z.object({ pageId: id }),
  async run(ctx, { pageId }) {
    const { page, form } = await requireForm(ctx, pageId);
    assertWritable(page);
    let db = await responseDatabase(ctx, form);
    let databaseId = form.databaseId;
    if (!db) {
      databaseId = await createResponseDatabase(ctx, page._id, page.title);
      db = (await ctx.db.get("pages", databaseId))!;
    }
    const { questions, overflowColumn } = await ensureMapping(ctx, db, form.questions, form.overflowColumn ?? null);
    const fixed = { ...form, questions, databaseId, overflowColumn };
    const filesUpgraded = await upgradeFileColumns(ctx, db, questions, () => responsesOf(ctx, pageId));
    await ctx.db.patch("forms", form._id, { questions, databaseId, overflowColumn, revision: form.revision + 1, updatedAt: ctx.now });
    const versions = await versionsOf(ctx, pageId);
    // Older versions map through the current draft's columns, question by question.
    const mapped = new Map(questions.map((q) => [q.id, q.propertyId ?? null]));
    let projected = 0;
    let failed = 0;
    for (const r of await responsesOf(ctx, pageId)) {
      if (r.recordId) {
        const row = await ctx.db.get("pages", r.recordId);
        if (row && row.ownerId === ctx.ownerId && row.databaseId === databaseId) continue;
      }
      const version = versions.get(r.versionId);
      if (!version) continue;
      const remapped = { ...version, questions: version.questions.map((q) => ({ ...q, propertyId: mapped.get(q.id) ?? q.propertyId ?? null })) };
      const result = await projectResponse(ctx, fixed, remapped, r, r.respondentName ?? "Response");
      await ctx.db.patch("formResponses", r._id, { recordId: result.recordId, projectionError: result.error });
      if (result.recordId) projected++;
      else failed++;
    }
    return { projected, failed, databaseId, filesUpgraded };
  },
});

/**
 * Forms made before Files & media stored a file answer as its name in a text column. Turns those
 * columns into Files & media columns and fills each existing row from the response's uploads, so
 * people's files show up without anyone submitting again. Returns how many rows were updated.
 */
async function upgradeFileColumns(ctx: OpContext, db: PageRow, questions: FormQuestion[], loadResponses: () => Promise<FormResponseRow[]>): Promise<number> {
  const props = db.properties ?? [];
  const targets = questions.filter((q) => q.type === "file" && q.propertyId && props.find((p) => p.id === q.propertyId)?.type === "text");
  if (!targets.length) return 0;
  const ids = new Set(targets.map((q) => q.propertyId!));
  const properties = props.map((p) => (ids.has(p.id) ? { ...p, type: "files" as const } : p));
  await ctx.db.patch("pages", db._id, { properties, updatedAt: ctx.now });
  db.properties = properties;
  let updated = 0;
  for (const r of await loadResponses()) {
    if (!r.recordId) continue;
    const row = await ctx.db.get("pages", r.recordId);
    if (!row || row.ownerId !== ctx.ownerId || row.databaseId !== db._id) continue;
    const values = { ...(row.values ?? {}) };
    for (const q of targets) {
      const uploads = Array.isArray(r.answers[q.id]) ? (r.answers[q.id] as string[]) : [];
      values[q.propertyId!] = uploads.length ? uploads.map((id) => `f:${id}`) : null;
    }
    await ctx.db.patch("pages", row._id, { values });
    updated++;
  }
  return updated;
}

