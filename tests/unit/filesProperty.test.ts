import { describe, expect, it } from "vitest";
import { MemoryDb } from "@/lib/domain/memoryDb";
import { execute } from "@/lib/domain/ops";
import type { Storage } from "@/lib/domain/db";
import { finishPublicUpload, startPublicUpload, submitPublicForm } from "@/lib/domain/formRespond";
import { executeShared } from "@/lib/domain/sharing";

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

type Resolved = { files: { ref: string; missing?: true; name?: string; type?: string; size?: number; url?: string }[] };

async function submitted(w: Awaited<ReturnType<typeof world>>, key: string, names: string[]) {
  const ids: string[] = [];
  for (const name of names) {
    const up = await w.send(key, name);
    await w.call(finishPublicUpload as never, { uploadId: up.uploadId, holder: key, storageId: up.storageId });
    ids.push(up.uploadId);
  }
  await w.call(submitPublicForm as never, { submissionKey: key, answers: { name: "Ada", cv: ids } });
  return ids;
}

const rowsOf = async (w: Awaited<ReturnType<typeof world>>) => (await w.db.list("pages", "user_alice", { field: "databaseId", value: w.databaseId })).filter((r) => !r.parentId);

describe("Files & media property", () => {
  it("maps file questions to a Files & media column holding references, resolved with access checks", async () => {
    const w = await world();
    const db = (await w.db.get("pages", w.databaseId))!;
    const cvColumn = db.properties!.find((p) => p.name === "CV")!;
    expect(cvColumn.type).toBe("files");
    const ids = await submitted(w, "applicant_000001", ["cv.pdf", "cover.pdf"]);
    const [row] = await rowsOf(w);
    // References, never URLs.
    expect(row.values?.[cvColumn.id]).toEqual(ids.map((id) => `f:${id}`));
    const { files } = await w.alice<Resolved>("files.resolve", { refs: row.values![cvColumn.id] as string[] });
    expect(files.map((f) => f.name)).toEqual(["cv.pdf", "cover.pdf"]);
    expect(files.every((f) => f.url?.startsWith("/files/") && f.type === "application/pdf")).toBe(true);
    // Another workspace sees nothing, and can't put Alice's files in its own cells.
    const bob = <T,>(op: string, args: Record<string, unknown>) => w.db.transaction(() => execute(op, args, { db: w.db, storage: w.s.storage, ownerId: "user_bob", now: w.tick(1000), source: "ui" })) as Promise<T>;
    expect((await bob<Resolved>("files.resolve", { refs: [`f:${ids[0]}`, "a:nope", "../etc"] })).files.every((f) => f.missing)).toBe(true);
    const { database } = await bob<{ database: { _id: string } }>("databases.create", { title: "Bob's" });
    await bob("properties.add", { databaseId: database._id, name: "Files", type: "files" });
    await expect(bob("records.create", { databaseId: database._id, values: { Files: [`f:${ids[0]}`] } })).rejects.toThrow(/uploaded to this workspace/);
    await expect(bob("records.create", { databaseId: database._id, values: { Files: ["https://example.com/x.png"] } })).rejects.toThrow(/uploaded to this workspace/);
  });

  it("upgrades forms made before Files & media, so existing submissions show their files", async () => {
    const w = await world();
    const ids = await submitted(w, "applicant_000002", ["resume.pdf"]);
    // The old shape: a text column holding the file's name.
    const db = (await w.db.get("pages", w.databaseId))!;
    const col = db.properties!.find((p) => p.name === "CV")!;
    await w.db.patch("pages", db._id, { properties: db.properties!.map((p) => (p.id === col.id ? { ...p, type: "text" as const } : p)) });
    const [row] = await rowsOf(w);
    await w.db.patch("pages", row._id, { values: { ...row.values, [col.id]: "resume.pdf" } });

    const out = await w.alice<{ filesUpgraded: number }>("forms.repair", { pageId: w.pageId });
    expect(out.filesUpgraded).toBe(1);
    expect((await w.db.get("pages", w.databaseId))!.properties!.find((p) => p.id === col.id)!.type).toBe("files");
    expect((await w.db.get("pages", row._id))!.values?.[col.id]).toEqual([`f:${ids[0]}`]);
    // Running it again changes nothing.
    expect((await w.alice<{ filesUpgraded: number }>("forms.repair", { pageId: w.pageId })).filesUpgraded).toBe(0);
  });

  it("turns back into names when converted to text, and accepts workspace assets", async () => {
    const w = await world();
    await submitted(w, "applicant_000003", ["portfolio.pdf"]);
    const col = (await w.db.get("pages", w.databaseId))!.properties!.find((p) => p.name === "CV")!;
    await w.alice("properties.update", { databaseId: w.databaseId, propertyId: col.id, type: "text" });
    const [row] = await rowsOf(w);
    expect(row.values?.[col.id]).toBe("portfolio.pdf");

    // An asset uploaded into a cell (as max-asset:// or "a:").
    const { database } = await w.alice<{ database: { _id: string } }>("databases.create", { title: "Moodboard" });
    await w.alice("properties.add", { databaseId: database._id, name: "Pictures", type: "files" });
    const start = await w.alice<{ uploadUrl: string }>("assets.createUploadUrl", { type: "image/png", size: 10 });
    const storageId = w.s.upload(start.uploadUrl, 10, "image/png");
    const { url } = await w.alice<{ url: string }>("assets.register", { storageId, pageId: database._id, name: "mood.png", type: "image/png", size: 10 });
    const { record } = await w.alice<{ record: { _id: string } }>("records.create", { databaseId: database._id, values: { Pictures: [url] } });
    const value = (await w.db.get("pages", record._id))!.values!;
    const ref = Object.values(value).find(Array.isArray) as string[];
    expect(ref).toEqual([`a:${url.slice("max-asset://".length)}`]);
    expect((await w.alice<Resolved>("files.resolve", { refs: ref })).files[0]).toMatchObject({ name: "mood.png", type: "image/png" });
    // Repeats collapse to one file.
    const again = await w.alice<{ record: { _id: string } }>("records.create", { databaseId: database._id, values: { Pictures: [url, url, `a:${url.slice(12)}`] } });
    expect(Object.values((await w.db.get("pages", again.record._id))!.values!).find(Array.isArray)).toHaveLength(1);
  });

  it("lets people a database is shared with see files row by row, and nothing else", async () => {
    const w = await world();
    const ids1 = await submitted(w, "applicant_000004", ["first.pdf"]);
    const ids2 = await submitted(w, "applicant_000005", ["second.pdf"]);
    const [rowA, rowB] = await rowsOf(w);
    const refsA = Object.values(rowA.values ?? {}).find(Array.isArray) as string[];
    const { link } = await w.alice<{ link: { token: string } }>("shares.setLink", { pageId: w.databaseId, level: "view" });
    const asViewer = (args: Record<string, unknown>) => w.db.transaction(() => executeShared("files.resolve", args, { db: w.db, storage: w.s.storage, actor: { id: "user_carol", name: "Carol", image: null }, now: w.tick(1000), scopePageId: w.databaseId, linkToken: link.token })) as Promise<Resolved>;
    // Through the row the files are in: resolved.
    expect((await asViewer({ refs: refsA, recordId: rowA._id })).files.every((f) => f.url && !f.missing)).toBe(true);
    // Another row's file asked for through this row: missing. No row at all: refused.
    const other = [...ids1, ...ids2].map((id) => `f:${id}`).filter((r) => !refsA.includes(r));
    expect((await asViewer({ refs: other, recordId: rowA._id })).files.every((f) => f.missing)).toBe(true);
    await expect(asViewer({ refs: refsA })).rejects.toThrow();
    expect(rowB._id).toBeTruthy();
    // Revoking the link stops it.
    await w.alice("shares.setLink", { pageId: w.databaseId, level: null });
    await expect(asViewer({ refs: refsA, recordId: rowA._id })).rejects.toThrow();
  });
});
