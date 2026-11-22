import { actionGeneric, internalActionGeneric, internalMutationGeneric, makeFunctionReference, mutationGeneric, queryGeneric, type GenericDataModel, type GenericMutationCtx } from "convex/server";
import { ConvexError, v } from "convex/values";
import * as conn from "../lib/domain/connections";
import * as flows from "../lib/domain/connections/flows";
import { runStep } from "../lib/domain/connections/steps";
import { hmacHex, parseKey, safeEqual } from "../lib/domain/connections/crypto";
import { execute } from "../lib/domain/ops";
import { resolveScope } from "../lib/domain/workspaces";
import { convexDb } from "./convexDb";
import { checkSecret } from "./ops";
import { guard } from "./sharing";

/**
 * Provider connections and sync (lib/domain/connections). Management runs in queries and
 * mutations with the signed-in identity; anything that talks to GitHub, Google, Plain, Slack
 * or Teams runs in actions (flows.ts), which reach the database only through `step`.
 */

type Identity = { subject: string; name?: string; email?: string };
async function who(ctx: { auth: { getUserIdentity(): Promise<Identity | null> } }) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new ConvexError({ code: "UNAUTHENTICATED", message: "Sign in to manage connections." });
  return { id: identity.subject, name: identity.name ?? identity.email ?? "Someone" };
}
const writer = (ctx: unknown) => convexDb((ctx as GenericMutationCtx<GenericDataModel>).db);
const ws = v.optional(v.union(v.string(), v.null()));

const stepRef = makeFunctionReference<"mutation">("connections:step");
const runRef = makeFunctionReference<"action">("connections:run");
const deliverRef = makeFunctionReference<"action">("integrations:deliver");

function host(ctx: { runMutation: (ref: never, args: never) => Promise<unknown> }): flows.Host {
  return {
    step: (name, args) => ctx.runMutation(stepRef as never, { name, args } as never) as never,
    env: process.env,
    key: parseKey(process.env.MAX_CONNECTIONS_KEY),
    site: process.env.MAX_SITE_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "https://max.chaos.fail",
  };
}

/** The database half of flows (internal: only actions in this file call it). */
export const step = internalMutationGeneric({
  args: { name: v.string(), args: v.any() },
  handler: async (ctx, a) =>
    guard(async () => {
      if (!(flows.STEP_NAMES as readonly string[]).includes(a.name)) throw new ConvexError({ code: "VALIDATION", message: "Unknown step." });
      const result = (await runStep(writer(ctx), a.name as flows.StepName, a.args ?? {}, Date.now())) as { queued?: number } | null;
      if (result && typeof result === "object" && (result.queued ?? 0) > 0) await ctx.scheduler.runAfter(0, deliverRef, {});
      return result ?? null;
    }),
});

/* ── Reading ─────────────────────────────────────────────────────────────── */

export const catalog = queryGeneric({ args: {}, handler: async () => conn.catalog(process.env) });

export const list = queryGeneric({
  args: { ws },
  handler: async (ctx, a) => guard(async () => conn.listConnections(convexDb(ctx.db), await who(ctx), a.ws ?? null)),
});
export const syncs = queryGeneric({
  args: { ws },
  handler: async (ctx, a) => guard(async () => conn.listSyncs(convexDb(ctx.db), await who(ctx), a.ws ?? null)),
});
export const history = queryGeneric({
  args: { syncId: v.string() },
  handler: async (ctx, a) => guard(async () => conn.syncHistory(convexDb(ctx.db), await who(ctx), a.syncId)),
});
export const hookSecret = queryGeneric({
  args: { syncId: v.string() },
  handler: async (ctx, a) => guard(async () => conn.syncHookSecret(convexDb(ctx.db), await who(ctx), a.syncId)),
});
export const policy = queryGeneric({
  args: { ws: v.string() },
  handler: async (ctx, a) => guard(async () => conn.appPolicy(convexDb(ctx.db), (await conn.namespaceFor(convexDb(ctx.db), await who(ctx), a.ws)).ns)),
});
export const requests = queryGeneric({
  args: { ws: v.string() },
  handler: async (ctx, a) => guard(async () => conn.appRequests(convexDb(ctx.db), await who(ctx), a.ws)),
});
/** A synced row's source, for its page: only for someone who can open the row. */
export const recordLink = queryGeneric({
  args: { ws, recordId: v.string() },
  handler: async (ctx, a) =>
    guard(async () => {
      const me = await who(ctx);
      const db = convexDb(ctx.db);
      const scope = await resolveScope(db, me.id, a.ws ?? undefined);
      await execute("pages.get", { id: a.recordId }, { db, storage: null, ownerId: scope.ownerId, now: Date.now(), source: "ui", ...(scope.org ? { org: { role: scope.org.role }, actor: { id: me.id, name: me.name, image: null } } : {}) }, "query");
      return conn.recordLink(db, scope.ownerId, a.recordId);
    }),
});

