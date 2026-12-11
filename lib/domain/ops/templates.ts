import { z } from "zod";
import { MaxError } from "../errors";
import { parseContent, markdownToBlocks, type Block } from "../blocks";
import { GALLERY, type GalleryChart, type GalleryForm, type GalleryNode } from "../gallery";
import { blankQuestion, formId, type FormQuestion } from "../forms";
import { CHART_BLOCK_DEFAULTS } from "../charts";
import type { PageRow, PropertyDef, SelectOption } from "../types";
import { defineOp, id, title, type OpContext } from "./define";
import { allPages, byRank, cleanTitle, depthOf, descendants, LIMITS, newPageRow, pageLimit, rankAt, requireDatabase, requirePage, summary, treeChildren } from "./helpers";
import { insertDocument } from "./pages";
import { defaultView, shortId, TITLE_PROPERTY_ID } from "./databaseDefaults";
import { afterRecordChange } from "./recordHooks";
import { applyValues, recordsCreate, recordsUpdate } from "./databases";
import { copyFormDefinitions, responseRowsIn } from "./formStore";
import { createForm, prepareResponseColumns } from "./forms";

/** {{today}}, {{now}} and {{date}} become the current date when a template is used. */
export function fillTemplateText(text: string, now: number): string {
  const d = new Date(now);
  const today = d.toISOString().slice(0, 10);
  return text
    .replace(/\{\{\s*(today|date)\s*\}\}/gi, today)
    .replace(/\{\{\s*now\s*\}\}/gi, d.toISOString().slice(0, 16).replace("T", " "));
}

async function copyDocument(ctx: OpContext, fromPageId: string, toPageId: string, fill: boolean) {
  const doc = (await ctx.db.list("documents", ctx.ownerId, { field: "pageId", value: fromPageId }))[0];
  let blocks = parseContent(doc?.content ?? "[]");
  if (fill) blocks = JSON.parse(fillTemplateText(JSON.stringify(blocks), ctx.now));
  await insertDocument(ctx, toPageId, blocks);
}

export const templatesList = defineOp({
  name: "templates.list",
  kind: "query",
  title: "List templates",
  description: "Lists your page templates, or a database's row templates when databaseId is given.",
  input: z.object({ databaseId: id.nullable().optional() }),
  async run(ctx, { databaseId = null }) {
    const pages = await ctx.db.list("pages", ctx.ownerId, { field: "databaseId", value: databaseId });
    return {
      templates: pages
        .filter((p) => p.isTemplate && !p.archivedAt)
        .sort(byRank)
        .map((p) => ({ ...summary(p), values: p.values ?? {} })),
    };
  },
});

export const templatesCreate = defineOp({
  name: "templates.create",
  kind: "mutation",
  title: "Create template",
  description:
    "Creates a template: a page template, or a row template for a database (databaseId). Optionally copies content (and subpages) from an existing page. Use {{today}} in titles or text to insert the date when the template is used.",
  input: z.object({ title: title.optional(), databaseId: id.optional(), fromPageId: id.optional(), markdown: z.string().max(200_000).optional(), values: z.record(z.string(), z.unknown()).optional() }),
  async run(ctx, input) {
    const pages = await allPages(ctx);
    let source: PageRow | undefined;
    if (input.fromPageId) source = await requirePage(ctx, input.fromPageId);
    if (input.databaseId) await requireDatabase(ctx, input.databaseId);
    const siblings = pages.filter((p) => p.isTemplate && (p.databaseId ?? null) === (input.databaseId ?? null)).sort(byRank);
    const row = newPageRow(ctx, {
      isTemplate: true,
      databaseId: input.databaseId ?? null,
      title: cleanTitle(input.title ?? source?.title ?? "Untitled template"),
      icon: source?.icon ?? null,
      cover: source?.cover ?? null,
      coverPosition: source?.coverPosition ?? 50,
      rank: rankAt(siblings, undefined),
      values: source?.values ?? {},
    });
    const templateId = await ctx.db.insert("pages", row);
    if (source) {
      await copyDocument(ctx, source._id, templateId, false);
      if (source.form) await copyFormDefinitions(ctx, new Map([[source._id, templateId]]), [source]);
    } else await insertDocument(ctx, templateId, input.markdown ? markdownToBlocks(input.markdown) : []);
    if (input.values && input.databaseId) {
      // Template rows are validated with the same rules as real rows.
      await recordsUpdate.run(ctx, { id: templateId, values: input.values });
    }
    return { template: { _id: templateId, ...row } };
  },
});

