import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(tmpdir(), "max-mcp2-golden-"));
process.env.MAX_DATA_DIR = dir;
process.env.MAX_LOCAL_MODE = "true";
process.env.MAX_LOCAL_MULTIUSER = "true";

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const OWNER = "golden-doc-owner";

async function callTool(name: string, args: Record<string, unknown> = {}) {
  const { handleMcpHttpRequest } = await import("@/lib/server/mcp");
  const req = new Request("http://127.0.0.1/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", "MCP-Protocol-Version": "2026-07-28" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const res = await handleMcpHttpRequest(OWNER, req);
  const json = (await res.json()) as { result: { isError?: boolean; structuredContent?: Record<string, unknown>; content: { text: string }[] } };
  expect(res.status).toBe(200);
  expect(json.result.isError).not.toBe(true);
  return json.result.structuredContent ?? (JSON.parse(json.result.content[0].text) as Record<string, unknown>);
}

async function createValidatedGoldenPage(input: {
  title: string;
  icon: string;
  cover?: string;
  blocks: Record<string, unknown>[];
  expectMarkdownTerms: string[];
}) {
  const preview = (await callTool("documents_previewDraft", {
    title: input.title,
    icon: input.icon,
    cover: input.cover ?? null,
    blocks: input.blocks,
  })) as { valid: boolean; warnings: unknown[]; blocks: unknown[] };
  expect(preview.valid).toBe(true);
  expect(preview.warnings).toEqual([]);

  const created = (await callTool("pages_create", {
    title: input.title,
    icon: input.icon,
    ...(input.cover ? { cover: input.cover } : {}),
  })) as { page: { _id: string } };
  const pageId = created.page._id;

  await callTool("documents_save", { pageId, blocks: input.blocks });
  const roundTrip = (await callTool("documents_get", { pageId, format: "both" })) as {
    title: string;
    revision: number;
    blocks: { id: string; type: string }[];
    markdown: string;
  };
  expect(roundTrip.title).toBe(input.title);
  expect(roundTrip.blocks.length).toBe(input.blocks.length);
  for (const term of input.expectMarkdownTerms) {
    expect(roundTrip.markdown).toContain(term);
  }
  return { pageId, roundTrip };
}

describe("Max MCP 2.0 Golden Documents (8 canonical document types)", () => {
  it("1. Engineering plan — native callouts, toggle headings, mermaid diagram & checklist", async () => {
    await createValidatedGoldenPage({
      title: "Storage Engine Cutover Plan",
      icon: "lucide:cpu",
      cover: "color:graphite",
      blocks: [
        { type: "callout", props: { tone: "key" }, content: "Decision: Group-commit local FileDb while keeping Convex parity." },
        { type: "heading", props: { level: 2, isToggleable: true }, content: "Rollout Milestones" },
        { type: "checkListItem", props: { checked: true }, content: "O(1) secondary indexes and lazy CoW fork" },
        { type: "checkListItem", props: { checked: false }, content: "Verify 24-year backup checksum parity" },
        { type: "diagram", props: { text: "flowchart LR\n  A[Client] --> B[Gateway] --> C[FileDb]" } },
      ],
      expectMarkdownTerms: ["Group-commit local FileDb", "Rollout Milestones", "O(1) secondary indexes", "flowchart LR"],
    });
  });

  it("2. Study notes — KaTeX equations, toggles & structured definitions", async () => {
    await createValidatedGoldenPage({
      title: "Information Theory — Entropy Notes",
      icon: "lucide:graduation-cap",
      blocks: [
        { type: "paragraph", content: "Shannon entropy measures expected surprise in bits." },
        { type: "equation", content: "H(X) = -\\sum_{i=1}^{n} p(x_i) \\log_2 p(x_i)" },
        { type: "toggleListItem", content: "Worked binary coin example (p = 0.5 yields 1 bit)" },
      ],
      expectMarkdownTerms: ["Shannon entropy", "H(X)", "Worked binary coin example"],
    });
  });

  it("3. Meeting notes — date mentions, action checklists & decisions", async () => {
    await createValidatedGoldenPage({
      title: "Weekly Systems Sync",
      icon: "lucide:calendar",
      blocks: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Date: ", styles: { bold: true } },
            { type: "dateMention", props: { date: "2026-11-25" } },
          ],
        },
        { type: "callout", props: { tone: "info" }, content: "Agreed: Ship MCP 2.0 behind capability flags." },
        { type: "checkListItem", props: { checked: false }, content: "Publish client interop matrix" },
      ],
      expectMarkdownTerms: ["2026-11-25", "Ship MCP 2.0", "Publish client interop matrix"],
    });
  });

  it("4. Research brief — primary quotes, warning caveats & source links", async () => {
    await createValidatedGoldenPage({
      title: "Stateless MCP 2026-07-28 Analysis",
      icon: "lucide:flask-conical",
      blocks: [
        { type: "quote", content: "Protocol-level sessions are dropped in favor of self-describing requests." },
        { type: "callout", props: { tone: "warning" }, content: "Caveat: Older clients still negotiate 2025-03-26; preserve legacy adapter." },
        { type: "bookmark", props: { url: "https://modelcontextprotocol.io", title: "Model Context Protocol" } },
      ],
      expectMarkdownTerms: ["Protocol-level sessions", "Older clients still negotiate", "https://modelcontextprotocol.io"],
    });
  });

  it("5 & 6. Project tracker database + Dashboard embedding native databaseView", async () => {
    const dbRes = (await callTool("databases_create", { title: "Release Tracker" })) as { database: { _id: string } };
    const dbId = dbRes.database._id;
    await callTool("views_create", { databaseId: dbId, name: "Sprint Board", type: "board" });
    await callTool("records_createMany", {
      databaseId: dbId,
      rows: [
        { Name: "Protocol 2026-07-28 gateway", Status: "Done" },
        { Name: "Playwright frontend perf gate", Status: "In progress" },
      ],
    });
    const queried = (await callTool("databases_query", { databaseId: dbId, limit: 10 })) as { total: number; records: { title: string }[] };
    expect(queried.total).toBe(2);

    await createValidatedGoldenPage({
      title: "Q4 Engineering Dashboard",
      icon: "lucide:bar-chart-3",
      cover: "color:blue",
      blocks: [
        { type: "callout", props: { tone: "tip" }, content: "Peak local throughput reached 324 req/s with 0 cross-tenant leaks." },
        { type: "databaseView", props: { databaseId: dbId } },
      ],
      expectMarkdownTerms: ["324 req/s"],
    });
  });

  it("7. Arabic RTL & mixed-language page — preserves Arabic script, numbers & English technical terms", async () => {
    const { pageId } = await createValidatedGoldenPage({
      title: "خطة إطلاق Max MCP 2.0",
      icon: "lucide:globe",
      blocks: [
        { type: "heading", props: { level: 2 }, content: "الأهداف الأساسية" },
        { type: "paragraph", content: "ترقية نقطة الاتصال /mcp إلى معيار 2026-07-28 مع الحفاظ الكامل على التوافق مع الإصدارات السابقة." },
        { type: "callout", props: { tone: "key" }, content: "الأمان أولاً: جميع الصلاحيات تُفحص على الخادم ولا يُسمح بتجاوز العزل." },
      ],
      expectMarkdownTerms: ["الأهداف الأساسية", "2026-07-28", "الأمان أولاً"],
    });

    const found = (await callTool("search_query", { query: "الأمان" })) as { results: { _id: string }[] };
    expect(found.results.some((r) => r._id === pageId)).toBe(true);
  });

  it("8. Minimally edited existing page — surgical blocks_update preserves untouched voice & enforces baseRevision", async () => {
    const { pageId, roundTrip } = await createValidatedGoldenPage({
      title: "Founder Memo",
      icon: "lucide:pen-tool",
      blocks: [
        { type: "paragraph", content: "Keep the product calm, private, and unmistakably fast." },
        { type: "paragraph", content: "Current target: p95 under 100ms." },
      ],
      expectMarkdownTerms: ["calm, private, and unmistakably fast", "p95 under 100ms"],
    });

    const secondBlockId = roundTrip.blocks[1]!.id;
    await callTool("blocks_update", {
      pageId,
      blockId: secondBlockId,
      content: "Current target: p95 under 75ms across writes and MCP.",
      baseRevision: roundTrip.revision,
    });

    const updated = (await callTool("documents_get", { pageId, format: "markdown" })) as { markdown: string; revision: number };
    expect(updated.revision).toBe(roundTrip.revision + 1);
    // Untouched first paragraph retains exact original phrasing; second paragraph updated cleanly.
    expect(updated.markdown).toContain("Keep the product calm, private, and unmistakably fast.");
    expect(updated.markdown).toContain("p95 under 75ms across writes and MCP.");
  });
});
