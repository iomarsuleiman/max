import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";
import type { Storage } from "../lib/domain/db";
import { R2_PREFIX } from "../lib/domain/r2";
import { internalMutation, internalQuery, type MutationCtx } from "./_generated/server";

const expireUpload = makeFunctionReference<"mutation", { token: string }>("assetUploads:expire");
const deleteR2Object = makeFunctionReference<"action", { key: string }>("r2:deleteObject");
const ttl = 10 * 60_000;

type UploadClaim = Parameters<NonNullable<Storage["claimUpload"]>>[0];
export type UploadReceipts = Required<Pick<Storage, "createUploadUrl" | "claimUpload">> & {
  recordUpload(file: UploadClaim): Promise<void>;
};

export function uploadReceipts(ctx: MutationCtx): UploadReceipts {
  async function issue(file: Pick<UploadClaim, "ownerId" | "accountId"> | UploadClaim) {
    const token = crypto.randomUUID();
    await ctx.db.insert("assetUploads", { ...file, token, expiresAt: Date.now() + ttl });
    await ctx.scheduler.runAfter(ttl, expireUpload, { token });
    return token;
  }
  return {
    async createUploadUrl({ ownerId, accountId }) {
      const token = await issue({ ownerId, accountId });
      return new URL(`/asset-upload?token=${token}`, process.env.CONVEX_SITE_URL).href;
    },
    async recordUpload(file) {
      await issue(file);
    },
    async claimUpload({ ownerId, accountId, storageId, size, type }) {
      const receipt = await ctx.db.query("assetUploads").withIndex("by_storageId", (q) => q.eq("storageId", storageId)).unique();
      if (!receipt || receipt.ownerId !== ownerId || receipt.accountId !== accountId ||
          receipt.expiresAt <= Date.now() || receipt.size !== size || receipt.type !== type) return false;
      await ctx.db.delete(receipt._id);
      return true;
    },
  };
}

export const available = internalQuery({
  args: { token: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { token }) => {
    const ticket = await ctx.db.query("assetUploads").withIndex("by_token", (q) => q.eq("token", token)).unique();
    return !!ticket && !ticket.storageId && ticket.expiresAt > Date.now();
  },
});

export const complete = internalMutation({
  args: { token: v.string(), storageId: v.id("_storage"), size: v.number(), type: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { token, ...file }) => {
    const ticket = await ctx.db.query("assetUploads").withIndex("by_token", (q) => q.eq("token", token)).unique();
    if (!ticket || ticket.storageId || ticket.expiresAt <= Date.now()) return false;
    await ctx.db.patch(ticket._id, file);
    return true;
  },
});

export const expire = internalMutation({
  args: { token: v.string() },
  returns: v.null(),
  handler: async (ctx, { token }) => {
    const ticket = await ctx.db.query("assetUploads").withIndex("by_token", (q) => q.eq("token", token)).unique();
    if (ticket && ticket.expiresAt <= Date.now()) {
      if (ticket.storageId?.startsWith(R2_PREFIX)) {
        await ctx.scheduler.runAfter(0, deleteR2Object, { key: ticket.storageId.slice(R2_PREFIX.length) });
      } else if (ticket.storageId) {
        const id = ctx.db.system.normalizeId("_storage", ticket.storageId);
        if (id) await ctx.storage.delete(id);
      }
      await ctx.db.delete(ticket._id);
    }
    return null;
  },
});
