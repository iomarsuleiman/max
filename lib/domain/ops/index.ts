import { z } from "zod";
import { MaxError, serializeError } from "../errors";
import type { OpContext, OpDef } from "./define";
import { defineOp } from "./define";
import { LIMITS, sha256 } from "./helpers";
import * as pages from "./pages";
import * as documents from "./documents";
import * as databases from "./databases";
import * as templates from "./templates";
import * as account from "./account";
import * as versions from "./versions";
import * as comments from "./comments";
import * as graph from "./graph";
import * as profileCard from "./profileCard";
import * as shares from "./shares";
import * as sites from "./sites";
import * as workspaces from "./workspaces";
import * as inboxOps from "./inbox";
import * as peopleOps from "./people";
import * as automationOps from "./automations";
import * as orgAccessOps from "./orgAccess";
import * as approvalOps from "./approvals";
import * as insightOps from "./insights";
import * as platformOps from "./platform";
import * as connectionOps from "./connections";
import * as workOps from "./work";
import * as orgOps from "./orgOps";
import * as onboardingOps from "./onboarding";
import * as mcp2Ops from "./mcp2";
import * as formOps from "./forms";
import * as formExamOps from "./formExams";
import * as analyticsOps from "./analytics";
import { accountOf } from "../workspaces";
import { orgGate } from "./orgGate";
import { queueEvents, scopeFor, scopeGranted, SCOPES } from "../integrations";
import { resourceDb } from "../appResources";
import { queuePosts } from "../connections";

const all: OpDef[] = [];
for (const mod of [pages, documents, databases, templates, account, versions, comments, graph, profileCard, shares, sites, workspaces, inboxOps, peopleOps, automationOps, orgAccessOps, approvalOps, insightOps, platformOps, connectionOps, workOps, orgOps, onboardingOps, mcp2Ops, formOps, formExamOps, analyticsOps]) {
  for (const value of Object.values(mod)) {
    if (value && typeof value === "object" && "name" in value && "run" in value && "input" in value) all.push(value as OpDef);
  }
}

export const batch = defineOp({
  name: "batch",
  kind: "mutation",
  title: "Run several operations",
  description:
    "Runs up to 50 write operations in order as one transaction: if any fails, none are applied, and the error says which one failed. Each item is { op, args } using the same names and inputs as the individual tools.",
  input: z.object({ operations: z.array(z.object({ op: z.string(), args: z.record(z.string(), z.unknown()).optional() })).min(1).max(LIMITS.batchOperations) }),
  async run(ctx, { operations }) {
    const results: unknown[] = [];
    for (const [index, item] of operations.entries()) {
      const def = registry.get(item.op);
      if (!def || def.kind !== "mutation" || def.name === "batch") {
        throw new MaxError("VALIDATION", `Operation ${index + 1} ("${item.op}") isn't a write operation that can run in a batch.`, { failedIndex: index });
      }
      if (def.uiOnly && ctx.source === "mcp") throw new MaxError("VALIDATION", `"${item.op}" isn't available to assistants.`, { failedIndex: index });
      try {
        const gate = await orgGate(item.op, def, item.args, ctx);
        results.push(gate.skip ? gate.skip.result : await runOp(def, item.args ?? {}, gate.ctx));
      } catch (err) {
        const e = serializeError(err);
        throw new MaxError(e.code, `Operation ${index + 1} (${item.op}) failed: ${e.message} Nothing in this batch was applied.`, { ...e.details, failedIndex: index });
      }
    }
    return { results };
  },
});
all.push(batch as OpDef);

export const registry = new Map<string, OpDef>(all.map((op) => [op.name, op]));

