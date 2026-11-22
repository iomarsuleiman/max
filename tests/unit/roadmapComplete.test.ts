import { describe, expect, it } from "vitest";
import { MemoryDb } from "@/lib/domain/memoryDb";
import { execute } from "@/lib/domain/ops";
import * as conn from "@/lib/domain/connections";
import * as flows from "@/lib/domain/connections/flows";
import * as providers from "@/lib/domain/connections/providers";
import { parseKey, seal } from "@/lib/domain/connections/crypto";
import { runStep } from "@/lib/domain/connections/steps";
import { applyRetention } from "@/lib/domain/retention";
import { runAsApp } from "@/lib/domain/appRunner";
import { sha256 } from "@/lib/domain/connections/crypto";
import * as orgs from "@/lib/domain/organizations";
import * as orgAdmin from "@/lib/domain/orgAdmin";
import * as admin from "@/lib/domain/admin";

const TEST_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1)).toString("base64");
const actor = { id: "user_1", name: "Omar", image: null, email: "omar@acme.com", emailVerified: true };
const alice = { id: "user_2", name: "Alice", image: null, email: "alice@acme.com", emailVerified: true };

function makeHost(db: MemoryDb): flows.Host {
  return {
    step: (name, args) => runStep(db, name, args as never, 1_700_000_000_000) as never,
    env: { MAX_CONNECTIONS_KEY: TEST_KEY, MAX_TEAMS_CLIENT_ID: "tid", MAX_TEAMS_CLIENT_SECRET: "tsec" },
    key: parseKey(TEST_KEY),
    site: "https://max.chaos.fail",
  };
}

