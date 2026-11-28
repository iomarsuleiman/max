import { APP_URL, VERSION } from "@/lib/config";
import { listOps, type OpDef } from "@/lib/domain/ops";
import { NOTION_MCP_TOOLS } from "@/lib/notion/tools";

/**
 * Max MCP 2.0 protocol constants, extension registry, migration matrix generator,
 * and sandboxed MCP App UI descriptors.
 */

export const MCP_RELEASE = "max-mcp-2.0";
export const MCP_LATEST_PROTOCOL_VERSION = "2026-07-28";
export const MCP_SUPPORTED_PROTOCOL_VERSIONS = [
  "2026-07-28",
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;

export type SupportedProtocolVersion = (typeof MCP_SUPPORTED_PROTOCOL_VERSIONS)[number];

export function negotiateProtocolVersion(requested?: string | null): SupportedProtocolVersion {
  if (!requested) return MCP_LATEST_PROTOCOL_VERSION;
  const hit = MCP_SUPPORTED_PROTOCOL_VERSIONS.find((v) => v === requested.trim());
  return hit ?? "2025-11-25";
}

export interface ExtensionCapabilities {
  "io.modelcontextprotocol/tasks"?: {
    version: string;
    enabled: boolean;
    methods: string[];
    eligibleTools: string[];
  };
  "io.modelcontextprotocol/skills"?: {
    version: string;
    enabled: boolean;
    methods: string[];
    resourceTemplate: string;
  };
  "io.modelcontextprotocol/apps"?: {
    version: string;
    enabled: boolean;
    sandboxed: boolean;
    resourceTemplate: string;
  };
  "io.modelcontextprotocol/elicitation"?: {
    version: string;
    enabled: boolean;
    confirmationTool: string;
    secretsDisallowed: true;
  };
}

export const TASK_ELIGIBLE_OPS = new Set([
  "batch",
  "records.createMany",
  "records.updateMany",
  "import.markdown",
  "export.all",
  "export.database",
]);

export function mcpFeatureFlags() {
  return {
    tasks: process.env.MAX_MCP_TASKS_ENABLED !== "false",
    skills: process.env.MAX_MCP_SKILLS_ENABLED !== "false",
    apps: process.env.MAX_MCP_APPS_ENABLED !== "false",
    elicitation: process.env.MAX_MCP_ELICITATION_ENABLED !== "false",
  };
}

export function buildExtensionsCapability(): ExtensionCapabilities {
  const flags = mcpFeatureFlags();
  const ext: ExtensionCapabilities = {};
  if (flags.tasks) {
    ext["io.modelcontextprotocol/tasks"] = {
      version: "2026-07-28",
      enabled: true,
      methods: ["tasks/list", "tasks/get", "tasks/result", "tasks/cancel"],
      eligibleTools: [...TASK_ELIGIBLE_OPS].map((o) => o.replace(/\./g, "_")).sort(),
    };
  }
  if (flags.skills) {
    ext["io.modelcontextprotocol/skills"] = {
      version: "2026-07-28",
      enabled: true,
      methods: ["skills/list", "skills/read"],
      resourceTemplate: "max://skill/{slug}",
    };
  }
  if (flags.apps) {
    ext["io.modelcontextprotocol/apps"] = {
      version: "2026-07-28",
      enabled: true,
      sandboxed: true,
      resourceTemplate: "max://app/{kind}",
    };
  }
  if (flags.elicitation) {
    ext["io.modelcontextprotocol/elicitation"] = {
      version: "2026-07-28",
      enabled: true,
      confirmationTool: "confirmations_prepare",
      secretsDisallowed: true,
    };
  }
  return ext;
}

export type ToolFamily =
  | "account_workspace_settings"
  | "pages_search_graph"
  | "documents_blocks_tables"
  | "databases_records_views"
  | "assets_gallery_templates"
  | "comments_versions"
  | "import_export_batch"
  | "skills_design_tasks_confirmations"
  | "organizations_collaboration_integrations";

export interface ToolMigrationRecord {
  mcpName: string;
  opName: string;
  family: ToolFamily;
  kind: "read" | "write";
  supportedProtocolVersions: readonly SupportedProtocolVersion[];
  permissions: string;
  riskAnnotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  taskEligible: boolean;
  confirmationRequired: boolean;
  paginated: boolean;
  uiParity: "shared_domain_op" | "mcp_composite_over_domain" | "mcp_discovery";
  exampleInput: Record<string, unknown>;
  outputSummary: string;
}

export function classifyToolFamily(opName: string): ToolFamily {
  const prefix = opName.split(".")[0] ?? "";
  if (["account", "workspaces", "settings", "profileCard", "onboarding", "audit"].includes(prefix)) {
    return "account_workspace_settings";
  }
  if (["pages", "search", "graph", "trash"].includes(prefix)) {
    return "pages_search_graph";
  }
  if (["documents", "blocks"].includes(prefix)) {
    return "documents_blocks_tables";
  }
  if (["databases", "records", "properties", "views"].includes(prefix)) {
    return "databases_records_views";
  }
  if (["assets", "gallery", "templates"].includes(prefix)) {
    return "assets_gallery_templates";
  }
  if (["comments", "versions"].includes(prefix)) {
    return "comments_versions";
  }
  if (["import", "export", "batch"].includes(prefix)) {
    return "import_export_batch";
  }
  if (["skills", "design", "tasks", "confirmations"].includes(prefix)) {
    return "skills_design_tasks_confirmations";
  }
  return "organizations_collaboration_integrations";
}

const PAGINATED_OPS = new Set(["databases.query", "search.query", "audit.list", "inbox.list", "tasks.list", "versions.list", "comments.list"]);

function exampleForOp(op: OpDef): Record<string, unknown> {
  if (op.name === "pages.create") return { title: "Q4 Architecture Plan", markdown: "## Goals\n\n- Keep p95 under 50ms" };
  if (op.name === "documents.get") return { pageId: "<page-id>", format: "blocks" };
  if (op.name === "documents.previewDraft") return { title: "Project Brief", icon: "lucide:rocket", markdown: "## Summary\n\nConcrete milestones." };
  if (op.name === "search.query") return { query: "roadmap", limit: 10 };
  if (op.name === "databases.query") return { databaseId: "<database-id>", limit: 25 };
  if (op.name === "skills.get") return { slug: "max-unslop" };
  if (op.name === "design.catalog") return { query: "space" };
  if (op.name === "confirmations.prepare") return { op: "pages.deletePermanently", targetId: "<page-id>" };
  if (op.destructive) return { confirm: true };
  return {};
}

export const COMPOSITE_TOOL_RECORDS: readonly ToolMigrationRecord[] = [
  {
    mcpName: "assets_upload",
    opName: "assets_upload",
    family: "assets_gallery_templates",
    kind: "write",
    supportedProtocolVersions: MCP_SUPPORTED_PROTOCOL_VERSIONS,
    permissions: "workspace:write (public HTTPS SSRF-guarded or base64 with magic-byte + SHA-256 verification)",
    riskAnnotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    taskEligible: false,
    confirmationRequired: false,
    paginated: false,
    uiParity: "mcp_composite_over_domain",
    exampleInput: { base64: "<base64-png>", name: "diagram.png", pageId: "<page-id>" },
    outputSummary: "Returns permanent max-asset://<id> URL, asset metadata, and SHA-256 digest.",
  },
  {
    mcpName: "import_html",
    opName: "import_html",
    family: "import_export_batch",
    kind: "write",
    supportedProtocolVersions: MCP_SUPPORTED_PROTOCOL_VERSIONS,
    permissions: "workspace:write (public HTTPS SSRF-guarded; scripts/styles/embeds stripped)",
    riskAnnotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    taskEligible: false,
    confirmationRequired: false,
    paginated: false,
    uiParity: "mcp_composite_over_domain",
    exampleInput: { html: "<h1>Notes</h1><p>Imported text</p>", title: "Imported Notes" },
    outputSummary: "Returns newly created page id and block count.",
  },
  {
    mcpName: "max_capabilities",
    opName: "max_capabilities",
    family: "account_workspace_settings",
    kind: "read",
    supportedProtocolVersions: MCP_SUPPORTED_PROTOCOL_VERSIONS,
    permissions: "authenticated:read",
    riskAnnotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    taskEligible: false,
    confirmationRequired: false,
    paginated: false,
    uiParity: "mcp_discovery",
    exampleInput: {},
    outputSummary: "Returns Max MCP 2.0 release metadata, protocol versions, extensions, limits, and complete tool list.",
  },
  {
    mcpName: "profileCard_exportPng",
    opName: "profileCard_exportPng",
    family: "account_workspace_settings",
    kind: "read",
    supportedProtocolVersions: MCP_SUPPORTED_PROTOCOL_VERSIONS,
    permissions: "account:read",
    riskAnnotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    taskEligible: false,
    confirmationRequired: false,
    paginated: false,
    uiParity: "mcp_composite_over_domain",
    exampleInput: {},
    outputSummary: "Returns base64 PNG rendering of the caller's private workspace card.",
  },
  {
    mcpName: "forms_readFile",
    opName: "forms_readFile",
    family: "organizations_collaboration_integrations",
    kind: "read",
    supportedProtocolVersions: MCP_SUPPORTED_PROTOCOL_VERSIONS,
    permissions: "workspace:read",
    riskAnnotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    taskEligible: false,
    confirmationRequired: false,
    paginated: true,
    uiParity: "mcp_composite_over_domain",
    exampleInput: { pageId: "<form page id>", uploadId: "<file id from forms_responses>", mode: "auto" },
    outputSummary: "Returns a response's uploaded file as native MCP content: image content for images, text for documents, tables for spreadsheets, page text and scanned-page images for PDFs.",
  },
  {
    mcpName: "assets_read",
    opName: "assets_read",
    family: "assets_gallery_templates",
    kind: "read",
    supportedProtocolVersions: MCP_SUPPORTED_PROTOCOL_VERSIONS,
    permissions: "workspace:read",
    riskAnnotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    taskEligible: false,
    confirmationRequired: false,
    paginated: true,
    uiParity: "mcp_composite_over_domain",
    exampleInput: { id: "max-asset://<asset id>", pages: "1-5" },
    outputSummary: "Returns a workspace file as native MCP content: image content for images, text for documents, tables for spreadsheets, page text and scanned-page images for PDFs.",
  },
  {
    mcpName: "shares_inviteByEmail",
    opName: "shares_inviteByEmail",
    family: "organizations_collaboration_integrations",
    kind: "write",
    supportedProtocolVersions: MCP_SUPPORTED_PROTOCOL_VERSIONS,
    permissions: "page:full_access (org guest policies enforced server-side)",
    riskAnnotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    taskEligible: false,
    confirmationRequired: false,
    paginated: false,
    uiParity: "mcp_composite_over_domain",
    exampleInput: { pageId: "<page-id>", email: "teammate@example.com", level: "comment" },
    outputSummary: "Shares the target page and descendants with the resolved Max account.",
  },
];

let cachedMatrix: ToolMigrationRecord[] | null = null;

/**
 * Generates the complete, deterministic per-tool migration matrix for 100% of registered MCP tools.
 * Used by `pnpm mcp:docs`, `max_capabilities`, and CI contract tests.
 */
export function buildToolMigrationMatrix(): ToolMigrationRecord[] {
  if (cachedMatrix) return cachedMatrix;
  const opRecords: ToolMigrationRecord[] = listOps()
    .filter((op) => !op.uiOnly)
    .map((op) => {
      const mcpName = op.name.replace(/\./g, "_");
      const destructive = op.kind === "mutation" && (!!op.destructive || /archive|delete|remove/.test(op.name));
      return {
        mcpName,
        opName: op.name,
        family: classifyToolFamily(op.name),
        kind: op.kind === "query" ? "read" : "write",
        supportedProtocolVersions: MCP_SUPPORTED_PROTOCOL_VERSIONS,
        permissions: op.name.startsWith("admin.")
          ? "platform_admin (verified identity)"
          : op.kind === "query"
            ? "workspace:read (tenant + orgGate enforced)"
            : "workspace:write (tenant + orgGate + standing enforced)",
        riskAnnotations: {
          readOnlyHint: op.kind === "query",
          destructiveHint: destructive,
          idempotentHint: op.kind === "query",
          openWorldHint: false,
        },
        taskEligible: TASK_ELIGIBLE_OPS.has(op.name),
        confirmationRequired: !!op.destructive,
        paginated: PAGINATED_OPS.has(op.name),
        uiParity: "shared_domain_op",
        exampleInput: exampleForOp(op),
        outputSummary: op.title,
      };
    });

  const notionRecords: ToolMigrationRecord[] = NOTION_MCP_TOOLS.map((tool) => ({
    mcpName: tool.name,
    opName: tool.name,
    family: "import_export_batch",
    kind: tool.readOnly ? "read" : "write",
    supportedProtocolVersions: MCP_SUPPORTED_PROTOCOL_VERSIONS,
    permissions: "account:notion_connection (OAuth-bound to caller)",
    riskAnnotations: {
      readOnlyHint: tool.readOnly,
      destructiveHint: false,
      idempotentHint: tool.readOnly || tool.operation === "start" || tool.operation === "cancel",
      openWorldHint: true,
    },
    taskEligible: tool.operation === "start",
    confirmationRequired: false,
    paginated: false,
    uiParity: "mcp_composite_over_domain",
    exampleInput: {},
    outputSummary: tool.title,
  }));

  cachedMatrix = [...opRecords, ...COMPOSITE_TOOL_RECORDS, ...notionRecords].sort((a, b) => a.mcpName.localeCompare(b.mcpName));
  return cachedMatrix;
}

/**
 * Optional sandboxed MCP App UI metadata attached when `io.modelcontextprotocol/apps` is enabled.
 * Always pairs with full structured text and direct Max web URLs for non-app hosts.
 */
export function buildMcpAppMeta(mcpName: string, result: unknown): Record<string, unknown> | undefined {
  if (!mcpFeatureFlags().apps || !result || typeof result !== "object") return undefined;
  const r = result as Record<string, unknown>;
  if (mcpName === "documents_get" && typeof r.pageId === "string") {
    return {
      ui: {
        resourceUri: "max://app/page-preview",
        sandbox: "allow-scripts",
        csp: "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
        fallbackUrl: `${APP_URL}/p/${r.pageId}`,
        title: String(r.title || "Untitled"),
      },
    };
  }
  if (mcpName === "databases_query" && Array.isArray(r.records)) {
    return {
      ui: {
        resourceUri: "max://app/database-view",
        sandbox: "allow-scripts",
        csp: "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
        fallbackUrl: `${APP_URL}/home`,
        rowCount: r.records.length,
      },
    };
  }
  if (mcpName === "tasks_get" && r.task && typeof r.task === "object") {
    return {
      ui: {
        resourceUri: "max://app/task-status",
        sandbox: "allow-scripts",
        csp: "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
        fallbackUrl: `${APP_URL}/home`,
      },
    };
  }
  if (mcpName === "confirmations_prepare" && typeof r.reviewPath === "string") {
    return {
      ui: {
        resourceUri: "max://app/confirmation-preview",
        sandbox: "allow-scripts",
        csp: "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
        fallbackUrl: `${APP_URL}${r.reviewPath}`,
      },
    };
  }
  return undefined;
}

export const MCP_APP_TEMPLATES: Record<string, { title: string; description: string; html: string }> = {
  "page-preview": {
    title: "Max Page Preview App",
    description: "Sandboxed read-only preview and interactive checklist renderer for Max pages.",
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"/><style>body{font-family:system-ui,sans-serif;margin:0;padding:14px;line-height:1.55}h1{font-size:18px;margin:0 0 8px}p{margin:0 0 8px}</style></head><body><main id="max-app" role="main" aria-label="Max page preview"><h1>Max Page Preview</h1><p>Render structured blocks via host tool data. All mutations route through authorized MCP tool calls.</p></main></body></html>`,
  },
  "database-view": {
    title: "Max Database Table & Board App",
    description: "Sandboxed table/board/timeline renderer for Max database query results.",
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"/><style>body{font-family:system-ui,sans-serif;margin:0;padding:14px}table{width:100%;border-collapse:collapse}th,td{padding:6px 8px;border-bottom:1px solid #8883;text-align:left}</style></head><body><main id="max-app" role="main" aria-label="Max database view"><strong>Max Database View</strong></main></body></html>`,
  },
  "task-status": {
    title: "Max Durable Task Status App",
    description: "Sandboxed live progress monitor for long-running Max MCP tasks.",
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"/><style>body{font-family:system-ui,sans-serif;margin:0;padding:14px}</style></head><body><main id="max-app" role="main" aria-label="Max task status"><strong>Max Task Status</strong></main></body></html>`,
  },
  "confirmation-preview": {
    title: "Max Confirmation Preview App",
    description: "Sandboxed impact preview for consequential and destructive actions.",
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"/><style>body{font-family:system-ui,sans-serif;margin:0;padding:14px}</style></head><body><main id="max-app" role="main" aria-label="Max confirmation preview"><strong>Confirmation Required</strong></main></body></html>`,
  },
};

export function serverMetaSummary() {
  return {
    release: MCP_RELEASE,
    version: VERSION,
    latestProtocolVersion: MCP_LATEST_PROTOCOL_VERSION,
    supportedProtocolVersions: MCP_SUPPORTED_PROTOCOL_VERSIONS,
    extensions: buildExtensionsCapability(),
  };
}
