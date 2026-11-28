import type { ProfileCard } from "./profileCard";

/** Shared domain types. Every row is owned by exactly one account (`ownerId`). */

export type PageKind = "page" | "database";

export type PropertyType =
  | "title"
  | "text"
  | "number"
  | "select"
  | "multi_select"
  | "status"
  | "checkbox"
  | "date"
  | "url"
  | "email"
  | "relation"
  | "person"
  | "phone"
  /** Files & media: references ("a:<asset id>" for uploads into the cell, "f:<upload id>" for form uploads), never URLs. */
  | "files"
  | "formula"
  | "rollup"
  | "created_time"
  | "updated_time";

export type OptionColor =
  | "gray"
  | "brown"
  | "orange"
  | "yellow"
  | "green"
  | "blue"
  | "purple"
  | "pink"
  | "red";

export interface SelectOption {
  id: string;
  name: string;
  color: OptionColor;
}

export interface PropertyDef {
  id: string;
  name: string;
  type: PropertyType;
  options?: SelectOption[];
  /** For relation properties: the target database page id. */
  relationDatabaseId?: string;
  numberFormat?: "number" | "percent" | "currency";
  /** Formula properties: expression such as `prop("Price") * prop("Qty")`. */
  formula?: string;
  /** Rollup properties: which relation to follow, which target property, and how to aggregate. */
  rollup?: { relationPropertyId: string; targetPropertyId: string; fn: RollupFn };
}

/**
 * A database automation (lib/domain/ops/recordHooks.ts): deterministic, runs in the same
 * transaction as the change that triggers it, never triggers other rules.
 */
export interface AutomationBranch {
  name?: string;
  conditions: AutomationCondition[];
  conditionMode?: "all" | "any";
  actions: AutomationAction[];
}

export interface AutomationRule {
  id: string;
  name: string;
  enabled: boolean;
  trigger:
    | { type: "created" }
    | { type: "changed"; propertyId: string; to?: string | boolean | null }
    | { type: "button"; label: string }
    | { type: "schedule"; every: "day" | "week" | "month"; title: string; /** week: 0 (Sun)–6; month: 1–31, or -1 for the last day */ day?: number | null; /** 0–23, in `tz` */ hour?: number | null; tz?: string | null }
    | { type: "external_event"; provider: string; event: "created" | "updated" | "deleted"; syncId?: string | null };
  /** Only when the row matches these (all, or any with conditionMode "any"); otherwise `branches` or `elseActions`. */
  conditions?: AutomationCondition[];
  conditionMode?: "all" | "any";
  actions: AutomationAction[];
  /** Additional conditional branches ("else if"), evaluated in order before `elseActions`. */
  branches?: AutomationBranch[];
  elseActions?: AutomationAction[];
  runs?: number;
  lastRunAt?: number | null;
  lastError?: string | null;
  /** The last runs: which row, which branch. */
  history?: { at: number; recordId: string; title: string; branch: string }[];
}

export interface AutomationCondition {
  propertyId: string;
  operator: "is" | "is_not" | "is_empty" | "is_not_empty" | "contains" | "before_today" | "after_today";
  value?: string | number | boolean | null;
}
export type AutomationAction =
  | { type: "set"; propertyId: string; value: unknown }
  | { type: "set_now"; propertyId: string }
  | { type: "assign_actor"; propertyId: string }
  | { type: "notify"; to: "assignees" | "creator" | string[]; message: string }
  /** Posts a line to a Slack or Teams connection (lib/domain/connections). */
  | { type: "post"; connectionId: string; message: string }
  /** Calls a connected external service (e.g. create GitHub issue, add Google Calendar event, mark Plain thread done). */
  | { type: "provider_action"; connectionId: string; action: "github_create_issue" | "calendar_create_event" | "plain_mark_done"; config?: Record<string, string>; titleTemplate?: string; extra?: Record<string, string> };

export type RollupFn = "count" | "count_values" | "sum" | "average" | "min" | "max" | "percent_checked" | "show_original";

export type FilterOperator =
  | "contains"
  | "not_contains"
  | "equals"
  | "not_equals"
  | "is_empty"
  | "is_not_empty"
  | "gt"
  | "lt"
  | "is_checked"
  | "is_not_checked"
  | "before"
  | "after";

export interface ViewFilter {
  id: string;
  propertyId: string;
  operator: FilterOperator;
  value?: string | number | boolean | null;
}

export interface ViewSort {
  propertyId: string;
  direction: "asc" | "desc";
}

export type CalculationFn =
  | "count_all"
  | "count_values"
  | "count_empty"
  | "count_unique"
  | "percent_empty"
  | "percent_not_empty"
  | "sum"
  | "average"
  | "median"
  | "min"
  | "max"
  | "range"
  | "earliest"
  | "latest"
  | "checked"
  | "unchecked"
  | "percent_checked";

export type ViewType = "table" | "board" | "list" | "gallery" | "calendar" | "timeline" | "workload";

export interface DatabaseView {
  id: string;
  name: string;
  type: ViewType;
  /** Calendar and timeline views: the date property that places rows on days (timeline: the start). */
  datePropertyId?: string | null;
  /** Timeline views: where each bar ends (a second date property); bars are one day without it. */
  endPropertyId?: string | null;
  /** Workload views: whose work (a Person property). */
  personPropertyId?: string | null;
  /** Footer calculations per property (table views), e.g. { views: "sum" }. */
  calculations?: Record<string, CalculationFn>;
  /** How rows open from this view, like Notion: side peek, center peek, or full page. */
  openPagesIn?: "side" | "center" | "full";
  /** Gallery views: show the page cover/first image. */
  cardPreview?: "cover" | "none";
  filters: ViewFilter[];
  sorts: ViewSort[];
  hiddenPropertyIds: string[];
  propertyOrder: string[];
  columnWidths: Record<string, number>;
  groupByPropertyId?: string | null;
}