export function listOps(): OpDef[] {
  return [...registry.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function runOp(def: OpDef, rawArgs: unknown, ctx: OpContext) {
  const parsed = def.input.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new MaxError("VALIDATION", `Invalid ${issue.path.join(".") || "input"}: ${issue.message}`, { issues: parsed.error.issues.slice(0, 5) });
  }
  if (def.destructive && (parsed.data as { confirm?: boolean }).confirm !== true) {
    throw new MaxError("CONFIRMATION_REQUIRED", `${def.title} permanently removes data. Confirm with the user, then call again with confirm: true.`, { op: def.name });
  }
  return def.run(ctx, parsed.data);
}

function targetOf(args: unknown): string | null {
  const a = (args ?? {}) as Record<string, unknown>;
  const v = a.id ?? a.pageId ?? a.databaseId ?? a.templateId ?? null;
  return typeof v === "string" ? v : null;
}

/**
 * Accounts an admin suspended can read but not change anything; banned accounts can't do either.
 * Applies to whoever is acting (and to the owner of the workspace being acted on).
 */
async function assertInGoodStanding(ctx: OpContext, kind: "query" | "mutation") {
  // Moderation is per account, so it covers every one of its workspaces.
  const ids = new Set([ctx.ownerId, ctx.actor?.id].filter((x): x is string => !!x && x !== "anon").map(accountOf));
  for (const id of ids) {
    const m = (await ctx.db.list("moderation", id))[0];
    if (!m) continue;
    if (m.status === "banned") throw new MaxError("FORBIDDEN", id === accountOf(ctx.actor?.id ?? ctx.ownerId) ? "This account has been banned from Max." : "This workspace is no longer available.");
    if (kind === "mutation") throw new MaxError("FORBIDDEN", id === accountOf(ctx.actor?.id ?? ctx.ownerId) ? "This account is suspended: you can read your pages but not change them. Contact support if you think this is a mistake." : "This workspace is read-only right now.");
  }
}

/**
 * The single entry point for every operation, from the UI, Convex and MCP alike.
 * Validates input, enforces confirmations, and records assistant activity (never content).
 */
export async function execute(name: string, args: unknown, ctx: OpContext, expectKind?: "query" | "mutation") {
  const def = registry.get(name);
  if (!def) throw new MaxError("NOT_FOUND", `Unknown operation "${name}".`);
  if (expectKind && def.kind !== expectKind) throw new MaxError("VALIDATION", `"${name}" is a ${def.kind}, not a ${expectKind}.`);
  if (def.uiOnly && ctx.source === "mcp") throw new MaxError("VALIDATION", `"${name}" isn't available to assistants.`);
  // Connected apps: only operations their granted permissions cover; never destructive ones.
  if (ctx.source === "app") {
    const need = scopeFor(name, def.kind);
    if (!need || def.destructive || def.uiOnly || !scopeGranted(need, ctx.appScopes)) throw new MaxError("FORBIDDEN", need ? `This app wasn't given permission to ${SCOPES[need].label.toLowerCase()}.` : `Apps can't use "${name}".`);
  }
  // Organizations: membership, role and policy checks; may re-scope account-level ops to the caller.
  const gate = await orgGate(name, def, args, ctx);
  if (gate.skip) return gate.skip.result;
  ctx = gate.ctx;
  // An app limited to some pages sees only those (and everything inside them).
  if (ctx.source === "app" && ctx.appResources?.length) ctx = { ...ctx, db: resourceDb(ctx.db, ctx.appResources) };
  // Your own standing is always readable, so a suspended or banned account can see why.
  if (name !== "account.standing") await assertInGoodStanding(ctx, def.kind);
  const audit = (ctx.source === "mcp" || ctx.source === "app") && def.kind === "mutation";
  // Writes may carry an idempotency key: a retry with the same key returns the first result.
  const raw = (args ?? {}) as Record<string, unknown>;
  const key = def.kind === "mutation" && typeof raw.idempotencyKey === "string" ? raw.idempotencyKey.slice(0, 200) : null;
  if (key) {
    const { idempotencyKey: _k, ...rest } = raw;
    args = rest;
    const seen = (await ctx.db.list("idempotency", ctx.ownerId, { field: "key", value: key }))[0];
    if (seen && ctx.now - seen.at < 24 * 3600_000) {
      if (seen.op !== name) throw new MaxError("VALIDATION", `That idempotency key was already used for ${seen.op}. Use a new key for a different operation.`);
      return { ...JSON.parse(seen.result), idempotentReplay: true };
    }
  }
  // Destructive operations may also carry a single-use bound confirmationToken from confirmations.prepare.
  const confirmToken = def.destructive && typeof raw.confirmationToken === "string" ? raw.confirmationToken.trim() : null;
  if (confirmToken) {
    const { confirmationToken: _ct, ...restWithoutToken } = raw;
    args = restWithoutToken;
    const tokenHash = await sha256(confirmToken);
    const rec = (await ctx.db.list("mcpConfirmations", ctx.ownerId, { field: "tokenHash", value: tokenHash }))[0];
    const callerId = ctx.actor?.id ?? ctx.ownerId;
    const target = targetOf(args);
    if (!rec || rec.consumedAt !== null || rec.expiresAt <= ctx.now || rec.op !== name || rec.actorId !== callerId || (rec.targetId !== null && rec.targetId !== target)) {
      throw new MaxError("CONFIRMATION_REQUIRED", "That confirmation token is invalid, expired, already used, or bound to a different target. Prepare a new confirmation before retrying.", { op: name });
    }
    if (rec.revision !== null && target) {
      const doc = (await ctx.db.list("documents", ctx.ownerId, { field: "pageId", value: target }))[0];
      if ((doc?.revision ?? null) !== rec.revision) {
        throw new MaxError("CONFLICT", "The target changed since this confirmation was prepared. Inspect the latest state and prepare a fresh confirmation.", { op: name, expectedRevision: rec.revision, currentRevision: doc?.revision ?? null });
      }
    }
    await ctx.db.patch("mcpConfirmations", rec._id, { consumedAt: ctx.now });
  }
  try {
    const result = await runOp(def, args, ctx);
    if (key) {
      for (const old of await ctx.db.list("idempotency", ctx.ownerId, { field: "key", value: key })) await ctx.db.delete("idempotency", old._id);
      await ctx.db.insert("idempotency", { ownerId: ctx.ownerId, key, op: name, result: JSON.stringify(result ?? null), at: ctx.now });
    }
    if (audit) await ctx.db.insert("audit", { ownerId: ctx.ownerId, op: name, source: ctx.source, targetId: targetOf(args), ok: true, code: null, at: ctx.now });
    // Webhooks for connected apps, queued in this same transaction.
    if (def.kind === "mutation" && ctx.outbox) {
      ctx.outbox.queued += await queueEvents(ctx.db, ctx.ownerId, name, args, result, ctx.now, ctx.actor?.name ?? null);
      // Slack/Teams posts for this change (lib/domain/connections), delivered with the webhooks.
      ctx.outbox.queued += await queuePosts(ctx.db, ctx.ownerId, name, args, result, ctx.now, ctx.actor?.name ?? null, ctx.source);
    }
    return result;
  } catch (err) {
    // Failed mutations roll back, so failures are logged by the transport (see lib/server).
    throw err;
  }
}

export type { OpContext, OpDef };