export const templatesApply = defineOp({
  name: "templates.apply",
  kind: "mutation",
  title: "Use template",
  description:
    "Creates a new page from a template (under parentId), or a new row from a database row template. Content, icon, property values and subpages are copied; {{today}} becomes today's date.",
  input: z.object({ templateId: id, parentId: id.nullable().optional(), title: title.optional(), index: z.number().int().min(0).optional() }),
  async run(ctx, { templateId, parentId = null, title: newTitle, index }) {
    const tpl = await requirePage(ctx, templateId);
    if (!tpl.isTemplate) throw new MaxError("VALIDATION", "That page isn't a template.");
    const pages = await allPages(ctx);
    const filledTitle = cleanTitle(newTitle ?? fillTemplateText(tpl.title, ctx.now));
    const family: PageRow[] = [];
    const depthById = new Map([[templateId, 0]]);
    let subtreeDepth = 0;
    // Descendants are visited parent first. Skip archived branches as a unit.
    const tree = descendants(pages, templateId);
    const responses = await responseRowsIn(ctx.db, ctx.ownerId, tree, [tpl]);
    for (const child of tree) {
      const parent = child.parentId ?? child.databaseId;
      const depth = parent ? depthById.get(parent) : undefined;
      if (child.archivedAt || depth === undefined || responses.has(child._id)) continue;
      family.push(child);
      depthById.set(child._id, depth + 1);
      subtreeDepth = Math.max(subtreeDepth, depth + 1);
    }
    if (pages.length + family.length + 1 > await pageLimit(ctx)) {
      throw new MaxError("LIMIT", "Applying this template would go past your page limit.");
    }
    const database = tpl.databaseId ? await requireDatabase(ctx, tpl.databaseId) : null;
    const parent = !database && parentId ? await requirePage(ctx, parentId) : null;
    if (parent?.kind === "database") throw new MaxError("VALIDATION", "Add rows to a database with records.create instead of nesting pages under it.");
    const parentDepth = depthOf(pages, database?._id ?? parent?._id ?? null);
    if (parentDepth + 1 + subtreeDepth > LIMITS.depth) {
      throw new MaxError("LIMIT", `Pages can be nested up to ${LIMITS.depth} levels deep.`);
    }
    let newId: string;
    let record: PageRow | undefined;
    if (database) {
      const input = Object.fromEntries(Object.entries(tpl.values ?? {}).map(([k, v]) => [k, typeof v === "string" ? fillTemplateText(v, ctx.now) : v]));
      const { values } = await applyValues(ctx, database, input);
      const siblings = pages.filter((p) => p.databaseId === database._id && !p.parentId && !p.isTemplate && !p.archivedAt).sort(byRank);
      const row = newPageRow(ctx, { databaseId: database._id, title: filledTitle, icon: tpl.icon, cover: tpl.cover, coverPosition: tpl.coverPosition ?? 50, rank: rankAt(siblings, index), values });
      newId = await ctx.db.insert("pages", row);
      record = { _id: newId, ...row };
    } else {
      const row = newPageRow(ctx, {
        parentId,
        kind: tpl.kind,
        title: filledTitle,
        icon: tpl.icon,
        cover: tpl.cover,
        coverPosition: tpl.coverPosition ?? 50,
        fullWidth: tpl.fullWidth,
        rank: rankAt(treeChildren(pages, parentId), index),
        ...(tpl.kind === "database" ? { properties: tpl.properties, views: tpl.views } : {}),
      });
      newId = await ctx.db.insert("pages", row);
    }
    await copyDocument(ctx, templateId, newId, true);
    const map = new Map([[templateId, newId]]);
    for (const child of family) {
      const { _id, ...rest } = child;
      const asRow = !!child.databaseId && !child.parentId;
      const cid = await ctx.db.insert("pages", {
        ...rest,
        parentId: asRow ? null : (map.get(child.parentId!) ?? newId),
        databaseId: asRow ? (map.get(child.databaseId!) ?? newId) : null,
        isTemplate: asRow ? child.isTemplate : false,
        createdAt: ctx.now,
        updatedAt: ctx.now,
        lastOpenedAt: null,
        favoriteRank: null,
      });
      map.set(_id, cid);
      await copyDocument(ctx, _id, cid, true);
    }
    if (database && record) await afterRecordChange(ctx, database, null, record);
    await copyFormDefinitions(ctx, map, [tpl, ...family]);
    return { id: newId };
  },
});