export type PropertyValue = string | number | boolean | string[] | null;

export interface PageRow {
  _id: string;
  /** Who created it and who last changed it (set where an acting person is known). */
  createdBy?: string | null;
  updatedBy?: string | null;
  /** Databases only: their automations. */
  automations?: AutomationRule[];
  /** Wiki verification: who vouches for this page and until when, plus optional document owner & reviewer roles. */
  verification?: {
    by: string;
    byName: string | null;
    at: number;
    until: number;
    ownerId?: string | null;
    ownerName?: string | null;
    reviewerId?: string | null;
    reviewerName?: string | null;
  } | null;
  ownerId: string;
  kind: PageKind;
  parentId: string | null;
  /** Set when this page is a record inside a personal database. */
  databaseId: string | null;
  title: string;
  icon: string | null;
  cover: string | null;
  /** Vertical cover crop, 0–100. Older pages default to the center. */
  coverPosition?: number;
  rank: string;
  favoriteRank: string | null;
  archivedAt: number | null;
  /** The page the user actually moved to trash (subtree members point at it). */
  archivedRootId: string | null;
  lastOpenedAt: number | null;
  fullWidth: boolean;
  smallText: boolean;
  locked: boolean;
  /** Templates never appear in the tree, search or database rows; they're copied into new pages. */
  isTemplate: boolean;
  /** A teamspace: a top-level page shared with a group, listed under Teamspaces for everyone in it. */
  teamspace?: boolean;
  /** System-managed customer operations page; never publicly shareable. */
  customerPrivate?: boolean;
  /** A native form (lib/domain/forms.ts): the page opens the form builder; its definition is in `forms`. */
  form?: boolean;
  createdAt: number;
  updatedAt: number;
  /** Database pages only. */
  properties?: PropertyDef[];
  views?: DatabaseView[];
  /** Database record pages only: values keyed by property id. */
  values?: Record<string, PropertyValue>;
}

export interface DocumentRow {
  _id: string;
  ownerId: string;
  pageId: string;
  /** Canonical BlockNote JSON, serialized. */
  content: string;
  /** Plain text extract used for search and word counts. */
  text: string;
  revision: number;
  schemaVersion: number;
  wordCount: number;
  updatedAt: number;
}

export interface SettingsRow {
  /** First creation of this Max workspace, independent of card edits. */
  joinedAt?: number;
  _id: string;
  ownerId: string;
  theme: "system" | "light" | "dark";
  font: "default" | "serif" | "mono";
  defaultFullWidth: boolean;
  density: "comfortable" | "compact";
  textDirection: "auto" | "ltr" | "rtl";
  spellcheck: boolean;
  showRecents: boolean;
  reduceMotion: "system" | "on";
  sidebarWidth: number;
  sidebarSections: SidebarSectionId[];
  collapsedSections: SidebarSectionId[];
  /** Sections turned off in Settings → Sidebar. */
  hiddenSections?: SidebarSectionId[];
  expandedPageIds: string[];
  lastPageId: string | null;
  displayName: string | null;
  profileCard?: ProfileCard | null;
  profileCardOnboarded?: boolean;
  /** First-run answers (lib/domain/ops/onboarding.ts): what Max is for, who for, and their work. */
  onboarding?: { startedAt: number; completedAt?: number | null; skipped?: boolean; uses?: string[]; audience?: "personal" | "team" | "school" | null; role?: string | null; teamSize?: string | null } | null;
  /** Platform announcement / What's New notice IDs this account has dismissed. */
  dismissedNoticeIds?: string[];
  /** The account that invited this one (through a card's invite link), if any. */
  invitedBy?: string | null;
  /** The sign-in email, recorded at setup so admins can recognise accounts. */
  email?: string | null;
  /** This person's handwritten note for the people they invite. */
  inviteNote?: string | null;
  /** The color of buttons, links and highlights. */
  accent?: "blue" | "purple" | "pink" | "red" | "orange" | "green" | "teal" | "graphite";
  /** The tint of the sidebar and backdrop: your card's colors, or a card palette of your choice. */
  spaceColor?: string;
  /** A custom space theme from the Space editor: 1–3 colors, grain and tint strength (0–100). */
  space?: { colors: string[]; grain: number; intensity: number } | null;
  dateFormat?: "medium" | "us" | "eu" | "iso";
  timeFormat?: "12h" | "24h";
  weekStart?: "monday" | "sunday";
  /** Pages on a floating rounded card, or edge to edge. */
  frame?: "floating" | "full";
  /** Little sounds, like the crumple when something goes to the trash. On unless turned off. */
  sounds?: boolean;
  /** The main workspace's name and icon (extra workspaces keep theirs in `workspaces`). */
  workspaceName?: string | null;
  workspaceIcon?: string | null;
  /** Extra personal workspaces, each a private namespace of its own (see lib/domain/workspaces.ts). */
  workspaces?: import("./workspaces").WorkspaceEntry[];
  /** Inbox kinds turned off (false); everything else is on. */
  notificationPrefs?: Partial<Record<NotificationKind, boolean>>;
  /** Email for notifications (lib/domain/email.ts): off per kind. */
  emailPrefs?: Partial<Record<NotificationKind, boolean>>;
  /** Pages whose notifications this person has muted (comments, mentions, changes on them). */
  mutedPages?: string[];
  /** Quiet hours (local time): emails wait, and non-urgent popups don't interrupt. */
  quietHours?: { from: number; to: number; tz: string } | null;
  /** Emails come once a day (at 08:00 local) as one digest instead of one by one. */
  emailDigest?: boolean;
  /** The language this person reads Max in ("en" or "ar"), for language-targeted announcements. */
  locale?: "en" | "ar" | null;
  /** This person's own sidebar and space settings inside each organization they belong to. */
  orgPrefs?: Record<string, Partial<SettingsRow>>;
  /** Saved My Work dashboard layout per person (section order, hidden sections, column count). */
  dashboardLayout?: { sections: string[]; hidden: string[]; columns?: 1 | 2 } | null;
  /** Default destination when inserting a template ("ask" opens the destination picker). */
  templateDestination?: "ask" | "subpage" | "sibling" | "top_level";
  /** Whether your page visits appear in per-page Analytics view history. Defaults to true. */
  showViewHistory?: boolean;
  onboarded: boolean;
  updatedAt: number;
}

