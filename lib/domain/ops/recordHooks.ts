/**
 * What happens after a database row is created or changed, in the same transaction:
 *  1. the database's automations (deterministic rules, no AI), and
 *  2. notifications to people newly assigned through Person properties.
 *
 * Automations are bounded on purpose: changes they make never trigger other automations (so
 * rules can't loop or cascade), each database has at most 20 rules with 10 actions each, and
 * every run is counted on the rule with its last error, so failures can be seen and explained.
 * A failing action rolls back the whole change, exactly like a failed edit.
 */
import { MaxError } from "../errors";
import { notify } from "../notifications";
import type { AutomationCondition, AutomationRule, PageRow, PropertyValue } from "../types";
import type { OpContext } from "./define";
import { actorOf } from "./helpers";
import { applyValues } from "./databases";

export const AUTOMATION_LIMITS = { rules: 20, actions: 10 };

const ids = (v: PropertyValue | undefined) => (Array.isArray(v) ? v : []);

function triggered(rule: AutomationRule, before: PageRow | null, after: PageRow): boolean {
  if (!rule.enabled) return false;
  if (rule.trigger.type === "created") return before === null;
  if (rule.trigger.type === "schedule" || rule.trigger.type === "external_event") return false;
  if (rule.trigger.type !== "changed" || !before) return false;
  const { propertyId, to } = rule.trigger;
  const was = before.values?.[propertyId] ?? null;
  const now = after.values?.[propertyId] ?? null;
  if (JSON.stringify(was) === JSON.stringify(now)) return false;
  if (to === undefined) return true;
  return Array.isArray(now) ? now.includes(String(to)) : now === to;
}

/** Whether a row matches a rule's conditions (no conditions: always). */
export function matches(rule: Pick<AutomationRule, "conditions" | "conditionMode">, db: PageRow, record: PageRow, now: number): boolean {
  const conds = rule.conditions ?? [];
  if (!conds.length) return true;
  const props = db.properties ?? [];
  const test = (c: AutomationCondition) => {
    const prop = props.find((p) => p.id === c.propertyId);
    const raw = c.propertyId === "title" ? record.title : record.values?.[c.propertyId];
    const empty = raw === null || raw === undefined || raw === "" || (Array.isArray(raw) && !raw.length) || raw === false;
    const names = (Array.isArray(raw) ? raw : raw === null || raw === undefined ? [] : [raw]).map((v) => String(prop?.options?.find((o) => o.id === v)?.name ?? v).toLowerCase());
    const want = String(c.value ?? "").toLowerCase();
    const wantName = String(prop?.options?.find((o) => o.id === c.value)?.name ?? c.value ?? "").toLowerCase();
    const day = typeof raw === "string" ? Date.parse(raw.length <= 10 ? `${raw}T00:00` : raw) : NaN;
    const today = new Date(new Date(now).toISOString().slice(0, 10) + "T00:00").getTime();
    switch (c.operator) {
      case "is":
        return prop?.type === "checkbox" ? (raw === true) === (c.value === true || c.value === "true") : names.includes(wantName) || names.includes(want);
      case "is_not":
        return prop?.type === "checkbox" ? (raw === true) !== (c.value === true || c.value === "true") : !names.includes(wantName) && !names.includes(want);
      case "is_empty":
        return empty;
      case "is_not_empty":
        return !empty;
      case "contains":
        return names.some((n) => n.includes(want));
      case "before_today":
        return Number.isFinite(day) && day < today;
      case "after_today":
        return Number.isFinite(day) && day > today;
    }
  };
  return rule.conditionMode === "any" ? conds.some(test) : conds.every(test);
}

