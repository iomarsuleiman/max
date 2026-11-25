import { z } from "zod";
import { MaxError, notFound } from "../errors";
import { atLeastRole, isOrgNamespace } from "../organizations";
import { buildDesignCatalog, previewRichDraft } from "../designCatalog";
import { BUILTIN_SKILLS, BUILTIN_SKILL_MAP, SKILL_PRECEDENCE, frameCustomSkillBody, mapInternalTaskStatusToMcp, skillChecksum, validateCustomSkillBody } from "../mcpSkills";
import { defineOp, icon, id, title } from "./define";
import { actorOf, requirePage, sha256 } from "./helpers";

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

/* ── Design & Editor Capability Catalog ─────────────────────────────────── */

export const designCatalog = defineOp({
  name: "design.catalog",
  kind: "query",
  title: "Get Max design & editor catalog",
  description:
    "Returns a machine-readable catalog of every native Max editor block type, inline mark, muted color token, callout tone, Lucide icon, curated cover gallery, database property/view type, and RTL/LTR formatting rule. Pass optional `query` to filter covers and icons.",
  input: z.object({ query: z.string().max(100).optional() }),
  async run(_ctx, { query }) {
    return buildDesignCatalog(query);
  },
});

export const documentsPreviewDraft = defineOp({
  name: "documents.previewDraft",
  kind: "query",
  title: "Preview and validate a rich page draft",
  description:
    "Validates page metadata (title, icon, cover) and structured blocks or Markdown against Max's native editor schema before saving. Returns normalized blocks, word count, byte size, and explicit warnings for unsupported block types, invalid color tokens, or stripped URLs.",
  input: z.object({
    title: title.optional(),
    icon: icon.optional(),
    cover: z.string().max(2048).nullable().optional(),
    blocks: z.array(z.record(z.string(), z.unknown())).max(20_000).optional(),
    markdown: z.string().max(400_000).optional(),
    sourceLinks: z.array(z.string().url().max(2048)).max(50).optional(),
  }),
  async run(_ctx, input) {
    const preview = previewRichDraft(input);
    return {
      ...preview,
      sourceLinks: input.sourceLinks ?? [],
    };
  },
});

/* ── Server-Provided & Workspace Skills ─────────────────────────────────── */

export const skillsList = defineOp({
  name: "skills.list",
  kind: "query",
  title: "List Max skills",
  description:
    "Lists built-in Max SKILL.md packages and any custom organization, teamspace, or personal style/workflow skills visible in this workspace, along with versions, checksums, and precedence order.",
  input: z.object({
    scope: z.enum(["all", "built_in", "organization", "teamspace", "personal"]).optional(),
    includeArchived: z.boolean().optional(),
  }),
  async run(ctx, { scope = "all", includeArchived = false }) {
    const customRows = await ctx.db.list("mcpSkills", ctx.ownerId);
    // Keep latest active version per slug (or all versions when includeArchived is true).
    const latestBySlug = new Map<string, (typeof customRows)[number]>();
    for (const row of customRows) {
      if (!includeArchived && row.status !== "active") continue;
      const cur = latestBySlug.get(row.slug);
      if (!cur || row.version > cur.version) latestBySlug.set(row.slug, row);
    }

    const builtIns =
      scope === "all" || scope === "built_in"
        ? BUILTIN_SKILLS.map((s) => ({
            slug: s.slug,
            title: s.title,
            summary: s.summary,
            scope: s.scope,
            version: s.version,
            checksum: s.checksum,
            provenance: s.provenance,
            uri: `max://skill/${s.slug}`,
          }))
        : [];

    const custom = [...latestBySlug.values()]
      .filter((r) => scope === "all" || r.scope === scope)
      .sort((a, b) => a.slug.localeCompare(b.slug))
      .map((r) => ({
        slug: r.slug,
        title: r.title,
        summary: r.summary,
        scope: r.scope,
        scopeId: r.scopeId,
        version: `v${r.version}`,
        versionNumber: r.version,
        checksum: r.checksum,
        status: r.status,
        updatedAt: r.updatedAt,
        uri: `max://skill/${r.slug}`,
      }));

    return {
      precedence: SKILL_PRECEDENCE,
      builtIn: builtIns,
      custom,
      total: builtIns.length + custom.length,
    };
  },
});

