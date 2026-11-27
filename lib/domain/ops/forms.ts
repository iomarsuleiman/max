import { z } from "zod";
import { MaxError } from "../errors";
import { parseContent } from "../blocks";
import { getOrg, isOrgNamespace } from "../organizations";
import {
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
  questionSchema,
  questionsFromBlocks,
  questionsFromProperties,
  sectionsOf,
  settingsPatchSchema,
  type FormQuestion,
  type FormSettings,
  type QuestionType,
} from "../forms";
import type { FormResponseRow, FormRow, FormVersionRow, PageRow, PropertyDef, SelectOption } from "../types";
import { confirm, defineOp, icon, id, title, type OpContext } from "./define";
import { assertWritable, cleanTitle, randomToken, requireDatabase, requirePage, summary } from "./helpers";
import { pagesArchive, pagesCreate } from "./pages";
import { recordsCreate } from "./databases";
import { TITLE_PROPERTY_ID, defaultView, shortId } from "./databaseDefaults";
import { requireFormRow } from "./formStore";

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
  const [version, database] = await Promise.all([publishedVersion(ctx, form), responseDatabase(ctx, form)]);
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
      responseCount: form.responseCount,
      publishedAt: form.publishedAt,
      databaseId: form.databaseId,
      updatedAt: form.updatedAt,
    },
    database: database ? { ...summary(database), properties: database.properties ?? [] } : null,
    unpublishedChanges: !!version && draftKey !== liveKey,
    accepting: acceptingState(form, ctx.now),
    problems: formProblems(form.questions),
    mappingProblems: database ? mappingProblems(form.questions, database.properties ?? []) : [],
  };
}

function normalizeSettings(patch: Partial<FormSettings> | undefined, base: FormSettings = DEFAULT_SETTINGS): FormSettings {
  const s = { ...DEFAULT_SETTINGS, ...base, ...(patch ?? {}) };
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
async function ensureMapping(ctx: OpContext, db: PageRow, questions: FormQuestion[]): Promise<FormQuestion[]> {
  const properties = [...(db.properties ?? [])];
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
    if (!prop || !compatible(q, prop) || used.has(prop.id)) {
      const type = propertyTypeFor(q)!;
      if (properties.length >= 60) throw new MaxError("LIMIT", "The response database has too many columns for another question. Map some questions to existing columns.");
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
  if (changed) {
    const views = (db.views ?? []).map((v) => ({ ...v, propertyOrder: [...v.propertyOrder, ...properties.map((p) => p.id).filter((pid) => !v.propertyOrder.includes(pid))] }));
    await ctx.db.patch("pages", db._id, { properties, views, updatedAt: ctx.now });
    db.properties = properties;
    db.views = views;
  }
  return out;
}

/** Adds the response columns a form's questions need and saves the mapping (templates, publish). */
export async function prepareResponseColumns(ctx: OpContext, pageId: string) {
  const { form } = await requireForm(ctx, pageId);
  const db = await responseDatabase(ctx, form);
  if (!db) throw new MaxError("NOT_FOUND", "This form has no response database.");
  const questions = await ensureMapping(ctx, db, form.questions);
  await ctx.db.patch("forms", form._id, { questions, updatedAt: ctx.now });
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
    if (input.settings) patch.settings = normalizeSettings(input.settings, form.settings);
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
    if (form.settings.access === "anyone" && isOrgNamespace(ctx.ownerId)) await assertPublicFormsAllowed(ctx);
    let db = await responseDatabase(ctx, form);
    let databaseId = form.databaseId;
    if (!db) {
      databaseId = await createResponseDatabase(ctx, page._id, page.title);
      db = (await ctx.db.get("pages", databaseId))!;
    }
    const questions = await ensureMapping(ctx, db, form.questions);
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
    await ctx.db.patch("forms", form._id, { publicToken, updatedAt: ctx.now, revision: form.revision + 1 });
    return { link: `/f/${publicToken}` };
  },
});

