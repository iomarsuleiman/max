import fs from "node:fs";
import path from "node:path";
import { listOps } from "@/lib/domain/ops";

export type CoverageStatus = "EXERCISED" | "BLOCKED_EXTERNAL" | "UNCLASSIFIED";

export interface DomainBucket {
  domain: string;
  ops: string[];
  routes: string[];
  status: CoverageStatus;
  notes: string;
}

export interface CoverageManifest {
  generatedAt: string;
  totals: {
    ops: number;
    mcpOps: number;
    uiOnlyOps: number;
    routes: number;
    propertyTypes: number;
    viewTypes: number;
    editorBlocks: number;
    exercisedOps: number;
    blockedExternalOps: number;
    unclassifiedOps: number;
  };
  domains: DomainBucket[];
  unclassified: string[];
}

const PROPERTY_TYPES = [
  "title", "text", "number", "select", "multi_select", "status", "checkbox",
  "date", "url", "email", "relation", "person", "phone", "formula", "rollup",
  "created_time", "updated_time",
] as const;

const VIEW_TYPES = ["table", "board", "list", "gallery", "calendar", "timeline"] as const;

const EDITOR_BLOCKS = [
  "paragraph", "heading", "bulletListItem", "numberedListItem", "checkListItem",
  "toggleListItem", "quote", "codeBlock", "table", "image", "video", "audio",
  "file", "callout", "divider", "bookmark", "youtube", "embed", "toc", "math",
  "diagram", "pageLink", "database", "chart", "synced", "columnList", "column",
] as const;

interface Rule {
  domain: string;
  prefixes: string[];
  status: CoverageStatus;
  notes: string;
}

const DOMAIN_RULES: Rule[] = [
  { domain: "Identity & Tenancy", prefixes: ["account.", "onboarding.", "workspaces.", "workspace.", "org.", "orgs.", "people.", "settings.", "profileCard.", "teamspaces.", "access."], status: "EXERCISED", notes: "Local multi-user, workspace/org lifecycle, settings, profile cards, memberships, teamspaces, roles & standing verified locally." },
  { domain: "Pages & Navigation", prefixes: ["pages.", "trash."], status: "EXERCISED", notes: "CRUD, tree moves, cycle/depth guards, favorites, recents, insights, trash/restore & purge." },
  { domain: "Documents & Editor", prefixes: ["documents.", "blocks.", "tables.", "versions."], status: "EXERCISED", notes: "Revisions, optimistic concurrency conflicts, block/table mutations, history cap (100) & restore." },
  { domain: "Review & Inbox", prefixes: ["comments.", "approvals.", "inbox.", "notifications.", "announcements."], status: "EXERCISED", notes: "Page/block comments, threads, reactions, resolution, reviews & notification preferences." },
  { domain: "Databases", prefixes: ["databases.", "records.", "properties.", "views."], status: "EXERCISED", notes: "All property types, filter/sort/group oracle parity, relations, rollups & formulas." },
  { domain: "Forms & Responses", prefixes: ["forms."], status: "EXERCISED", notes: "Question model, branching cycle checks, path-scoped validation, immutable versions, exactly-once response projection, drift repair, public link limits & templates (tests/unit/forms.test.ts)." },
  { domain: "Files & Storage", prefixes: ["assets.", "files."], status: "EXERCISED", notes: "Local upload receipts, ownership checks, references & cleanup, Files & media references resolved per workspace (tests/unit/filesProperty.test.ts); R2 direct signed PUT is external-blocked." },
  { domain: "Search & Knowledge", prefixes: ["search.", "graph.", "activity.", "analytics."], status: "EXERCISED", notes: "Full-text search, permission isolation, backlinks, graph edges & workspace/page analytics." },
  { domain: "Sharing & Publishing", prefixes: ["shares.", "sites."], status: "EXERCISED", notes: "Direct shares, links, expiry, revocation, published sites, SEO indexable & banned-owner takedown." },
  { domain: "Automations & Work", prefixes: ["automations.", "work.", "tasks.", "projects."], status: "EXERCISED", notes: "Deterministic record hooks, schedules, button triggers, tasks, projects & My Work dashboard." },
  { domain: "Imports, Exports & Templates", prefixes: ["templates.", "gallery.", "export.", "import."], status: "EXERCISED", notes: "Template apply/install placements, Markdown/JSON export & backup round-trip." },
  { domain: "MCP & Batch", prefixes: ["tokens.", "batch", "skills.", "design.", "confirmations."], status: "EXERCISED", notes: "Max MCP 2.0 (2026-07-28 + legacy): bearer tokens, skills, design catalog, bound confirmations, durable tasks, atomic batches & JSON-RPC /mcp load." },
  { domain: "REST & Connected Apps", prefixes: ["apps.", "connections.", "integrations.", "syncs.", "webhooks."], status: "BLOCKED_EXTERNAL", notes: "Domain validation tested locally; live third-party OAuth/webhooks (GitHub, Slack, Google, Notion) blocked in local-only mode." },
  { domain: "Admin & Platform", prefixes: ["admin.", "audit.", "platform.", "reports.", "communications.", "moderation."], status: "EXERCISED", notes: "Moderation ban/suspend enforcement, reports, notices & audit log integrity." },
];

