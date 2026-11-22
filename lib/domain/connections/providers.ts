/**
 * First-party provider connectors: what each one can read and write, how it signs in, and the
 * network calls (run only in server actions, never in the browser). Every call goes to the
 * provider's fixed API host, except Slack/Teams webhook addresses, which are checked by host.
 */
import { MaxError } from "../errors";
import type { PropertyType } from "../types";

export type ProviderId = "github" | "google_calendar" | "google_drive" | "gmail" | "plain" | "slack" | "teams";
export type Direction = "import" | "export" | "two_way";

export interface FieldDef {
  key: string;
  label: string;
  type: PropertyType;
  /** Max can change it in the provider (two-way and export). */
  writable?: boolean;
  /** Becomes the row's title. */
  title?: boolean;
  options?: string[];
}
export interface ObjectDef {
  id: string;
  name: string;
  /** Singular, for "Each GitHub issue becomes a row". */
  one: string;
  directions: Direction[];
  config: { key: string; label: string; placeholder: string; hint?: string; required?: boolean }[];
  fields: FieldDef[];
  /** Can receive change notices from the provider (sync runs right away). */
  hooks?: boolean;
}
export type AuthDef =
  | { kind: "oauth"; env: "GITHUB" | "GOOGLE" | "SLACK" | "TEAMS"; authorizeUrl: string; tokenUrl: string; scopes: string[]; extra?: Record<string, string>; refreshes: boolean }
  | { kind: "token"; label: string; hint: string; pattern: RegExp }
  | { kind: "webhook"; label: string; hint: string; hosts: RegExp };

export interface ProviderChangelogEntry {
  version: string;
  date: string;
  summary: string;
}

export interface ProviderStatusNotice {
  state: "operational" | "degraded" | "maintenance";
  message?: string;
  updatedAt?: string;
}

export interface SyncPreset {
  id: string;
  name: string;
  description: string;
  provider: ProviderId;
  object: string;
  direction: Direction;
  fields: string[];
  configDefaults?: Record<string, string>;
  databaseName: string;
  intervalMinutes: number;
}

export interface ProviderDef {
  id: ProviderId;
  name: string;
  /** lucide icon name (components/icons). */
  icon: string;
  color: string;
  category: "Developer tools" | "Calendar & email" | "Files" | "Support" | "Notifications";
  description: string;
  auth: AuthDef;
  /** A second way to connect (GitHub: a fine-grained personal access token; Teams: a Workflows webhook). */
  altAuth?: Extract<AuthDef, { kind: "token" | "webhook" }>;
  objects: ObjectDef[];
  /** Can post Max notifications to a channel. */
  notify?: boolean;
  /** Default status notice and recent connector changelog. */
  status: ProviderStatusNotice;
  changelog: ProviderChangelogEntry[];
  reads: string[];
  writes: string[];
  never: string[];
  docs: string;
}

