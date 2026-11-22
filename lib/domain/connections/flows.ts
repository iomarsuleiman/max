/**
 * The network half of connections: OAuth exchange, token refresh, running a sync, posting to
 * Slack/Teams. Each flow talks to the database only through `host.step(name, args)`, so the
 * same code runs in a Convex action (steps are internal mutations) and in local mode (steps run
 * under the local write lock). Provider calls never happen inside a database transaction.
 */
import { MaxError } from "../errors";
import { open, pkce, randomToken, seal, sha256 } from "./crypto";
import * as providers from "./providers";
import { ProviderError, type Auth, type ProviderDef } from "./providers";

export const STEP_NAMES = ["beginOAuth", "takePending", "finishOAuth", "addKeyConnection", "leaseRun", "saveTokens", "markConnection", "applyPull", "pendingPushes", "recordPush", "finishRun", "dueSyncs", "duePosts", "markPost", "loadConnectionFor"] as const;
export type StepName = (typeof STEP_NAMES)[number];

export interface Host {
  step<T = unknown>(name: StepName, args: Record<string, unknown>): Promise<T>;
  env: Record<string, string | undefined>;
  /** MAX_CONNECTIONS_KEY, parsed. */
  key: Uint8Array;
  /** Max's own address, for OAuth redirects and links in posts. */
  site: string;
}

interface Secret {
  accessToken: string | null;
  refreshToken: string | null;
  webhookUrl: string | null;
}

export const callbackUrl = (site: string) => `${site.replace(/\/$/, "")}/api/connections/callback`;

/** Starts a sign-in with the provider: returns the address to send the person to. */
export async function startOAuth(host: Host, actor: { id: string; name?: string | null }, input: { provider: string; workspace: string | null; shared?: boolean; reconnect?: string | null; browserBinding: string }) {
  const p = providers.provider(input.provider);
  if (p.auth.kind !== "oauth") throw new MaxError("VALIDATION", `${p.name} connects with a key.`);
  const client = providers.oauthClient(host.env, p.auth.env);
  if (!client) throw new MaxError("CONFLICT", `${p.name} isn't set up on this Max server yet (MAX_${p.auth.env}_CLIENT_ID and _SECRET).`);
  if (!/^[a-f0-9]{64}$/.test(input.browserBinding)) throw new MaxError("VALIDATION", "Connect from a Max browser session.");
  const { browserBinding, ...connection } = input;
  const state = randomToken(24);
  const { verifier, challenge } = await pkce();
  await host.step("beginOAuth", { actor, input: { ...connection, state, browserBindingHash: await sha256(browserBinding), verifierSealed: await seal(host.key, verifier) } });
  const url = new URL(p.auth.authorizeUrl);
  url.searchParams.set("client_id", client.id);
  url.searchParams.set("redirect_uri", callbackUrl(host.site));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", p.auth.scopes.join(p.id === "github" || p.id === "slack" ? "," : " "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  for (const [k, v] of Object.entries(p.auth.extra ?? {})) url.searchParams.set(k, v);
  return { url: url.toString(), state };
}

/** The provider redirected back: exchange the code (with the PKCE verifier) and store the tokens. */
export async function completeOAuth(host: Host, input: { state: string; code: string; accountId: string; browserBinding: string }) {
  const pending = await host.step<{ id: string; provider: string; verifier: string; ownerId: string }>("takePending", { state: input.state, accountId: input.accountId, browserBindingHash: await sha256(input.browserBinding) });
  const p = providers.provider(pending.provider);
  if (p.auth.kind !== "oauth") throw new MaxError("VALIDATION", "Unexpected sign-in.");
  const client = providers.oauthClient(host.env, p.auth.env);
  if (!client) throw new MaxError("INTERNAL", `${p.name} isn't set up on this server.`);
  const t = await providers.tokenRequest(p, client, { grant_type: "authorization_code", code: input.code, redirect_uri: callbackUrl(host.site), code_verifier: await open(host.key, pending.verifier) });
  const auth: Auth = { accessToken: t.accessToken, webhookUrl: t.webhookUrl ? providers.checkWebhook(p, t.webhookUrl) : null, meta: t.channel ? { channel: t.channel } : {} };
  const who = await providers.whoami(p, auth);
  const secret = await seal(host.key, JSON.stringify({ accessToken: t.accessToken, refreshToken: t.refreshToken, webhookUrl: auth.webhookUrl } satisfies Secret));
  return host.step<{ id: string; provider: string; ownerId: string }>("finishOAuth", { input: { id: pending.id, secret, expiresAt: t.expiresAt, scopes: t.scopes, account: who.account, meta: { ...auth.meta, ...who.meta } } });
}

