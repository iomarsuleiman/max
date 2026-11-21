import { z } from "zod";
import { MaxError } from "../errors";
import type { PageRow, PropertyDef } from "../types";
import { defineOp, id, type OpContext } from "./define";
import { requireDatabase, requirePage } from "./helpers";
import { accountOf } from "../workspaces";
import { propertiesAdd } from "./databases";

/* Tasks and projects on top of ordinary databases: no second task engine. A "task" is any row
   with a Person property; done means a ticked Done checkbox or a Done-like status. */

const DAY = 86_400_000;
const DONE = /^(done|complete|completed|closed|shipped|resolved)$/i;
const me = (ctx: OpContext) => ctx.actor?.id ?? accountOf(ctx.ownerId);

export function rowDone(row: PageRow, props: PropertyDef[]) {
  return props.some((p) => (p.type === "checkbox" && /done|complete|finished/i.test(p.name) && row.values?.[p.id] === true) || ((p.type === "status" || p.type === "select") && DONE.test(p.options?.find((o) => o.id === row.values?.[p.id])?.name ?? "")));
}
function statusOf(row: PageRow, props: PropertyDef[]) {
  const p = props.find((x) => x.type === "status") ?? props.find((x) => x.type === "select" && /status|stage|state/i.test(x.name));
  return p ? (p.options?.find((o) => o.id === row.values?.[p.id])?.name ?? null) : null;
}
function dueOf(row: PageRow, props: PropertyDef[]) {
  const p = props.find((x) => x.type === "date" && /due|deadline|end|date/i.test(x.name)) ?? props.find((x) => x.type === "date");
  const v = p ? row.values?.[p.id] : null;
  return typeof v === "string" ? v : null;
}
const at = (d: string) => Date.parse(d.length <= 10 ? `${d}T23:59` : d);

async function databases(ctx: OpContext) {
  const pages = await ctx.db.list("pages", ctx.ownerId);
  return { pages, dbs: new Map(pages.filter((p) => p.kind === "database" && !p.archivedAt).map((d) => [d._id, d])) };
}

export const tasksMine = defineOp({
  name: "tasks.mine",
  kind: "query",
  title: "My tasks here",
  description: "Rows assigned to you in this workspace (any database with a Person property): title, database, status, due date, overdue, done. Open ones first, soonest due first.",
  input: z.object({ includeDone: z.boolean().optional(), limit: z.number().int().min(1).max(500).optional() }),
  async run(ctx, { includeDone = false, limit = 200 }) {
    const who = me(ctx);
    const { pages, dbs } = await databases(ctx);
    const out = [];
    for (const row of pages) {
      if (!row.databaseId || row.archivedAt || row.isTemplate) continue;
      const db = dbs.get(row.databaseId);
      const props = db?.properties ?? [];
      if (!props.some((p) => p.type === "person" && Array.isArray(row.values?.[p.id]) && (row.values![p.id] as string[]).includes(who))) continue;
      const done = rowDone(row, props);
      if (done && !includeDone) continue;
      const due = dueOf(row, props);
      out.push({ id: row._id, title: row.title || "Untitled", icon: row.icon, databaseId: db!._id, database: db!.title || "Untitled", status: statusOf(row, props), due, overdue: !done && !!due && at(due) < ctx.now, dueSoon: !done && !!due && at(due) >= ctx.now && at(due) < ctx.now + 7 * DAY, done, updatedAt: row.updatedAt });
    }
    return { tasks: out.sort((a, b) => Number(a.done) - Number(b.done) || (a.due ?? "9999").localeCompare(b.due ?? "9999")).slice(0, limit) };
  },
});

export const tasksCalendar = defineOp({
  name: "tasks.calendar",
  kind: "query",
  title: "Calendar of dates",
  description: "Everything dated in this workspace between two dates: task due dates, milestones and wiki review dates (verifications expiring). For the organization calendar.",
  input: z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  async run(ctx, { from, to }) {
    const lo = Date.parse(`${from}T00:00`);
    const hi = Date.parse(`${to}T23:59`);
    if (!(hi >= lo) || hi - lo > 400 * DAY) throw new MaxError("VALIDATION", "Pick a range of up to about a year.");
    const { pages, dbs } = await databases(ctx);
    const items: { id: string; title: string; date: string; kind: "due" | "milestone" | "review"; database: string | null; done: boolean }[] = [];
    for (const row of pages) {
      if (row.archivedAt || row.isTemplate) continue;
      if (row.verification) {
        const t = row.verification.until;
        if (t >= lo && t <= hi) items.push({ id: row._id, title: row.title || "Untitled", date: new Date(t).toISOString().slice(0, 10), kind: "review", database: null, done: false });
      }
      if (!row.databaseId) continue;
      const db = dbs.get(row.databaseId);
      const props = db?.properties ?? [];
      const due = dueOf(row, props);
      if (!due) continue;
      const t = at(due);
      if (t < lo || t > hi) continue;
      const milestone = props.some((p) => p.type === "checkbox" && /milestone/i.test(p.name) && row.values?.[p.id] === true);
      items.push({ id: row._id, title: row.title || "Untitled", date: due.slice(0, 10), kind: milestone ? "milestone" : "due", database: db?.title ?? null, done: rowDone(row, props) });
    }
    return { items: items.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 1000) };
  },
});

