import { internalMutationGeneric, makeFunctionReference, mutationGeneric, queryGeneric, type GenericDataModel, type GenericMutationCtx } from "convex/server";
import { v } from "convex/values";
import { expireDueAttempts, finishPublicUpload, startPublicUpload, loadPublicForm, loadResult, logAttemptEvent, saveAttempt, startAttempt, submitAttempt, submitPublicForm, type Respondent } from "../lib/domain/formRespond";
import { convexDb, convexStorage } from "./convexDb";
import { tokenForFormLink } from "../lib/domain/formLinks";
import { guard } from "./sharing";
import { uploadReceipts } from "./assetUploads";

/**
 * Form, quiz and exam respondents: no workspace access. The link token resolves the published
 * version; a signed-in identity is optional and only recorded for forms that ask people to sign in.
 */

type Identity = { subject: string; name?: string; givenName?: string; email?: string };

async function respondentOf(ctx: { auth: { getUserIdentity(): Promise<Identity | null> } }): Promise<Respondent | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return { id: identity.subject, name: (identity.name || identity.givenName || identity.email?.split("@")[0] || "Someone").slice(0, 120), email: identity.email ?? null };
}

const writer = (ctx: unknown) => {
  const c = ctx as GenericMutationCtx<GenericDataModel>;
  return { db: convexDb(c.db), storage: convexStorage(c.storage, undefined, uploadReceipts(c as never)) };
};

const expireRef = makeFunctionReference<"mutation">("forms:expire");

export const get = queryGeneric({
  args: { token: v.string() },
  handler: async (ctx, a) => guard(async () => loadPublicForm(convexDb(ctx.db), a.token, await respondentOf(ctx), Date.now())),
});

/** The respondent token behind a readable address, /<handle>/form/<slug> (null when there is none). */
export const byLink = queryGeneric({
  args: { handle: v.string(), slug: v.string() },
  handler: async (ctx, a) => guard(async () => tokenForFormLink(convexDb(ctx.db), a.handle.slice(0, 64), a.slug.slice(0, 64))),
});

export const result = queryGeneric({
  args: { token: v.string(), resultKey: v.string() },
  handler: async (ctx, a) => guard(async () => loadResult(convexDb(ctx.db), a.token, a.resultKey, Date.now())),
});

export const submit = mutationGeneric({
  args: { input: v.any() },
  handler: async (ctx, a) =>
    guard(async () => {
      const w = writer(ctx);
      return submitPublicForm(w.db, w.storage, a.input, await respondentOf(ctx), Date.now());
    }),
});

export const start = mutationGeneric({
  args: { input: v.any() },
  handler: async (ctx, a) =>
    guard(async () => {
      const w = writer(ctx);
      const out = await startAttempt(w.db, w.storage, a.input, await respondentOf(ctx), Date.now());
      // A durable check at the deadline submits the attempt even if the browser is gone.
      if (out.expiresAt) await (ctx as GenericMutationCtx<GenericDataModel>).scheduler.runAt(out.expiresAt + 1_000, expireRef, {});
      return out;
    }),
});

export const save = mutationGeneric({
  args: { input: v.any() },
  handler: async (ctx, a) =>
    guard(async () => {
      const w = writer(ctx);
      return saveAttempt(w.db, w.storage, a.input, await respondentOf(ctx), Date.now());
    }),
});

export const event = mutationGeneric({
  args: { input: v.any() },
  handler: async (ctx, a) => guard(async () => logAttemptEvent(writer(ctx).db, null, a.input, await respondentOf(ctx), Date.now())),
});

export const finish = mutationGeneric({
  args: { input: v.any() },
  handler: async (ctx, a) =>
    guard(async () => {
      const w = writer(ctx);
      return submitAttempt(w.db, w.storage, a.input, await respondentOf(ctx), Date.now());
    }),
});

export const uploadStart = mutationGeneric({
  args: { input: v.any() },
  handler: async (ctx, a) =>
    guard(async () => {
      const w = writer(ctx);
      return startPublicUpload(w.db, w.storage, a.input, await respondentOf(ctx), Date.now());
    }),
});

export const uploadFinish = mutationGeneric({
  args: { input: v.any() },
  handler: async (ctx, a) =>
    guard(async () => {
      const w = writer(ctx);
      return finishPublicUpload(w.db, w.storage, a.input, await respondentOf(ctx), Date.now());
    }),
});

/** Scheduled at each deadline, and every minute as a backstop: submits attempts whose time is up. */
export const expire = internalMutationGeneric({
  args: {},
  handler: async (ctx) => {
    const w = writer(ctx);
    try {
      return await expireDueAttempts(w.db, w.storage, Date.now());
    } catch (err) {
      console.error(JSON.stringify({ level: "error", where: "forms.expire", message: err instanceof Error ? err.message : String(err) }));
      throw err;
    }
  },
});
