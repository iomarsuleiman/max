/**
 * Regenerates docs/MCP.md's tool table and docs/mcp-migration-matrix.json from the
 * authoritative operation registry and MCP catalog (pnpm mcp:docs).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { listOps } from "../lib/domain/ops";
import { NOTION_MCP_TOOLS } from "../lib/notion/tools";
import { COMPOSITE_TOOL_RECORDS, MCP_LATEST_PROTOCOL_VERSION, MCP_RELEASE, MCP_SUPPORTED_PROTOCOL_VERSIONS, buildToolMigrationMatrix } from "../lib/server/mcpCatalog";

const rows = listOps().map((op) => {
  const access = op.uiOnly ? "UI only" : op.kind === "query" ? "Read" : op.destructive ? "Write · needs `confirm: true`" : "Write";
  return `| \`${op.uiOnly ? "—" : op.name.replace(/\./g, "_")}\` | ${op.title} | ${access} | ${op.description.replace(/\|/g, "\\|")} |`;
});
rows.push(
  "| `assets_upload` | Upload an image | Write | Stores an image from a public https URL (private networks refused) or base64 data with magic-byte and optional SHA-256 verification, returning a max-asset:// URL. |",
  "| `forms_readFile` | Read a file from a form response | Read | Returns a respondent's uploaded file as native content: images as image content (resized, metadata removed), PDFs as page text plus scanned-page images, Word as text, spreadsheets/CSV as tables. |",
  "| `assets_read` | Read a file in a page | Read | Returns a workspace file (max-asset://) as native content, the same way as forms_readFile. |",
  "| `import_html` | Import HTML as a page | Write | Converts HTML (passed in or fetched from a public page) into a new page. |",
  "| `max_capabilities` | What Max can do | Read | Lists Max MCP 2.0 release metadata, protocol versions, extensions, tools, limits, resources and error codes. |",
  "| `profileCard_exportPng` | Download my workspace card as PNG | Read | Renders the saved private card as a PNG image without publishing it. |",
  "| `shares_inviteByEmail` | Share a page with someone by email | Write | Shares a page with the Max account matching an email at view, comment, edit, or full_access. |",
);
rows.push(...NOTION_MCP_TOOLS.map((tool) => `| \`${tool.name}\` | ${tool.title} | ${tool.readOnly ? "Read" : "Write"} | ${tool.description} |`));

const matrix = buildToolMigrationMatrix();
const count = matrix.length;
const table = ["| MCP tool | Operation | Access | What it does |", "| --- | --- | --- | --- |", ...rows].join("\n");
const file = "docs/MCP.md";
const doc = readFileSync(file, "utf8");
const next = doc.replace(/<!-- tools:start -->[\s\S]*<!-- tools:end -->/, `<!-- tools:start -->\n${table}\n<!-- tools:end -->`);
writeFileSync(file, next);

const matrixDoc = {
  release: MCP_RELEASE,
  latestProtocolVersion: MCP_LATEST_PROTOCOL_VERSION,
  supportedProtocolVersions: MCP_SUPPORTED_PROTOCOL_VERSIONS,
  totalRegisteredTools: count,
  compositeTools: COMPOSITE_TOOL_RECORDS.length,
  notionTools: NOTION_MCP_TOOLS.length,
  tools: matrix,
};
writeFileSync("docs/mcp-migration-matrix.json", JSON.stringify(matrixDoc, null, 2) + "\n");

const readmeFile = "README.md";
const readme = readFileSync(readmeFile, "utf8");
writeFileSync(readmeFile, readme.replace(/\*\*Assistants \(MCP\)\.\*\* \d+ tools/, `**Assistants (MCP).** ${count} tools`));
console.log(`${count} MCP tools (matrix written to docs/mcp-migration-matrix.json) and ${rows.length - count} UI-only operations written to ${file}; README count updated.`);