export type SidebarSectionId = "favorites" | "recents" | "teamspaces" | "shared" | "pages" | "databases";

export interface AssetUploadRow {
  _id: string;
  ownerId: string;
  accountId: string;
  token: string;
  expiresAt: number;
  storageId?: string;
  size?: number;
  type?: string;
}

export interface AssetRow {
  _id: string;
  ownerId: string;
  pageId: string | null;
  storageId: string;
  name: string;
  type: string;
  size: number;
  alt: string;
  createdAt: number;
  /** A copy of someone else's file record (from duplicating a shared page): deleting it never deletes the file. */
  borrowed?: boolean;
}

export interface TokenRow {
  _id: string;
  ownerId: string;
  name: string;
  hash: string;
  prefix: string;
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}

export interface AuditRow {
  _id: string;
  ownerId: string;
  op: string;
  source: Source;
  targetId: string | null;
  ok: boolean;
  code: string | null;
  at: number;
}

export type Source = "ui" | "mcp" | "app";

/** A personal note on a page or on one of its blocks (Max has no collaborators: comments are for you). */
export interface CommentRow {
  _id: string;
  ownerId: string;
  pageId: string;
  /** Null for a comment on the whole page. */
  blockId: string | null;
  body: string;
  resolvedAt: number | null;
  createdAt: number;
  updatedAt: number;
  source: Source;
  /** Who wrote it, when someone the page is shared with comments. Absent means the page owner. */
  authorId?: string | null;
  authorName?: string | null;
  authorImage?: string | null;
  /** A reply: the comment it answers (threads are one level deep, like Notion's). */
  parentId?: string | null;
  /** Emoji reactions: emoji → the accounts who reacted. */
  reactions?: Record<string, string[]>;
  /** People @mentioned in the comment (they're notified). */
  mentions?: string[];
}

/** A saved earlier state of a page's content (page history). */
export interface VersionRow {
  _id: string;
  ownerId: string;
  pageId: string;
  /** The document revision this snapshot captured. */
  revision: number;
  title: string;
  content: string;
  wordCount: number;
  /** When this state was current (its last edit). */
  at: number;
  source: Source;
  reason: "edit" | "assistant" | "before-restore" | "manual";
}

/** Remembers the result of a write sent with an idempotency key, so a retry doesn't apply it twice. */
export interface IdempotencyRow {
  _id: string;
  ownerId: string;
  key: string;
  op: string;
  result: string;
  at: number;
}

/** What someone can do on a shared page (and its sub-pages), lowest to highest. */
export type ShareLevel = "view" | "comment" | "edit" | "full_access";

/** A page shared with one person. Applies to the page and everything inside it, like Notion. */
export interface ShareRow {
  _id: string;
  ownerId: string;
  pageId: string;
  granteeId: string;
  email: string | null;
  name: string | null;
  image: string | null;
  level: ShareLevel;
  invitedBy: string;
  createdAt: number;
}

export interface PageInvitationRow extends ShareRow { expiresAt: number; }

/** "Anyone with the link": signed-in people holding the token get `level`. */
export interface ShareLinkRow {
  _id: string;
  ownerId: string;
  pageId: string;
  token: string;
  level: Exclude<ShareLevel, "full_access">;
  /** Published to the web: anyone with the link can view, no Max account needed. */
  public?: boolean;
  /** The link stops working at this time (null: never). */
  expiresAt?: number | null;
  createdAt: number;
}

/** Who has a page open right now (heartbeat, expires after ~45 s). */
/** A problem someone reported: a bug, or abusive content on a published page or site. */
export interface ReportRow {
  _id: string;
  /** Reports aren't owned by a workspace; this is always "reports" (the admin's inbox). */
  ownerId: string;
  reporterId: string | null;
  reporterName: string | null;
  reporterEmail: string | null;
  kind: "bug" | "content" | "other";
  message: string;
  url: string | null;
  pageId: string | null;
  siteSlug: string | null;
  status: "open" | "resolved";
  createdAt: number;
  resolvedAt: number | null;
}

/** An admin's decision about an account: suspended (read-only) or banned (no access). */
/** A person's username: max.chaos.fail/<username> is their invite link. One per account, unique. */
export interface UsernameRow {
  _id: string;
  ownerId: string;
  username: string;
  createdAt: number;
}

export interface ModerationRow {
  _id: string;
  ownerId: string;
  status: "suspended" | "banned";
  reason: string;
  by: string;
  updatedAt: number;
}