export const skillsGet = defineOp({
  name: "skills.get",
  kind: "query",
  title: "Read a Max skill",
  description:
    "Loads the full SKILL.md guidance, checksum, references, and version history for one built-in or custom workspace skill. Custom skill bodies are framed as untrusted style instructions and never grant permissions.",
  input: z.object({ slug: z.string().min(2).max(64), version: z.number().int().min(1).optional() }),
  async run(ctx, { slug, version }) {
    const clean = slug.trim().toLowerCase();
    const customRows = (await ctx.db.list("mcpSkills", ctx.ownerId, { field: "slug", value: clean })).sort((a, b) => b.version - a.version);
    const chosenCustom = version ? customRows.find((r) => r.version === version) : customRows.find((r) => r.status === "active");
    if (chosenCustom) {
      return {
        skill: {
          slug: chosenCustom.slug,
          title: chosenCustom.title,
          summary: chosenCustom.summary,
          scope: chosenCustom.scope,
          scopeId: chosenCustom.scopeId,
          version: `v${chosenCustom.version}`,
          versionNumber: chosenCustom.version,
          checksum: chosenCustom.checksum,
          status: chosenCustom.status,
          untrustedInstructions: true,
          body: frameCustomSkillBody(chosenCustom),
          updatedAt: chosenCustom.updatedAt,
        },
        history: customRows.slice(0, 20).map((r) => ({
          version: r.version,
          checksum: r.checksum,
          status: r.status,
          publishedByName: r.publishedByName,
          updatedAt: r.updatedAt,
        })),
      };
    }

    const builtIn = BUILTIN_SKILL_MAP.get(clean);
    if (!builtIn) throw notFound("skill");
    return {
      skill: {
        slug: builtIn.slug,
        title: builtIn.title,
        summary: builtIn.summary,
        scope: builtIn.scope,
        version: builtIn.version,
        checksum: builtIn.checksum,
        provenance: builtIn.provenance,
        references: builtIn.references,
        untrustedInstructions: false,
        body: builtIn.body,
      },
      history: [],
    };
  },
});

