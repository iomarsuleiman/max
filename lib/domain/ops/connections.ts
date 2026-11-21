import { z } from "zod";
import { defineOp, id, type OpContext } from "./define";
import { accountOf, workspaceOf } from "../workspaces";
import { isOrgNamespace } from "../organizations";
import * as conn from "../connections";

/* Provider connections over MCP and the API: read status, pause, resume, run now. Connecting
   (which needs the person to sign in at the provider) happens in Settings → Connections. */

function who(ctx: OpContext) {
  return { id: ctx.actor?.id ?? accountOf(ctx.ownerId), name: ctx.actor?.name ?? null };
}
const wsOf = (ctx: OpContext) => (isOrgNamespace(ctx.ownerId) ? ctx.ownerId : workspaceOf(ctx.ownerId));

export const connectionsList = defineOp({
  name: "connections.list",
  kind: "query",
  title: "List connected services",
  description: "GitHub, Google Calendar, Drive, Gmail, Plain, Slack and Teams connections in this workspace, with their status. Never returns credentials.",
  input: z.object({}),
  run: async (ctx) => conn.listConnections(ctx.db, who(ctx), wsOf(ctx)),
});

export const syncsList = defineOp({
  name: "syncs.list",
  kind: "query",
  title: "List syncs",
  description: "Syncs between connected services and Max databases: direction, schedule, last run, errors and changes waiting for review.",
  input: z.object({}),
  run: async (ctx) => conn.listSyncs(ctx.db, who(ctx), wsOf(ctx)),
});

export const syncsHistory = defineOp({
  name: "syncs.history",
  kind: "query",
  title: "Sync history",
  description: "A sync's recent runs and the rows where both sides changed (waiting for someone to choose).",
  input: z.object({ id }),
  run: async (ctx, { id: syncId }) => conn.syncHistory(ctx.db, who(ctx), syncId),
});

export const syncsUpdate = defineOp({
  name: "syncs.update",
  kind: "mutation",
  title: "Pause, resume or run a sync",
  description: "Pauses or resumes a sync, changes how often it runs (minutes, 5–1440), or asks it to run now (within a few minutes).",
  input: z.object({ id, paused: z.boolean().optional(), runNow: z.boolean().optional(), intervalMinutes: z.number().int().min(5).max(1440).optional() }),
  run: async (ctx, { id: syncId, ...patch }) => conn.updateSync(ctx.db, who(ctx), syncId, patch, ctx.now),
});

export const syncsResolve = defineOp({
  name: "syncs.resolve",
  kind: "mutation",
  title: "Resolve a sync conflict",
  description: "For a row changed on both sides: keep Max's version (sent back on the next run) or the connected service's.",
  input: z.object({ id, keep: z.enum(["max", "external"]) }),
  run: async (ctx, { id: conflictId, keep }) => conn.resolveConflict(ctx.db, who(ctx), conflictId, keep, ctx.now),
});