/** Connects with a key, token or webhook address, after checking it works. */
export async function connectWithKey(host: Host, actor: { id: string; name?: string | null }, input: { provider: string; workspace: string | null; shared?: boolean; key: string }) {
  const p = providers.provider(input.provider);
  const raw = input.key.trim();
  let auth: Auth;
  let kind: "token" | "webhook";
  const webhookDef = p.auth.kind === "webhook" ? p.auth : p.altAuth?.kind === "webhook" ? p.altAuth : null;
  if (webhookDef) {
    auth = { accessToken: null, webhookUrl: providers.checkWebhook(p, raw), meta: {} };
    kind = "webhook";
  } else {
    const def = p.auth.kind === "token" ? p.auth : p.altAuth?.kind === "token" ? p.altAuth : null;
    if (!def) throw new MaxError("VALIDATION", `${p.name} connects by signing in.`);
    if (!def.pattern.test(raw)) throw new MaxError("VALIDATION", `That doesn't look like a ${def.label.toLowerCase()}.`);
    if (p.id === "slack") {
      auth = { accessToken: null, webhookUrl: providers.checkWebhook(p, raw), meta: {} };
      kind = "webhook";
    } else {
      auth = { accessToken: raw, webhookUrl: null, meta: {} };
      kind = "token";
    }
  }
  let who: { account: string; meta: Record<string, string> };
  try {
    who = kind === "webhook" ? { account: p.id === "slack" ? "Slack channel" : "Teams channel", meta: {} } : await providers.whoami(p, auth);
    if (kind === "webhook") await providers.post(p, auth, "Max is connected. Updates you choose will appear here.", null);
  } catch (e) {
    throw new MaxError("VALIDATION", `${p.name} didn't accept that: ${e instanceof Error ? e.message : "unknown error"}.`);
  }
  const secret = await seal(host.key, JSON.stringify({ accessToken: auth.accessToken, refreshToken: null, webhookUrl: auth.webhookUrl } satisfies Secret));
  return host.step("addKeyConnection", { actor, input: { provider: p.id, workspace: input.workspace, shared: input.shared, secret, account: who.account, meta: who.meta, authKind: kind } });
}

/** Opens a connection's secret, refreshing an expiring Google token first. */
async function authFor(host: Host, p: ProviderDef, conn: { id: string; secret: string | null; expiresAt: number | null; meta: Record<string, string> }): Promise<Auth> {
  if (!conn.secret) throw new ProviderError("This connection has no credentials.", "auth");
  const s = JSON.parse(await open(host.key, conn.secret)) as Secret;
  if (p.auth.kind === "oauth" && p.auth.refreshes && conn.expiresAt && conn.expiresAt < Date.now() + 60_000) {
    const client = providers.oauthClient(host.env, p.auth.env);
    if (!client || !s.refreshToken) throw new ProviderError("The sign-in expired. Reconnect to continue.", "auth");
    const t = await providers.tokenRequest(p, client, { grant_type: "refresh_token", refresh_token: s.refreshToken });
    const next: Secret = { ...s, accessToken: t.accessToken, refreshToken: t.refreshToken ?? s.refreshToken };
    await host.step("saveTokens", { input: { id: conn.id, secret: await seal(host.key, JSON.stringify(next)), expiresAt: t.expiresAt } });
    return { accessToken: next.accessToken, webhookUrl: next.webhookUrl, meta: conn.meta };
  }
  return { accessToken: s.accessToken, webhookUrl: s.webhookUrl, meta: conn.meta };
}

/** A first page from the provider, without saving anything: the import preview. */
export async function preview(host: Host, actor: { id: string }, input: { connectionId: string; object: string; config: Record<string, string> }) {
  const conn = await host.step<{ id: string; provider: string; secret: string | null; expiresAt: number | null; meta: Record<string, string> }>("loadConnectionFor", { actor, id: input.connectionId });
  const p = providers.provider(conn.provider);
  try {
    const auth = await authFor(host, p, conn);
    const page = await providers.pull(p, input.object, input.config, auth, null);
    return { items: page.items.slice(0, 20).map((i) => ({ externalId: i.externalId, values: i.values, url: i.url })), more: page.more || page.items.length > 20, total: page.items.length };
  } catch (e) {
    if (e instanceof ProviderError) throw new MaxError("VALIDATION", `${p.name}: ${e.message}`);
    throw e;
  }
}

/**
 * One run: pull changes (up to a few pages), apply them, push Max's changes back, record the run.
 * Errors are recorded on the sync and connection, never thrown at the scheduler.
 */
