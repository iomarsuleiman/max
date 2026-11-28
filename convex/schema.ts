import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const nullableString = v.union(v.string(), v.null());
const nullableNumber = v.union(v.number(), v.null());

export default defineSchema({
  customerFeedbackRate: defineTable({ownerId:v.string(),minute:v.number(),count:v.number()}).index("by_owner",["ownerId"]),
  customerFeedbackReports: defineTable({
    ownerId:v.string(), sourceKey:v.string(), receipt:v.string(), receivedAt:v.number(), kind:v.string(), area:v.string(), version:v.string(), message:v.string(), importedAt:v.number(),
    publicAlias:v.optional(v.string()), creditWithdrawnAt:v.optional(v.number()), erasedAt:v.optional(v.number()), sourceUpdatedAt:v.optional(v.number()), lastSeenRun:v.optional(v.string()), missingSince:v.optional(v.number()), sourceErasePending:v.optional(v.boolean()), sourceErasedAt:v.optional(v.number()), closedAt:v.optional(v.number()),
    publicPageId:v.optional(v.string()), publicReference:v.optional(v.string()), publicStatus:v.optional(v.string()), releasedAt:v.optional(v.number()), releaseEvidence:v.optional(v.string()), updatedAt:v.number(),
  }).index("by_owner",["ownerId"]).index("by_owner_source",["ownerId","sourceKey"]).index("by_owner_pending",["ownerId","sourceErasePending"]),
  customerMirrorRows: defineTable({ownerId:v.string(),kind:v.union(v.literal("account"),v.literal("report")),sourceId:v.string(),pageId:v.string(),label:v.string(),lastSeenRun:v.string(),sourceCreatedAt:v.optional(v.number())}).index("by_owner_kind_source",["ownerId","kind","sourceId"]).index("by_owner_kind",["ownerId","kind"]),
  customerSyncRuns: defineTable({ownerId:v.string(),kind:v.union(v.literal("account"),v.literal("report")),runId:v.string(),phase:v.string(),cursor:nullableString,startedAt:v.number(),updatedAt:v.number(),lastSuccess:v.optional(v.number()),error:v.optional(v.string())}).index("by_owner_kind",["ownerId","kind"]),
  notionConnections: defineTable({
    ownerId: v.string(),
    workspaceId: v.string(),
    workspaceName: v.string(),
    encryptedToken: v.string(),
    connectedAt: v.number(),
  }).index("by_owner", ["ownerId"]),
  notionStates: defineTable({ ownerId: v.string(), hash: v.string(), expiresAt: v.number(), consumed: v.optional(v.boolean()) })
    .index("by_hash", ["hash"])
    .index("by_owner", ["ownerId"]),
  notionJobs: defineTable({
    ownerId: v.string(),
    workspaceId: v.string(),
    key: v.string(),
    parentId: nullableString,
    includeDescendants: v.boolean(),
    status: v.string(),
    phase: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    created: v.number(),
    failed: v.number(),
    skipped: v.number(),
    attachments: v.number(),
    warnings: v.array(v.object({ sourceId: v.string(), message: v.string() })),
    error: nullableString,
    rootIds: v.array(v.string()),
    leaseUntil: v.number(),
    generation: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_key", ["ownerId", "key"]),
  notionItems: defineTable({
    ownerId: v.string(),
    jobId: v.id("notionJobs"),
    key: v.string(),
    sourceId: v.string(),
    kind: v.string(),
    parentSourceId: nullableString,
    parentId: nullableString,
    databaseId: nullableString,
    cursor: nullableString,
    depth: v.number(),
    status: v.string(),
    destinationId: nullableString,
    revision: v.number(),
    error: nullableString,
  })
    .index("by_owner", ["ownerId"])
    .index("by_job_status", ["jobId", "status"])
    .index("by_job_key", ["jobId", "key"])
    .index("by_job", ["jobId"]),
  // Max 2.0 authorization-only shadow model. No shared-content routes or writers
  // are enabled by this schema; legacy owner-scoped tables are unchanged.
  workspaces: defineTable({
    workspaceId: v.string(),
    ownerId: v.string(),
    status: v.union(v.literal("active"), v.literal("disabled")),
  }).index("by_workspaceId", ["workspaceId"]),
  workspaceMemberships: defineTable({
    workspaceId: v.string(),
    accountId: v.string(),
    role: v.union(v.literal("owner"), v.literal("admin"), v.literal("member"), v.literal("guest")),
    status: v.union(v.literal("active"), v.literal("suspended"), v.literal("revoked")),
  }).index("by_workspace_account", ["workspaceId", "accountId"]).index("by_account", ["accountId"]),
  // Identity-bound invitations contain no bearer credentials. Acceptance verifies
  // the caller's authenticated subject, not an email or user-supplied role.
  workspaceInvitations: defineTable({
    workspaceId: v.string(),
    targetAccountId: v.string(),
    role: v.union(v.literal("admin"), v.literal("member"), v.literal("guest")),
    status: v.union(v.literal("pending"), v.literal("accepted"), v.literal("revoked"), v.literal("expired"), v.literal("declined")),
    createdByAccountId: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    resolvedAt: nullableNumber,
  })
    .index("by_workspace_target_status", ["workspaceId", "targetAccountId", "status"])
    .index("by_target_status", ["targetAccountId", "status"])
    .index("by_workspace", ["workspaceId"]),
  // Registry for shadow teamspaces ONLY, not for personal content or user-facing pages.
  workspaceTeamspaces: defineTable({
    workspaceId: v.string(),
    teamspaceId: v.string(),
    createdByAccountId: v.string(),
    createdAt: v.number(),
  }).index("by_workspace_teamspace", ["workspaceId", "teamspaceId"]),
  // Registered shadow workspace groups. Unknown group IDs cannot become ACL subjects.
  workspaceGroups: defineTable({
    workspaceId: v.string(), groupId: v.string(),
    createdByAccountId: v.string(), createdAt: v.number(),
  }).index("by_workspace_group", ["workspaceId", "groupId"]),
  workspaceGroupMemberships: defineTable({
    workspaceId: v.string(),
    accountId: v.string(),
    groupId: v.string(),
    status: v.union(v.literal("active"), v.literal("suspended"), v.literal("revoked")),
  }).index("by_workspace_account", ["workspaceId", "accountId"]),
  workspaceTeamspaceMemberships: defineTable({
    workspaceId: v.string(),
    accountId: v.string(),
    teamspaceId: v.string(),
    status: v.union(v.literal("active"), v.literal("suspended"), v.literal("revoked")),
  }).index("by_workspace_account", ["workspaceId", "accountId"]),
  workspacePageScopes: defineTable({
    workspaceId: v.string(),
    pageId: v.string(),
    parentId: nullableString,
    teamspaceId: nullableString,
  })
    .index("by_workspace_page", ["workspaceId", "pageId"])
    .index("by_pageId", ["pageId"]),
  workspacePageGrants: defineTable({
    workspaceId: v.string(),
    pageId: v.string(),
    subjectType: v.union(v.literal("account"), v.literal("group"), v.literal("workspace_role")),
    subjectId: v.string(),
    effect: v.union(v.literal("allow"), v.literal("deny")),
    level: v.union(v.literal("view"), v.literal("comment"), v.literal("edit_content"), v.literal("edit"), v.literal("full_access")),
  })
    .index("by_workspace_page", ["workspaceId", "pageId"])
    .index("by_workspace_subject", ["workspaceId", "subjectType", "subjectId"]),
  // Append-only audit for staged workspace security writers. No shared content.
  workspaceSecurityEvents: defineTable({
    workspaceId: v.string(),
    actorId: v.string(),
    operation: v.string(),
    targetId: v.string(),
    previous: nullableString,
    next: nullableString,
    at: v.number(),
  }).index("by_workspaceId", ["workspaceId"]),
  // Shadow metadata only: no personal pages or content are shared.
  workspaceDatabaseBindings: defineTable({
    workspaceId: v.string(),
    databaseId: v.string(),
    kind: v.literal("database"),
    archivedAt: nullableNumber,
    createdAt: v.number(),
    createdBy: v.string(),
  })
    .index("by_workspace_database", ["workspaceId", "databaseId"])
    .index("by_databaseId", ["databaseId"]),
  workspaceRecordMetadata: defineTable({
    workspaceId: v.string(),
    databaseId: v.string(),
    pageId: v.string(),
    kind: v.literal("record"),
    archivedAt: nullableNumber,
    title: v.string(),
    updatedAt: v.number(),
  })
    .index("by_workspace_database", ["workspaceId", "databaseId"])
    .index("by_pageId", ["pageId"]),
  // Separately gated semantics for registered shadow workspace records.
  // No personal document body, freeform properties, or embedded member directory.
  workspaceRecordSemantics: defineTable({
    workspaceId: v.string(),
    databaseId: v.string(),
    recordId: v.string(),
    kind: v.union(v.literal("task"), v.literal("project"), v.literal("wiki")),
    state: v.string(),
    assigneeId: nullableString,
    projectId: nullableString,
    dueAt: nullableNumber,
    archivedAt: nullableNumber,
    updatedAt: v.number(),
  })
    .index("by_recordId", ["recordId"])
    .index("by_workspace_database", ["workspaceId", "databaseId"]),
  // PR34: bounded task-only subtasks and dependencies, isolated from personal pages.
  workspaceTaskRelations: defineTable({
    workspaceId: v.string(),
    databaseId: v.string(),
    recordId: v.string(),
    parentTaskId: nullableString,
    dependsOn: v.array(v.string()),
    archivedAt: nullableNumber,
    updatedAt: v.number(),
  })
    .index("by_recordId", ["recordId"])
    .index("by_workspace_database", ["workspaceId", "databaseId"]),
  // PR36: shadow wiki ownership and expiring metadata-revision verification.
  workspaceWikiGovernance: defineTable({
    workspaceId: v.string(),
    databaseId: v.string(),
    recordId: v.string(),
    ownerId: v.string(),
    reviewerId: nullableString,
    verifiedAt: nullableNumber,
    verifiedSemanticUpdatedAt: nullableNumber,
    verifiedMetadataUpdatedAt: nullableNumber,
    expiresAt: v.number(),
    archivedAt: nullableNumber,
    updatedAt: v.number(),
  })
    .index("by_recordId", ["recordId"])
    .index("by_workspace_database", ["workspaceId", "databaseId"]),
  // PR37: identity-bound, expiring external-sharing PROPOSALS only.
  // No cross-tenant ACL, personal-document visibility or content routes.
  workspaceExternalShares: defineTable({
    originWorkspaceId: v.string(),
    scopeId: v.string(),
    targetWorkspaceId: nullableString,
    targetAccountId: v.string(),
    createdByAccountId: v.string(),
    status: v.union(v.literal("pending"), v.literal("accepted"),
      v.literal("declined"), v.literal("revoked")),
    createdAt: v.number(),
    expiresAt: v.number(),
    resolvedAt: nullableNumber,
    updatedAt: v.number(),
  })
    .index("by_origin_scope", ["originWorkspaceId", "scopeId"])
    .index("by_target_account", ["targetAccountId"]),
  // PR38: independently gated, manager-only link policy registry. No bearer
  // tokens, public URLs, content gateway or legacy personal-page permissions.
  workspaceLinkPolicies: defineTable({
    originWorkspaceId: v.string(),
    scopeId: v.string(),
    issuedByAccountId: v.string(),
    audience: v.union(v.literal("workspace_members"), v.literal("anyone_with_link")),
    state: v.union(v.literal("active"), v.literal("revoked")),
    createdAt: v.number(),
    expiresAt: v.number(),
    updatedAt: v.number(),
    revokedAt: nullableNumber,
  })
    .index("by_origin_scope", ["originWorkspaceId", "scopeId"]),
  // PR40: dormant rule DESCRIPTORS for existing registered shadow databases.
  // All state is draft/paused/retired: no executor, scheduler, action delivery,
  // shared-document access, or MCP integration is enabled by this registry.
  workspaceAutomationRules: defineTable({
    workspaceId: v.string(),
    databaseId: v.string(),
    ruleKey: v.string(),
    createdByAccountId: v.string(),
    name: v.string(),
    trigger: v.union(v.literal("task_state_changed"), v.literal("manual_button")),
    condition: v.union(v.literal("always"), v.literal("state_equals")),
    conditionValue: nullableString,
    action: v.union(v.literal("notify_creator"), v.literal("set_task_state")),
    actionValue: nullableString,
    state: v.union(v.literal("draft"), v.literal("paused"), v.literal("retired")),
    createdAt: v.number(),
    updatedAt: v.number(),
    retiredAt: nullableNumber,
  })
    .index("by_workspace_database", ["workspaceId", "databaseId"])
    .index("by_database_rule_key", ["workspaceId", "databaseId", "ruleKey"]),
  // PR41: inert, manually recorded execution-intent journal. These rows are
  // NEVER consumed by background workers or allowed to mutate domain data.
  workspaceAutomationRunIntents: defineTable({
    workspaceId: v.string(),
    databaseId: v.string(),
    ruleKey: v.string(),
    runKey: v.string(),
    requestedByAccountId: v.string(),
    ruleUpdatedAt: v.number(),
    trigger: v.literal("manual_button"),
    depth: v.number(),
    attempt: v.number(),
    state: v.union(v.literal("recorded"), v.literal("canceled"), v.literal("dead_letter")),
    reason: v.union(v.literal("operator_cancelled"), v.literal("policy_blocked"),
      v.literal("retry_exhausted"), v.null()),
    createdAt: v.number(),
    updatedAt: v.number(),
    terminalAt: nullableNumber,
  })
    .index("by_workspace_database", ["workspaceId", "databaseId"])
    .index("by_workspace_database_run_key", ["workspaceId", "databaseId", "runKey"]),
  // Append-only event rows written in the SAME Convex transaction as each
  // intent status change. Max two rows per intent in this safe foundation.
  workspaceAutomationRunEvents: defineTable({
    workspaceId: v.string(),
    databaseId: v.string(),
    runId: v.string(),
    sequence: v.number(),
    state: v.union(v.literal("recorded"), v.literal("canceled"), v.literal("dead_letter")),
    actorId: v.string(),
    at: v.number(),
  }).index("by_runId", ["runId"]),
  // PR42 shadow-only manual meeting drafts. These rows do not become pages,
  // calendar events, task actions, automation triggers or public content.
  workspaceMeetingNotes: defineTable({
    workspaceId: v.string(),
    databaseId: v.string(),
    meetingKey: v.string(),
    createdByAccountId: v.string(),
    title: v.string(),
    scheduledAt: v.number(),
    recurrence: v.union(v.literal("none"), v.literal("weekly"), v.literal("monthly")),
    meetingLink: nullableString,
    participants: v.array(v.string()),
    agenda: v.array(v.string()),
    decisions: v.array(v.string()),
    actions: v.array(v.object({
      text: v.string(),
      status: v.union(v.literal("open"), v.literal("done")),
      dueAt: nullableNumber,
    })),
    state: v.union(v.literal("draft"), v.literal("archived")),
    createdAt: v.number(),
    updatedAt: v.number(),
    archivedAt: nullableNumber,
  }).index("by_workspace_database", ["workspaceId", "databaseId"]),
  // Organizations (lib/domain/organizations.ts). Every row is owned by the organization's
  // namespace ("org_<id>"), the same ownerId its pages, files and history carry.
  orgs: defineTable({
    ownerId: v.string(),
    name: v.string(),
    slug: v.string(),
    icon: nullableString,
    description: v.string(),
    createdBy: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    policies: v.object({
      membersCanInvite: v.boolean(),
      allowGuests: v.boolean(),
      allowPublicLinks: v.boolean(),
      allowSites: v.boolean(),
      trashRetentionDays: v.optional(v.union(v.number(), v.null())),
      versionRetentionDays: v.optional(v.union(v.number(), v.null())),
      autoJoinDomain: v.optional(v.union(v.string(), v.null())),
      sso: v.optional(v.any()),
      requireAdminMfa: v.optional(v.boolean()),
      maxStorageBytes: v.optional(v.union(v.number(), v.null())),
    maxPages: v.optional(v.union(v.number(), v.null())),
    roles: v.optional(v.array(v.object({ id: v.string(), name: v.string(), description: v.string(), caps: v.array(v.string()) }))),
    reviewEveryDays: v.optional(v.union(v.number(), v.null())),
    lastReviewAt: v.optional(v.union(v.number(), v.null())),
    lastReviewBy: v.optional(v.union(v.string(), v.null())),
  }),
    maxMembers: nullableNumber,
    departmentHomes: v.optional(v.any()),
    joinDomain: v.optional(nullableString),
    phraseHash: v.optional(nullableString),
    phraseSalt: v.optional(nullableString),
    phraseFailures: v.optional(v.number()),
    phraseLockedUntil: v.optional(nullableNumber),
  })
    .index("by_owner", ["ownerId"])
    .index("by_slug", ["slug"])
    .index("by_joinDomain", ["joinDomain"]),
  orgMembers: defineTable({
    ownerId: v.string(),
    accountId: v.string(),
    role: v.union(v.literal("owner"), v.literal("admin"), v.literal("member"), v.literal("guest")),
    status: v.union(v.literal("active"), v.literal("suspended")),
    name: nullableString,
    email: nullableString,
    image: nullableString,
    invitedBy: nullableString,
    joinedAt: v.number(),
    updatedAt: v.number(),
    customRoleId: v.optional(v.union(v.string(), v.null())),
    title: v.optional(v.union(v.string(), v.null())),
    department: v.optional(v.union(v.string(), v.null())),
    managerId: v.optional(v.union(v.string(), v.null())),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_accountId", ["ownerId", "accountId"])
    .index("by_accountId", ["accountId"]),
  orgInvites: defineTable({
    ownerId: v.string(),
    email: v.string(),
    role: v.union(v.literal("admin"), v.literal("member"), v.literal("guest")),
    status: v.union(v.literal("pending"), v.literal("accepted"), v.literal("declined"), v.literal("revoked")),
    invitedBy: v.string(),
    invitedByName: nullableString,
    createdAt: v.number(),
    expiresAt: v.number(),
    resolvedAt: nullableNumber,
    resolvedBy: nullableString,
  })
    .index("by_owner", ["ownerId"])
    .index("by_email", ["email"]),
  orgTeams: defineTable({
    ownerId: v.string(),
    name: v.string(),
    description: v.string(),
    memberIds: v.array(v.string()),
    archivedAt: nullableNumber,
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_owner", ["ownerId"]),
  // Per-account features switched on by Max's platform admins (organizations start off).
  accountFeatures: defineTable({ ownerId: v.string(), organizations: v.boolean(), by: v.string(), updatedAt: v.number() }).index("by_owner", ["ownerId"]),
  // Recurring automations: when each next runs (lib/domain/ops/automations.ts, convex/crons.ts).
  schedules: defineTable({ ownerId: v.string(), databaseId: v.string(), ruleId: v.string(), nextAt: v.number() }).index("by_owner", ["ownerId"]),
  // Provider connections and sync (lib/domain/connections). Secrets are sealed (AES-GCM).
  connections: defineTable(v.any()).index("by_owner", ["ownerId"]).index("by_stateHash", ["stateHash"]),
  syncs: defineTable(v.any()).index("by_owner", ["ownerId"]).index("by_status", ["status"]),
  externalLinks: defineTable(v.any()).index("by_owner", ["ownerId"]).index("by_owner_syncId", ["ownerId", "syncId"]),
  syncConflicts: defineTable(v.any()).index("by_owner", ["ownerId"]).index("by_owner_syncId", ["ownerId", "syncId"]),
  syncRuns: defineTable(v.any()).index("by_owner", ["ownerId"]).index("by_owner_syncId", ["ownerId", "syncId"]),
  connectionPosts: defineTable(v.any()).index("by_owner", ["ownerId"]).index("by_status", ["status"]),
  appPolicies: defineTable(v.any()).index("by_owner", ["ownerId"]),
  // Official Max announcements and each person's read state (lib/domain/communications.ts).
  announcements: defineTable(v.any()).index("by_owner", ["ownerId"]),
  announcementReceipts: defineTable(v.any()).index("by_owner", ["ownerId"]),
  // Transactional email outbox (lib/domain/email.ts).
  emails: defineTable(v.any()).index("by_owner", ["ownerId"]).index("by_status", ["status"]),
  appRequests: defineTable(v.any()).index("by_owner", ["ownerId"]),
  // Connectors (lib/domain/integrations.ts): apps, where they're connected, and webhook outbox.
  integrations: defineTable({
    ownerId: v.string(),
    name: v.string(),
    description: v.string(),
    icon: nullableString,
    website: nullableString,
    scopes: v.array(v.string()),
    redirectUris: v.array(v.string()),
    webhookUrl: nullableString,
    events: v.array(v.string()),
    clientSecretHash: v.string(),
    signingSecret: v.string(),
    status: v.union(v.literal("private"), v.literal("submitted"), v.literal("published"), v.literal("rejected"), v.literal("suspended")),
    reviewNote: nullableString,
    installs: v.optional(v.number()),
    publicClient: v.optional(v.boolean()),
    category: v.optional(nullableString),
    privacyUrl: v.optional(nullableString),
    supportUrl: v.optional(nullableString),
    changelog: v.optional(nullableString),
    version: v.optional(v.number()),
    verified: v.optional(v.boolean()),
    versions: v.optional(v.array(v.object({ version: v.number(), at: v.number(), changelog: nullableString, scopes: v.array(v.string()) }))),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_status", ["status"]),
  installations: defineTable({
    ownerId: v.string(),
    integrationId: v.string(),
    installedBy: v.string(),
    scopes: v.array(v.string()),
    tokenHash: nullableString,
    tokenPrefix: nullableString,
    codeHash: nullableString,
    codeExpiresAt: nullableNumber,
    redirectUri: nullableString,
    revokedAt: nullableNumber,
    lastUsedAt: nullableNumber,
    createdAt: v.number(),
    resources: v.optional(v.union(v.null(), v.array(v.string()))),
    codeChallenge: v.optional(nullableString),
    tokenExpiresAt: v.optional(nullableNumber),
    refreshHash: v.optional(nullableString),
    calls: v.optional(v.number()),
    recent: v.optional(v.array(v.object({ op: v.string(), at: v.number(), ok: v.boolean() }))),
    rateWindow: v.optional(v.number()),
    rateCount: v.optional(v.number()),
  })
    .index("by_owner", ["ownerId"])
    .index("by_tokenHash", ["tokenHash"])
    .index("by_refreshHash", ["refreshHash"])
    .index("by_codeHash", ["codeHash"])
    .index("by_integrationId", ["integrationId"]),
  webhookDeliveries: defineTable({
    ownerId: v.string(),
    installationId: v.string(),
    integrationId: v.string(),
    event: v.string(),
    payload: v.string(),
    status: v.union(v.literal("pending"), v.literal("delivered"), v.literal("failed")),
    attempts: v.number(),
    nextAt: v.number(),
    lastError: nullableString,
    createdAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_status", ["status"])
    .index("by_integrationId", ["integrationId"]),
  // Review requests and suggested edits (lib/domain/ops/approvals.ts). Decisions are append-only.
  approvals: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    kind: v.union(v.literal("review"), v.literal("suggestion")),
    requestedBy: v.string(),
    requestedByName: nullableString,
    reviewers: v.array(v.string()),
    message: v.string(),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("changes_requested"), v.literal("cancelled")),
    decisions: v.array(v.object({ by: v.string(), byName: nullableString, decision: v.union(v.literal("approved"), v.literal("changes_requested"), v.literal("cancelled")), note: v.string(), at: v.number() })),
    proposal: nullableString,
    baseRevision: nullableNumber,
    createdAt: v.number(),
    updatedAt: v.number(),
    steps: v.optional(v.array(v.object({ name: v.string(), reviewers: v.array(v.string()), role: v.optional(v.union(v.string(), v.null())), mode: v.union(v.literal("all"), v.literal("any")) }))),
    step: v.optional(v.number()),
    stepStartedAt: v.optional(v.number()),
    dueAt: v.optional(v.union(v.number(), v.null())),
    escalateTo: v.optional(v.array(v.string())),
    remindedAt: v.optional(v.union(v.number(), v.null())),
    escalatedAt: v.optional(v.union(v.number(), v.null())),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"]),
  // The inbox (lib/domain/notifications.ts). ownerId is the recipient account.
  notifications: defineTable({
    ownerId: v.string(),
    kind: v.string(),
    scope: nullableString,
    pageId: nullableString,
    actorId: nullableString,
    actorName: nullableString,
    title: v.string(),
    body: nullableString,
    key: nullableString,
    readAt: nullableNumber,
    at: v.number(),
    href: v.optional(nullableString),
  }).index("by_owner", ["ownerId"]),
  // Private pages inside an organization (lib/domain/orgPageAccess.ts).
  orgPageAccess: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    memberIds: v.array(v.string()),
    teamIds: v.array(v.string()),
    othersLevel: v.optional(v.union(v.literal("none"), v.literal("view"), v.literal("comment"))),
    listed: v.optional(v.boolean()),
    createdBy: v.string(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"]),
  orgEvents: defineTable({
    ownerId: v.string(),
    actorId: v.string(),
    actorName: nullableString,
    action: v.string(),
    targetId: nullableString,
    detail: nullableString,
    at: v.number(),
  }).index("by_owner", ["ownerId"]),
  pages: defineTable({
    ownerId: v.string(),
    kind: v.union(v.literal("page"), v.literal("database")),
    parentId: nullableString,
    databaseId: nullableString,
    title: v.string(),
    icon: nullableString,
    cover: nullableString,
    coverPosition: v.optional(v.number()),
    rank: v.string(),
    favoriteRank: nullableString,
    archivedAt: nullableNumber,
    archivedRootId: nullableString,
    lastOpenedAt: nullableNumber,
    fullWidth: v.boolean(),
    smallText: v.boolean(),
    locked: v.boolean(),
    isTemplate: v.boolean(),
    teamspace: v.optional(v.boolean()),
    customerPrivate: v.optional(v.boolean()),
    form: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
    properties: v.optional(v.any()),
    views: v.optional(v.any()),
    values: v.optional(v.any()),
    createdBy: v.optional(nullableString),
    updatedBy: v.optional(nullableString),
    automations: v.optional(v.any()),
    verification: v.optional(v.any()),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_parentId", ["ownerId", "parentId"])
    .index("by_owner_databaseId", ["ownerId", "databaseId"]),
  // Native forms (lib/domain/forms.ts): definition, immutable published versions, authoritative responses.
  forms: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    description: v.string(),
    questions: v.any(),
    settings: v.any(),
    status: v.union(v.literal("draft"), v.literal("published"), v.literal("closed")),
    revision: v.number(),
    publishedVersionId: nullableString,
    version: v.number(),
    publicToken: nullableString,
    databaseId: nullableString,
    quizColumns: v.optional(v.any()),
    noticeState: v.optional(v.union(v.literal("pending"), v.null())),
    projectionRank: v.optional(nullableString),
    overflowColumn: v.optional(nullableString),
    slug: v.optional(nullableString),
    linkKey: v.optional(nullableString),
    noticesSent: v.optional(v.any()),
    responseCount: v.number(),
    publishedAt: nullableNumber,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"])
    .index("by_publicToken", ["publicToken"])
    .index("by_linkKey", ["linkKey"])
    .index("by_noticeState", ["noticeState"]),
  formVersions: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    version: v.number(),
    title: v.string(),
    description: v.string(),
    questions: v.any(),
    settings: v.any(),
    createdAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"]),
  formResponses: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    versionId: v.string(),
    version: v.number(),
    answers: v.any(),
    other: v.any(),
    path: v.array(v.string()),
    respondentId: nullableString,
    respondentName: nullableString,
    respondentKey: nullableString,
    submissionKey: v.string(),
    startedAt: nullableNumber,
    submittedAt: v.number(),
    durationMs: nullableNumber,
    recordId: nullableString,
    projectionError: nullableString,
    score: v.optional(v.any()),
    manualGrades: v.optional(v.any()),
    gradeHistory: v.optional(v.any()),
    releasedAt: v.optional(nullableNumber),
    resultKey: v.optional(nullableString),
    attemptId: v.optional(nullableString),
    assigned: v.optional(v.union(v.array(v.string()), v.null())),
    files: v.optional(v.any()),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"])
    .index("by_owner_submissionKey", ["ownerId", "submissionKey"])
    .index("by_owner_respondentKey", ["ownerId", "respondentKey"])
    .index("by_owner_resultKey", ["ownerId", "resultKey"]),
  formAttempts: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    versionId: v.string(),
    version: v.number(),
    participantId: v.string(),
    participantName: v.string(),
    participantEmail: nullableString,
    participantKey: v.string(),
    status: v.union(v.literal("active"), v.literal("submitted"), v.literal("expired"), v.literal("terminated")),
    startedAt: v.number(),
    deadline: nullableNumber,
    extendedMs: v.number(),
    seed: v.string(),
    assigned: v.array(v.string()),
    answers: v.any(),
    other: v.any(),
    revision: v.number(),
    savedAt: nullableNumber,
    events: v.any(),
    log: v.any(),
    finishedAt: nullableNumber,
    autoSubmitted: v.boolean(),
    responseId: nullableString,
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"])
    .index("by_owner_participantKey", ["ownerId", "participantKey"])
    .index("by_status", ["status"]),
  formUploads: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    questionId: v.string(),
    holder: v.string(),
    respondentId: nullableString,
    status: v.union(v.literal("pending"), v.literal("uploaded"), v.literal("attached")),
    storageId: nullableString,
    name: v.string(),
    type: v.string(),
    size: v.number(),
    responseId: nullableString,
    createdAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"])
    .index("by_owner_holder", ["ownerId", "holder"])
    .index("by_storageId", ["storageId"])
    .index("by_status", ["status"]),
  formRate: defineTable({ ownerId: v.string(), pageId: v.string(), minute: v.number(), count: v.number() })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"]),
  documents: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    content: v.string(),
    text: v.string(),
    revision: v.number(),
    schemaVersion: v.number(),
    wordCount: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"])
    .searchIndex("search_text", { searchField: "text", filterFields: ["ownerId"] }),
  pageReferences: defineTable({
    ownerId: v.string(),
    sourcePageId: v.string(),
    targetPageId: v.string(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_sourcePageId", ["ownerId", "sourcePageId"])
    .index("by_owner_targetPageId", ["ownerId", "targetPageId"]),
  pageViews: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    viewerId: v.string(),
    viewerName: nullableString,
    viewerImage: nullableString,
    day: v.string(),
    count: v.number(),
    lastViewedAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"]),
  settings: defineTable(v.any()).index("by_owner", ["ownerId"]).index("by_invitedBy", ["invitedBy"]),
  assetUploads: defineTable({
    token: v.string(),
    ownerId: v.string(),
    accountId: v.string(),
    expiresAt: v.number(),
    storageId: v.optional(v.string()),
    size: v.optional(v.number()),
    type: v.optional(v.string()),
  }).index("by_owner", ["ownerId"]).index("by_token", ["token"]).index("by_storageId", ["storageId"]),
  assets: defineTable({
    ownerId: v.string(),
    pageId: nullableString,
    storageId: v.string(),
    name: v.string(),
    type: v.string(),
    size: v.number(),
    alt: v.string(),
    createdAt: v.number(),
    borrowed: v.optional(v.boolean()),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"])
    .index("by_storageId", ["storageId"]),
  tokens: defineTable({
    ownerId: v.string(),
    name: v.string(),
    hash: v.string(),
    prefix: v.string(),
    createdAt: v.number(),
    lastUsedAt: nullableNumber,
    revokedAt: nullableNumber,
  })
    .index("by_owner", ["ownerId"])
    .index("by_hash", ["hash"]),
  comments: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    blockId: v.union(v.string(), v.null()),
    body: v.string(),
    resolvedAt: v.union(v.number(), v.null()),
    createdAt: v.number(),
    updatedAt: v.number(),
    source: v.string(),
    authorId: v.optional(v.union(v.string(), v.null())),
    authorName: v.optional(v.union(v.string(), v.null())),
    authorImage: v.optional(v.union(v.string(), v.null())),
    parentId: v.optional(v.union(v.string(), v.null())),
    reactions: v.optional(v.any()),
    mentions: v.optional(v.array(v.string())),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"]),
  shares: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    granteeId: v.string(),
    email: v.union(v.string(), v.null()),
    name: v.union(v.string(), v.null()),
    image: v.union(v.string(), v.null()),
    level: v.union(v.literal("view"), v.literal("comment"), v.literal("edit"), v.literal("full_access")),
    invitedBy: v.string(),
    createdAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"])
    .index("by_granteeId", ["granteeId"])
    .index("by_pageId", ["pageId"]),
  pageInvitations: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    granteeId: v.string(),
    email: v.union(v.string(), v.null()),
    name: v.union(v.string(), v.null()),
    image: v.union(v.string(), v.null()),
    level: v.union(v.literal("view"), v.literal("comment"), v.literal("edit"), v.literal("full_access")),
    invitedBy: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"])
    .index("by_granteeId", ["granteeId"])
    .index("by_pageId", ["pageId"]),
  shareLinks: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    token: v.string(),
    level: v.union(v.literal("view"), v.literal("comment"), v.literal("edit")),
    public: v.optional(v.boolean()),
    expiresAt: v.optional(nullableNumber),
    createdAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"])
    .index("by_token", ["token"])
    .index("by_pageId", ["pageId"]),
  reports: defineTable({
    ownerId: v.string(),
    reporterId: v.union(v.string(), v.null()),
    reporterName: v.union(v.string(), v.null()),
    reporterEmail: v.union(v.string(), v.null()),
    kind: v.union(v.literal("bug"), v.literal("content"), v.literal("other")),
    message: v.string(),
    url: v.union(v.string(), v.null()),
    pageId: v.union(v.string(), v.null()),
    siteSlug: v.union(v.string(), v.null()),
    status: v.union(v.literal("open"), v.literal("resolved")),
    createdAt: v.number(),
    resolvedAt: v.union(v.number(), v.null()),
  }).index("by_owner", ["ownerId"]),
  platformNotices: defineTable({
    ownerId: v.string(),
    kind: v.union(v.literal("whats_new"), v.literal("update"), v.literal("popup"), v.literal("maintenance")),
    title: v.string(),
    body: v.string(),
    ctaLabel: nullableString,
    ctaUrl: nullableString,
    audience: v.union(v.literal("all"), v.literal("org_only"), v.literal("personal_only")),
    showAsPopup: v.boolean(),
    active: v.boolean(),
    createdBy: v.string(),
    createdByName: nullableString,
    createdAt: v.number(),
    expiresAt: nullableNumber,
  }).index("by_owner", ["ownerId"]),
  usernames: defineTable({
    ownerId: v.string(),
    username: v.string(),
    createdAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_username", ["username"]),
  moderation: defineTable({
    ownerId: v.string(),
    status: v.union(v.literal("suspended"), v.literal("banned")),
    reason: v.string(),
    by: v.string(),
    updatedAt: v.number(),
  }).index("by_owner", ["ownerId"]),
  sites: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    slug: v.string(),
    name: v.string(),
    icon: v.union(v.string(), v.null()),
    description: v.string(),
    search: v.boolean(),
    root: v.optional(v.boolean()),
    indexable: v.optional(v.boolean()),
    personal: v.optional(v.object({
      homeId: v.string(),
      rootIds: v.array(v.string()),
      excludedIds: v.array(v.string()),
    })),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"])
    .index("by_slug", ["slug"])
    .index("by_pageId", ["pageId"]),
  presence: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    accountId: v.string(),
    name: v.string(),
    image: v.union(v.string(), v.null()),
    at: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"])
    .index("by_pageId", ["pageId"]),
  collabRooms: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    epoch: v.number(),
    seededRevision: v.union(v.number(), v.null()),
    seeding: v.union(v.string(), v.null()),
    seedingAt: v.number(),
    nextSeq: v.number(),
    createdAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"])
    .index("by_pageId", ["pageId"]),
  collabUpdates: defineTable({
    ownerId: v.string(),
    roomId: v.string(),
    pageId: v.string(),
    epoch: v.number(),
    seq: v.number(),
    data: v.string(),
    at: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_roomId", ["roomId", "seq"]),
  collabAwareness: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    roomId: v.string(),
    clientId: v.string(),
    accountId: v.string(),
    data: v.string(),
    at: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"])
    .index("by_pageId", ["pageId"]),
  versions: defineTable({
    ownerId: v.string(),
    pageId: v.string(),
    revision: v.number(),
    title: v.string(),
    content: v.string(),
    wordCount: v.number(),
    at: v.number(),
    source: v.string(),
    reason: v.string(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_pageId", ["ownerId", "pageId"]),
  idempotency: defineTable({ ownerId: v.string(), key: v.string(), op: v.string(), result: v.string(), at: v.number() })
    .index("by_owner", ["ownerId"])
    .index("by_owner_key", ["ownerId", "key"]),
  audit: defineTable({
    ownerId: v.string(),
    op: v.string(),
    source: v.string(),
    targetId: nullableString,
    ok: v.boolean(),
    code: nullableString,
    at: v.number(),
  }).index("by_owner", ["ownerId"]),
  mcpSkills: defineTable({
    ownerId: v.string(),
    slug: v.string(),
    title: v.string(),
    summary: v.string(),
    scope: v.union(v.literal("organization"), v.literal("teamspace"), v.literal("personal")),
    scopeId: nullableString,
    version: v.number(),
    body: v.string(),
    checksum: v.string(),
    status: v.union(v.literal("active"), v.literal("archived")),
    publishedBy: nullableString,
    publishedByName: nullableString,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_slug", ["ownerId", "slug"]),
  mcpTasks: defineTable({
    ownerId: v.string(),
    workspaceId: nullableString,
    actorId: v.string(),
    op: v.string(),
    status: v.union(v.literal("queued"), v.literal("running"), v.literal("waiting"), v.literal("succeeded"), v.literal("failed"), v.literal("canceled")),
    progress: v.number(),
    progressMessage: nullableString,
    checkpoint: nullableString,
    idempotencyKey: nullableString,
    inputJson: v.string(),
    resultJson: nullableString,
    errorJson: nullableString,
    attempts: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_status", ["ownerId", "status"])
    .index("by_owner_idempotencyKey", ["ownerId", "idempotencyKey"]),
  mcpConfirmations: defineTable({
    ownerId: v.string(),
    actorId: v.string(),
    op: v.string(),
    targetId: nullableString,
    revision: nullableNumber,
    tokenHash: v.string(),
    summary: v.string(),
    reversible: v.boolean(),
    consumedAt: nullableNumber,
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_tokenHash", ["ownerId", "tokenHash"]),
});