/* ── Responses ───────────────────────────────────────────────────────────── */

async function versionsOf(ctx: OpContext, pageId: string): Promise<Map<string, FormVersionRow>> {
  return new Map((await ctx.db.list("formVersions", ctx.ownerId, { field: "pageId", value: pageId })).map((v) => [v._id, v]));
}

async function responsesOf(ctx: OpContext, pageId: string): Promise<FormResponseRow[]> {
  return (await ctx.db.list("formResponses", ctx.ownerId, { field: "pageId", value: pageId })).sort((a, b) => b.submittedAt - a.submittedAt || (a._id < b._id ? 1 : -1));
}

function responseView(r: FormResponseRow, questions: FormQuestion[]) {
  return {
    _id: r._id,
    version: r.version,
    submittedAt: r.submittedAt,
    durationMs: r.durationMs,
    respondent: r.respondentName,
    recordId: r.recordId,
    projectionError: r.projectionError,
    answers: questions
      .filter((q) => !LAYOUT_TYPES.has(q.type))
      .map((q) => ({ questionId: q.id, title: q.title, value: r.answers[q.id] ?? null, text: answerText(q, r.answers[q.id], r.other[q.id]) })),
  };
}

export const formsResponses = defineOp({
  name: "forms.responses",
  kind: "query",
  title: "List form responses",
  description: "Returns a form's submitted responses, newest first, with each answer as stored and as text. Paginate with cursor (an offset) and limit (max 100).",
  input: z.object({ pageId: id, cursor: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(100).optional() }),
  async run(ctx, { pageId, cursor = 0, limit = 25 }) {
    await requireForm(ctx, pageId, { allowArchived: true });
    const [all, versions] = await Promise.all([responsesOf(ctx, pageId), versionsOf(ctx, pageId)]);
    const slice = all.slice(cursor, cursor + limit);
    return {
      responses: slice.map((r) => responseView(r, versions.get(r.versionId)?.questions ?? [])),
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
    return {
      total: all.length,
      summarized: responses.length,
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
      return { text: JSON.stringify(rows.map((r) => responseView(r, versions.get(r.versionId)?.questions ?? questions)), null, 2), count: rows.length };
    }
    const header = ["Submitted", "Respondent", ...questions.map((q) => q.title || "Untitled")];
    const lines = [header.map(csvCell).join(",")];
    for (const r of rows) {
      const qs = new Map((versions.get(r.versionId)?.questions ?? questions).map((q) => [q.id, q]));
      lines.push([new Date(r.submittedAt).toISOString(), r.respondentName ?? "", ...questions.map((q) => answerText(qs.get(q.id) ?? q, r.answers[q.id], r.other[q.id]))].map(csvCell).join(","));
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
export async function projectResponse(ctx: OpContext, form: FormRow, version: FormVersionRow, response: FormResponseRow, title: string): Promise<{ recordId: string | null; error: string | null }> {
  const db = await responseDatabase(ctx, form);
  if (!db) return { recordId: null, error: "The response database is missing or in the trash." };
  const { values, title: mappedTitle, skipped } = projectValues(version.questions, db.properties ?? [], response.answers, response.other);
  try {
    const { record } = await recordsCreate.run(ctx, { databaseId: db._id, values, title: mappedTitle || title });
    return { recordId: record._id, error: skipped.length ? `${skipped.length} answer(s) had no matching column; repair the form to add them.` : null };
  } catch (err) {
    return { recordId: null, error: err instanceof Error ? err.message.slice(0, 300) : "Couldn't add the row." };
  }
}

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
    const questions = await ensureMapping(ctx, db, form.questions);
    const fixed = { ...form, questions, databaseId };
    await ctx.db.patch("forms", form._id, { questions, databaseId, revision: form.revision + 1, updatedAt: ctx.now });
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
    return { projected, failed, databaseId };
  },
});