/** A page (and everything inside it) published as a website, at /site/<slug> or <slug>.<domain>. */
export interface SiteRow {
  _id: string;
  ownerId: string;
  pageId: string;
  slug: string;
  name: string;
  icon: string | null;
  description: string;
  search: boolean;
  createdAt: number;
  updatedAt: number;
  /** Published at the top level (max.chaos.fail/<slug>): Max's platform admins only. */
  root?: boolean;
  /** Allow search engines to index this site and include it in the sitemap (default true). */
  indexable?: boolean;
  /** Explicit entry points and removed branches of the account's personal site. */
  personal?: { homeId: string; rootIds: string[]; excludedIds: string[] };
}

export interface PresenceRow {
  _id: string;
  ownerId: string;
  pageId: string;
  accountId: string;
  name: string;
  image: string | null;
  at: number;
}

/** A live co-editing session for one page: an append-only stream of Yjs updates. */
export interface CollabRoomRow {
  _id: string;
  ownerId: string;
  pageId: string;
  /** Bumped when the room is reset (the page was changed outside the room); clients reload. */
  epoch: number;
  /** The document revision the room was seeded from, or last saved to. Null: needs seeding. */
  seededRevision: number | null;
  /** The client currently seeding the room from the saved document, and when it claimed it. */
  seeding: string | null;
  seedingAt: number;
  nextSeq: number;
  createdAt: number;
}

export interface CollabUpdateRow {
  _id: string;
  ownerId: string;
  roomId: string;
  pageId: string;
  epoch: number;
  seq: number;
  /** A Yjs update (or a merged snapshot), base64. */
  data: string;
  at: number;
}

/** Cursors and selections (Yjs awareness) of one editor tab. */
export interface CollabAwarenessRow {
  _id: string;
  ownerId: string;
  pageId: string;
  roomId: string;
  clientId: string;
  accountId: string;
  data: string;
  at: number;
}

/* ── Organizations (lib/domain/organizations.ts) ─────────────────────────────
 * Every org row is owned by the organization's namespace (`org_<id>`), so the same
 * ownership-scoped reads that keep personal data apart keep organizations apart. */
export type OrgRole = "owner" | "admin" | "member" | "guest";

export interface OrgPolicies {
  /** Members (not only admins) may invite people to join as members. */
  membersCanInvite: boolean;
  /** Pages may be shared with people outside the organization (they join as page guests). */
  allowGuests: boolean;
  /** Pages may be published to the web with a public link. */
  allowPublicLinks: boolean;
  /** Pages may be published as websites (admins only). */
  allowSites: boolean;
  /** Trashed pages are deleted for good after this many days (null: kept until someone deletes them). */
  trashRetentionDays?: number | null;
  /** Page history older than this many days is removed, keeping each page's latest version (null: kept). */
  versionRetentionDays?: number | null;
  /** People with a verified email at this domain may join as members without an invitation. */
  autoJoinDomain?: string | null;
  /** Enterprise SSO configuration (linked with Clerk enterprise connections). */
  sso?: {
    enabled: boolean;
    provider: "saml" | "oidc" | "google_workspace" | "entra" | "okta" | null;
    domain: string | null;
    enforced: boolean;
    clerkOrgId?: string | null;
  } | null;
  /** Require multi-factor sign-in (MFA) for organization owners and admins. */
  requireAdminMfa?: boolean;
}

export interface OrgRow {
  _id: string;
  /** The organization's namespace, `org_<id>`: the ownerId of all its content. */
  ownerId: string;
  name: string;
  slug: string;
  icon: string | null;
  description: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  policies: OrgPolicies;
  /** Platform-set operational limits (null: Max's defaults). */
  maxMembers: number | null;
  maxStorageBytes?: number | null;
  maxPages?: number | null;
  /** Department name → home page id. */
  departmentHomes?: Record<string, string>;
  /** Custom roles: a name and the extra things members with it may do (lib/domain/orgAdmin.ts). */
  roles?: OrgCustomRole[];
  /** Access reviews: how often admins confirm who can see what, and the last one. */
  reviewEveryDays?: number | null;
  lastReviewAt?: number | null;
  lastReviewBy?: string | null;
  /**
   * The owner's security phrase (PBKDF2 hash and salt), asked before ownership transfer and
   * deletion. Works with any sign-in method, Google included: no password or email needed.
   */
  /** The auto-join domain, mirrored from policies for an indexed lookup. */
  joinDomain?: string | null;
  phraseHash?: string | null;
  phraseSalt?: string | null;
  phraseFailures?: number;
  phraseLockedUntil?: number | null;
}

export interface OrgMemberRow {
  _id: string;
  ownerId: string;
  accountId: string;
  role: OrgRole;
  status: "active" | "suspended";
  name: string | null;
  email: string | null;
  image: string | null;
  invitedBy: string | null;
  joinedAt: number;
  updatedAt: number;
  /** A custom role on top of "member" (OrgRow.roles). */
  customRoleId?: string | null;
  /** The company directory: job title, department and who they report to. */
  title?: string | null;
  department?: string | null;
  managerId?: string | null;
}

export type OrgCapability = "invite" | "manage_teams" | "publish" | "export" | "view_insights" | "view_audit" | "announce" | "manage_apps" | "approve";
export interface OrgCustomRole {
  id: string;
  name: string;
  description: string;
  caps: OrgCapability[];
}

export interface OrgInviteRow {
  _id: string;
  ownerId: string;
  /** Normalized (lower-case) email. Accepting requires this verified email on the sign-in. */
  email: string;
  role: Exclude<OrgRole, "owner">;
  status: "pending" | "accepted" | "declined" | "revoked";
  invitedBy: string;
  invitedByName: string | null;
  createdAt: number;
  expiresAt: number;
  resolvedAt: number | null;
  resolvedBy: string | null;
}

