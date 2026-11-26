import { internalActionGeneric, internalMutationGeneric, internalQueryGeneric, makeFunctionReference } from "convex/server";
import { v } from "convex/values";
import { dueEmails, emailConfigured, markEmail, sendEmail } from "../lib/domain/email";
import { convexDb } from "./convexDb";

/** Transactional email outbox (lib/domain/email.ts), sent every few minutes through Resend. */

const dueRef = makeFunctionReference<"query">("email:due");
const markRef = makeFunctionReference<"mutation">("email:mark");
const purgeInvitesRef=makeFunctionReference<"mutation">("email:purgeInvites");
export const purgeInvites=internalMutationGeneric({args:{},handler:async ctx=>{const db=convexDb(ctx.db);const rows=(await db.findBy("emails","status","pending")).filter(e=>e.kind==="invite");for(const e of rows)await db.delete("emails",e._id);return rows.length;}});

export const due = internalQueryGeneric({ args: { now: v.number() }, handler: async (ctx, a) => dueEmails(convexDb(ctx.db), a.now) });

export const mark = internalMutationGeneric({
  args: { id: v.string(), ok: v.boolean(), error: v.union(v.string(), v.null()), now: v.number() },
  handler: async (ctx, a) => markEmail(convexDb(ctx.db), a.id, a.ok, a.error, a.now),
});

export const send = internalActionGeneric({
  args: {},
  handler: async (ctx) => {
    await ctx.runMutation(purgeInvitesRef,{});
    if (!emailConfigured()) return { sent: 0 };
    const now = Date.now();
    const site = process.env.MAX_SITE_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "https://max.chaos.fail";
    const list = (await ctx.runQuery(dueRef, { now })) as { id: string; to: string; subject: string; text: string; link: string | null }[];
    for (const e of list) {
      const r = await sendEmail(e, site);
      await ctx.runMutation(markRef, { id: e.id, ok: r.ok, error: r.error, now });
    }
    return { sent: list.length };
  },
});