/* ── Gallery ─────────────────────────────────────────────────────────────── */

export const galleryList = defineOp({
  name: "gallery.list",
  kind: "query",
  title: "List template gallery",
  description: "Built-in templates, including software development, customer feedback, video projects, tasks and notes, that can be added with gallery.install.",
  input: z.object({}),
  async run() {
    return { templates: GALLERY.map(({ root: _root, ...t }) => t) };
  },
});

/** What a template installed so far: chart sources by key, and pages whose charts wait for them. */
interface InstallContext {
  sources: Map<string, { databaseId: string; properties: PropertyDef[]; questions?: FormQuestion[] }>;
  charts: { pageId: string; charts: GalleryChart[] }[];
}

/** Installs a gallery node and everything inside it, then adds its chart blocks. */
async function installNode(ctx: OpContext, node: GalleryNode, parentId: string | null, index?: number): Promise<string> {
  const install: InstallContext = { sources: new Map(), charts: [] };
  const pageId = await installTree(ctx, node, parentId, index, install);
  for (const pending of install.charts) {
    const blocks = pending.charts.map((chart) => chartBlock(chart, install));
    const doc = (await ctx.db.list("documents", ctx.ownerId, { field: "pageId", value: pending.pageId }))[0];
    if (!doc) continue;
    const content = [...parseContent(doc.content), ...pairUp(blocks)];
    await ctx.db.patch("documents", doc._id, { content: JSON.stringify(content), updatedAt: ctx.now });
  }
  return pageId;
}

/** Charts sit two to a row, like a dashboard (an odd last one takes the full width). */
function pairUp(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (let i = 0; i < blocks.length; i += 2) {
    if (i + 1 >= blocks.length) out.push(blocks[i]);
    else out.push({ id: crypto.randomUUID(), type: "columnList", props: {}, children: [blocks[i], blocks[i + 1]].map((b) => ({ id: crypto.randomUUID(), type: "column", props: { width: 1 }, children: [b] })) });
  }
  return out;
}

function chartBlock(chart: GalleryChart, install: InstallContext): Block {
  const source = install.sources.get(chart.source);
  if (!source) throw new MaxError("VALIDATION", `Gallery chart "${chart.title}" has no source "${chart.source}".`);
  // A form's columns are found by question title, a database's by property name.
  const prop = (name?: string) => {
    if (!name) return "";
    const q = source.questions?.find((x) => x.title === name);
    const found = q?.propertyId ? source.properties.find((p) => p.id === q.propertyId) : source.properties.find((p) => p.name === name);
    if (!found) throw new MaxError("VALIDATION", `Gallery chart "${chart.title}" refers to "${name}", which isn't in "${chart.source}".`);
    return found.id;
  };
  return {
    id: crypto.randomUUID(),
    type: "chart",
    props: { ...CHART_BLOCK_DEFAULTS, title: chart.title, databaseId: source.databaseId, chart: chart.chart, groupBy: prop(chart.groupBy), seriesBy: prop(chart.seriesBy), valueProperty: prop(chart.valueProperty), aggregate: chart.aggregate ?? "count", dateBucket: chart.dateBucket ?? "month", hideEmpty: !!chart.hideEmpty },
    children: [],
  };
}