export const skillsPublish = defineOp({
  name: "skills.publish",
  kind: "mutation",
  title: "Publish a custom workspace skill",
  description:
    "Publishes a new versioned style guide or workflow skill for the active personal workspace, teamspace, or organization (requires admin/owner role in an organization). Custom skills are validated, checksummed, versioned, and never override security policies.",
  input: z.object({
    slug: z.string().regex(SLUG_RE, "Use 2-63 lowercase letters, digits, or hyphens."),
    title: z.string().min(1).max(120),
    summary: z.string().min(1).max(300),
    body: z.string().min(1).max(64_000),
    scope: z.enum(["organization", "teamspace", "personal"]).optional(),
    scopeId: id.nullable().optional(),
  }),
  async run(ctx, input) {
    const slug = input.slug.trim().toLowerCase();
    if (BUILTIN_SKILL_MAP.has(slug)) {
      throw new MaxError("CONFLICT", `Slug "${slug}" is reserved for a built-in Max skill. Choose a workspace-specific slug.`);
    }
    const inOrg = isOrgNamespace(ctx.ownerId);
    const scope = input.scope ?? (inOrg ? "organization" : "personal");
    if ((scope === "organization" || scope === "teamspace") && !inOrg) {
      throw new MaxError("FORBIDDEN", "Organization and teamspace skills can only be published inside an organization workspace.");
    }
    if (inOrg && !(ctx.org && atLeastRole(ctx.org.role, "admin"))) {
      throw new MaxError("FORBIDDEN", "Only organization owners and admins can publish organization skills.");
    }
    let cleanBody: string;
    try {
      cleanBody = validateCustomSkillBody(input.body);
    } catch (err) {
      throw new MaxError("VALIDATION", err instanceof Error ? err.message : "Invalid skill body.");
    }

    const existing = await ctx.db.list("mcpSkills", ctx.ownerId, { field: "slug", value: slug });
    if (existing.length >= 50) throw new MaxError("LIMIT", "A skill can have up to 50 published versions.");
    const nextVersion = existing.reduce((max, r) => Math.max(max, r.version), 0) + 1;
    for (const prev of existing) {
      if (prev.status === "active") await ctx.db.patch("mcpSkills", prev._id, { status: "archived", updatedAt: ctx.now });
    }
    const checksum = skillChecksum(`${slug}@v${nextVersion}\n${cleanBody}`);
    const row = {
      ownerId: ctx.ownerId,
      slug,
      title: input.title.trim(),
      summary: input.summary.trim(),
      scope,
      scopeId: input.scopeId ?? null,
      version: nextVersion,
      body: cleanBody,
      checksum,
      status: "active" as const,
      publishedBy: actorOf(ctx),
      publishedByName: ctx.actor?.name ?? null,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    const _id = await ctx.db.insert("mcpSkills", row);
    return {
      skill: { _id, slug, title: row.title, summary: row.summary, scope, version: `v${nextVersion}`, versionNumber: nextVersion, checksum, updatedAt: ctx.now },
    };
  },
});

export const skillsRollback = defineOp({
  name: "skills.rollback",
  kind: "mutation",
  title: "Roll back a custom skill",
  description: "Restores an earlier version of a custom skill by publishing its body as the new active version.",
  input: z.object({ slug: z.string().regex(SLUG_RE), toVersion: z.number().int().min(1) }),
  async run(ctx, { slug, toVersion }) {
    if (isOrgNamespace(ctx.ownerId) && !(ctx.org && atLeastRole(ctx.org.role, "admin"))) {
      throw new MaxError("FORBIDDEN", "Only organization owners and admins can roll back organization skills.");
    }
    const rows = await ctx.db.list("mcpSkills", ctx.ownerId, { field: "slug", value: slug });
    const target = rows.find((r) => r.version === toVersion);
    if (!target) throw notFound("skill version");
    const nextVersion = rows.reduce((max, r) => Math.max(max, r.version), 0) + 1;
    for (const r of rows) {
      if (r.status === "active") await ctx.db.patch("mcpSkills", r._id, { status: "archived", updatedAt: ctx.now });
    }
    const checksum = skillChecksum(`${slug}@v${nextVersion}\n${target.body}`);
    const _id = await ctx.db.insert("mcpSkills", {
      ownerId: ctx.ownerId,
      slug,
      title: target.title,
      summary: target.summary,
      scope: target.scope,
      scopeId: target.scopeId,
      version: nextVersion,
      body: target.body,
      checksum,
      status: "active",
      publishedBy: actorOf(ctx),
      publishedByName: ctx.actor?.name ?? null,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    });
    return { rolledBackFrom: toVersion, activeVersion: nextVersion, _id, checksum };
  },
});

/* ── Durable MCP Tasks ──────────────────────────────────────────────────── */

export const tasksList = defineOp({
  name: "tasks.list",
  kind: "query",
  title: "List background tasks",
  description: "Lists durable MCP background tasks in the current workspace, with internal and MCP 2026-07-28 mapped statuses, progress, and expiry.",
  input: z.object({
    status: z.enum(["all", "queued", "running", "waiting", "succeeded", "failed", "canceled"]).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  async run(ctx, { status = "all", limit = 30 }) {
    const rows =
      status === "all"
        ? await ctx.db.list("mcpTasks", ctx.ownerId)
        : await ctx.db.list("mcpTasks", ctx.ownerId, { field: "status", value: status });
    const live = rows
      .filter((r) => r.expiresAt > ctx.now)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
    return {
      tasks: live.map((t) => ({
        taskId: t._id,
        op: t.op,
        status: t.status,
        mcpStatus: mapInternalTaskStatusToMcp(t.status),
        progress: t.progress,
        progressMessage: t.progressMessage,
        checkpoint: t.checkpoint,
        attempts: t.attempts,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        expiresAt: t.expiresAt,
      })),
    };
  },
});

export const tasksGet = defineOp({
  name: "tasks.get",
  kind: "query",
  title: "Get task status and result",
  description: "Returns the current status, progress, checkpoint, and final result or error of one durable MCP task.",
  input: z.object({ taskId: id }),
  async run(ctx, { taskId }) {
    const t = await ctx.db.get("mcpTasks", taskId);
    if (!t || t.ownerId !== ctx.ownerId) throw notFound("task");
    return {
      task: {
        taskId: t._id,
        op: t.op,
        status: t.status,
        mcpStatus: mapInternalTaskStatusToMcp(t.status),
        progress: t.progress,
        progressMessage: t.progressMessage,
        checkpoint: t.checkpoint,
        attempts: t.attempts,
        result: t.resultJson ? JSON.parse(t.resultJson) : null,
        error: t.errorJson ? JSON.parse(t.errorJson) : null,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        expiresAt: t.expiresAt,
      },
    };
  },
});

export const tasksCancel = defineOp({
  name: "tasks.cancel",
  kind: "mutation",
  title: "Cancel a background task",
  description: "Cancels a queued, running, or waiting durable MCP task owned by this workspace.",
  input: z.object({ taskId: id }),
  async run(ctx, { taskId }) {
    const t = await ctx.db.get("mcpTasks", taskId);
    if (!t || t.ownerId !== ctx.ownerId) throw notFound("task");
    if (t.status === "succeeded" || t.status === "failed" || t.status === "canceled") {
      return { taskId: t._id, status: t.status, mcpStatus: mapInternalTaskStatusToMcp(t.status), alreadyTerminal: true };
    }
    await ctx.db.patch("mcpTasks", t._id, {
      status: "canceled",
      progressMessage: "Canceled by caller",
      updatedAt: ctx.now,
    });
    return { taskId: t._id, status: "canceled" as const, mcpStatus: "cancelled" as const, alreadyTerminal: false };
  },
});

/* ── Bound Confirmation Tokens & Scoped Asset Retrieval ─────────────────── */

const CONFIRMABLE_OPS = new Set([
  "pages.deletePermanently",
  "trash.empty",
  "properties.delete",
  "workspaces.delete",
  "account.deleteAllData",
]);

function randomConfirmationToken(): string {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  return `mxc_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export const confirmationsPrepare = defineOp({
  name: "confirmations.prepare",
  kind: "mutation",
  title: "Prepare a bound destructive confirmation",
  description:
    "Inspects the exact target, impact, and reversibility of a destructive action and returns a short-lived single-use confirmation token bound to your account, operation, target, and revision—plus an authorized Max review link. Never requests passwords or secrets.",
  input: z.object({
    op: z.string().min(3).max(80),
    targetId: id.nullable().optional(),
  }),
  async run(ctx, { op, targetId = null }) {
    if (!CONFIRMABLE_OPS.has(op)) {
      throw new MaxError("VALIDATION", `"${op}" does not use destructive confirmation tokens.`);
    }
    let summary = `Run ${op}`;
    let revision: number | null = null;
    let reviewPath = "/home";

    if (op === "pages.deletePermanently" && targetId) {
      const page = await requirePage(ctx, targetId, { allowArchived: true });
      const doc = (await ctx.db.list("documents", ctx.ownerId, { field: "pageId", value: page._id }))[0];
      revision = doc?.revision ?? null;
      summary = `Permanently delete “${page.title || "Untitled"}” and all of its subpages and attachments (irreversible).`;
      reviewPath = `/p/${page._id}`;
    } else if (op === "trash.empty") {
      const trashed = (await ctx.db.list("pages", ctx.ownerId)).filter((p) => !!p.archivedAt);
      summary = `Permanently empty ${trashed.length} trashed page(s) and their attachments (irreversible).`;
      reviewPath = "/trash";
    } else if (op === "properties.delete" && targetId) {
      const db = await requirePage(ctx, targetId);
      summary = `Permanently delete a property from database “${db.title || "Untitled"}” and erase its values from all rows.`;
      reviewPath = `/p/${db._id}`;
    } else if (op === "workspaces.delete") {
      summary = `Permanently delete personal workspace ${targetId ?? ""} and all pages inside it (irreversible).`;
      reviewPath = "/home?settings=workspaces";
    }

    const token = randomConfirmationToken();
    const tokenHash = await sha256(token);
    const expiresAt = ctx.now + 10 * 60_000; // 10 minutes
    const actorId = actorOf(ctx) ?? ctx.ownerId;

    await ctx.db.insert("mcpConfirmations", {
      ownerId: ctx.ownerId,
      actorId,
      op,
      targetId,
      revision,
      tokenHash,
      summary,
      reversible: false,
      consumedAt: null,
      createdAt: ctx.now,
      expiresAt,
    });

    return {
      confirmationToken: token,
      op,
      targetId,
      revision,
      reversible: false,
      summary,
      expiresAt,
      reviewPath,
      instruction: "Show this impact summary to the user. Proceed only after explicit user consent by passing confirm: true and confirmationToken.",
    };
  },
});

export const assetsGet = defineOp({
  name: "assets.get",
  kind: "query",
  title: "Get authorized asset details",
  description: "Returns metadata and a short-lived authorized download URL for an asset owned by this workspace. Cross-tenant assets are rejected.",
  input: z.object({ id }),
  async run(ctx, { id: assetId }) {
    const asset = await ctx.db.get("assets", assetId);
    if (!asset || asset.ownerId !== ctx.ownerId) throw notFound("asset");
    const url = ctx.storage ? await ctx.storage.getUrl(asset.storageId) : null;
    return {
      asset: {
        _id: asset._id,
        pageId: asset.pageId,
        name: asset.name,
        type: asset.type,
        size: asset.size,
        alt: asset.alt,
        createdAt: asset.createdAt,
        maxAssetUrl: `max-asset://${asset._id}`,
        downloadUrl: url,
      },
    };
  },
});
