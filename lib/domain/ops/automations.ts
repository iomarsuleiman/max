import { z } from "zod";
import { MaxError, notFound } from "../errors";
import type { AutomationRule } from "../types";
import { defineOp, id, type OpContext } from "./define";
import { requireDatabase, requirePage } from "./helpers";
import { shortId } from "./databaseDefaults";
import { AUTOMATION_LIMITS, matches, recordRun, runRule } from "./recordHooks";

const action = z.discriminatedUnion("type", [
  z.object({ type: z.literal("set"), propertyId: z.string().max(64), value: z.unknown() }),
  z.object({ type: z.literal("set_now"), propertyId: z.string().max(64) }),
  z.object({ type: z.literal("assign_actor"), propertyId: z.string().max(64) }),
  z.object({ type: z.literal("notify"), to: z.union([z.enum(["assignees", "creator"]), z.array(z.string().max(256)).max(20)]), message: z.string().trim().min(1).max(500) }),
  z.object({ type: z.literal("post"), connectionId: z.string().min(1).max(64), message: z.string().trim().min(1).max(500) }),
  z.object({
    type: z.literal("provider_action"),
    connectionId: z.string().min(1).max(64),
    action: z.enum(["github_create_issue", "calendar_create_event", "plain_mark_done"]),
    config: z.record(z.string(), z.string().max(200)).optional(),
    titleTemplate: z.string().max(200).optional(),
    extra: z.record(z.string(), z.string().max(200)).optional(),
  }),
]);
const trigger = z.discriminatedUnion("type", [
  z.object({ type: z.literal("created") }),
  z.object({ type: z.literal("changed"), propertyId: z.string().max(64), to: z.union([z.string().max(100), z.boolean(), z.null()]).optional() }),
  z.object({ type: z.literal("button"), label: z.string().trim().min(1).max(40) }),
  z.object({ type: z.literal("schedule"), every: z.enum(["day", "week", "month"]), title: z.string().trim().min(1).max(200), day: z.number().int().min(-1).max(31).nullable().optional(), hour: z.number().int().min(0).max(23).nullable().optional(), tz: z.string().max(64).nullable().optional() }),
  z.object({ type: z.literal("external_event"), provider: z.string().min(1).max(40), event: z.enum(["created", "updated", "deleted"]), syncId: z.string().max(64).nullable().optional() }),
]);
const condition = z.object({ propertyId: z.string().max(64), operator: z.enum(["is", "is_not", "is_empty", "is_not_empty", "contains", "before_today", "after_today"]), value: z.union([z.string().max(200), z.number(), z.boolean(), z.null()]).optional() });
const branch = z.object({ name: z.string().trim().max(60).optional(), conditions: z.array(condition).min(1).max(10), conditionMode: z.enum(["all", "any"]).optional(), actions: z.array(action).min(1).max(AUTOMATION_LIMITS.actions) });

const PERIOD = { day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000 };

/** Minutes a time zone is ahead of UTC at a moment (Intl, so daylight saving is handled). */
function tzOffset(at: number, tz: string): number {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(at)).map((p) => [p.type, p.value]));
    return (Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute) - Math.floor(at / 60_000) * 60_000) / 60_000;
  } catch {
    return 0;
  }
}

/**
 * When a recurring automation next runs, in its time zone: every day at an hour, on a weekday
 * each week, or on a day of the month (the last day with -1; short months use their last day).
 * Without day and hour it keeps the old "one period later" behavior.
 */
export function nextRun(trigger: Extract<AutomationRule["trigger"], { type: "schedule" }>, after: number): number {
  if ((trigger.day === null || trigger.day === undefined) && (trigger.hour === null || trigger.hour === undefined)) return after + PERIOD[trigger.every];
  const tz = trigger.tz || "UTC";
  const hour = trigger.hour ?? 9;
  for (let i = 0; i < 400; i++) {
    const local = new Date(after + tzOffset(after, tz) * 60_000 + i * 86_400_000);
    const y = local.getUTCFullYear();
    const m = local.getUTCMonth();
    const d = local.getUTCDate();
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const ok =
      trigger.every === "day" ||
      (trigger.every === "week" && local.getUTCDay() === (trigger.day ?? 1)) ||
      (trigger.every === "month" && d === (trigger.day === -1 || (trigger.day ?? 1) > last ? last : (trigger.day ?? 1)));
    if (!ok) continue;
    const guess = Date.UTC(y, m, d, hour);
    const at = guess - tzOffset(guess, tz) * 60_000;
    if (at > after) return at;
  }
  return after + PERIOD[trigger.every];
}