/** Questions for a form template, with keys turned into the ids branching refers to. */
function galleryQuestions(form: GalleryForm): FormQuestion[] {
  const ids = new Map(form.questions.map((q) => [q.key ?? "", formId()]));
  const ref = (k?: string) => (!k ? null : k === "submit" ? "submit" : (ids.get(k) ?? null));
  return form.questions.map((q) => ({
    ...blankQuestion(q.type, q.title),
    ...(q.key ? { id: ids.get(q.key)! } : {}),
    ...(q.description ? { description: q.description } : {}),
    ...(q.required ? { required: true } : {}),
    ...(q.options ? { options: q.options.map((o) => (typeof o === "string" ? { id: formId(), label: o } : { id: formId(), label: o.label, goTo: ref(o.goTo) })) } : {}),
    ...(q.allowOther ? { allowOther: true } : {}),
    ...(q.scale ? { scale: q.scale } : {}),
    ...(q.rows ? { rows: q.rows.map((label) => ({ id: formId(), label })) } : {}),
    ...(q.columns ? { columns: q.columns.map((label) => ({ id: formId(), label })) } : {}),
    ...(q.next ? { next: ref(q.next) } : {}),
    ...(q.validation ? { validation: q.validation } : {}),
    ...(q.points !== undefined ? { points: q.points } : {}),
    ...(q.partialCredit ? { partialCredit: true } : {}),
    ...(q.explanation ? { explanation: q.explanation } : {}),
    ...(q.pick ? { pick: q.pick } : {}),
  })).map((built, i) => {
    // Answer keys name options by label; installed options have fresh ids.
    const src = form.questions[i];
    if (!src.correct && !src.accepted && src.value === undefined) return built;
    const correct = src.correct?.map((label) => (built.type === "true_false" ? label.toLowerCase() : built.options?.find((o) => o.label === label)?.id ?? "")).filter(Boolean);
    return { ...built, answerKey: { ...(correct?.length ? { correct } : {}), ...(src.accepted ? { accepted: src.accepted } : {}), ...(src.value !== undefined ? { value: src.value, tolerance: src.tolerance ?? null } : {}) } };
  });
}

async function installTree(ctx: OpContext, node: GalleryNode, parentId: string | null, index: number | undefined, install: InstallContext): Promise<string> {
  if (node.form) {
    // Forms install as drafts with their response columns ready, so charts can point at them.
    const { pageId, databaseId } = await createForm(ctx, { parentId, title: node.title, icon: node.icon ?? null, index, description: node.form.description, questions: galleryQuestions(node.form), settings: node.form.settings });
    const { questions, properties } = await prepareResponseColumns(ctx, pageId);
    if (node.key) install.sources.set(node.key, { databaseId: databaseId!, properties, questions });
    return pageId;
  }
  const pages = await allPages(ctx);
  const isDb = !!node.database;
  let properties: PropertyDef[] | undefined;
  let views;
  if (node.database) {
    properties = [{ id: TITLE_PROPERTY_ID, name: "Name", type: "title" }];
    for (const p of node.database.properties) {
      properties.push({
        id: shortId(),
        name: p.name,
        type: p.type,
        ...(p.options ? { options: p.options.map((o): SelectOption => ({ id: shortId(), ...o })) } : {}),
        ...(p.formula ? { formula: p.formula } : {}),
      });
    }
    const byName = (n?: string) => properties!.find((p) => p.name === n)?.id ?? null;
    views = node.database.views.map((v) => {
      const view = defaultView(properties!, v.name, v.type);
      view.groupByPropertyId = byName(v.groupBy);
      view.datePropertyId = byName(v.date);
      if (v.type === "gallery") view.cardPreview = "cover";
      if (v.sort) view.sorts = [{ propertyId: byName(v.sort.property)!, direction: v.sort.direction }];
      if (v.choices) view.filters = v.choices.map(({property,option}) => {
        const p = properties!.find(p => p.name === property && (p.type === "select" || p.type === "status"));
        const o = p?.options?.find(o => o.name === option);
        if (!p || !o) throw new MaxError("VALIDATION", `Invalid gallery filter: ${property} / ${option}.`);
        return { id: shortId(), propertyId: p.id, operator: "equals" as const, value: o.name };
      });
      return view;
    });
  }
  const row = newPageRow(ctx, {
    kind: isDb ? "database" : "page",
    parentId,
    title: node.title,
    icon: node.icon ?? null,
    rank: rankAt(treeChildren(pages, parentId), index),
    fullWidth: isDb,
    ...(isDb ? { properties, views } : {}),
  });
  const pageId = await ctx.db.insert("pages", row);
  await insertDocument(ctx, pageId, node.markdown ? markdownToBlocks(node.markdown) : []);
  if (node.database) {
    for (const r of node.database.rows ?? []) {
      await recordsCreate.run(ctx, { databaseId: pageId, values: { Name: r.title, ...(r.values ?? {}) }, markdown: r.markdown });
    }
    for (const t of node.database.templates ?? []) {
      // Placeholders like {{today}} stay as text until the template is used.
      const values = Object.fromEntries(Object.entries(t.values ?? {}).filter(([, v]) => !(typeof v === "string" && v.includes("{{"))));
      const { template } = await templatesCreate.run(ctx, { databaseId: pageId, title: t.title, markdown: t.markdown, values });
      const raw = Object.entries(t.values ?? {}).filter(([, v]) => typeof v === "string" && v.includes("{{"));
      if (raw.length) {
        const props = properties!;
        const extra = Object.fromEntries(raw.map(([k, v]) => [props.find((p) => p.name === k)?.id ?? k, v as string]));
        await ctx.db.patch("pages", template._id, { values: { ...template.values, ...extra } });
      }
      for (const child of t.children ?? []) await installTree(ctx, child, template._id, undefined, install);
    }
  }
  if (node.database && node.key) install.sources.set(node.key, { databaseId: pageId, properties: properties! });
  if (node.charts?.length) install.charts.push({ pageId, charts: node.charts });
  for (const child of node.children ?? []) await installTree(ctx, child, pageId, undefined, install);
  return pageId;
}