describe("roadmap 100% completion", () => {
  it("supports multi-branch automations, external event triggers, provider actions, inbox provider events, presets, manual field mapping, and disconnect retention", async () => {
    const db = new MemoryDb();
    const now = 1_700_000_000_000;
    const ctx = { db, storage: null, ownerId: actor.id, now, source: "ui" as const, actor: { id: actor.id, name: actor.name, image: null }, outbox: { queued: 0 } };

    // 1. Catalog exposes presets, status notices, changelogs, and Teams OAuth + webhook altAuth
    const cat = conn.catalog({ MAX_CONNECTIONS_KEY: TEST_KEY, MAX_TEAMS_CLIENT_ID: "tid", MAX_TEAMS_CLIENT_SECRET: "tsec" });
    expect(cat.presets.some((p) => p.id === "github_issues_to_tasks")).toBe(true);
    expect(cat.presets.some((p) => p.id === "deadlines_to_calendar")).toBe(true);
    const teamsDef = cat.providers.find((p) => p.id === "teams")!;
    expect(teamsDef.auth).toBe("oauth");
    expect(teamsDef.alt?.kind).toBe("webhook");
    expect(teamsDef.ready).toBe(true);
    expect(teamsDef.status.state).toBe("operational");
    expect(teamsDef.changelog.length).toBeGreaterThan(0);

    // 2. Create database with custom columns + manual field mapping
    const { database } = (await execute("databases.create", { title: "Eng Tasks" }, ctx)) as { database: { _id: string } };
    const { property: customCol } = (await execute("properties.add", { databaseId: database._id, name: "GH State", type: "select", options: [{ name: "open" }, { name: "closed" }] }, ctx)) as { property: { id: string } };
    const { property: prioCol } = (await execute("properties.add", { databaseId: database._id, name: "Priority", type: "select", options: [{ name: "High" }, { name: "Low" }] }, ctx)) as { property: { id: string } };
    const { property: noteCol } = (await execute("properties.add", { databaseId: database._id, name: "Note", type: "text" }, ctx)) as { property: { id: string } };

    // Add a fake GitHub connection
    const ghSecret = await seal(parseKey(TEST_KEY), JSON.stringify({ accessToken: "ghp_test", refreshToken: null, webhookUrl: null }));
    const { connection: ghConn } = await conn.addKeyConnection(db, actor, { provider: "github", workspace: null, secret: ghSecret, account: "@omar", meta: {}, authKind: "token" }, now);

    // Create sync with manual field mapping (state -> customCol)
    const { sync } = await conn.createSync(
      db,
      actor,
      {
        connectionId: ghConn.id,
        object: "issues",
        direction: "two_way",
        config: { repo: "acme/app" },
        databaseId: database._id,
        fields: ["title", "state"],
        customFieldMap: [{ field: "state", propertyId: customCol.id }],
        notifyInbox: true,
      },
      now,
    );
    expect(sync.fieldMap.find((m) => m.field === "state")?.propertyId).toBe(customCol.id);

    // 3. Multi-branch automation + external_event trigger + provider_action
    const highOpt = (await db.get("pages", database._id))!.properties!.find((p) => p.id === prioCol.id)!.options!.find((o) => o.name === "High")!.id;
    const lowOpt = (await db.get("pages", database._id))!.properties!.find((p) => p.id === prioCol.id)!.options!.find((o) => o.name === "Low")!.id;

    await execute(
      "automations.save",
      {
        databaseId: database._id,
        automation: {
          name: "Route by priority",
          enabled: true,
          trigger: { type: "created" },
          conditions: [{ propertyId: prioCol.id, operator: "is", value: highOpt }],
          actions: [{ type: "set", propertyId: noteCol.id, value: "Urgent!" }],
          branches: [
            {
              name: "Low branch",
              conditions: [{ propertyId: prioCol.id, operator: "is", value: lowOpt }],
              actions: [{ type: "set", propertyId: noteCol.id, value: "Backlog" }],
            },
          ],
          elseActions: [{ type: "set", propertyId: noteCol.id, value: "Default" }],
        },
      },
      ctx,
    );

    const { record: rLow } = (await execute("records.create", { databaseId: database._id, title: "Minor typo", values: { [prioCol.id]: lowOpt } }, ctx)) as { record: { _id: string } };
    expect((await db.get("pages", rLow._id))?.values?.[noteCol.id]).toBe("Backlog");

    // External event trigger + outbound provider_action
    await execute(
      "automations.save",
      {
        databaseId: database._id,
        automation: {
          name: "On GitHub issue arrived",
          enabled: true,
          trigger: { type: "external_event", provider: "github", event: "created" },
          actions: [
            { type: "set", propertyId: noteCol.id, value: "From GitHub" },
            { type: "provider_action", connectionId: ghConn.id, action: "github_create_issue", config: { repo: "acme/mirror" } },
          ],
        },
      },
      ctx,
    );

    // Pull a new GitHub issue -> fires external_event automation + queues provider_action + notifies inbox!
    const pulled = await conn.applyPull(db, { syncId: sync.id, items: [{ externalId: "42", url: "https://github.com/acme/app/issues/42", updatedAt: now, values: { title: "Fix login", state: "open" } }], cursor: null }, now);
    expect(pulled.created).toBe(1);
    const links = await db.list("externalLinks", actor.id);
    const syncedRow = (await db.get("pages", links[0].recordId))!;
    expect(syncedRow.values?.[noteCol.id]).toBe("From GitHub");

    // Provider event arrived in Inbox
    const inbox = await db.list("notifications", actor.id);
    expect(inbox.some((n) => n.kind === "apps" && n.title.includes("Fix login"))).toBe(true);

    // Outbound provider_action was queued and delivers via providers.push
    const posts = await db.list("connectionPosts", actor.id);
    expect(posts.some((p) => p.kind === "action" && p.action === "github_create_issue")).toBe(true);
    let pushedToMirror = false;
    providers.setFetcher(async (url) => {
      if (String(url).includes("/repos/acme/mirror/issues")) pushedToMirror = true;
      return new Response(JSON.stringify({ number: 99, html_url: "https://github.com/acme/mirror/issues/99" }), { status: 201 });
    });
    await flows.deliverPosts(makeHost(db));
    providers.setFetcher(null);
    expect(pushedToMirror).toBe(true);

    // 4. Disconnect with 7-day retention -> row stays until 7 days pass, then applyRetention moves it to trash
    await execute("settings.update", { displayName: "Omar" }, ctx);
    const disc = await conn.disconnect(db, actor, ghConn.id, false, now, 7);
    expect(disc.scheduledForCleanup).toBe(1);
    expect((await db.get("pages", syncedRow._id))?.archivedAt).toBeNull();
    await applyRetention(db, null, now + 8 * 86_400_000);
    expect((await db.get("pages", syncedRow._id))?.archivedAt).not.toBeNull();
  });

  it("supports saved dashboard layouts, wiki owner/reviewer roles, department home pages, offboarding checklist, org-wide app quotas, enterprise SSO/MFA, and platform admin growth + access investigation", async () => {
    const db = new MemoryDb();
    const now = 1_700_000_000_000;
    const personalCtx = { db, storage: null, ownerId: actor.id, now, source: "ui" as const, actor: { id: actor.id, name: actor.name, image: null } };

    // 1. Saved dashboard layout per person
    await execute("settings.update", { dashboardLayout: { sections: ["overdue", "reviews", "announcements"], hidden: ["nodate"], columns: 1 } }, personalCtx);
    const { settings } = (await execute("settings.get", {}, personalCtx)) as { settings: { dashboardLayout?: { columns?: number; hidden: string[] } } };
    expect(settings.dashboardLayout?.columns).toBe(1);
    expect(settings.dashboardLayout?.hidden).toEqual(["nodate"]);

    // 2. Create organization + invite Alice
    await orgs.setAccountOrganizations(db, actor, actor.id, true, now);
    const { id: orgId } = await orgs.createOrganization(db, actor, { name: "Acme Corp" }, now);
    const inv = await orgs.inviteMembers(db, actor, orgId, ["alice@acme.com"], "member", now);
    expect(inv.invited).toHaveLength(1);
    const inviteRow = (await db.list("orgInvites", orgId))[0];
    await orgs.acceptInvite(db, alice, inviteRow._id, now);

    // 3. Department home pages
    await orgAdmin.setMemberProfile(db, actor, orgId, alice.id, { department: "Engineering", title: "Staff Engineer" }, now);
    const home = await orgAdmin.createDepartmentHome(db, null, actor, orgId, "Engineering", now);
    expect(home.created).toBe(true);
    const dir = await orgAdmin.directory(db, actor, orgId);
    expect(dir.departmentHomes.Engineering?.pageId).toBe(home.pageId);

    // 4. Wiki document owner & reviewer roles
    const orgCtx = { db, storage: null, ownerId: orgId, now, source: "ui" as const, org: { role: "owner" as const }, actor: { id: actor.id, name: actor.name, image: null } };
    const { page: wiki } = (await execute("pages.create", { title: "Security Handbook" }, orgCtx)) as { page: { _id: string } };
    await execute("pages.verify", { id: wiki._id, days: 90, ownerId: alice.id, reviewerId: actor.id }, orgCtx);
    const staleRes = (await execute("pages.stale", { includeAllVerified: true }, orgCtx)) as { pages: { ownerId: string; reviewerId: string }[]; summary: { withReviewer: number } };
    expect(staleRes.pages[0].ownerId).toBe(alice.id);
    expect(staleRes.pages[0].reviewerId).toBe(actor.id);
    expect(staleRes.summary.withReviewer).toBe(1);

    // 5. Enterprise SSO & Admin MFA policies
    const sso = { enabled: true, provider: "okta", domain: "acme.com", enforced: false, clerkOrgId: "org_clerk_1" } as const;
    await expect(orgs.setPolicies(db, actor, orgId, { requireAdminMfa: true }, now)).rejects.toThrow("MFA enforcement requires session verification.");
    await expect(orgs.setPolicies(db, actor, orgId, { sso: { ...sso, enforced: true } }, now)).rejects.toThrow("SSO enforcement requires session verification.");
    const pol = await orgs.setPolicies(db, actor, orgId, { requireAdminMfa: false, sso }, now);
    expect(pol.policies.requireAdminMfa).toBe(false);
    expect(pol.policies.sso?.enforced).toBe(false);
    expect(pol.policies.sso?.provider).toBe("okta");

    // 6. Org-wide app API quota enforcement (orgRatePerMinute = 1)
    await conn.setAppPolicy(db, actor, orgId, { orgRatePerMinute: 1, orgDailyQuota: 10 }, now);
    const rawToken = `maxi_${"a".repeat(48)}`;
    const intId = await db.insert("integrations", { ownerId: actor.id, name: "Bot", description: "Test", icon: null, website: null, scopes: ["read_content"], redirectUris: ["https://example.com/cb"], webhookUrl: null, events: [], clientSecretHash: "h", signingSecret: "s", status: "private", reviewNote: null, createdAt: now, updatedAt: now });
    await db.insert("installations", { ownerId: orgId, integrationId: intId, installedBy: actor.id, scopes: ["read_content"], tokenHash: await sha256(rawToken), tokenPrefix: "maxi_aaa", codeHash: null, codeExpiresAt: null, redirectUri: null, revokedAt: null, lastUsedAt: null, createdAt: now });
    await runAsApp(db, null, rawToken, "pages.tree", {}, now);
    await expect(runAsApp(db, null, rawToken, "pages.tree", {}, now)).rejects.toThrow(/Organization API limit reached/i);
    const policyState = await conn.appPolicy(db, orgId, now);
    expect(policyState.orgRatePerMinute).toBe(1);
    expect(policyState.orgDailyQuota).toBe(10);
    expect(policyState.usedThisMinute).toBe(1);
    expect(policyState.usedToday).toBe(1);

    // 7. Offboarding checklist + handover on removeMember
    const checklist = await orgAdmin.offboardingChecklist(db, actor, orgId, alice.id);
    expect(checklist.ownedDocs).toHaveLength(1);
    expect(checklist.ownedDocs[0].id).toBe(wiki._id);
    await orgs.removeMember(db, actor, orgId, alice.id, now, actor.id);
    expect((await db.get("pages", wiki._id))?.verification?.ownerId).toBe(actor.id);

    // 8. Platform admin Growth dashboard + Access investigation
    const growth = await admin.adminGrowth(db, now);
    expect(growth.kpis.totalOrgs).toBe(1);
    expect(growth.series.signups).toHaveLength(12);
    const investigation = await admin.adminInvestigateAccess(db, { orgId, pageId: wiki._id });
    expect(investigation.page?.id).toBe(wiki._id);
    expect(investigation.entries?.some((e) => e.accountId === actor.id && e.why.includes("Owner"))).toBe(true);
  });
});