/* ── Changing ────────────────────────────────────────────────────────────── */

export const update = mutationGeneric({
  args: { id: v.string(), patch: v.object({ paused: v.optional(v.boolean()), shared: v.optional(v.boolean()), transferTo: v.optional(v.string()), notify: v.optional(v.union(v.null(), v.object({ events: v.array(v.string()), databaseIds: v.union(v.null(), v.array(v.string())) }))) }) },
  handler: async (ctx, a) => guard(async () => conn.updateConnection(writer(ctx), await who(ctx), a.id, a.patch, Date.now())),
});
export const disconnect = mutationGeneric({
  args: { id: v.string(), removeRows: v.optional(v.boolean()), retentionDays: v.optional(v.union(v.number(), v.null())) },
  handler: async (ctx, a) => guard(async () => conn.disconnect(writer(ctx), await who(ctx), a.id, !!a.removeRows, Date.now(), a.retentionDays ?? null)),
});
export const createSync = mutationGeneric({
  args: { input: v.any() },
  handler: async (ctx, a) =>
    guard(async () => {
      const r = await conn.createSync(writer(ctx), await who(ctx), a.input as conn.SyncInput, Date.now());
      await ctx.scheduler.runAfter(0, runRef, { syncId: r.sync.id, trigger: "manual" });
      return r;
    }),
});
export const updateSync = mutationGeneric({
  args: {
    id: v.string(),
    patch: v.object({
      paused: v.optional(v.boolean()),
      intervalMinutes: v.optional(v.number()),
      conflictPolicy: v.optional(v.union(v.literal("external"), v.literal("max"), v.literal("ask"))),
      name: v.optional(v.string()),
      runNow: v.optional(v.boolean()),
      notifyInbox: v.optional(v.boolean()),
      fieldMap: v.optional(v.array(v.object({ field: v.string(), propertyId: v.string() }))),
    }),
  },
  handler: async (ctx, a) =>
    guard(async () => {
      const r = await conn.updateSync(writer(ctx), await who(ctx), a.id, a.patch, Date.now());
      if (a.patch.runNow || a.patch.paused === false) await ctx.scheduler.runAfter(0, runRef, { syncId: a.id, trigger: "manual" });
      return r;
    }),
});
export const deleteSync = mutationGeneric({
  args: { id: v.string() },
  handler: async (ctx, a) => guard(async () => conn.deleteSync(writer(ctx), await who(ctx), a.id, Date.now())),
});
export const resolve = mutationGeneric({
  args: { id: v.string(), keep: v.union(v.literal("max"), v.literal("external")) },
  handler: async (ctx, a) => guard(async () => conn.resolveConflict(writer(ctx), await who(ctx), a.id, a.keep, Date.now())),
});
export const setPolicy = mutationGeneric({
  args: {
    ws: v.string(),
    patch: v.object({
      mode: v.optional(v.union(v.literal("open"), v.literal("approved"))),
      allowed: v.optional(v.array(v.string())),
      blocked: v.optional(v.array(v.string())),
      approval: v.optional(v.array(v.string())),
      orgRatePerMinute: v.optional(v.union(v.number(), v.null())),
      orgDailyQuota: v.optional(v.union(v.number(), v.null())),
    }),
  },
  handler: async (ctx, a) => guard(async () => conn.setAppPolicy(writer(ctx), await who(ctx), a.ws, a.patch, Date.now())),
});
export const request = mutationGeneric({
  args: { ws: v.string(), key: v.string(), reason: v.optional(v.string()) },
  handler: async (ctx, a) => guard(async () => conn.requestApproval(writer(ctx), await who(ctx), a.ws, a.key, a.reason ?? "", Date.now())),
});
export const decide = mutationGeneric({
  args: { id: v.string(), decision: v.union(v.literal("approved"), v.literal("denied")) },
  handler: async (ctx, a) => guard(async () => conn.decideApproval(writer(ctx), await who(ctx), a.id, a.decision, Date.now())),
});

