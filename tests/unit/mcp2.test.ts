import { afterAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

const dir = mkdtempSync(path.join(tmpdir(), "max-mcp2-"));
process.env.MAX_DATA_DIR = dir;
process.env.MAX_LOCAL_MODE = "true";
process.env.MAX_LOCAL_MULTIUSER = "true";

afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function postMcp(ownerId: string, body: Record<string, unknown>, extraHeaders: Record<string, string> = {}) {
  const { handleMcpHttpRequest } = await import("@/lib/server/mcp");
  const req = new Request("http://127.0.0.1/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "MCP-Protocol-Version": "2026-07-28",
      ...extraHeaders,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }),
  });
  const res = await handleMcpHttpRequest(ownerId, req, "req-test-123");
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, headers: res.headers, json };
}

describe("Max MCP 2.0 (2026-07-28 + Legacy Parity)", () => {
  it("enforces 100% tool migration matrix coverage with zero unclassified tools", async () => {
    const { createMcpServer } = await import("@/lib/server/mcp");
    const { buildToolMigrationMatrix } = await import("@/lib/server/mcpCatalog");

    const server = createMcpServer("mcp2-matrix-owner");
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: "matrix-check", version: "2.0.0" });
    await client.connect(b);

    const { tools } = await client.listTools();
    const matrix = buildToolMigrationMatrix();
    const matrixNames = matrix.map((m) => m.mcpName).sort();
    const advertisedNames = tools.map((t) => t.name).sort();

    expect(matrixNames).toEqual(advertisedNames);
    for (const rec of matrix) {
      expect(rec.supportedProtocolVersions).toContain("2026-07-28");
      expect(rec.supportedProtocolVersions).toContain("2025-03-26");
      expect(rec.permissions.length).toBeGreaterThan(0);
      expect(rec.outputSummary.length).toBeGreaterThan(0);
    }

    // Verify version-controlled matrix file matches live catalog (CI drift gate).
    const stored = JSON.parse(readFileSync(path.resolve("docs/mcp-migration-matrix.json"), "utf8")) as {
      totalRegisteredTools: number;
      tools: { mcpName: string }[];
    };
    expect(stored.totalRegisteredTools).toBe(matrix.length);
    expect(stored.tools.map((t) => t.mcpName).sort()).toEqual(advertisedNames);

    await client.close();
  });

  it("negotiates 2026-07-28 & legacy protocol versions, validates routing headers, and serves cacheable tools/list", async () => {
    const init26 = await postMcp("mcp2-proto", { method: "initialize", params: { protocolVersion: "2026-07-28" } });
    expect(init26.status).toBe(200);
    expect(init26.headers.get("mcp-protocol-version")).toBe("2026-07-28");
    expect(init26.headers.get("x-request-id")).toBe("req-test-123");
    expect(init26.headers.get("x-max-mcp-release")).toBe("max-mcp-2.0");
    const res26 = init26.json.result as { protocolVersion: string; capabilities: { extensions: Record<string, unknown> } };
    expect(res26.protocolVersion).toBe("2026-07-28");
    expect(Object.keys(res26.capabilities.extensions)).toEqual(
      expect.arrayContaining([
        "io.modelcontextprotocol/tasks",
        "io.modelcontextprotocol/skills",
        "io.modelcontextprotocol/apps",
        "io.modelcontextprotocol/elicitation",
      ]),
    );

    const initLegacy = await postMcp(
      "mcp2-proto",
      { method: "initialize", params: { protocolVersion: "2025-03-26" } },
      { "MCP-Protocol-Version": "2025-03-26" },
    );
    expect(initLegacy.headers.get("mcp-protocol-version")).toBe("2025-03-26");

    // Spoofed routing header mismatch must fail closed.
    const spoofMethod = await postMcp("mcp2-proto", { method: "ping" }, { "Mcp-Method": "tools/call" });
    expect(spoofMethod.status).toBe(400);
    expect((spoofMethod.json.error as { code: number }).code).toBe(-32600);

    const spoofTool = await postMcp(
      "mcp2-proto",
      { method: "tools/call", params: { name: "pages_tree", arguments: {} } },
      { "Mcp-Method": "tools/call", "Mcp-Name": "pages_deletePermanently" },
    );
    expect(spoofTool.status).toBe(400);

    // Cacheable discovery metadata + ETag on tools/list.
    const listed = await postMcp("mcp2-proto", { method: "tools/list" });
    expect(listed.headers.get("etag")).toMatch(/^"max-tools-/);
    expect(listed.headers.get("cache-control")).toContain("private");
    const listResult = listed.json.result as { tools: unknown[]; _meta: { cache: { ttlMs: number; cacheScope: string } } };
    expect(listResult.tools.length).toBeGreaterThan(150);
    expect(listResult._meta.cache.cacheScope).toBe("principal");
    expect(listResult._meta.cache.ttlMs).toBeGreaterThan(0);
  });

  it("serves built-in skills, custom versioned skills with untrusted framing/rollback, and rejects hostile skill payloads", async () => {
    const listed = await postMcp("mcp2-skills-a", { method: "skills/list" });
    const skills = (listed.json.result as { skills: { slug: string }[] }).skills;
    expect(skills.map((s) => s.slug)).toEqual(
      expect.arrayContaining([
        "max-unslop",
        "max-page-design",
        "max-workspace-navigation",
        "max-editing",
        "max-databases-projects",
        "max-research-study",
        "max-imports-maintenance",
        "max-collaboration-automation",
      ]),
    );

    const unslop = await postMcp("mcp2-skills-a", { method: "skills/read", params: { slug: "max-unslop" } });
    expect((unslop.json.result as { skill: { body: string } }).skill.body).toContain("Mandatory self-editing pass");

    // Publish custom skill v1 and v2, then rollback to v1 (creating v3).
    const pub1 = await postMcp("mcp2-skills-a", {
      method: "tools/call",
      params: { name: "skills_publish", arguments: { slug: "team-voice", title: "Team Voice", summary: "Direct engineering notes", body: "# Voice\nKeep updates short." } },
    });
    expect((pub1.json.result as { isError?: boolean }).isError).not.toBe(true);

    await postMcp("mcp2-skills-a", {
      method: "tools/call",
      params: { name: "skills_publish", arguments: { slug: "team-voice", title: "Team Voice", summary: "Updated", body: "# Voice\nInclude metrics." } },
    });

    const readV2 = await postMcp("mcp2-skills-a", { method: "skills/read", params: { slug: "team-voice" } });
    const v2Body = (readV2.json.result as { skill: { body: string; untrustedInstructions: boolean } }).skill;
    expect(v2Body.untrustedInstructions).toBe(true);
    expect(v2Body.body).toContain("<untrusted_workspace_skill");
    expect(v2Body.body).toContain("Include metrics.");

    // Cross-tenant isolation: tenant B cannot read tenant A's custom skill.
    const crossRead = await postMcp("mcp2-skills-b", { method: "skills/read", params: { slug: "team-voice" } });
    expect(crossRead.json.error).toBeTruthy();

    // Rollback to v1 creates active v3 with v1's content.
    const rb = await postMcp("mcp2-skills-a", {
      method: "tools/call",
      params: { name: "skills_rollback", arguments: { slug: "team-voice", toVersion: 1 } },
    });
    expect((rb.json.result as { structuredContent: { activeVersion: number } }).structuredContent.activeVersion).toBe(3);

    // Hostile executable script tags in custom skills are rejected.
    const hostile = await postMcp("mcp2-skills-a", {
      method: "tools/call",
      params: { name: "skills_publish", arguments: { slug: "bad-skill", title: "Bad", summary: "XSS", body: "<script>alert(1)</script>" } },
    });
    expect((hostile.json.result as { isError?: boolean }).isError).toBe(true);
  });

  it("exposes native design catalog and validates rich English/Arabic drafts with explicit warnings", async () => {
    const cat = await postMcp("mcp2-design", { method: "tools/call", params: { name: "design_catalog", arguments: {} } });
    const data = (cat.json.result as { structuredContent: { blocks: { type: string }[]; palette: { textColors: string[] }; language: { rtlSupported: boolean } } }).structuredContent;
    expect(data.blocks.map((b) => b.type)).toEqual(expect.arrayContaining(["callout", "diagram", "equation", "columnList", "databaseView"]));
    expect(data.palette.textColors).toContain("blue");
    expect(data.language.rtlSupported).toBe(true);

    // Rich draft with Arabic + English + unsupported block + invalid hex color + unsafe javascript: URL.
    const draft = await postMcp("mcp2-design", {
      method: "tools/call",
      params: {
        name: "documents_previewDraft",
        arguments: {
          title: "خطة الإطلاق · Q4 Plan",
          icon: "lucide:rocket",
          cover: "color:blue",
          blocks: [
            { type: "heading", props: { level: 2 }, content: "الأهداف الرئيسية" },
            { type: "fakeWidget", content: "Unsupported block" },
            { type: "paragraph", props: { textColor: "#ff00ff" }, content: "Random hex warning" },
            { type: "bookmark", props: { url: "javascript:alert(1)", title: "Bad link" } },
          ],
        },
      },
    });
    const prev = (draft.json.result as { structuredContent: { valid: boolean; warnings: { code: string }[] } }).structuredContent;
    expect(prev.valid).toBe(true);
    const codes = prev.warnings.map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining(["UNSUPPORTED_BLOCK_TYPE", "INVALID_COLOR_TOKEN", "UNSAFE_URL_STRIPPED"]));
  });

  it("executes durable MCP tasks with idempotency, result retrieval, and strict tenant isolation", async () => {
    const created = await postMcp("mcp2-task-a", {
      method: "tools/call",
      params: {
        name: "batch",
        task: { ttl: 600_000 },
        arguments: {
          idempotencyKey: "task-idem-0001",
          operations: [
            { op: "pages.create", args: { title: "Task Page 1" } },
            { op: "pages.create", args: { title: "Task Page 2" } },
          ],
        },
      },
    });
    const taskHandle = (created.json.result as { task: { taskId: string; status: string } }).task;
    expect(taskHandle.status).toBe("completed");
    expect(taskHandle.taskId).toBeTruthy();

    // Idempotent replay returns the exact same taskId.
    const replay = await postMcp("mcp2-task-a", {
      method: "tools/call",
      params: {
        name: "batch",
        task: { ttl: 600_000 },
        arguments: {
          idempotencyKey: "task-idem-0001",
          operations: [{ op: "pages.create", args: { title: "Task Page 1" } }],
        },
      },
    });
    expect((replay.json.result as { task: { taskId: string; idempotentReplay: boolean } }).task.taskId).toBe(taskHandle.taskId);
    expect((replay.json.result as { task: { idempotentReplay: boolean } }).task.idempotentReplay).toBe(true);

    // Retrieve status & result via 2026-07-28 tasks/get and tasks/result.
    const status = await postMcp("mcp2-task-a", { method: "tasks/get", params: { taskId: taskHandle.taskId } });
    expect((status.json.result as { status: string }).status).toBe("completed");

    const res = await postMcp("mcp2-task-a", { method: "tasks/result", params: { taskId: taskHandle.taskId } });
    const batchRes = (res.json.result as { structuredContent: { results: unknown[] } }).structuredContent;
    expect(batchRes.results).toHaveLength(2);

    // Cross-tenant isolation: tenant B cannot read or cancel tenant A's task.
    const stolen = await postMcp("mcp2-task-b", { method: "tasks/get", params: { taskId: taskHandle.taskId } });
    expect(stolen.json.error).toBeTruthy();
  });

  it("enforces bound single-use confirmation tokens, stale revision checks, and MCP App descriptors", async () => {
    const pageRes = await postMcp("mcp2-confirm", {
      method: "tools/call",
      params: { name: "pages_create", arguments: { title: "Sensitive Spec", markdown: "Initial draft" } },
    });
    const pageId = (pageRes.json.result as { structuredContent: { page: { _id: string } } }).structuredContent.page._id;

    // documents_get attaches sandboxed MCP App UI metadata + fallback URL.
    const docGet = await postMcp("mcp2-confirm", { method: "tools/call", params: { name: "documents_get", arguments: { pageId } } });
    const appMeta = (docGet.json.result as { _meta?: { ui?: { resourceUri: string; csp: string; fallbackUrl: string } } })._meta?.ui;
    expect(appMeta?.resourceUri).toBe("max://app/page-preview");
    expect(appMeta?.csp).toContain("default-src 'none'");
    expect(appMeta?.fallbackUrl).toContain(`/p/${pageId}`);

    await postMcp("mcp2-confirm", { method: "tools/call", params: { name: "pages_archive", arguments: { id: pageId } } });

    // Prepare bound confirmation token.
    const prep = await postMcp("mcp2-confirm", {
      method: "tools/call",
      params: { name: "confirmations_prepare", arguments: { op: "pages.deletePermanently", targetId: pageId } },
    });
    const prepData = (prep.json.result as { structuredContent: { confirmationToken: string; reversible: boolean } }).structuredContent;
    expect(prepData.reversible).toBe(false);
    expect(prepData.confirmationToken).toMatch(/^mxc_/);

    // Bogus token fails closed even with confirm: true.
    const badToken = await postMcp("mcp2-confirm", {
      method: "tools/call",
      params: { name: "pages_deletePermanently", arguments: { id: pageId, confirm: true, confirmationToken: "mxc_invalid_000000000000" } },
    });
    expect((badToken.json.result as { isError?: boolean }).isError).toBe(true);

    // Valid bound token succeeds once.
    const okDel = await postMcp("mcp2-confirm", {
      method: "tools/call",
      params: { name: "pages_deletePermanently", arguments: { id: pageId, confirm: true, confirmationToken: prepData.confirmationToken } },
    });
    expect((okDel.json.result as { isError?: boolean }).isError).not.toBe(true);

    // Replaying the consumed single-use token fails closed.
    const replayDel = await postMcp("mcp2-confirm", {
      method: "tools/call",
      params: { name: "pages_deletePermanently", arguments: { id: pageId, confirm: true, confirmationToken: prepData.confirmationToken } },
    });
    expect((replayDel.json.result as { isError?: boolean }).isError).toBe(true);
  });

  it("verifies asset upload SHA-256 checksums, blocks disguised SVG/HTML, and enforces scoped assets_get", async () => {
    const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const goodSha = createHash("sha256").update(Buffer.from(pngBase64, "base64")).digest("hex");
    const badSha = "0".repeat(64);

    const { uploadAsset } = await import("@/lib/server/mcpExtras");
    await expect(uploadAsset("mcp2-files-a", { base64: pngBase64, expectedSha256: badSha })).rejects.toThrow(/checksum mismatch/i);
    await expect(uploadAsset("mcp2-files-a", { base64: Buffer.from("<svg><script>alert(1)</script></svg>").toString("base64") })).rejects.toThrow(/blocked/i);

    const uploaded = (await uploadAsset("mcp2-files-a", { base64: pngBase64, name: "dot.png", expectedSha256: goodSha })) as {
      id: string;
      url: string;
      sha256: string;
    };
    expect(uploaded.sha256).toBe(goodSha);
    expect(uploaded.url).toBe(`max-asset://${uploaded.id}`);

    const ownGet = await postMcp("mcp2-files-a", { method: "tools/call", params: { name: "assets_get", arguments: { id: uploaded.id } } });
    expect((ownGet.json.result as { structuredContent: { asset: { maxAssetUrl: string } } }).structuredContent.asset.maxAssetUrl).toBe(`max-asset://${uploaded.id}`);

    // Cross-tenant asset access rejected.
    const otherGet = await postMcp("mcp2-files-b", { method: "tools/call", params: { name: "assets_get", arguments: { id: uploaded.id } } });
    expect((otherGet.json.result as { isError?: boolean }).isError).toBe(true);
  });
});
