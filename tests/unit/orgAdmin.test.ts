import { describe, expect, it } from "vitest";
import { setup } from "./harness";
import { execute } from "@/lib/domain/ops";
import { resolveScope } from "@/lib/domain/workspaces";
import * as orgs from "@/lib/domain/organizations";
import * as admin from "@/lib/domain/orgAdmin";
import { setOrgLimits } from "@/lib/domain/admin";

const person = (id: string): orgs.OrgActor => ({ id, name: id, image: null, email: `${id}@example.com`, emailVerified: true });

describe("running an organization", () => {
  it("grants custom-role powers, explains access, brings pages in, adds templates and enforces quotas", async () => {
    const h = setup();
    let clock = Date.UTC(2026, 10, 21);
    const now = () => (clock += 1000);
    const op = async <T = any>(who: string, ws: string | undefined, name: string, args: Record<string, unknown> = {}) => {
      const scope = await resolveScope(h.db, who, ws);
      const ctx = { db: h.db, storage: h.storage, ownerId: scope.ownerId, now: now(), source: "ui" as const, ...(scope.org ? { org: { role: scope.org.role }, actor: { id: who, name: who, image: null } } : {}) };
      return h.db.transaction(() => execute(name, args, ctx)) as Promise<T>;
    };
    await orgs.setAccountOrganizations(h.db, { id: "root" }, "ann", true, now());
    const { id: acme } = await orgs.createOrganization(h.db, person("ann"), { name: "Acme" }, now());
    for (const who of ["bob", "cat"]) {
      await orgs.inviteMembers(h.db, person("ann"), acme, [`${who}@example.com`], "member", now());
      await orgs.acceptInvite(h.db, person(who), (await orgs.myInvitations(h.db, person(who), now()))[0].id, now());
    }

    // A Manager role lets Bob invite and see insights; Cat, a plain member, can't.
    const { roles } = await admin.setCustomRoles(h.db, person("ann"), acme, [{ name: "Manager", caps: ["invite", "view_insights"] }], now());
    await admin.setMemberProfile(h.db, person("ann"), acme, "bob", { customRoleId: roles[0].id, title: "Head of Sales", department: "Sales" }, now());
    await admin.setMemberProfile(h.db, person("ann"), acme, "cat", { managerId: "bob", department: "Sales" }, now());
    await expect(admin.setMemberProfile(h.db, person("ann"), acme, "bob", { managerId: "cat" }, now())).rejects.toThrow(/loop/);
    await orgs.inviteMembers(h.db, person("bob"), acme, ["dan@example.com"], "member", now());
    await expect(orgs.inviteMembers(h.db, person("cat"), acme, ["eve@example.com"], "member", now())).rejects.toThrow(/admins/);
    await op("bob", acme, "analytics.summary");
    await expect(op("cat", acme, "analytics.summary")).rejects.toThrow(/admins/);
    expect((await admin.directory(h.db, person("cat"), acme)).people.find((p) => p.accountId === "bob")).toMatchObject({ customRole: "Manager", reports: ["cat"] });

    // Who can open a private page, and why.
    const { page: plan } = await op("ann", acme, "pages.create", { title: "Plan" });
    await op("ann", acme, "access.set", { pageId: plan._id, memberIds: ["bob"], othersLevel: "view" });
    const access = await admin.effectiveAccess(h.db, person("bob"), acme, plan._id);
    expect(access.people.find((p) => p.accountId === "bob")).toMatchObject({ level: "full", why: "On this page's list" });
    expect(access.people.find((p) => p.accountId === "cat")).toMatchObject({ level: "view" });
    expect((await admin.accessReview(h.db, person("ann"), acme, now())).privatePages[0].people).toEqual(["bob"]);

    // Bringing a personal database (with its rows) into the organization keeps its ids.
    const { database } = await op("cat", undefined, "databases.create", { title: "Leads" });
    const { record } = await op("cat", undefined, "records.create", { databaseId: database._id, title: "Initech" });
    expect((await admin.moveIntoOrganization(h.db, h.storage, person("cat"), { pageId: database._id, fromWorkspace: null, orgId: acme, mode: "move", preview: true }, now())).preview).toMatchObject({ pages: 1, rows: 1 });
    await h.db.transaction(() => admin.moveIntoOrganization(h.db, h.storage, person("cat"), { pageId: database._id, fromWorkspace: null, orgId: acme, mode: "move" }, now()));
    expect((await op("bob", acme, "pages.get", { id: record._id })).page.title).toBe("Initech");
    await expect(op("cat", undefined, "pages.get", { id: record._id })).rejects.toThrow();

    // A starter template, then a page limit set by Max's admins.
    await h.db.transaction(() => admin.applyOrgTemplate(h.db, h.storage, person("ann"), acme, "company-wiki", now()));
    const titles = (await op("ann", acme, "pages.tree")).pages.map((p: { title: string }) => p.title);
    expect(titles).toEqual(expect.arrayContaining(["Company wiki", "About us", "Policies"]));
    await setOrgLimits(h.db, { id: "root" }, acme, { maxPages: (await h.db.list("pages", acme)).length + 1 }, now());
    await op("ann", acme, "pages.create", { title: "One more" });
    await expect(op("ann", acme, "pages.create", { title: "Too many" })).rejects.toThrow(/limit/);
  });
});