export const projectsOverview = defineOp({
  name: "projects.overview",
  kind: "query",
  title: "Project overview",
  description: "For a projects database: each project's owner, status, due date, progress (from related task rows that are done), overdue tasks and when it last changed.",
  input: z.object({ databaseId: id }),
  async run(ctx, { databaseId }) {
    const db = await requireDatabase(ctx, databaseId);
    const props = db.properties ?? [];
    const { pages, dbs } = await databases(ctx);
    const rows = pages.filter((p) => p.databaseId === databaseId && !p.archivedAt && !p.isTemplate);
    const owner = props.find((p) => p.type === "person");
    const relations = props.filter((p) => p.type === "relation" && p.relationDatabaseId && p.relationDatabaseId !== databaseId);
    const byId = new Map(pages.map((p) => [p._id, p]));
    return {
      projects: rows.map((r) => {
        const tasks = relations.flatMap((rel) => ((r.values?.[rel.id] as string[] | undefined) ?? []).map((tid) => byId.get(tid)).filter((t): t is PageRow => !!t && !t.archivedAt));
        const done = tasks.filter((t) => rowDone(t, dbs.get(t.databaseId ?? "")?.properties ?? [])).length;
        const overdue = tasks.filter((t) => { const p = dbs.get(t.databaseId ?? "")?.properties ?? []; const d = dueOf(t, p); return !rowDone(t, p) && d && at(d) < ctx.now; }).length;
        const due = dueOf(r, props);
        return { id: r._id, title: r.title || "Untitled", icon: r.icon, owners: owner ? ((r.values?.[owner.id] as string[] | undefined) ?? []) : [], status: statusOf(r, props), due, overdue: !rowDone(r, props) && !!due && at(due) < ctx.now, tasks: tasks.length, done, overdueTasks: overdue, progress: tasks.length ? Math.round((done / tasks.length) * 100) : rowDone(r, props) ? 100 : null, updatedAt: Math.max(r.updatedAt, ...tasks.map((t) => t.updatedAt)) };
      }),
    };
  },
});

export const tasksEnhance = defineOp({
  name: "tasks.enhance",
  kind: "mutation",
  title: "Add task features to a database",
  description: "Adds what a task database needs, skipping what's already there: subtasks (a Parent task relation to the same database), dependencies (a Blocked by relation), milestones (a Milestone checkbox), assignee (Assignee person), due dates (Due date) and done (Done checkbox). Loops in Parent task and Blocked by are refused.",
  input: z.object({ databaseId: id, features: z.array(z.enum(["subtasks", "dependencies", "milestones", "assignee", "due", "done"])).min(1) }),
  async run(ctx, { databaseId, features }) {
    const db = await requireDatabase(ctx, databaseId);
    const props = db.properties ?? [];
    const has = (pred: (p: PropertyDef) => boolean) => props.some(pred);
    const added: string[] = [];
    const add = async (name: string, type: string, extra: Record<string, unknown> = {}) => {
      await propertiesAdd.run(ctx, { databaseId, name, type: type as never, ...extra });
      added.push(name);
    };
    if (features.includes("assignee") && !has((p) => p.type === "person")) await add("Assignee", "person");
    if (features.includes("due") && !has((p) => p.type === "date")) await add("Due date", "date");
    if (features.includes("done") && !has((p) => p.type === "checkbox" && /done/i.test(p.name)) && !has((p) => p.type === "status")) await add("Done", "checkbox");
    if (features.includes("subtasks") && !has((p) => p.type === "relation" && p.relationDatabaseId === databaseId && /parent/i.test(p.name))) await add("Parent task", "relation", { relationDatabaseId: databaseId });
    if (features.includes("dependencies") && !has((p) => p.type === "relation" && p.relationDatabaseId === databaseId && /blocked|depends/i.test(p.name))) await add("Blocked by", "relation", { relationDatabaseId: databaseId });
    if (features.includes("milestones") && !has((p) => p.type === "checkbox" && /milestone/i.test(p.name))) await add("Milestone", "checkbox");
    return { added };
  },
});

export const tasksSubtasks = defineOp({
  name: "tasks.subtasks",
  kind: "query",
  title: "Subtasks and blockers of a row",
  description: "For a row in a database with Parent task / Blocked by relations: its subtasks with progress, what it's blocked by, and what it blocks.",
  input: z.object({ id }),
  async run(ctx, { id: rowId }) {
    const row = await requirePage(ctx, rowId);
    if (!row.databaseId) return { parentProperty: null, subtasks: [], blockedBy: [], blocks: [], progress: null };
    const db = await requireDatabase(ctx, row.databaseId);
    const props = db.properties ?? [];
    const parent = props.find((p) => p.type === "relation" && p.relationDatabaseId === db._id && /parent/i.test(p.name));
    const blocked = props.find((p) => p.type === "relation" && p.relationDatabaseId === db._id && /blocked|depends/i.test(p.name));
    const rows = (await ctx.db.list("pages", ctx.ownerId, { field: "databaseId", value: db._id })).filter((r) => !r.archivedAt && !r.isTemplate);
    const view = (r: PageRow) => ({ id: r._id, title: r.title || "Untitled", done: rowDone(r, props), due: dueOf(r, props) });
    const subtasks = parent ? rows.filter((r) => ((r.values?.[parent.id] as string[] | undefined) ?? []).includes(rowId)).map(view) : [];
    const blockedBy = blocked ? ((row.values?.[blocked.id] as string[] | undefined) ?? []).map((bid) => rows.find((r) => r._id === bid)).filter((r): r is PageRow => !!r).map(view) : [];
    const blocks = blocked ? rows.filter((r) => ((r.values?.[blocked.id] as string[] | undefined) ?? []).includes(rowId)).map(view) : [];
    return { parentProperty: parent?.id ?? null, blockedProperty: blocked?.id ?? null, subtasks, blockedBy, blocks, progress: subtasks.length ? Math.round((subtasks.filter((s) => s.done).length / subtasks.length) * 100) : null };
  },
});
