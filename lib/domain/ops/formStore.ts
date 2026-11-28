import { MaxError, notFound } from "../errors";
import type { FormRow, PageRow } from "../types";
import { publicQuestion } from "../grading";
import type { OpContext } from "./define";

/*
 * Form rows that follow their page through the page lifecycle. Kept free of other operation
 * imports so pages.ts and templates.ts can use them without import cycles.
 */

export async function formOf(ctx: Pick<OpContext, "db" | "ownerId">, pageId: string): Promise<FormRow | null> {
  return (await ctx.db.list("forms", ctx.ownerId, { field: "pageId", value: pageId }))[0] ?? null;
}

export async function requireFormRow(ctx: Pick<OpContext, "db" | "ownerId">, page: PageRow): Promise<FormRow> {
  if (!page.form) throw new MaxError("VALIDATION", "That page isn't a form.", { pageId: page._id });
  const form = await formOf(ctx, page._id);
  if (!form) throw notFound();
  return form;
}

/**
 * Copies form definitions onto copied pages (duplicate, templates): the copy starts as an
 * unpublished draft with no link, no versions and no responses. A response database copied in
 * the same operation is used by the copy; otherwise the copy keeps filling the original one.
 * `sources` are the copied pages (only form pages among them are looked up). Copied from another
 * workspace (`fromOwnerId`), a form whose database wasn't copied too gets a fresh one on publish.
 */
export async function copyFormDefinitions(ctx: Pick<OpContext, "db" | "ownerId" | "now">, idMap: ReadonlyMap<string, string>, sources: readonly PageRow[], fromOwnerId = ctx.ownerId) {
  for (const source of sources) {
    const oldId = source._id;
    const newId = idMap.get(oldId);
    if (!source.form || !newId) continue;
    const form = await formOf({ db: ctx.db, ownerId: fromOwnerId }, oldId);
    if (!form) continue;
    const { _id, ...rest } = form;
    const sameWorkspace = fromOwnerId === ctx.ownerId;
    const databaseId = form.databaseId ? (idMap.get(form.databaseId) ?? (sameWorkspace ? form.databaseId : null)) : null;
    await ctx.db.insert("forms", {
      ...rest,
      ownerId: ctx.ownerId,
      pageId: newId,
      // Someone copying another workspace's quiz gets the questions, never its answer key.
      questions: form.questions.map((q) => {
        const base = databaseId ? q : (({ propertyId: _p, ...rest }) => rest)(q);
        return sameWorkspace ? base : publicQuestion(base);
      }),
      quizColumns: databaseId ? (form.quizColumns ?? null) : null,
      status: "draft",
      revision: 1,
      publishedVersionId: null,
      version: 0,
      publicToken: null,
      databaseId,
      responseCount: 0,
      publishedAt: null,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    });
    await ctx.db.patch("pages", newId, { form: true });
  }
}

/** Removes everything a form page owns: definition, versions, responses and counters. */
export async function removeFormData(ctx: OpContext, pageId: string) {
  // Uploaded files go with their form (blob first, then the row).
  for (const u of await ctx.db.list("formUploads", ctx.ownerId, { field: "pageId", value: pageId })) {
    if (u.storageId) await ctx.storage?.remove(u.storageId);
    await ctx.db.delete("formUploads", u._id);
  }
  for (const table of ["forms", "formVersions", "formResponses", "formRate", "formAttempts"] as const) {
    for (const row of await ctx.db.list(table, ctx.ownerId, { field: "pageId", value: pageId })) await ctx.db.delete(table, row._id);
  }
}

/**
 * Pages to leave out when copying `subtree` (parents first): the rows of response databases
 * belonging to forms in the copy, and everything inside those rows. Copies never carry responses.
 */
export async function responseRowsIn(db: OpContext["db"], ownerId: string, subtree: readonly PageRow[], also: readonly PageRow[] = []): Promise<Set<string>> {
  const databases = new Set<string>();
  for (const p of [...also, ...subtree]) {
    if (!p.form) continue;
    const form = (await db.list("forms", ownerId, { field: "pageId", value: p._id }))[0];
    if (form?.databaseId) databases.add(form.databaseId);
  }
  const out = new Set<string>();
  if (!databases.size) return out;
  for (const p of subtree) {
    if ((p.databaseId && !p.parentId && databases.has(p.databaseId)) || (p.parentId && out.has(p.parentId))) out.add(p._id);
  }
  return out;
}