/* ── Talking to providers ────────────────────────────────────────────────── */

const actionGuard = async <T>(fn: () => Promise<T>) => guard(fn);

export const start = actionGeneric({
  args: { provider: v.string(), browserBinding: v.string(), ws, shared: v.optional(v.boolean()), reconnect: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, a) => actionGuard(async () => flows.startOAuth(host(ctx as never), await who(ctx), { provider: a.provider, workspace: a.ws ?? null, shared: a.shared, reconnect: a.reconnect ?? null, browserBinding: a.browserBinding })),
});
export const connectKey = actionGeneric({
  args: { provider: v.string(), ws, shared: v.optional(v.boolean()), key: v.string() },
  handler: async (ctx, a) => actionGuard(async () => flows.connectWithKey(host(ctx as never), await who(ctx), { provider: a.provider, workspace: a.ws ?? null, shared: a.shared, key: a.key })),
});
export const preview = actionGeneric({
  args: { connectionId: v.string(), object: v.string(), config: v.record(v.string(), v.string()) },
  handler: async (ctx, a) => actionGuard(async () => flows.preview(host(ctx as never), await who(ctx), a)),
});

/** Called by Max's web server when a provider redirects back (app/api/connections/callback). */
export const complete = actionGeneric({
  args: { secret: v.string(), state: v.string(), code: v.string(), accountId: v.string(), browserBinding: v.string() },
  handler: async (ctx, a) => {
    checkSecret(a.secret);
    return actionGuard(async () => {
      const r = await flows.completeOAuth(host(ctx as never), { state: a.state, code: a.code, accountId: a.accountId, browserBinding: a.browserBinding });
      return r;
    });
  },
});

/** A provider change notice (GitHub webhook), relayed by app/api/connections/hooks with the raw body. */
export const hook = mutationGeneric({
  args: { secret: v.string(), syncId: v.string(), body: v.string(), signature: v.string() },
  handler: async (ctx, a) => {
    checkSecret(a.secret);
    const db = writer(ctx);
    const target = await conn.hookTarget(db, a.syncId).catch(() => null);
    if (!target?.secret) return { ok: false };
    const expected = `sha256=${await hmacHex(target.secret, a.body)}`;
    if (!safeEqual(expected, a.signature)) return { ok: false };
    await conn.markDue(db, a.syncId, Date.now());
    await ctx.scheduler.runAfter(0, runRef, { syncId: a.syncId, trigger: "hook" });
    return { ok: true };
  },
});

export const run = internalActionGeneric({
  args: { syncId: v.string(), trigger: v.optional(v.union(v.literal("schedule"), v.literal("manual"), v.literal("hook"))) },
  handler: async (ctx, a) => flows.runSync(host(ctx as never), a.syncId, a.trigger ?? "schedule"),
});

/** Every few minutes (convex/crons.ts): due syncs, then waiting Slack/Teams posts. */
export const tick = internalActionGeneric({
  args: {},
  handler: async (ctx) => {
    if (!process.env.MAX_CONNECTIONS_KEY) return { skipped: true };
    return flows.tick(host(ctx as never));
  },
});
export const posts = internalActionGeneric({
  args: {},
  handler: async (ctx) => (process.env.MAX_CONNECTIONS_KEY ? flows.deliverPosts(host(ctx as never)) : 0),
});
