import { internalMutationGeneric, mutationGeneric, queryGeneric, type GenericDataModel, type GenericMutationCtx } from "convex/server";
import { ConvexError, v } from "convex/values";
import * as comms from "../lib/domain/communications";
import { platformRole, staffCan } from "../lib/domain/admin";
import { convexDb } from "./convexDb";
import { guard } from "./sharing";

/** Official Max announcements (lib/domain/communications.ts): everyone reads; communications staff write. */

type Identity = { subject: string; email?: string; emailVerified?: boolean; name?: string };
const writer = (ctx: unknown) => convexDb((ctx as GenericMutationCtx<GenericDataModel>).db);
const lang = v.optional(v.union(v.literal("en"), v.literal("ar")));

async function me(ctx: { auth: { getUserIdentity(): Promise<Identity | null> } }) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new ConvexError({ code: "UNAUTHENTICATED", message: "Sign in to see what's new." });
  return identity;
}
async function staff(ctx: { auth: { getUserIdentity(): Promise<Identity | null> } }, write: boolean) {
  const identity = await me(ctx);
  const role = identity.emailVerified !== false ? platformRole(identity.email) : null;
  if (!role) throw new ConvexError({ code: "FORBIDDEN", message: "This is for Max's staff." });
  if (write && !staffCan(role, "comms")) throw new ConvexError({ code: "FORBIDDEN", message: "Your staff role can't publish announcements." });
  return { id: identity.subject, name: identity.name ?? identity.email ?? "Max staff" };
}

export const feed = queryGeneric({
  args: { at: v.number(), lang },
  handler: async (ctx, a) => guard(async () => comms.whatsNew(convexDb(ctx.db), (await me(ctx)).subject, a.at, a.lang)),
});
export const mark = mutationGeneric({
  args: { id: v.string(), what: v.union(v.literal("seen"), v.literal("dismissed"), v.literal("acknowledged"), v.literal("clicked"), v.literal("all_seen")), lang },
  handler: async (ctx, a) => guard(async () => comms.markAnnouncement(writer(ctx), (await me(ctx)).subject, a.id, a.what, Date.now(), a.lang)),
});

export const staffList = queryGeneric({ args: { at: v.number() }, handler: async (ctx) => guard(async () => (await staff(ctx, false), comms.listAnnouncements(convexDb(ctx.db)))) });
export const staffAudience = queryGeneric({ args: { audience: v.any(), at: v.number() }, handler: async (ctx, a) => guard(async () => (await staff(ctx, false), comms.audienceSize(convexDb(ctx.db), { audience: a.audience }))) });
export const staffSave = mutationGeneric({
  args: { id: v.optional(v.string()), input: v.any() },
  handler: async (ctx, a) => guard(async () => {
    const who = await staff(ctx, true);
    return a.id ? comms.updateAnnouncement(writer(ctx), who, a.id, a.input, Date.now()) : comms.createAnnouncement(writer(ctx), who, a.input, Date.now());
  }),
});
export const staffAct = mutationGeneric({
  args: { id: v.string(), action: v.union(v.literal("publish"), v.literal("test"), v.literal("pause"), v.literal("withdraw"), v.literal("archive"), v.literal("draft")), confirmTitle: v.optional(v.string()) },
  handler: async (ctx, a) => guard(async () => {
    const who = await staff(ctx, true);
    const db = writer(ctx);
    const now = Date.now();
    if (a.action === "publish") {
      const r = await comms.publishAnnouncement(db, who, a.id, { confirmTitle: a.confirmTitle }, now);
      await comms.deliverAnnouncements(db, now);
      return r;
    }
    if (a.action === "test") {
      const r = await comms.testAnnouncement(db, who, a.id, now);
      await comms.deliverAnnouncements(db, now);
      return r;
    }
    return comms.setAnnouncementStatus(db, who, a.id, a.action === "pause" ? "paused" : a.action === "withdraw" ? "withdrawn" : a.action === "archive" ? "archived" : "draft", now);
  }),
});

/** Every few minutes (crons.ts): scheduled announcements go live, expired ones end, inboxes get theirs. */
export const deliver = internalMutationGeneric({ args: {}, handler: async (ctx) => comms.deliverAnnouncements(writer(ctx), Date.now()) });