/** Runs one rule's actions on a row: `actions` when it matches, else first matching `branches[i]`, else `elseActions`. */
export async function runRule(ctx: OpContext, db: PageRow, rule: AutomationRule, record: PageRow): Promise<PageRow> {
  const set: Record<string, unknown> = {};
  const notes: { to: string[]; message: string }[] = [];
  const props = db.properties ?? [];
  let branch = "else";
  let chosen = rule.elseActions ?? [];
  if (matches(rule, db, record, ctx.now)) {
    branch = "then";
    chosen = rule.actions;
  } else if (rule.branches?.length) {
    for (let i = 0; i < rule.branches.length; i++) {
      const b = rule.branches[i];
      if (matches(b, db, record, ctx.now)) {
        branch = b.name || `branch ${i + 2}`;
        chosen = b.actions;
        break;
      }
    }
  }
  lastBranch.set(rule.id, branch);
  for (const action of chosen.slice(0, AUTOMATION_LIMITS.actions)) {
    if (action.type === "set") set[action.propertyId] = action.value;
    else if (action.type === "set_now") set[action.propertyId] = new Date(ctx.now).toISOString().slice(0, 16);
    else if (action.type === "assign_actor") {
      const me = actorOf(ctx);
      if (me) set[action.propertyId] = [...new Set([...ids(record.values?.[action.propertyId]), me])];
    } else if (action.type === "notify") {
      const to =
        action.to === "creator"
          ? [record.createdBy ?? ""]
          : action.to === "assignees"
            ? props.filter((p) => p.type === "person").flatMap((p) => ids({ ...record.values, ...(set as Record<string, PropertyValue>) }[p.id]))
            : action.to;
      notes.push({ to, message: action.message });
    } else if (action.type === "post") {
      // Queued with the change; sent by the webhook/connection worker after it commits.
      const { queueAutomationPost } = await import("../connections");
      const n = await queueAutomationPost(ctx.db, ctx.ownerId, action.connectionId, `${action.message} — “${record.title || "Untitled"}”`, record._id, ctx.now);
      if (ctx.outbox) ctx.outbox.queued += n;
    } else if (action.type === "provider_action") {
      const { queueProviderAction } = await import("../connections");
      const dateProp = props.find((p) => p.type === "date");
      const dateVal = dateProp ? record.values?.[dateProp.id] : undefined;
      const title = (action.titleTemplate?.trim() ? action.titleTemplate.replace(/\{\{title\}\}/g, record.title || "Untitled") : record.title || "Untitled").slice(0, 250);
      const n = await queueProviderAction(
        ctx.db,
        ctx.ownerId,
        action.connectionId,
        action.action,
        title,
        record._id,
        { config: action.config ?? {}, values: { ...(typeof dateVal === "string" ? { start: dateVal } : {}), ...(action.extra ?? {}) } },
        ctx.now,
      );
      if (ctx.outbox) ctx.outbox.queued += n;
    }
  }
  let next = record;
  if (Object.keys(set).length) {
    const { values } = await applyValues(ctx, db, set);
    const patch = { values: { ...record.values, ...values }, updatedAt: ctx.now };
    await ctx.db.patch("pages", record._id, patch);
    next = { ...record, ...patch };
  }
  for (const n of notes) {
    await notify(ctx.db, n.to, { kind: "automation", ownerId: ctx.ownerId, pageId: record._id, actor: ctx.actor ?? null, title: `${rule.name}: ${record.title || "Untitled"}`, body: n.message.slice(0, 500) }, ctx.now);
  }
  return next;
}

/** Which branch a rule last took in this process (for its history entry). */
const lastBranch = new Map<string, string>();

/** Fires `external_event` automations on a database when a synced item arrives from a connected service. */
export async function fireExternalEvent(ctx: OpContext, db: PageRow, providerId: string, event: "created" | "updated" | "deleted", syncId: string, record: PageRow) {
  let current = record;
  const fired: string[] = [];
  const failures = new Map<string, string>();
  for (const rule of db.automations ?? []) {
    if (!rule.enabled || rule.trigger.type !== "external_event") continue;
    if (rule.trigger.provider !== providerId || rule.trigger.event !== event) continue;
    if (rule.trigger.syncId && rule.trigger.syncId !== syncId) continue;
    try {
      current = await runRule(ctx, db, rule, current);
      fired.push(rule.id);
    } catch (error) {
      const code = error instanceof MaxError ? error.code : "INTERNAL";
      const message = error instanceof Error ? error.message : String(error);
      failures.set(rule.id, `${code}: ${message}`.slice(0, 500));
    }
  }
  if (fired.length || failures.size) {
    const latest = (await ctx.db.get("pages", db._id)) ?? db;
    await recordRun(ctx, latest, fired, current);
    if (failures.size) {
      const automations = (latest.automations ?? []).map((rule) => {
        const lastError = failures.get(rule.id);
        return lastError ? { ...rule, lastRunAt: ctx.now, lastError } : rule;
      });
      await ctx.db.patch("pages", db._id, { automations });
      db.automations = automations;
    }
  }
  return current;
}

export async function recordRun(ctx: OpContext, db: PageRow, ruleIds: string[], record?: PageRow) {
  if (!ruleIds.length) return;
  const entry = (id: string) => (record ? [{ at: ctx.now, recordId: record._id, title: record.title || "Untitled", branch: lastBranch.get(id) ?? "then" }] : []);
  const automations = (db.automations ?? []).map((r) => (ruleIds.includes(r.id) ? { ...r, runs: (r.runs ?? 0) + 1, lastRunAt: ctx.now, lastError: null, history: [...entry(r.id), ...(r.history ?? [])].slice(0, 20) } : r));
  await ctx.db.patch("pages", db._id, { automations });
  db.automations = automations;
}

export async function afterRecordChange(ctx: OpContext, db: PageRow, before: PageRow | null, after: PageRow) {
  let record = after;
  const fired: string[] = [];
  for (const rule of db.automations ?? []) {
    if (!triggered(rule, before, after)) continue;
    try {
      record = await runRule(ctx, db, rule, record);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new MaxError("VALIDATION", `The automation “${rule.name}” couldn't run: ${msg}`, { ruleId: rule.id });
    }
    fired.push(rule.id);
  }
  await recordRun(ctx, db, fired, record);
  // Newly assigned people hear about it (not the person who assigned them).
  for (const prop of (db.properties ?? []).filter((p) => p.type === "person")) {
    const was = new Set(ids(before?.values?.[prop.id]));
    const added = ids(record.values?.[prop.id]).filter((id) => !was.has(id));
    if (added.length) {
      await notify(ctx.db, added, { kind: "assigned", ownerId: ctx.ownerId, pageId: record._id, actor: ctx.actor ?? { id: actorOf(ctx) ?? "" }, title: `${ctx.actor?.name ?? "Someone"} assigned you to “${record.title || "Untitled"}”`, key: `assigned:${record._id}:${prop.id}` }, ctx.now);
    }
  }
  return record;
}