export interface OrgTeamRow {
  _id: string;
  ownerId: string;
  name: string;
  description: string;
  memberIds: string[];
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

/** Append-only audit trail. ownerId is the organization's namespace, or "platform" for Max's admins. */
export interface OrgEventRow {
  _id: string;
  ownerId: string;
  actorId: string;
  actorName: string | null;
  action: string;
  targetId: string | null;
  detail: string | null;
  at: number;
}

/** A page (and everything inside it) limited to chosen members and teams of its organization. */
export interface OrgPageAccessRow {
  _id: string;
  ownerId: string;
  pageId: string;
  memberIds: string[];
  teamIds: string[];
  /** What everyone else in the organization gets: nothing (hidden), view or comment. */
  othersLevel?: "none" | "view" | "comment";
  /** Closed: hidden, but listed by name so people can ask to join. */
  listed?: boolean;
  createdBy: string;
  updatedAt: number;
}

export type NotificationKind = "mention" | "comment" | "assigned" | "approval" | "access" | "membership" | "automation" | "reminder" | "announcement" | "apps" | "product" | "assessments";

/** One inbox item (lib/domain/notifications.ts). ownerId is the RECIPIENT account. */
export interface NotificationRow {
  _id: string;
  ownerId: string;
  kind: NotificationKind;
  /** The namespace it's about: an organization or a personal workspace. */
  scope: string | null;
  pageId: string | null;
  actorId: string | null;
  actorName: string | null;
  title: string;
  body: string | null;
  key: string | null;
  readAt: number | null;
  at: number;
  /** Where opening it goes when it isn't a page in your workspace (a form's result link, "/f/…"). */
  href?: string | null;
}

/**
 * A review request on a page, or a suggested edit awaiting review (lib/domain/ops/approvals.ts).
 * Decisions are append-only: nothing in the history is ever rewritten.
 */
export interface ApprovalRow {
  _id: string;
  ownerId: string;
  pageId: string;
  kind: "review" | "suggestion";
  requestedBy: string;
  requestedByName: string | null;
  reviewers: string[];
  message: string;
  status: "pending" | "approved" | "changes_requested" | "cancelled";
  decisions: { by: string; byName: string | null; decision: "approved" | "changes_requested" | "cancelled"; note: string; at: number }[];
  /** Suggested edits: the proposed blocks (JSON) and the revision they were made from. */
  proposal: string | null;
  baseRevision: number | null;
  createdAt: number;
  updatedAt: number;
  /** Multi-step reviews: stages in order; `reviewers` holds the current stage's people. */
  steps?: ApprovalStep[];
  step?: number;
  /** When the current step began: only decisions from then on count toward it. */
  stepStartedAt?: number;
  /** When it should be decided by; reviewers are reminded, then it's escalated. */
  dueAt?: number | null;
  escalateTo?: string[];
  remindedAt?: number | null;
  escalatedAt?: number | null;
}

export interface ApprovalStep {
  name: string;
  /** Chosen people, or everyone with a role when it starts: "admins", "manager" (the requester's), or a custom role id. */
  reviewers: string[];
  role?: string | null;
  /** "all": everyone must approve; "any": one approval is enough. */
  mode: "all" | "any";
}

/** A connector (app) registered by a developer (lib/domain/integrations.ts). ownerId: the developer's account. */
export interface IntegrationRow {
  _id: string;
  ownerId: string;
  name: string;
  description: string;
  icon: string | null;
  website: string | null;
  scopes: string[];
  redirectUris: string[];
  webhookUrl: string | null;
  events: string[];
  clientSecretHash: string;
  signingSecret: string;
  status: "private" | "submitted" | "published" | "rejected" | "suspended";
  reviewNote: string | null;
  installs?: number;
  publicClient?: boolean;
  category?: string | null;
  privacyUrl?: string | null;
  supportUrl?: string | null;
  /** What changed in this version (shown on the listing). */
  changelog?: string | null;
  version?: number;
  /** Set by Max's admins once the developer is verified. */
  verified?: boolean;
  /** Published versions, newest first: what changed and which permissions it asked for. */
  versions?: { version: number; at: number; changelog: string | null; scopes: string[] }[];
  createdAt: number;
  updatedAt: number;
}

/** An app connected to one workspace or organization (ownerId: that namespace). */
export interface InstallationRow {
  _id: string;
  ownerId: string;
  integrationId: string;
  installedBy: string;
  scopes: string[];
  tokenHash: string | null;
  tokenPrefix: string | null;
  codeHash: string | null;
  codeExpiresAt: number | null;
  redirectUri: string | null;
  revokedAt: number | null;
  lastUsedAt: number | null;
  createdAt: number;
  /** Limited to these pages and what's inside them; null means the whole workspace. */
  resources?: string[] | null;
  codeChallenge?: string | null;
  tokenExpiresAt?: number | null;
  refreshHash?: string | null;
  calls?: number;
  recent?: { op: string; at: number; ok: boolean }[];
  /** Per-minute rate limit window (lib/domain/appRunner.ts). */
  rateWindow?: number;
  rateCount?: number;
}

export interface WebhookDeliveryRow {
  _id: string;
  ownerId: string;
  installationId: string;
  integrationId: string;
  event: string;
  payload: string;
  status: "pending" | "delivered" | "failed";
  attempts: number;
  nextAt: number;
  lastError: string | null;
  createdAt: number;
}


/* Provider connections and sync (lib/domain/connections). ownerId: the workspace or organization. */
export interface ConnectionRow {
  _id: string;
  ownerId: string;
  provider: string;
  /** Who it signed in as ("@ann", "ann@acme.com", "#launches"). */
  account: string;
  status: "pending" | "connected" | "paused" | "needs_attention" | "expired" | "disconnected";
  /** Organization-owned: any admin manages it, and it outlives the person who connected it. */
  shared: boolean;
  ownerAccountId: string;
  ownerName: string | null;
  authKind: "oauth" | "token" | "webhook";
  /** Sealed (AES-GCM) JSON: { accessToken, refreshToken, webhookUrl }. Never sent to browsers. */
  secret: string | null;
  expiresAt: number | null;
  scopes: string[];
  meta: Record<string, string>;
  /** Slack/Teams: what to post. */
  notify: { events: string[]; databaseIds: string[] | null } | null;
  /** OAuth in progress: hash of the state, the sealed PKCE verifier, and when it expires. */
  stateHash: string | null;
  browserBindingHash?: string;
  verifier: string | null;
  stateExpiresAt: number | null;
  reconnectOf: string | null;
  lastError: string | null;
  lastUsedAt: number | null;
  failures: number;
  /** Optional delayed cleanup after disconnect: move these synced row ids to trash once retentionUntil passes. */
  retentionUntil?: number | null;
  cleanupRecordIds?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface SyncRow {
  _id: string;
  ownerId: string;
  connectionId: string;
  provider: string;
  object: string;
  name: string;
  databaseId: string;
  direction: "import" | "export" | "two_way";
  config: Record<string, string>;
  fieldMap: { field: string; propertyId: string }[];
  /** Two-way: when both sides changed. */
  conflictPolicy: "external" | "max" | "ask";
  /** Send inbox notifications when new provider items arrive (default true). */
  notifyInbox?: boolean;
  status: "active" | "paused" | "error";
  intervalMinutes: number;
  cursor: string | null;
  nextRunAt: number;
  lastRunAt: number | null;
  lastSuccessAt: number | null;
  lastError: string | null;
  /** A run's lease (started at), so two runs never overlap. */
  running: number | null;
  failures: number;
  /** Signs provider change notices (GitHub webhooks). */
  hookSecret: string;
  stats: { created: number; updated: number; pushed: number; conflicts: number };
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

/** One synced row: the provider's id for it, and hashes of both sides at the last sync. */
export interface ExternalLinkRow {
  _id: string;
  ownerId: string;
  syncId: string;
  externalId: string;
  recordId: string;
  url: string | null;
  extHash: string;
  maxHash: string;
  syncedAt: number;
  deletedExternally: boolean;
  needsPush: boolean;
}

export interface SyncConflictRow {
  _id: string;
  ownerId: string;
  syncId: string;
  linkId: string;
  recordId: string;
  title: string;
  fields: { field: string; label: string; max: unknown; external: unknown }[];
  /** The provider's values (JSON), applied if they're chosen. */
  external: string;
  extHash: string;
  status: "open" | "resolved";
  resolution: "max" | "external" | null;
  resolvedBy: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface SyncRunRow {
  _id: string;
  ownerId: string;
  syncId: string;
  trigger: "schedule" | "manual" | "hook";
  startedAt: number;
  finishedAt: number;
  created: number;
  updated: number;
  pushed: number;
  conflicts: number;
  error: string | null;
}

/** An official Max announcement (lib/domain/communications.ts). ownerId: "platform". */
export interface AnnouncementRow {
  _id: string;
  ownerId: string;
  title: string;
  summary: string;
  body: string;
  category: "feature" | "improvement" | "fix" | "incident" | "policy";
  severity: "info" | "important" | "critical";
  version: string | null;
  cta: { label: string; href: string } | null;
  ar: { title: string; summary: string; body: string; ctaLabel: string } | null;
  surfaces: { feed: boolean; inbox: boolean; banner: boolean; popup: boolean };
  popupMode: "once" | "until_ack";
  audience: { kind: "all" | "orgs" | "cohort" | "staff"; orgIds: string[]; orgRoles: ("owner" | "admin" | "member")[]; emails: string[]; lang: "en" | "ar" | null };
  publishAt: number | null;
  expiresAt: number | null;
  status: "draft" | "testing" | "scheduled" | "published" | "paused" | "expired" | "withdrawn" | "archived";
  createdBy: string;
  createdByName: string | null;
  approvedBy: string | null;
  publishedAt: number | null;
  revisions: { at: number; by: string; title: string; summary: string; body: string }[];
  delivered: number;
  createdAt: number;
  updatedAt: number;
}

/** One person's seen / dismissed / acknowledged state for one announcement. */
export interface AnnouncementReceiptRow {
  _id: string;
  ownerId: string;
  announcementId: string;
  accountId: string;
  seenAt: number | null;
  dismissedAt: number | null;
  ackAt: number | null;
  clickedAt: number | null;
}

/** A transactional email waiting to be sent (lib/domain/email.ts). */
export interface EmailRow {
  _id: string;
  ownerId: string;
  to: string;
  subject: string;
  text: string;
  link: string | null;
  kind: string;
  status: "pending" | "failed";
  attempts: number;
  nextAt: number;
  lastError: string | null;
  createdAt: number;
  /** Part of a daily digest: sent together with the others for the same address. */
  digest?: boolean;
}

/** A Slack/Teams message or outbound provider action waiting to be sent. */
export interface ConnectionPostRow {
  _id: string;
  ownerId: string;
  connectionId: string;
  text: string;
  pageId: string;
  /** "post" (default): Slack/Teams message. "action": outbound provider action (GitHub issue, Calendar event, Plain mark done). */
  kind?: "post" | "action";
  action?: "github_create_issue" | "calendar_create_event" | "plain_mark_done";
  payload?: Record<string, unknown>;
  status: "pending" | "failed";
  attempts: number;
  nextAt: number;
  lastError: string | null;
  createdAt: number;
}

/** An organization's rules for which apps and connectors members may connect, plus org-wide API limits. */
export interface AppPolicyRow {
  _id: string;
  ownerId: string;
  mode: "open" | "approved";
  allowed: string[];
  blocked: string[];
  approval: string[];
  /** Organization-wide app API rate limit (requests per minute across all installed apps). */
  orgRatePerMinute?: number | null;
  /** Organization-wide app API daily quota (requests per UTC day across all installed apps). */
  orgDailyQuota?: number | null;
  rateWindow?: number;
  rateCount?: number;
  dayWindow?: number;
  dayCount?: number;
  updatedAt: number;
  updatedBy: string;
}

export interface AppRequestRow {
  _id: string;
  ownerId: string;
  key: string;
  requestedBy: string;
  requestedByName: string | null;
  reason: string;
  status: "pending" | "approved" | "denied";
  decidedBy: string | null;
  decidedAt: number | null;
  createdAt: number;
}

/** When a recurring automation next creates its row (one per schedule rule). ownerId: its namespace. */
export interface ScheduleRow {
  _id: string;
  ownerId: string;
  databaseId: string;
  ruleId: string;
  nextAt: number;
}

/** Features Max's platform admins switch on per account (organizations start off for everyone). */
export interface AccountFeatureRow {
  _id: string;
  ownerId: string;
  organizations: boolean;
  by: string;
  updatedAt: number;
}

export interface PlatformNoticeRow {
  _id: string;
  ownerId: string;
  kind: "whats_new" | "update" | "popup" | "maintenance";
  title: string;
  body: string;
  ctaLabel: string | null;
  ctaUrl: string | null;
  audience: "all" | "org_only" | "personal_only";
  showAsPopup: boolean;
  active: boolean;
  createdBy: string;
  createdByName: string | null;
  createdAt: number;
  expiresAt: number | null;
}

export interface PageReferenceRow {
  _id: string;
  ownerId: string;
  sourcePageId: string;
  targetPageId: string;
}

/** Bounded per-page view counter: one row per (page, viewer, UTC day). */
export interface PageViewRow {
  _id: string;
  ownerId: string;
  pageId: string;
  viewerId: string;
  viewerName: string | null;
  viewerImage: string | null;
  /** UTC day bucket `YYYY-MM-DD`. */
  day: string;
  count: number;
  lastViewedAt: number;
}

/** Custom workspace, organization, teamspace, or personal MCP skill version record. */
export interface McpSkillRow {
  _id: string;
  ownerId: string;
  slug: string;
  title: string;
  summary: string;
  scope: "organization" | "teamspace" | "personal";
  scopeId: string | null;
  version: number;
  body: string;
  checksum: string;
  status: "active" | "archived";
  publishedBy: string | null;
  publishedByName: string | null;
  createdAt: number;
  updatedAt: number;
}

export type McpTaskStatus = "queued" | "running" | "waiting" | "succeeded" | "failed" | "canceled";

/** Durable MCP background task record shared by local mode and Convex. */
export interface McpTaskRow {
  _id: string;
  ownerId: string;
  workspaceId: string | null;
  actorId: string;
  op: string;
  status: McpTaskStatus;
  progress: number;
  progressMessage: string | null;
  checkpoint: string | null;
  idempotencyKey: string | null;
  inputJson: string;
  resultJson: string | null;
  errorJson: string | null;
  attempts: number;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}

/** Single-use bound confirmation token for consequential/destructive MCP operations. */
export interface McpConfirmationRow {
  _id: string;
  ownerId: string;
  actorId: string;
  op: string;
  targetId: string | null;
  revision: number | null;
  tokenHash: string;
  summary: string;
  reversible: boolean;
  consumedAt: number | null;
  createdAt: number;
  expiresAt: number;
}

/** A form's editable definition (one per form page). See lib/domain/forms.ts. */
export interface FormRow {
  _id: string;
  ownerId: string;
  pageId: string;
  description: string;
  questions: import("./forms").FormQuestion[];
  settings: import("./forms").FormSettings;
  status: "draft" | "published" | "closed";
  /** Bumped by every builder save (optimistic concurrency). */
  revision: number;
  /** The live, immutable snapshot respondents answer (null until first published). */
  publishedVersionId: string | null;
  version: number;
  /** The respondent link's secret (null until first published). Rotating it retires old links. */
  publicToken: string | null;
  /** Where responses are projected as rows. */
  databaseId: string | null;
  /** The shared text column for questions past the database's column limit. */
  overflowColumn?: string | null;
  /** A readable address, /<handle>/form/<slug>. `linkKey` is "<account or organization>:<slug>", unique across Max. */
  slug?: string | null;
  linkKey?: string | null;
  /** The rank the last projected response row got (new rows go after it without scanning the database). */
  projectionRank?: string | null;
  /** "pending" while a time-based inbox notice (exam starting soon, scheduled results) is still to send. */
  noticeState?: "pending" | null;
  /** The scheduled times notices were already sent for. */
  noticesSent?: { startingSoon?: number; release?: number } | null;
  /** Quizzes: the response columns that mirror the official score. */
  quizColumns?: { score: string; percent: string; passed: string; status: string } | null;
  responseCount: number;
  publishedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

/** An immutable published form version: responses always record which one they answered. */
export interface FormVersionRow {
  _id: string;
  ownerId: string;
  pageId: string;
  version: number;
  title: string;
  description: string;
  questions: import("./forms").FormQuestion[];
  settings: import("./forms").FormSettings;
  createdAt: number;
}

/** The authoritative record of one submitted response (database rows are only its projection). */
export interface FormResponseRow {
  _id: string;
  ownerId: string;
  pageId: string;
  versionId: string;
  version: number;
  answers: import("./forms").FormAnswers;
  other: Record<string, string>;
  /** The sections the respondent passed through. */
  path: string[];
  respondentId: string | null;
  respondentName: string | null;
  /** `<pageId>:<account>` for signed-in respondents (one-per-person checks), else null. */
  respondentKey: string | null;
  /** The client's id for this attempt: a retried submit returns the first receipt. */
  submissionKey: string;
  startedAt: number | null;
  submittedAt: number;
  durationMs: number | null;
  /** The database row this response was projected to, once that succeeded. */
  recordId: string | null;
  projectionError: string | null;
  /* Quizzes: the official score lives here, never only in the editable database row. */
  score?: import("./grading").Score | null;
  /** Reviewers' points and feedback, by question id. */
  manualGrades?: Record<string, import("./grading").ManualGrade>;
  /** Every earlier score, newest last (regrades and manual grading never silently overwrite). */
  gradeHistory?: { revision: number; points: number; max: number; status: string; at: number; by: string | null }[];
  /** Released to the respondent (manual release); null follows the quiz's release setting. */
  releasedAt?: number | null;
  /** The respondent's private key to look up their result later. */
  resultKey?: string | null;
  /** File answers: the uploads attached, by question id. */
  files?: Record<string, { id: string; name: string; type: string; size: number }[]>;
  /** Exams: the attempt this response finished, and the questions it was given. */
  attemptId?: string | null;
  assigned?: string[] | null;
}

/** An exam attempt: started and timed by the server, autosaved, finished exactly once. */
export interface FormAttemptRow {
  _id: string;
  ownerId: string;
  pageId: string;
  versionId: string;
  version: number;
  participantId: string;
  participantName: string;
  participantEmail: string | null;
  /** `<pageId>:<participantId>`: attempt limits and one active attempt per person. */
  participantKey: string;
  status: "active" | "submitted" | "expired" | "terminated";
  startedAt: number;
  /** Start + duration, capped by the form's closing time; extensions add to it. */
  deadline: number | null;
  extendedMs: number;
  /** Seeds this attempt's question and option order. */
  seed: string;
  assigned: string[];
  answers: import("./forms").FormAnswers;
  other: Record<string, string>;
  /** Bumped by every acknowledged save (stale saves are refused). */
  revision: number;
  savedAt: number | null;
  /** Browser signals (leaving the tab, leaving full screen). Informational only. */
  events: { at: number; kind: string }[];
  /** Administrator actions on this attempt. */
  log: { at: number; by: string; action: string; detail: string | null }[];
  finishedAt: number | null;
  autoSubmitted: boolean;
  responseId: string | null;
}

/**
 * A file a respondent uploaded for a file question. Its storage blob is bound to this row from the
 * start (a single-use ticket for this form, question and respondent attempt), it becomes part of a
 * response only when that response is submitted, and unattached uploads are removed after a day.
 */
export interface FormUploadRow {
  _id: string;
  ownerId: string;
  pageId: string;
  questionId: string;
  /** The respondent's attempt: their submission key, or an exam attempt id. */
  holder: string;
  respondentId: string | null;
  status: "pending" | "uploaded" | "attached";
  storageId: string | null;
  name: string;
  type: string;
  size: number;
  responseId: string | null;
  createdAt: number;
}

/** Per-form, per-minute submission counters for the public endpoint's spam guard. */
export interface FormRateRow {
  _id: string;
  ownerId: string;
  pageId: string;
  minute: number;
  count: number;
}

export interface Tables {
  forms: FormRow;
  formVersions: FormVersionRow;
  formResponses: FormResponseRow;
  formRate: FormRateRow;
  formAttempts: FormAttemptRow;
  formUploads: FormUploadRow;
  platformNotices: PlatformNoticeRow;
  pageReferences: PageReferenceRow;
  pageViews: PageViewRow;
  mcpSkills: McpSkillRow;
  mcpTasks: McpTaskRow;
  mcpConfirmations: McpConfirmationRow;
  accountFeatures: AccountFeatureRow;
  schedules: ScheduleRow;
  integrations: IntegrationRow;
  connections: ConnectionRow;
  syncs: SyncRow;
  externalLinks: ExternalLinkRow;
  syncConflicts: SyncConflictRow;
  syncRuns: SyncRunRow;
  connectionPosts: ConnectionPostRow;
  emails: EmailRow;
  announcements: AnnouncementRow;
  announcementReceipts: AnnouncementReceiptRow;
  appPolicies: AppPolicyRow;
  appRequests: AppRequestRow;
  installations: InstallationRow;
  webhookDeliveries: WebhookDeliveryRow;
  approvals: ApprovalRow;
  notifications: NotificationRow;
  orgPageAccess: OrgPageAccessRow;
  orgs: OrgRow;
  orgMembers: OrgMemberRow;
  orgInvites: OrgInviteRow;
  orgTeams: OrgTeamRow;
  orgEvents: OrgEventRow;
  pages: PageRow;
  documents: DocumentRow;
  settings: SettingsRow;
  assets: AssetRow;
  assetUploads: AssetUploadRow;
  tokens: TokenRow;
  audit: AuditRow;
  idempotency: IdempotencyRow;
  versions: VersionRow;
  comments: CommentRow;
  shares: ShareRow;
  pageInvitations: PageInvitationRow;
  shareLinks: ShareLinkRow;
  presence: PresenceRow;
  sites: SiteRow;
  reports: ReportRow;
  moderation: ModerationRow;
  usernames: UsernameRow;
  collabRooms: CollabRoomRow;
  collabUpdates: CollabUpdateRow;
  collabAwareness: CollabAwarenessRow;
}

export type TableName = keyof Tables;