function galleryMetrics(node: GalleryNode): { count: number; depth: number } {
  let count = 1 + (node.form ? 1 : 0) + (node.database?.rows?.length ?? 0) + (node.database?.templates?.length ?? 0);
  let childDepth = node.form || node.database?.rows?.length || node.database?.templates?.length ? 1 : 0;
  for (const template of node.database?.templates ?? []) {
    for (const child of template.children ?? []) {
      const sub = galleryMetrics(child);
      count += sub.count;
      childDepth = Math.max(childDepth, sub.depth + 2);
    }
  }
  for (const child of node.children ?? []) {
    const sub = galleryMetrics(child);
    count += sub.count;
    childDepth = Math.max(childDepth, sub.depth + 1);
  }
  return { count, depth: childDepth };
}

export const galleryInstall = defineOp({
  name: "gallery.install",
  kind: "mutation",
  title: "Add template from gallery",
  description: "Adds a built-in template to your workspace (at the top level, under parentId, or at a sibling index). Returns the new page id.",
  input: z.object({ key: z.string(), parentId: id.nullable().optional(), index: z.number().int().min(0).optional() }),
  async run(ctx, { key, parentId = null, index }) {
    const tpl = GALLERY.find((g) => g.key === key);
    if (!tpl) throw new MaxError("NOT_FOUND", `No gallery template "${key}". Use gallery.list to see them.`);
    const parent = parentId ? await requirePage(ctx, parentId) : null;
    if (parent?.kind === "database") throw new MaxError("VALIDATION", "Add rows to a database with records.create instead of nesting pages under it.");
    const pages = await allPages(ctx);
    const metrics = galleryMetrics(tpl.root);
    if (pages.length + metrics.count > (await pageLimit(ctx))) {
      throw new MaxError("LIMIT", "Adding this template would go past your page limit.");
    }
    const parentDepth = depthOf(pages, parent?._id ?? null);
    if (parentDepth + 1 + metrics.depth > LIMITS.depth) {
      throw new MaxError("LIMIT", `Pages can be nested up to ${LIMITS.depth} levels deep.`);
    }
    const pageId = await installNode(ctx, tpl.root, parentId, index);
    return { id: pageId };
  },
});

export { installNode, galleryMetrics };