/** Keeps the schedule index in step with a database's recurring rules. */
async function syncSchedules(ctx: OpContext, databaseId: string, rules: AutomationRule[]) {
  const existing = (await ctx.db.list("schedules", ctx.ownerId)).filter((r) => r.databaseId === databaseId);
  const wanted = rules.filter((r) => r.enabled && r.trigger.type === "schedule");
  for (const row of existing) if (!wanted.some((r) => r.id === row.ruleId)) await ctx.db.delete("schedules", row._id);
  for (const r of wanted) {
    const had = existing.find((e) => e.ruleId === r.id);
    // A changed schedule (day, hour, time zone) takes effect from its next occurrence.
    if (had) {
      await ctx.db.patch("schedules", had._id, { nextAt: nextRun(r.trigger as Extract<AutomationRule["trigger"], { type: "schedule" }>, ctx.now) });
      continue;
    }
    await ctx.db.insert("schedules", { ownerId: ctx.ownerId, databaseId, ruleId: r.id, nextAt: nextRun(r.trigger as Extract<AutomationRule["trigger"], { type: "schedule" }>, ctx.now) });
  }
}

/**
 * Runs recurring automations that are due (the daily job): each creates its row with the rule's
 * title, then applies the rule's actions to it, and is scheduled for its next period. Bounded.
 */
export async function runDueSchedules(db: OpContext["db"], storage: OpContext["storage"], now: number, budget = 200) {
  let ran = 0;
  for (const s of (await db.listAll("schedules", 5000)).filter((x) => x.nextAt <= now)) {
    if (ran >= budget) break;
    const ctx: OpContext = { db, storage, ownerId: s.ownerId, now, source: "ui", actor: { id: "system", name: "Max", image: null } };
    const database = await db.get("pages", s.databaseId);
    const rule = database?.ownerId === s.ownerId && !database.archivedAt ? (database.automations ?? []).find((r) => r.id === s.ruleId && r.enabled && r.trigger.type === "schedule") : null;
    if (!database || !rule || rule.trigger.type !== "schedule") {
      await db.delete("schedules", s._id);
      continue;
    }
    const { recordsCreate } = await import("./databases");
    const { record } = await recordsCreate.run(ctx, { databaseId: database._id, title: rule.trigger.title });
    const row = await db.get("pages", record._id);
    if (row) {
      await runRule(ctx, database, rule, row);
      await recordRun(ctx, (await db.get("pages", database._id))!, [rule.id], row);
    }
    // Catch up without flooding: the next run comes after now.
    await db.patch("schedules", s._id, { nextAt: Math.max(nextRun(rule.trigger, now), now + 60_000) });
    ran++;
  }
  return { ran };
}

export const automationsList = defineOp({
  name: "automations.list",
  kind: "query",
  title: "List automations",
  description: "A database's automations: when a row is created, a property changes (optionally to a value), or a button is pressed, then set properties, stamp the date, assign the person acting, or notify people. With run counts and the last error.",
  input: z.object({ databaseId: id }),
  async run(ctx, { databaseId }) {
    const db = await requireDatabase(ctx, databaseId);
    return { automations: db.automations ?? [] };
  },
});

export const automationsSave = defineOp({
  name: "automations.save",
  kind: "mutation",
  title: "Save automation",
  description: "Creates or replaces one automation on a database. A schedule trigger creates a row with its title every day, week or month (recurring tasks). Other rules run in the same transaction as the change that triggers them and never trigger each other. Up to 20 per database, 10 actions each.",
  input: z.object({ databaseId: id, automation: z.object({ id: z.string().max(32).optional(), name: z.string().trim().min(1).max(80), enabled: z.boolean().default(true), trigger, conditions: z.array(condition).max(10).optional(), conditionMode: z.enum(["all", "any"]).optional(), actions: z.array(action).min(1).max(AUTOMATION_LIMITS.actions), branches: z.array(branch).max(5).optional(), elseActions: z.array(action).max(AUTOMATION_LIMITS.actions).optional() }) }),
  async run(ctx, { databaseId, automation }) {
    const db = await requireDatabase(ctx, databaseId);
    const props = new Set((db.properties ?? []).map((p) => p.id));
    props.add("title");
    if (automation.trigger.type === "schedule" && automation.trigger.tz) {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: automation.trigger.tz });
      } catch {
        throw new MaxError("VALIDATION", `"${automation.trigger.tz}" isn't a time zone.`);
      }
    }
    const branchRefs = (automation.branches ?? []).flatMap((b) => [...b.conditions.map((c) => c.propertyId), ...b.actions.flatMap((a) => ("propertyId" in a ? [a.propertyId] : []))]);
    const refs = [...(automation.trigger.type === "changed" ? [automation.trigger.propertyId] : []), ...[...automation.actions, ...(automation.elseActions ?? [])].flatMap((a) => ("propertyId" in a ? [a.propertyId] : [])), ...(automation.conditions ?? []).map((c) => c.propertyId), ...branchRefs];
    const missing = refs.find((r) => !props.has(r));
    if (missing) throw new MaxError("VALIDATION", `"${missing}" isn't a property of this database.`);
    const list = db.automations ?? [];
    const rule: AutomationRule = { ...list.find((r) => r.id === automation.id), ...automation, id: automation.id ?? shortId() } as AutomationRule;
    const next = list.some((r) => r.id === rule.id) ? list.map((r) => (r.id === rule.id ? rule : r)) : [...list, rule];
    if (next.length > AUTOMATION_LIMITS.rules) throw new MaxError("LIMIT", `A database can have up to ${AUTOMATION_LIMITS.rules} automations.`);
    await ctx.db.patch("pages", db._id, { automations: next, updatedAt: ctx.now });
    await syncSchedules(ctx, db._id, next);
    return { automation: rule };
  },
});

