import { describe, expect, it } from "vitest";
import { MemoryDb } from "@/lib/domain/memoryDb";
import { execute } from "@/lib/domain/ops";
import type { Storage } from "@/lib/domain/db";
import { expireDueAttempts, finishPublicUpload, loadPublicForm, startPublicUpload, submitPublicForm } from "@/lib/domain/formRespond";

/** Storage with single-use tickets, like Convex's upload receipts. */
function ticketStorage() {
  const tickets = new Map<string, { ownerId: string; accountId: string; storageId?: string; size?: number; type?: string }>();
  const blobs = new Set<string>();
  const removed: string[] = [];
  const storage: Storage = {
    async createUploadUrl(file) {
      const t = `t${tickets.size + 1}`;
      tickets.set(t, { ...file });
      return `/upload?t=${t}`;
    },
    async claimUpload({ ownerId, accountId, storageId, size, type }) {
      for (const [t, k] of tickets) {
        if (k.storageId === storageId && k.ownerId === ownerId && k.accountId === accountId && k.size === size && k.type === type) {
          tickets.delete(t);
          return true;
        }
      }
      return false;
    },
    async getUrl(id) {
      return blobs.has(id) ? `/files/${id}` : null;
    },
    async remove(id) {
      blobs.delete(id);
      removed.push(id);
    },
  };
  /** What the upload endpoint does: store the body against the ticket. */
  const upload = (url: string, size: number, type: string) => {
    const t = new URL(url, "http://x").searchParams.get("t")!;
    const storageId = `blob_${t}`;
    tickets.set(t, { ...tickets.get(t)!, storageId, size, type });
    blobs.add(storageId);
    return storageId;
  };
  return { storage, upload, removed, blobs };
}

async function world() {
  const db = new MemoryDb();
  const s = ticketStorage();
  let now = Date.UTC(2026, 10, 30, 9);
  const alice = <T,>(op: string, args: Record<string, unknown>) => db.transaction(() => execute(op, args, { db, storage: s.storage, ownerId: "user_alice", now: (now += 1000), source: "ui" })) as Promise<T>;
  const { pageId, databaseId } = await alice<{ pageId: string; databaseId: string }>("forms.create", {
    title: "Applications",
    questions: [{ id: "name", type: "short_text", title: "Name" }, { id: "cv", type: "file", title: "CV", required: true, fileTypes: ["pdf"], maxFiles: 2, maxFileMB: 1 }],
  });
  const pub = await alice<{ link: string; version: number }>("forms.publish", { pageId });
  const token = pub.link.slice(3);
  const call = <T,>(fn: (...a: never[]) => Promise<T>, input: Record<string, unknown>) => db.transaction(() => (fn as (db: MemoryDb, s: Storage, raw: unknown, who: null, now: number) => Promise<T>)(db, s.storage, { token, version: pub.version, ...input }, null, (now += 1000)));
  const send = async (holder: string, name = "cv.pdf", size = 1000, type = "application/pdf") => {
    const t = await call<{ uploadId: string; uploadUrl: string }>(startPublicUpload as never, { questionId: "cv", holder, name, type, size });
    const storageId = s.upload(t.uploadUrl, size, type);
    return { ...t, storageId };
  };
  return { db, s, alice, pageId, databaseId, token, version: pub.version, call, send, tick: (ms: number) => (now += ms), at: () => now };
}

describe("file-upload questions", () => {
  it("accepts only the question's types and sizes, and claims blobs only through their ticket", async () => {
    const w = await world();
    await expect(w.call(startPublicUpload as never, { questionId: "cv", holder: "attempt_001", name: "x.png", type: "image/png", size: 10 })).rejects.toThrow(/isn't a file type/);
    await expect(w.call(startPublicUpload as never, { questionId: "cv", holder: "attempt_001", name: "big.pdf", type: "application/pdf", size: 2 * 1_048_576 })).rejects.toThrow(/larger than 1 MB/);
    await expect(w.call(startPublicUpload as never, { questionId: "name", holder: "attempt_001", name: "x.pdf", type: "application/pdf", size: 10 })).rejects.toThrow(/doesn't take files/);
    const up = await w.send("attempt_001");
    // Someone else's blob (or a made-up id) can't be claimed with this upload.
    await expect(w.call(finishPublicUpload as never, { uploadId: up.uploadId, holder: "attempt_001", storageId: "blob_other" })).rejects.toThrow(/couldn't be confirmed/);
    // Another attempt can't finish this upload.
    await expect(w.call(finishPublicUpload as never, { uploadId: up.uploadId, holder: "attempt_002", storageId: up.storageId })).rejects.toThrow(/doesn't exist/);
    await w.call(finishPublicUpload as never, { uploadId: up.uploadId, holder: "attempt_001", storageId: up.storageId });
    // A ticket is single-use.
    await expect(w.call(finishPublicUpload as never, { uploadId: up.uploadId, holder: "attempt_001", storageId: up.storageId })).rejects.toThrow(/doesn't exist/);
  });

  it("attaches files at submit, shows them to organizers only, and cleans up", async () => {
    const w = await world();
    const mine = await w.send("attempt_001");
    await w.call(finishPublicUpload as never, { uploadId: mine.uploadId, holder: "attempt_001", storageId: mine.storageId });
    const theirs = await w.send("attempt_002", "other.pdf");
    await w.call(finishPublicUpload as never, { uploadId: theirs.uploadId, holder: "attempt_002", storageId: theirs.storageId });
    // An attempt can't submit another attempt's upload.
    await expect(w.call(submitPublicForm as never, { submissionKey: "attempt_001", answers: { name: "Ada", cv: [theirs.uploadId] } })).rejects.toThrow(/didn't finish uploading/);
    const r = await w.call<{ receipt: string }>(submitPublicForm as never, { submissionKey: "attempt_001", answers: { name: "Ada", cv: [mine.uploadId] } });
    const { responses } = await w.alice<{ responses: { answers: { questionId: string; text: string; files?: { id: string; name: string }[] }[] }[] }>("forms.responses", { pageId: w.pageId });
    const cv = responses[0].answers.find((a) => a.questionId === "cv")!;
    expect(cv).toMatchObject({ text: "cv.pdf", files: [{ id: mine.uploadId, name: "cv.pdf" }] });
    expect((await w.alice<{ url: string }>("forms.fileUrl", { pageId: w.pageId, uploadId: mine.uploadId })).url).toBe(`/files/${mine.storageId}`);
    // Unattached uploads aren't downloadable, and nothing about files reaches the public form.
    await expect(w.alice("forms.fileUrl", { pageId: w.pageId, uploadId: theirs.uploadId })).rejects.toThrow(/doesn't exist/);
    expect(JSON.stringify(await loadPublicForm(w.db, w.token, null, w.at()))).not.toContain("blob_");
    // A day later the unattached upload is swept; deleting the response removes its file.
    w.tick(25 * 3600_000);
    const swept = await w.db.transaction(() => expireDueAttempts(w.db, w.s.storage, w.at()));
    expect(swept.uploadsRemoved).toBe(1);
    expect(w.s.removed).toEqual([theirs.storageId]);
    await w.alice("forms.deleteResponses", { pageId: w.pageId, ids: [r.receipt], confirm: true });
    expect(w.s.removed).toEqual([theirs.storageId, mine.storageId]);
  });
});