const PROVIDERS: ProviderDef[] = [
  {
    id: "github",
    name: "GitHub",
    icon: "github",
    color: "#24292f",
    category: "Developer tools",
    description: "Sync a repository's issues and pull requests with a Max database, both ways if you like.",
    auth: { kind: "oauth", env: "GITHUB", authorizeUrl: "https://github.com/login/oauth/authorize", tokenUrl: "https://github.com/login/oauth/access_token", scopes: ["repo", "read:user"], refreshes: false },
    altAuth: { kind: "token", label: "Fine-grained personal access token", hint: "github.com → Settings → Developer settings → Fine-grained tokens. Give it Issues: read and write on the repositories you'll sync.", pattern: /^(github_pat_|ghp_)[A-Za-z0-9_]{20,255}$/ },
    objects: [
      {
        id: "issues",
        name: "Issues and pull requests",
        one: "issue or pull request",
        directions: ["import", "two_way", "export"],
        config: [{ key: "repo", label: "Repository", placeholder: "owner/name", required: true }],
        hooks: true,
        fields: [
          { key: "title", label: "Title", type: "title", writable: true, title: true },
          { key: "state", label: "State", type: "select", writable: true, options: ["open", "closed"] },
          { key: "kind", label: "Kind", type: "select", options: ["Issue", "Pull request"] },
          { key: "number", label: "Number", type: "number" },
          { key: "labels", label: "Labels", type: "multi_select", writable: true },
          { key: "assignees", label: "Assignees", type: "text" },
          { key: "url", label: "GitHub link", type: "url" },
          { key: "updated", label: "Updated in GitHub", type: "date" },
        ],
      },
    ],
    reads: ["Issues and pull requests in the repositories you sync: title, state, labels, assignees, number, link"],
    writes: ["Only with two-way or export sync: issue titles, open/closed state and labels; new issues for new rows"],
    never: ["Code, commits, secrets, comments or anything outside the repositories you choose"],
    status: { state: "operational" },
    changelog: [
      { version: "1.2", date: "2026-11-22", summary: "Added external-event automation triggers, outbound Create GitHub issue actions, manual field mapping, and one-click task sync preset." },
      { version: "1.1", date: "2026-11-01", summary: "Two-way issue sync, webhook delivery, and conflict review." },
    ],
    docs: "github",
  },
  {
    id: "google_calendar",
    name: "Google Calendar",
    icon: "calendar",
    color: "#1a73e8",
    category: "Calendar & email",
    description: "Bring a calendar's events into a Max database, and put Max deadlines on your calendar.",
    auth: { kind: "oauth", env: "GOOGLE", authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth", tokenUrl: "https://oauth2.googleapis.com/token", scopes: ["openid", "email", "https://www.googleapis.com/auth/calendar.events"], extra: { access_type: "offline", prompt: "consent", include_granted_scopes: "false" }, refreshes: true },
    objects: [
      {
        id: "events",
        name: "Events",
        one: "event",
        directions: ["import", "two_way", "export"],
        config: [{ key: "calendarId", label: "Calendar", placeholder: "primary", hint: "primary, or a calendar's ID from its Google Calendar settings" }],
        fields: [
          { key: "title", label: "Event", type: "title", writable: true, title: true },
          { key: "start", label: "Starts", type: "date", writable: true },
          { key: "end", label: "Ends", type: "date", writable: true },
          { key: "location", label: "Location", type: "text", writable: true },
          { key: "status", label: "Status", type: "select", options: ["confirmed", "tentative", "cancelled"] },
          { key: "url", label: "Calendar link", type: "url" },
        ],
      },
    ],
    reads: ["Events in the calendar you choose: title, time, location, status, link"],
    writes: ["Only with two-way or export sync: event title, time and location; new events for new rows"],
    never: ["Other calendars, attendees' private details, or your Google contacts"],
    status: { state: "operational" },
    changelog: [
      { version: "1.2", date: "2026-11-22", summary: "Added Add calendar event automation action, Deadlines → Calendar one-click preset, and manual field mapping." },
      { version: "1.0", date: "2026-11-01", summary: "Two-way Google Calendar event sync with incremental sync tokens." },
    ],
    docs: "google-calendar",
  },
  {
    id: "google_drive",
    name: "Google Drive",
    icon: "hard-drive",
    color: "#188038",
    category: "Files",
    description: "List a Drive folder's files in a Max database, each with a link back to Drive.",
    auth: { kind: "oauth", env: "GOOGLE", authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth", tokenUrl: "https://oauth2.googleapis.com/token", scopes: ["openid", "email", "https://www.googleapis.com/auth/drive.metadata.readonly"], extra: { access_type: "offline", prompt: "consent", include_granted_scopes: "false" }, refreshes: true },
    objects: [
      {
        id: "files",
        name: "Files in a folder",
        one: "file",
        directions: ["import"],
        config: [{ key: "folderId", label: "Folder ID", placeholder: "1AbC…", hint: "The last part of the folder's address in Drive", required: true }],
        fields: [
          { key: "title", label: "Name", type: "title", title: true },
          { key: "type", label: "Type", type: "select" },
          { key: "owner", label: "Owner", type: "text" },
          { key: "modified", label: "Modified", type: "date" },
          { key: "url", label: "Drive link", type: "url" },
        ],
      },
    ],
    reads: ["File names, types, owners, modified times and links in the folder you choose"],
    writes: ["Nothing: Drive is read-only"],
    never: ["File contents, or files outside the folder"],
    status: { state: "operational" },
    changelog: [
      { version: "1.1", date: "2026-11-22", summary: "Added Drive folder → Docs index preset and inbox notifications for newly synced files." },
      { version: "1.0", date: "2026-11-01", summary: "Read-only folder metadata sync." },
    ],
    docs: "google-drive",
  },
  {
    id: "gmail",
    name: "Gmail",
    icon: "mail",
    color: "#ea4335",
    category: "Calendar & email",
    description: "Turn the emails you pick (starred, a label, a search) into Max tasks with a link back.",
    auth: { kind: "oauth", env: "GOOGLE", authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth", tokenUrl: "https://oauth2.googleapis.com/token", scopes: ["openid", "email", "https://www.googleapis.com/auth/gmail.metadata"], extra: { access_type: "offline", prompt: "consent", include_granted_scopes: "false" }, refreshes: true },
    objects: [
      {
        id: "messages",
        name: "Messages by label",
        one: "email",
        directions: ["import"],
        config: [{ key: "query", label: "Which emails", placeholder: "is:starred", hint: "A Gmail label or filter: is:starred, in:inbox, is:unread, is:important, or label:work" }],
        fields: [
          { key: "title", label: "Subject", type: "title", title: true },
          { key: "from", label: "From", type: "text" },
          { key: "received", label: "Received", type: "date" },
          { key: "url", label: "Gmail link", type: "url" },
        ],
      },
    ],
    reads: ["Subject, sender and date of the emails matching your search"],
    writes: ["Nothing: Max never sends or changes email"],
    never: ["Email bodies or attachments, or emails outside your search"],
    status: { state: "operational" },
    changelog: [
      { version: "1.1", date: "2026-11-22", summary: "Added Starred Gmail → Action items preset and inbox notifications." },
      { version: "1.0", date: "2026-11-01", summary: "Metadata-only Gmail search sync." },
    ],
    docs: "gmail",
  },
  {
    id: "plain",
    name: "Plain",
    icon: "life-buoy",
    color: "#111111",
    category: "Support",
    description: "Track Plain support threads as Max tasks; mark them done from Max.",
    auth: { kind: "token", label: "Plain API key", hint: "Plain → Settings → Machine users → add an API key with thread:read and thread:edit.", pattern: /^plainApiKey_[A-Za-z0-9_-]{10,200}$/ },
    objects: [
      {
        id: "threads",
        name: "Support threads",
        one: "thread",
        directions: ["import", "two_way"],
        config: [],
        fields: [
          { key: "title", label: "Thread", type: "title", title: true },
          { key: "status", label: "Status", type: "select", writable: true, options: ["TODO", "SNOOZED", "DONE"] },
          { key: "priority", label: "Priority", type: "select", options: ["Urgent", "High", "Normal", "Low"] },
          { key: "customer", label: "Customer", type: "text" },
          { key: "updated", label: "Updated in Plain", type: "date" },
          { key: "url", label: "Plain link", type: "url" },
        ],
      },
    ],
    reads: ["Thread titles, status, priority, customer name and links"],
    writes: ["Only with two-way sync: a thread's status (done or to do)"],
    never: ["Message contents, or customer details beyond their name and email"],
    status: { state: "operational" },
    changelog: [
      { version: "1.1", date: "2026-11-22", summary: "Added Mark Plain thread done automation action and Support queue preset." },
      { version: "1.0", date: "2026-11-01", summary: "Two-way Plain support thread sync." },
    ],
    docs: "plain",
  },
  {
    id: "slack",
    name: "Slack",
    icon: "hash",
    color: "#4a154b",
    category: "Notifications",
    description: "Post Max updates to a Slack channel: new rows, comments, reviews, or an automation's message.",
    auth: { kind: "oauth", env: "SLACK", authorizeUrl: "https://slack.com/oauth/v2/authorize", tokenUrl: "https://slack.com/api/oauth.v2.access", scopes: ["incoming-webhook"], refreshes: false },
    altAuth: { kind: "token", label: "Incoming webhook address", hint: "Slack → your app → Incoming Webhooks → Add new webhook. Starts with https://hooks.slack.com/", pattern: /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{10,200}$/ },
    objects: [],
    notify: true,
    reads: ["Nothing: Max only posts"],
    writes: ["Short messages (a title and a link) to the one channel you pick"],
    never: ["Page contents; private pages are never announced"],
    status: { state: "operational" },
    changelog: [
      { version: "1.0", date: "2026-11-01", summary: "OAuth incoming webhook and automation post actions." },
    ],
    docs: "slack",
  },
  {
    id: "teams",
    name: "Microsoft Teams",
    icon: "users",
    color: "#5059c9",
    category: "Notifications",
    description: "Sign in with Microsoft Teams or paste a Workflows webhook to post Max updates to a channel.",
    auth: {
      kind: "oauth",
      env: "TEAMS",
      authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
      tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
      scopes: ["openid", "profile", "email", "offline_access", "User.Read", "Team.ReadBasic.All", "Channel.ReadBasic.All", "ChannelMessage.Send"],
      refreshes: true,
    },
    altAuth: { kind: "webhook", label: "Workflows webhook address", hint: "Teams → the channel → Workflows → \"Post to a channel when a webhook request is received\". Copy its address.", hosts: /(^|\.)(webhook\.office\.com|logic\.azure\.com|powerplatform\.com|powerautomate\.com)$/ },
    objects: [],
    notify: true,
    reads: ["With Microsoft sign-in: your profile and channel list so you can pick where to post"],
    writes: ["Short messages (a title and a link) to the one channel you pick"],
    never: ["Page contents or channel history; private pages are never announced"],
    status: { state: "operational" },
    changelog: [
      { version: "1.1", date: "2026-11-22", summary: "Added Microsoft Teams OAuth sign-in (Microsoft Graph) alongside Workflows webhooks." },
      { version: "1.0", date: "2026-11-01", summary: "Adaptive Card posting via Workflows webhook." },
    ],
    docs: "teams",
  },
];

export const SYNC_PRESETS: SyncPreset[] = [
  {
    id: "github_issues_to_tasks",
    name: "GitHub issues → Tasks",
    description: "Two-way sync of repository issues and pull requests into a Max tasks database.",
    provider: "github",
    object: "issues",
    direction: "two_way",
    fields: ["title", "state", "kind", "labels", "assignees", "url"],
    databaseName: "GitHub Tasks",
    intervalMinutes: 15,
  },
  {
    id: "deadlines_to_calendar",
    name: "Deadlines → Google Calendar",
    description: "Export dated Max rows as events on your primary Google Calendar.",
    provider: "google_calendar",
    object: "events",
    direction: "export",
    fields: ["title", "start", "end", "location"],
    configDefaults: { calendarId: "primary" },
    databaseName: "Deadlines",
    intervalMinutes: 15,
  },
  {
    id: "calendar_to_schedule",
    name: "Google Calendar → Schedule",
    description: "Keep an up-to-date schedule database from your Google Calendar events.",
    provider: "google_calendar",
    object: "events",
    direction: "two_way",
    fields: ["title", "start", "end", "location", "status", "url"],
    configDefaults: { calendarId: "primary" },
    databaseName: "Team Schedule",
    intervalMinutes: 15,
  },
  {
    id: "starred_gmail_to_tasks",
    name: "Starred Gmail → Action items",
    description: "Turn starred emails into Max tasks with a link back to Gmail.",
    provider: "gmail",
    object: "messages",
    direction: "import",
    fields: ["title", "from", "received", "url"],
    configDefaults: { query: "is:starred" },
    databaseName: "Email Action Items",
    intervalMinutes: 15,
  },
  {
    id: "plain_support_queue",
    name: "Plain threads → Support queue",
    description: "Track customer support threads in Max and mark them done two-way.",
    provider: "plain",
    object: "threads",
    direction: "two_way",
    fields: ["title", "status", "priority", "customer", "updated", "url"],
    databaseName: "Support Queue",
    intervalMinutes: 15,
  },
  {
    id: "drive_folder_index",
    name: "Google Drive folder → Docs index",
    description: "Catalog files in a shared Drive folder with owners, types and links.",
    provider: "google_drive",
    object: "files",
    direction: "import",
    fields: ["title", "type", "owner", "modified", "url"],
    databaseName: "Drive Index",
    intervalMinutes: 60,
  },
];

export const syncPresets = () => SYNC_PRESETS;

export const providers = () => PROVIDERS;
export function provider(id: string): ProviderDef {
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) throw new MaxError("NOT_FOUND", "Max doesn't have that connector.");
  return p;
}
export function objectDef(p: ProviderDef, id: string): ObjectDef {
  const o = p.objects.find((x) => x.id === id);
  if (!o) throw new MaxError("VALIDATION", `${p.name} can't sync that.`);
  return o;
}

/** OAuth app credentials, from the server's environment (Convex env in the cloud). */
export function oauthClient(env: Record<string, string | undefined>, name: "GITHUB" | "GOOGLE" | "SLACK" | "TEAMS") {
  const id = env[`MAX_${name}_CLIENT_ID`];
  const secret = env[`MAX_${name}_CLIENT_SECRET`];
  return id && secret ? { id, secret } : null;
}

/* ── Network ─────────────────────────────────────────────────────────────── */

export interface Auth {
  accessToken: string | null;
  /** Slack and Teams: where messages go. */
  webhookUrl: string | null;
  meta: Record<string, string>;
}
export interface ExternalItem {
  externalId: string;
  values: Record<string, unknown>;
  url: string | null;
  updatedAt: number | null;
  deleted?: boolean;
}
export interface PullResult {
  items: ExternalItem[];
  cursor: string | null;
  /** More is waiting: the next run continues from `cursor`. */
  more: boolean;
}

/** A provider said no. `kind` decides the connection's status. */
export class ProviderError extends Error {
  constructor(
    message: string,
    public kind: "auth" | "rate" | "gone" | "failed",
  ) {
    super(message);
  }
}

type FetchLike = typeof fetch;
let fetcher: FetchLike = (...a) => fetch(...a);
/** Tests replace the network. */
export function setFetcher(f: FetchLike | null) {
  fetcher = f ?? ((...a) => fetch(...a));
}

async function call(url: string, init: { token?: string | null; method?: string; body?: unknown; headers?: Record<string, string>; form?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { Accept: "application/json", "User-Agent": "Max-Connectors/1", ...(init.headers ?? {}) };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  let body: string | undefined;
  if (init.form) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(init.form).toString();
  } else if (init.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.body);
  }
  let res: Response;
  try {
    res = await fetcher(url, { method: init.method ?? (body ? "POST" : "GET"), headers, body, redirect: "error", signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new ProviderError(`Couldn't reach ${new URL(url).hostname}: ${e instanceof Error ? e.message.slice(0, 120) : "network error"}`, "failed");
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const msg = (json as { message?: string; error?: { message?: string } | string; error_description?: string } | null) ?? null;
    const detail = typeof msg?.error === "string" ? (msg.error_description ?? msg.error) : (msg?.error?.message ?? msg?.message ?? `HTTP ${res.status}`);
    const kind = res.status === 401 ? "auth" : res.status === 429 || (res.status === 403 && /rate limit/i.test(String(detail))) ? "rate" : res.status === 410 ? "gone" : res.status === 403 ? "auth" : "failed";
    throw new ProviderError(String(detail).slice(0, 200), kind);
  }
  return json as Record<string, unknown>;
}

/** OAuth token endpoint: authorization code (with PKCE) or refresh. */
export async function tokenRequest(p: ProviderDef, client: { id: string; secret: string }, form: Record<string, string>) {
  if (p.auth.kind !== "oauth") throw new MaxError("VALIDATION", `${p.name} doesn't use OAuth.`);
  const json = await call(p.auth.tokenUrl, { form: { client_id: client.id, client_secret: client.secret, ...form } });
  if (json.ok === false || json.error) throw new ProviderError(String(json.error_description ?? json.error ?? "The provider refused the sign-in."), "auth");
  const hook = json.incoming_webhook as { url?: string; channel?: string } | undefined;
  return {
    accessToken: (json.access_token as string | undefined) ?? null,
    refreshToken: (json.refresh_token as string | undefined) ?? null,
    expiresAt: typeof json.expires_in === "number" ? Date.now() + json.expires_in * 1000 : null,
    scopes: String(json.scope ?? "").split(/[ ,]+/).filter(Boolean),
    webhookUrl: hook?.url ?? null,
    channel: hook?.channel ?? null,
  };
}

const GH = "https://api.github.com";
const ghHeaders = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
const PLAIN = "https://core-api.uk.plain.com/graphql/v1";

async function plainQuery(token: string, query: string, variables: Record<string, unknown>) {
  const json = await call(PLAIN, { token, body: { query, variables } });
  const errors = json.errors as { message: string }[] | undefined;
  if (errors?.length) throw new ProviderError(errors[0].message.slice(0, 200), /auth|permission/i.test(errors[0].message) ? "auth" : "failed");
  return json.data as Record<string, unknown>;
}

/** Who this connection signed in as, shown to people ("@ann on GitHub"). */
export async function whoami(p: ProviderDef, auth: Auth): Promise<{ account: string; meta: Record<string, string> }> {
  switch (p.id) {
    case "github": {
      const u = await call(`${GH}/user`, { token: auth.accessToken, headers: ghHeaders });
      return { account: `@${u.login}`, meta: {} };
    }
    case "google_calendar":
    case "google_drive":
    case "gmail": {
      const u = await call("https://openidconnect.googleapis.com/v1/userinfo", { token: auth.accessToken });
      return { account: String(u.email ?? "Google account"), meta: {} };
    }
    case "plain": {
      const d = await plainQuery(auth.accessToken!, "query { myWorkspace { id name } }", {});
      const ws = d.myWorkspace as { id: string; name: string };
      return { account: ws.name, meta: { workspaceId: ws.id } };
    }
    case "slack":
      return { account: auth.meta.channel || "Slack channel", meta: {} };
    case "teams": {
      if (auth.accessToken) {
        const me = await call("https://graph.microsoft.com/v1.0/me", { token: auth.accessToken });
        const label = String(me.mail ?? me.userPrincipalName ?? me.displayName ?? "Microsoft Teams");
        // Try to pick the user's first joined team & general channel so posting works right away.
        const meta: Record<string, string> = {};
        try {
          const teams = await call("https://graph.microsoft.com/v1.0/me/joinedTeams", { token: auth.accessToken });
          const first = ((teams.value as { id?: string; displayName?: string }[] | undefined) ?? [])[0];
          if (first?.id) {
            meta.teamId = first.id;
            meta.teamName = String(first.displayName ?? "");
            const chs = await call(`https://graph.microsoft.com/v1.0/teams/${encodeURIComponent(first.id)}/channels`, { token: auth.accessToken });
            const ch = ((chs.value as { id?: string; displayName?: string }[] | undefined) ?? [])[0];
            if (ch?.id) {
              meta.channelId = ch.id;
              meta.channel = ch.displayName ? `${meta.teamName} / ${ch.displayName}` : meta.teamName;
            }
          }
        } catch {
          // Channel lookup is best-effort; user can still use webhook or pick a channel later.
        }
        return { account: meta.channel || label, meta };
      }
      return { account: auth.meta.channel || "Teams channel", meta: {} };
    }
  }
}

const iso = (v: unknown) => (typeof v === "string" && v ? v : null);
const ms = (v: unknown) => (typeof v === "string" ? Date.parse(v) || null : null);

/** Changes since `cursor` (or everything on the first run), a page at a time. */
export async function pull(p: ProviderDef, object: string, config: Record<string, string>, auth: Auth, cursor: string | null): Promise<PullResult> {
  if (p.id === "github" && object === "issues") {
    const repo = repoOf(config.repo);
    const since = cursor ? `&since=${encodeURIComponent(cursor)}` : "";
    const rows = (await call(`${GH}/repos/${repo}/issues?state=all&sort=updated&direction=asc&per_page=100${since}`, { token: auth.accessToken, headers: ghHeaders })) as unknown as Record<string, unknown>[];
    const items = rows.map((i) => ({
      externalId: String(i.number),
      url: iso(i.html_url),
      updatedAt: ms(i.updated_at),
      values: {
        title: String(i.title ?? ""),
        state: String(i.state ?? "open"),
        kind: i.pull_request ? "Pull request" : "Issue",
        number: Number(i.number),
        labels: ((i.labels as { name: string }[] | undefined) ?? []).map((l) => l.name).sort(),
        assignees: ((i.assignees as { login: string }[] | undefined) ?? []).map((a) => `@${a.login}`).join(", "),
        url: iso(i.html_url),
        updated: iso(i.updated_at)?.slice(0, 10) ?? null,
      },
    }));
    const last = rows.at(-1)?.updated_at as string | undefined;
    return { items, cursor: last ?? cursor, more: rows.length === 100 };
  }
  if (p.id === "google_calendar" && object === "events") {
    const cal = encodeURIComponent(config.calendarId?.trim() || "primary");
    const [sync, page] = (cursor ?? "").split("|");
    const q = sync && !page ? `syncToken=${encodeURIComponent(sync)}` : `timeMin=${encodeURIComponent(new Date(Date.now() - 30 * 86400_000).toISOString())}&singleEvents=true${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`;
    let json: Record<string, unknown>;
    try {
      json = await call(`https://www.googleapis.com/calendar/v3/calendars/${cal}/events?maxResults=250&showDeleted=true&${q}`, { token: auth.accessToken });
    } catch (e) {
      // An expired sync token means "start over" (Google's documented behavior).
      if (e instanceof ProviderError && e.kind === "gone") return { items: [], cursor: null, more: true };
      throw e;
    }
    const items = ((json.items as Record<string, unknown>[] | undefined) ?? []).map((ev) => {
      const start = ev.start as { date?: string; dateTime?: string } | undefined;
      const end = ev.end as { date?: string; dateTime?: string } | undefined;
      return {
        externalId: String(ev.id),
        url: iso(ev.htmlLink),
        updatedAt: ms(ev.updated),
        deleted: ev.status === "cancelled",
        values: { title: String(ev.summary ?? "(no title)"), start: start?.dateTime ?? start?.date ?? null, end: end?.dateTime ?? end?.date ?? null, location: String(ev.location ?? ""), status: String(ev.status ?? "confirmed"), url: iso(ev.htmlLink) },
      };
    });
    const next = json.nextPageToken as string | undefined;
    return { items, cursor: next ? `${sync ?? ""}|${next}` : ((json.nextSyncToken as string | undefined) ?? null), more: !!next };
  }
  if (p.id === "google_drive" && object === "files") {
    const folder = (config.folderId ?? "").trim();
    if (!/^[A-Za-z0-9_-]{5,100}$/.test(folder)) throw new MaxError("VALIDATION", "That doesn't look like a Drive folder ID.");
    const [after, page] = (cursor ?? "").split("|");
    const q = `'${folder}' in parents and trashed = false${after ? ` and modifiedTime > '${after}'` : ""}`;
    const json = await call(`https://www.googleapis.com/drive/v3/files?pageSize=100&orderBy=modifiedTime&fields=${encodeURIComponent("nextPageToken,files(id,name,mimeType,webViewLink,modifiedTime,owners(displayName))")}&q=${encodeURIComponent(q)}${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`, { token: auth.accessToken });
    const files = (json.files as Record<string, unknown>[] | undefined) ?? [];
    const items = files.map((f) => ({
      externalId: String(f.id),
      url: iso(f.webViewLink),
      updatedAt: ms(f.modifiedTime),
      values: { title: String(f.name ?? "Untitled"), type: mimeLabel(String(f.mimeType ?? "")), owner: ((f.owners as { displayName: string }[] | undefined) ?? [])[0]?.displayName ?? "", modified: iso(f.modifiedTime), url: iso(f.webViewLink) },
    }));
    const next = json.nextPageToken as string | undefined;
    const newest = files.map((f) => String(f.modifiedTime)).sort().at(-1) ?? after ?? "";
    return { items, cursor: next ? `${after ?? ""}|${next}` : newest || null, more: !!next };
  }
  if (p.id === "gmail" && object === "messages") {
    // Gmail's `gmail.metadata` scope forbids the `q` parameter on messages.list, so resolve
    // user filters like `is:starred`, `in:inbox`, `is:unread`, `is:important`, or `label:<name>`
    // into `labelIds` and apply the cursor/30-day cutoff on each message's `internalDate`.
    const raw = (config.query?.trim() || "is:starred").slice(0, 200);
    const SYSTEM_LABELS: Record<string, string> = {
      "is:starred": "STARRED",
      starred: "STARRED",
      "in:inbox": "INBOX",
      inbox: "INBOX",
      "is:unread": "UNREAD",
      unread: "UNREAD",
      "is:important": "IMPORTANT",
      important: "IMPORTANT",
      "in:sent": "SENT",
      sent: "SENT",
      "in:drafts": "DRAFT",
      drafts: "DRAFT",
      "category:primary": "CATEGORY_PRIMARY",
      "category:updates": "CATEGORY_UPDATES",
    };
    const tokens = raw.split(/\s+/).filter(Boolean);
    const labelIds: string[] = [];
    const customNames: string[] = [];
    for (const tok of tokens) {
      const lower = tok.toLowerCase();
      if (SYSTEM_LABELS[lower]) {
        labelIds.push(SYSTEM_LABELS[lower]);
      } else if (lower.startsWith("label:")) {
        const name = tok.slice(6).replace(/^"|"$/g, "").trim();
        if (name) customNames.push(name.toLowerCase());
      } else if (!lower.includes(":")) {
        customNames.push(lower);
      }
    }
    if (customNames.length > 0) {
      const labelsRes = await call("https://gmail.googleapis.com/gmail/v1/users/me/labels", { token: auth.accessToken });
      const allLabels = (labelsRes.labels as { id?: string; name?: string }[] | undefined) ?? [];
      for (const wanted of customNames) {
        const match = allLabels.find((l) => l.id?.toLowerCase() === wanted || l.name?.toLowerCase() === wanted);
        if (match?.id) labelIds.push(match.id);
      }
    }
    const uniqueLabels = [...new Set(labelIds.length > 0 ? labelIds : ["STARRED"])];
    const params = new URLSearchParams({ maxResults: "50" });
    for (const id of uniqueLabels) params.append("labelIds", id);
    const list = await call(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`, { token: auth.accessToken });
    const cutoff = cursor ? Number(cursor) : Date.now() - 30 * 86_400_000;
    const items: ExternalItem[] = [];
    let newest = Number(cursor ?? 0);
    for (const m of ((list.messages as { id: string }[] | undefined) ?? []).slice(0, 50)) {
      const msg = await call(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`, { token: auth.accessToken });
      const at = Number(msg.internalDate ?? 0);
      if (at && cutoff && at < cutoff) break;
      const headers = ((msg.payload as { headers?: { name: string; value: string }[] } | undefined)?.headers ?? []).reduce<Record<string, string>>((acc, h) => ({ ...acc, [h.name.toLowerCase()]: h.value }), {});
      newest = Math.max(newest, at);
      const url = `https://mail.google.com/mail/#all/${encodeURIComponent(String(msg.threadId ?? m.id))}`;
      items.push({ externalId: m.id, url, updatedAt: at || null, values: { title: headers.subject || "(no subject)", from: headers.from ?? "", received: at ? new Date(at).toISOString() : null, url } });
    }
    return { items, cursor: newest ? String(newest) : cursor, more: false };
  }
  if (p.id === "plain" && object === "threads") {
    const d = await plainQuery(auth.accessToken!, "query($after: String) { threads(first: 50, after: $after, filters: { statuses: [TODO, SNOOZED, DONE] }) { edges { node { id title status priority updatedAt { iso8601 } customer { fullName } } } pageInfo { endCursor hasNextPage } } }", { after: cursor });
    const t = d.threads as { edges: { node: Record<string, unknown> }[]; pageInfo: { endCursor: string | null; hasNextPage: boolean } };
    const ws = auth.meta.workspaceId;
    const items = t.edges.map(({ node }) => {
      const url = ws ? `https://app.plain.com/workspace/${ws}/thread/${node.id}` : null;
      return {
        externalId: String(node.id),
        url,
        updatedAt: ms((node.updatedAt as { iso8601?: string } | undefined)?.iso8601),
        values: { title: String(node.title ?? "Thread"), status: String(node.status ?? "TODO"), priority: ["Urgent", "High", "Normal", "Low"][Number(node.priority ?? 2)] ?? "Normal", customer: String((node.customer as { fullName?: string } | undefined)?.fullName ?? ""), updated: (node.updatedAt as { iso8601?: string } | undefined)?.iso8601 ?? null, url },
      };
    });
    // Plain has no "changed since": walk every page, then start over on the next run.
    return { items, cursor: t.pageInfo.hasNextPage ? t.pageInfo.endCursor : null, more: t.pageInfo.hasNextPage };
  }
  throw new MaxError("VALIDATION", `${p.name} can't sync that.`);
}

/** Writes one Max row to the provider: creates when externalId is null. Returns the provider's id. */
export async function push(p: ProviderDef, object: string, config: Record<string, string>, auth: Auth, externalId: string | null, values: Record<string, unknown>): Promise<{ externalId: string; url: string | null }> {
  if (p.id === "github" && object === "issues") {
    const repo = repoOf(config.repo);
    const body: Record<string, unknown> = {};
    if (typeof values.title === "string" && values.title.trim()) body.title = values.title.slice(0, 256);
    if (values.state === "open" || values.state === "closed") body.state = values.state;
    if (Array.isArray(values.labels)) body.labels = values.labels.map(String).slice(0, 50);
    if (!externalId && !body.title) throw new ProviderError("A new issue needs a title.", "failed");
    const r = externalId ? await call(`${GH}/repos/${repo}/issues/${encodeURIComponent(externalId)}`, { token: auth.accessToken, method: "PATCH", body, headers: ghHeaders }) : await call(`${GH}/repos/${repo}/issues`, { token: auth.accessToken, body, headers: ghHeaders });
    return { externalId: String(r.number), url: iso(r.html_url) };
  }
  if (p.id === "google_calendar" && object === "events") {
    const cal = encodeURIComponent(config.calendarId?.trim() || "primary");
    const when = (v: unknown) => (typeof v === "string" && v ? (v.includes("T") ? { dateTime: new Date(v).toISOString() } : { date: v.slice(0, 10) }) : undefined);
    const start = when(values.start);
    let end = when(values.end);
    if (start && !end) end = "date" in start ? { date: new Date(Date.parse(start.date!) + 86400_000).toISOString().slice(0, 10) } : { dateTime: new Date(Date.parse(start.dateTime!) + 3600_000).toISOString() };
    const body: Record<string, unknown> = { ...(typeof values.title === "string" ? { summary: values.title } : {}), ...(start ? { start, end } : {}), ...(typeof values.location === "string" ? { location: values.location } : {}) };
    if (!externalId && !start) throw new ProviderError("A new event needs a start date.", "failed");
    const r = externalId ? await call(`https://www.googleapis.com/calendar/v3/calendars/${cal}/events/${encodeURIComponent(externalId)}`, { token: auth.accessToken, method: "PATCH", body }) : await call(`https://www.googleapis.com/calendar/v3/calendars/${cal}/events`, { token: auth.accessToken, body });
    return { externalId: String(r.id), url: iso(r.htmlLink) };
  }
  if (p.id === "plain" && object === "threads" && externalId) {
    const done = values.status === "DONE";
    await plainQuery(auth.accessToken!, done ? "mutation($id: ID!) { markThreadAsDone(input: { threadId: $id }) { error { message } } }" : "mutation($id: ID!) { markThreadAsTodo(input: { threadId: $id }) { error { message } } }", { id: externalId });
    return { externalId, url: null };
  }
  throw new ProviderError(`${p.name} can't be changed from Max.`, "failed");
}

/** Posts a short message to Slack or Teams (supports both Workflows webhook and Microsoft Graph OAuth). */
export async function post(p: ProviderDef, auth: Auth, text: string, link: string | null) {
  if (p.id === "teams" && auth.accessToken && auth.meta.teamId && auth.meta.channelId) {
    const content = link ? `${text}<br/><a href="${link}">Open in Max</a>` : text;
    await call(`https://graph.microsoft.com/v1.0/teams/${encodeURIComponent(auth.meta.teamId)}/channels/${encodeURIComponent(auth.meta.channelId)}/messages`, {
      token: auth.accessToken,
      body: { body: { contentType: "html", content } },
    });
    return;
  }
  const url = auth.webhookUrl;
  if (!url) throw new ProviderError("This connection has no channel.", "auth");
  checkWebhook(p, url);
  const line = link ? `${text}\n${link}` : text;
  if (p.id === "slack") await call(url, { body: { text: link ? `${text} — <${link}|Open in Max>` : text } }).catch((e) => (e instanceof ProviderError && /ok|invalid JSON/i.test(e.message) ? null : Promise.reject(e)));
  else await call(url, { body: { type: "message", attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", content: { type: "AdaptiveCard", version: "1.4", body: [{ type: "TextBlock", text: line, wrap: true }] } }] } });
}

/** Slack/Teams addresses must be on the provider's own hosts. */
export function checkWebhook(p: ProviderDef, raw: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new MaxError("VALIDATION", "That isn't a web address.");
  }
  const host = u.hostname.toLowerCase();
  const webhookDef = p.auth.kind === "webhook" ? p.auth : p.altAuth?.kind === "webhook" ? p.altAuth : null;
  const ok = u.protocol === "https:" && !u.username && !u.password && (p.id === "slack" ? host === "hooks.slack.com" : !!webhookDef && webhookDef.hosts.test(host));
  if (!ok) throw new MaxError("VALIDATION", p.id === "slack" ? "Use a Slack incoming webhook address (https://hooks.slack.com/…)." : "Use the Teams Workflows webhook address.");
  return u.toString();
}

function repoOf(raw: string | undefined) {
  const repo = (raw ?? "").trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/$/, "");
  if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repo)) throw new MaxError("VALIDATION", "Write the repository as owner/name.");
  return repo;
}

function mimeLabel(m: string) {
  const known: Record<string, string> = { "application/vnd.google-apps.document": "Doc", "application/vnd.google-apps.spreadsheet": "Sheet", "application/vnd.google-apps.presentation": "Slides", "application/vnd.google-apps.folder": "Folder", "application/pdf": "PDF", "application/vnd.google-apps.form": "Form" };
  return known[m] ?? (m.startsWith("image/") ? "Image" : m.startsWith("video/") ? "Video" : "File");
}