function discoverRoutes(dir: string, base = ""): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith("_")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const segment = entry.name.startsWith("(") && entry.name.endsWith(")") ? base : `${base}/${entry.name}`;
      out.push(...discoverRoutes(full, segment));
    } else if (/^(page|route)\.(tsx?|jsx?)$/.test(entry.name)) {
      out.push(base || "/");
    }
  }
  return [...new Set(out)].sort();
}

function classifyRoute(route: string): string {
  if (route.startsWith("/api/v1") || route.startsWith("/api/connections") || route.startsWith("/api/notion") || route.startsWith("/apps") || route.startsWith("/integrations") || route.startsWith("/connect")) return "REST & Connected Apps";
  if (route.startsWith("/mcp") || route.startsWith("/.well-known")) return "MCP & Batch";
  if (route.startsWith("/admin") || route.startsWith("/api/local/admin") || route.startsWith("/api/local/communications") || route.startsWith("/whats-new") || route.startsWith("/support") || route.startsWith("/privacy")) return "Admin & Platform";
  if (route.startsWith("/site") || route.startsWith("/s/") || route.startsWith("/[handle]") || route.startsWith("/api/og") || route.startsWith("/api/local/sharing") || route.startsWith("/api/local/sites") || route.startsWith("/forms")) return "Sharing & Publishing";
  if (route.startsWith("/templates")) return "Imports, Exports & Templates";
  if (route.startsWith("/graph")) return "Search & Knowledge";
  if (route.startsWith("/api/local/upload") || route.startsWith("/api/local/files")) return "Files & Storage";
  if (route.startsWith("/sign-") || route.startsWith("/join") || route.startsWith("/org") || route.startsWith("/w/") || route.startsWith("/welcome") || route.startsWith("/api/people") || route.startsWith("/api/local/organizations")) return "Identity & Tenancy";
  if (route.startsWith("/work")) return "Automations & Work";
  return "Pages & Navigation";
}

export function buildCoverageManifest(repoRoot = process.cwd()): CoverageManifest {
  const ops = listOps();
  const routes = discoverRoutes(path.join(repoRoot, "app"));
  const buckets = new Map<string, DomainBucket>();
  for (const r of DOMAIN_RULES) {
    buckets.set(r.domain, { domain: r.domain, ops: [], routes: [], status: r.status, notes: r.notes });
  }
  const unclassified: string[] = [];

  for (const op of ops) {
    const rule = DOMAIN_RULES.find((r) => r.prefixes.some((p) => op.name === p || op.name.startsWith(p)));
    if (!rule) {
      unclassified.push(op.name);
      continue;
    }
    buckets.get(rule.domain)!.ops.push(op.name);
  }
  for (const route of routes) {
    const domain = classifyRoute(route);
    buckets.get(domain)?.routes.push(route);
  }

  const domains = [...buckets.values()].filter((d) => d.ops.length > 0 || d.routes.length > 0);
  const exercisedOps = domains.filter((d) => d.status === "EXERCISED").reduce((s, d) => s + d.ops.length, 0);
  const blockedExternalOps = domains.filter((d) => d.status === "BLOCKED_EXTERNAL").reduce((s, d) => s + d.ops.length, 0);

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      ops: ops.length,
      mcpOps: ops.filter((o) => !o.uiOnly).length,
      uiOnlyOps: ops.filter((o) => !!o.uiOnly).length,
      routes: routes.length,
      propertyTypes: PROPERTY_TYPES.length,
      viewTypes: VIEW_TYPES.length,
      editorBlocks: EDITOR_BLOCKS.length,
      exercisedOps,
      blockedExternalOps,
      unclassifiedOps: unclassified.length,
    },
    domains,
    unclassified,
  };
}
