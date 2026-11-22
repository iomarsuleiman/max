import type { GenericDataModel, GenericQueryCtx } from "convex/server";
import { validPrincipalId } from "../lib/domain/workspaceManagementPolicy";

export type WorkspaceGuardCtx = Pick<GenericQueryCtx<GenericDataModel>, "db" | "auth">;

export function hasSharedDatabaseReadGate(...extraFlags: string[]): boolean {
  return process.env.MAX_V2_SHARED_DATABASE_READS_ENABLED === "true" &&
    extraFlags.every((flag) => process.env[flag] === "true");
}

export function assertSharedDatabaseWriteGate(denied: () => never, ...extraFlags: string[]): void {
  if (
    process.env.MAX_V2_WORKSPACE_WRITES_ENABLED !== "true" ||
    process.env.MAX_V2_SHARED_DATABASE_METADATA_WRITES_ENABLED !== "true" ||
    extraFlags.some((flag) => process.env[flag] !== "true")
  ) {
    denied();
  }
}

export async function requireValidPrincipal(ctx: WorkspaceGuardCtx, denied: () => never): Promise<string> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity?.subject || !validPrincipalId(identity.subject)) denied();
  return identity.subject;
}
