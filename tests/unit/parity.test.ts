import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { convexTest } from "convex-test";
import { anyApi } from "convex/server";
import schema from "@/convex/schema";
import { listOps, registry } from "@/lib/domain/ops";
import { setup } from "./harness";
import { convexModules } from "./convexModules";


/** Every operation the UI performs must exist in the shared registry, and be available over MCP unless it's credential/account management. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? sources(p) : /\.(tsx?|ts)$/.test(f) ? [p] : [];
  });
}

describe("UI ↔ MCP parity", () => {
  const root = path.resolve(__dirname, "../..");
  const files = [...sources(path.join(root, "components")), ...sources(path.join(root, "app"))];
  const used = new Set<string>();
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(/(?:call|read|useOp|prefetchOp)(?:<[^>]*>)?\(\s*"([a-zA-Z]+\.[a-zA-Z]+)"/g)) used.add(m[1]);
  }

  it("finds the UI's operations", () => {
    expect(used.size).toBeGreaterThan(40);
  });

  it("every UI operation is a registered domain operation", () => {
    const missing = [...used].filter((op) => !registry.has(op));
    expect(missing).toEqual([]);
  });

  it("every UI operation is exposed to MCP clients, except credential and account management", () => {
    const uiOnly = [...used].filter((op) => registry.get(op)?.uiOnly).sort();
    // Creating, renaming and deleting workspaces stays in the app; assistants can list them and work in any.
    // Accepting a page invitation is the recipient's own consent, so it is never delegated to an assistant.
    expect(uiOnly).toEqual(["account.deleteAllData", "audit.list", "inbox.answerPageInvitation", "tokens.create", "tokens.list", "tokens.revoke", "workspaces.create", "workspaces.delete", "workspaces.update"]);
  });

  it("every operation has a description and input schema; destructive ones require confirm", () => {
    for (const op of listOps()) {
      expect(op.description.length, op.name).toBeGreaterThan(20);
      expect(op.input, op.name).toBeTruthy();
      if (op.destructive) expect(Object.keys((op.input as any).shape), op.name).toContain("confirm");
    }
  });
});

describe("Local ↔ Convex adapter behavioral parity", () => {
  const runContract = async (
    label: string,
    call: <T = unknown>(op: string, kind: "query" | "mutation", args?: Record<string, unknown>) => Promise<T>,
  ) => {
    const { page } = await call<{ page: { _id: string } }>("pages.create", "mutation", { title: `Parity ${label}` });
    await call("documents.save", "mutation", {
      pageId: page._id,
      baseRevision: 1,
      blocks: [{ type: "paragraph", content: "v2" }],
    });
    await expect(
      call("documents.save", "mutation", {
        pageId: page._id,
        baseRevision: 1,
        blocks: [{ type: "paragraph", content: "stale" }],
      }),
    ).rejects.toThrow();

    const { database } = await call<{ database: { _id: string } }>("databases.create", "mutation", { title: `DB ${label}` });
    const { template } = await call<{ template: { _id: string } }>("templates.create", "mutation", { title: `Page tpl ${label}` });
    // Ordinary page templates cannot be applied with a database as parentId.
    await expect(
      call("templates.apply", "mutation", { templateId: template._id, parentId: database._id }),
    ).rejects.toThrow();
  };

  it("enforces revision conflicts and template invariants identically on MemoryDb and ConvexDb", async () => {
    const { as } = setup();
    const localCall = as("alice");
    await runContract("local", (op, _kind, args = {}) => localCall(op, args));

    const t = convexTest(schema, convexModules);
    const alice = t.withIdentity({ subject: "alice", name: "Alice" });
    await runContract("convex", (op, kind, args = {}) =>
      kind === "query"
        ? alice.query(anyApi.ops.query, { op, args })
        : alice.mutation(anyApi.ops.mutation, { op, args }),
    );
  });
});
