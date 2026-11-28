import { z } from "zod";
import { MaxError } from "./errors";
import type { Db, Storage } from "./db";
import { FILE_LIMITS, acceptedTypes, type FormAnswers, type FormQuestion } from "./forms";
import type { FormRow, FormUploadRow, FormVersionRow } from "./types";

/**
 * Respondent uploads for file questions. Every upload starts from a single-use storage ticket
 * issued for one form, one question and one respondent attempt (`holder`), is claimed against that
 * ticket (never from a caller-supplied storage id alone), and only becomes part of a response when
 * that response is submitted. Unattached uploads are removed after a day.
 */

export const UPLOAD_TTL_MS = 24 * 3600_000;
/** The storage "account" respondent uploads are issued to: a form, never a person's workspace. */
export const uploadAccount = (pageId: string) => `form:${pageId}`;
const HOLDER = /^[A-Za-z0-9_-]{8,64}$/;

export const uploadStartInput = z.object({
  token: z.string().max(64),
  version: z.number().int().min(1),
  questionId: z.string().max(64),
  holder: z.string().regex(HOLDER),
  name: z.string().min(1).max(200),
  type: z.string().max(100),
  size: z.number().int().min(1),
});

/** Checks an upload request against the question's rules and issues a storage ticket. */
export async function startUpload(db: Db, storage: Storage | null, form: FormRow, version: FormVersionRow, input: z.infer<typeof uploadStartInput>, respondentId: string | null, now: number) {
  if (!storage) throw new MaxError("INTERNAL", "File uploads aren't available right now.");
  const q = version.questions.find((x) => x.id === input.questionId);
  if (!q || q.type !== "file") throw new MaxError("VALIDATION", "That question doesn't take files.");
  const type = input.type.toLowerCase();
  if (!acceptedTypes(q).includes(type)) throw new MaxError("VALIDATION", `“${input.name}” isn't a file type this question accepts.`);
  const maxBytes = Math.min(q.maxFileMB ?? FILE_LIMITS.maxFileMB, FILE_LIMITS.maxFileMB) * 1_048_576;
  if (input.size > maxBytes) throw new MaxError("LIMIT", `“${input.name}” is larger than ${Math.round(maxBytes / 1_048_576)} MB.`);
  const mine = (await db.list("formUploads", form.ownerId, { field: "holder", value: input.holder })).filter((u) => u.pageId === form.pageId);
  if (mine.filter((u) => u.questionId === q.id && u.status !== "attached").length >= Math.min(q.maxFiles ?? 1, FILE_LIMITS.maxFiles) * 2) throw new MaxError("LIMIT", "Too many uploads for this question. Remove some and try again.");
  if (mine.length >= FILE_LIMITS.perResponse * 2) throw new MaxError("LIMIT", "Too many uploads for one response.");
  const account = uploadAccount(form.pageId);
  let ticket: { uploadUrl: string; method: "PUT" | "POST"; headers: Record<string, string>; storageId: string | null };
  const direct = storage.createUpload ? await storage.createUpload({ type, size: input.size, ownerId: form.ownerId, accountId: account }) : null;
  if (direct) ticket = { uploadUrl: direct.url, method: "PUT", headers: direct.headers, storageId: direct.storageId };
  else ticket = { uploadUrl: await storage.createUploadUrl({ ownerId: form.ownerId, accountId: account }), method: "POST", headers: { "Content-Type": type }, storageId: null };
  const uploadId = await db.insert("formUploads", {
    ownerId: form.ownerId,
    pageId: form.pageId,
    questionId: q.id,
    holder: input.holder,
    respondentId,
    status: "pending",
    storageId: null,
    name: input.name.replace(/[\\/\0]/g, "_").slice(0, 200),
    type,
    size: input.size,
    responseId: null,
    createdAt: now,
  });
  return { uploadId, ...ticket };
}

export const uploadFinishInput = z.object({ token: z.string().max(64), uploadId: z.string().max(64), holder: z.string().regex(HOLDER), storageId: z.string().min(1).max(300) });

/** Claims the uploaded blob against its ticket: only the bytes uploaded for this request count. */
export async function finishUpload(db: Db, storage: Storage | null, form: FormRow, input: z.infer<typeof uploadFinishInput>) {
  const row = await db.get("formUploads", input.uploadId);
  if (!row || row.ownerId !== form.ownerId || row.pageId !== form.pageId || row.holder !== input.holder || row.status !== "pending") throw new MaxError("NOT_FOUND", "That upload doesn't exist.");
  const ok = await storage?.claimUpload?.({ ownerId: form.ownerId, accountId: uploadAccount(form.pageId), storageId: input.storageId, size: row.size, type: row.type });
  if (!ok) throw new MaxError("FORBIDDEN", "That upload couldn't be confirmed. Upload the file again.");
  await db.patch("formUploads", row._id, { status: "uploaded", storageId: input.storageId });
  return { id: row._id, name: row.name, type: row.type, size: row.size };
}

/**
 * At submit: every file answer must name uploads made by this attempt for that question. They're
 * attached to the response, and their names become the answer's text.
 */
export async function attachUploads(db: Db, form: FormRow, questions: FormQuestion[], answers: FormAnswers, holder: string, responseId: string, lenient = false) {
  const fileQs = questions.filter((q) => q.type === "file" && Array.isArray(answers[q.id]));
  if (!fileQs.length) return { files: {}, names: {} as Record<string, string> };
  const mine = new Map((await db.list("formUploads", form.ownerId, { field: "holder", value: holder })).filter((u) => u.pageId === form.pageId).map((u) => [u._id, u]));
  const files: Record<string, { id: string; name: string; type: string; size: number }[]> = {};
  const names: Record<string, string> = {};
  for (const q of fileQs) {
    const list: FormUploadRow[] = [];
    for (const uid of answers[q.id] as string[]) {
      const u = mine.get(uid);
      if (!u || u.questionId !== q.id || u.status !== "uploaded" || !u.storageId) {
        // Auto-submits keep what finished uploading and drop the rest.
        if (lenient) continue;
        throw new MaxError("VALIDATION", `${q.title || "A file question"}: a file didn't finish uploading. Upload it again.`, { errors: [{ questionId: q.id, message: "Upload this file again." }] });
      }
      list.push(u);
    }
    for (const u of list) await db.patch("formUploads", u._id, { status: "attached", responseId });
    if (!list.length) continue;
    files[q.id] = list.map((u) => ({ id: u._id, name: u.name, type: u.type, size: u.size }));
    names[q.id] = list.map((u) => u.name).join(", ").slice(0, 1000);
  }
  return { files, names };
}

/** Deletes upload rows and their blobs (unattached ones past their day, or a response's or form's own). */
export async function removeUploads(db: Db, storage: Storage | null, rows: FormUploadRow[]) {
  for (const u of rows) {
    if (u.storageId) await storage?.remove(u.storageId);
    await db.delete("formUploads", u._id);
  }
  return rows.length;
}

/** The sweep: uploads never attached to a response are removed after a day. */
export async function sweepUploads(db: Db, storage: Storage | null, now: number, limit = 200) {
  const stale: FormUploadRow[] = [];
  for (const status of ["pending", "uploaded"] as const) {
    for (const u of await db.findBy("formUploads", "status", status)) if (u.createdAt < now - UPLOAD_TTL_MS && stale.length < limit) stale.push(u);
  }
  return removeUploads(db, storage, stale);
}
