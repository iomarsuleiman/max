import { mutationGeneric, queryGeneric, type GenericDataModel, type GenericMutationCtx } from "convex/server";
import { v } from "convex/values";
import { loadPublicForm, submitPublicForm, type Respondent } from "../lib/domain/formRespond";
import { convexDb, convexStorage } from "./convexDb";
import { guard } from "./sharing";
import { uploadReceipts } from "./assetUploads";

/**
 * Form respondents: no workspace access. The link token resolves the published version; a
 * signed-in identity is optional and only recorded for forms that ask people to sign in.
 */

type Identity = { subject: string; name?: string; givenName?: string; email?: string };

async function respondentOf(ctx: { auth: { getUserIdentity(): Promise<Identity | null> } }): Promise<Respondent | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return { id: identity.subject, name: (identity.name || identity.givenName || identity.email?.split("@")[0] || "Someone").slice(0, 120) };
}

export const get = queryGeneric({
  args: { token: v.string() },
  handler: async (ctx, a) => guard(async () => loadPublicForm(convexDb(ctx.db), a.token, await respondentOf(ctx), Date.now())),
});

export const submit = mutationGeneric({
  args: { input: v.any() },
  handler: async (ctx, a) =>
    guard(async () => {
      const c = ctx as GenericMutationCtx<GenericDataModel>;
      return submitPublicForm(convexDb(c.db), convexStorage(ctx.storage, undefined, uploadReceipts(ctx as never)), a.input, await respondentOf(ctx), Date.now());
    }),
});