export const automationsDelete = defineOp({
  name: "automations.delete",
  kind: "mutation",
  title: "Delete automation",
  description: "Removes one automation from a database.",
  input: z.object({ databaseId: id, automationId: z.string().max(32) }),
  async run(ctx, { databaseId, automationId }) {
    const db = await requireDatabase(ctx, databaseId);
    const next = (db.automations ?? []).filter((r) => r.id !== automationId);
    await ctx.db.patch("pages", db._id, { automations: next, updatedAt: ctx.now });
    await syncSchedules(ctx, db._id, next);
    return { ok: true };
  },
});

export const automationsPress = defineOp({
  name: "automations.press",
  kind: "mutation",
  title: "Press an automation button",
  description: "Runs a button automation on one row, as if someone pressed its button.",
  input: z.object({ recordId: id, automationId: z.string().max(32) }),
  async run(ctx, { recordId, automationId }) {
    const record = await requirePage(ctx, recordId);
    if (!record.databaseId) throw new MaxError("VALIDATION", "That page isn't a database row.");
    const db = await requireDatabase(ctx, record.databaseId);
    const rule = (db.automations ?? []).find((r) => r.id === automationId && r.trigger.type === "button");
    if (!rule) throw notFound("button");
    if (!rule.enabled) throw new MaxError("VALIDATION", "That button is turned off.");
    await runRule(ctx, db, rule, record);
    await recordRun(ctx, (await ctx.db.get("pages", db._id))!, [rule.id], record);
    return { ok: true };
  },
});

export const automationsPreview = defineOp({
  name: "automations.preview",
  kind: "query",
  title: "Preview an automation",
  description: "A dry run of an automation (saved or not) against a database's rows: which rows match its conditions and what it would do to each (then or else branch). Nothing changes. For schedules, also when it would next run.",
  input: z.object({ databaseId: id, automation: z.object({ trigger, conditions: z.array(condition).max(10).optional(), conditionMode: z.enum(["all", "any"]).optional(), actions: z.array(action).max(AUTOMATION_LIMITS.actions), branches: z.array(branch).max(5).optional(), elseActions: z.array(action).max(AUTOMATION_LIMITS.actions).optional() }), limit: z.number().int().min(1).max(50).optional() }),
  async run(ctx, { databaseId, automation, limit = 20 }) {
    const db = await requireDatabase(ctx, databaseId);
    const props = db.properties ?? [];
    const name = (pid: string) => props.find((p) => p.id === pid)?.name ?? pid;
    const describe = (a: z.infer<typeof action>) =>
      a.type === "set" ? `Set ${name(a.propertyId)} to ${String(props.find((p) => p.id === a.propertyId)?.options?.find((o) => o.id === a.value)?.name ?? a.value ?? "empty")}`
      : a.type === "set_now" ? `Stamp ${name(a.propertyId)} with now`
      : a.type === "assign_actor" ? `Assign the person acting to ${name(a.propertyId)}`
      : a.type === "notify" ? `Notify ${Array.isArray(a.to) ? `${a.to.length} people` : a.to === "assignees" ? "everyone assigned" : "whoever created it"}: “${a.message}”`
      : a.type === "provider_action" ? (a.action === "github_create_issue" ? `Create GitHub issue${a.config?.repo ? ` in ${a.config.repo}` : ""}` : a.action === "calendar_create_event" ? "Add Google Calendar event" : "Mark Plain thread done")
      : `Post to a channel: “${a.message}”`;
    const rows = (await ctx.db.list("pages", ctx.ownerId, { field: "databaseId", value: databaseId })).filter((r) => !r.archivedAt && !r.isTemplate).slice(0, 500);
    const rule = { ...automation, id: "preview", name: "Preview", enabled: true } as AutomationRule;
    const pickBranch = (r: (typeof rows)[number]) => {
      if (matches(rule, db, r, ctx.now)) return { label: "then", actions: automation.actions };
      for (let i = 0; i < (automation.branches ?? []).length; i++) {
        const b = automation.branches![i];
        if (matches(b, db, r, ctx.now)) return { label: b.name || `branch ${i + 2}`, actions: b.actions };
      }
      return { label: "else", actions: automation.elseActions ?? [] };
    };
    const results = rows.slice(0, limit).map((r) => {
      const picked = pickBranch(r);
      return { recordId: r._id, title: r.title || "Untitled", branch: picked.label, actions: picked.actions.map(describe) };
    });
    return {
      matching: rows.filter((r) => pickBranch(r).label !== "else").length,
      total: rows.length,
      rows: results,
      nextRunAt: automation.trigger.type === "schedule" ? nextRun(automation.trigger, ctx.now) : null,
    };
  },
});