export async function runSync(host: Host, syncId: string, trigger: "schedule" | "manual" | "hook" = "schedule") {
  const startedAt = Date.now();
  const lease = await host.step<{ sync: { id: string; provider: string; object: string; config: Record<string, string>; cursor: string | null; direction: string }; connection: { id: string; secret: string; expiresAt: number | null; meta: Record<string, string> } } | null>("leaseRun", { syncId });
  if (!lease) return { ran: false };
  const p = providers.provider(lease.sync.provider);
  const totals = { created: 0, updated: 0, pushed: 0, conflicts: 0 };
  let more = false;
  try {
    const auth = await authFor(host, p, lease.connection);
    if (lease.sync.direction !== "export") {
      let cursor = lease.sync.cursor;
      for (let page = 0; page < 5; page++) {
        const r = await providers.pull(p, lease.sync.object, lease.sync.config, auth, cursor);
        const applied = await host.step<{ created: number; updated: number; conflicts: number }>("applyPull", { input: { syncId, items: r.items, cursor: r.cursor } });
        totals.created += applied.created;
        totals.updated += applied.updated;
        totals.conflicts += applied.conflicts;
        cursor = r.cursor;
        more = r.more;
        if (!r.more) break;
      }
    }
    if (lease.sync.direction !== "import") {
      const pushes = await host.step<{ recordId: string; linkId: string | null; externalId: string | null; values: Record<string, unknown>; maxHash: string }[]>("pendingPushes", { syncId });
      for (const x of pushes) {
        const r = await providers.push(p, lease.sync.object, lease.sync.config, auth, x.externalId, x.values);
        await host.step("recordPush", { input: { syncId, recordId: x.recordId, linkId: x.linkId, externalId: r.externalId, url: r.url, maxHash: x.maxHash, values: x.values } });
        totals.pushed++;
      }
    }
    await host.step("markConnection", { input: { id: lease.connection.id, ok: true } });
    await host.step("finishRun", { input: { syncId, startedAt, trigger, ...totals, error: null, more } });
    return { ran: true, ...totals };
  } catch (e) {
    const kind = e instanceof ProviderError ? e.kind : "failed";
    const message = e instanceof Error ? e.message : "Sync failed";
    await host.step("markConnection", { input: { id: lease.connection.id, ok: false, kind, error: message } }).catch(() => undefined);
    await host.step("finishRun", { input: { syncId, startedAt, trigger, ...totals, error: message, errorKind: kind, more: false } }).catch(() => undefined);
    return { ran: true, error: message, ...totals };
  }
}

/** Everything due: a few syncs, then waiting posts. Called every few minutes. */
export async function tick(host: Host) {
  const ids = await host.step<string[]>("dueSyncs", {});
  for (const id of ids) await runSync(host, id, "schedule");
  const posted = await deliverPosts(host);
  return { syncs: ids.length, posted };
}

export async function deliverPosts(host: Host) {
  const due = await host.step<
    {
      id: string;
      text: string;
      pageId: string;
      kind?: "post" | "action";
      action?: "github_create_issue" | "calendar_create_event" | "plain_mark_done";
      payload?: Record<string, unknown>;
      connection: { id: string; provider: string; secret: string; expiresAt?: number | null; meta: Record<string, string> } | null;
    }[]
  >("duePosts", {});
  for (const m of due) {
    if (!m.connection) {
      await host.step("markPost", { input: { id: m.id, ok: false, error: "Connection unavailable" } });
      continue;
    }
    const p = providers.provider(m.connection.provider);
    try {
      const auth = await authFor(host, p, { ...m.connection, expiresAt: m.connection.expiresAt ?? null });
      if (m.kind === "action" && m.action) {
        const cfg = (m.payload?.config as Record<string, string> | undefined) ?? {};
        const values = (m.payload?.values as Record<string, unknown> | undefined) ?? {};
        const externalId = typeof m.payload?.externalId === "string" ? m.payload.externalId : null;
        if (m.action === "github_create_issue") {
          await providers.push(p, "issues", cfg, auth, null, { title: m.text, ...values });
        } else if (m.action === "calendar_create_event") {
          await providers.push(p, "events", cfg, auth, null, { title: m.text, ...values });
        } else if (m.action === "plain_mark_done") {
          if (!externalId) throw new ProviderError("No Plain thread ID linked to this row.", "failed");
          await providers.push(p, "threads", cfg, auth, externalId, { status: "DONE" });
        }
      } else {
        await providers.post(p, auth, m.text, `${host.site.replace(/\/$/, "")}/p/${m.pageId}`);
      }
      await host.step("markPost", { input: { id: m.id, ok: true, error: null } });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Failed";
      await host.step("markPost", { input: { id: m.id, ok: false, error: message } });
      await host.step("markConnection", { input: { id: m.connection.id, ok: false, kind: e instanceof ProviderError ? e.kind : "failed", error: message } }).catch(() => undefined);
    }
  }
  return due.length;
}
