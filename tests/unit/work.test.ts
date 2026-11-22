import { describe, expect, it } from "vitest";
import { setup } from "./harness";
import { execute } from "@/lib/domain/ops";
import { resolveScope } from "@/lib/domain/workspaces";
import * as orgs from "@/lib/domain/organizations";
import { setCustomRoles, setMemberProfile } from "@/lib/domain/orgAdmin";
import { approvalSweep } from "@/lib/domain/ops/approvals";
import { myWork } from "@/lib/domain/myWork";

const person = (id: string): orgs.OrgActor => ({ id, name: id, image: null, email: `${id}@example.com`, emailVerified: true });

describe("tasks, projects and reviews", () => {
  it("tracks my tasks everywhere, refuses dependency loops, and runs multi-step reviews with escalation", async () => {
    const h = setup();
    let clock = Date.UTC(2026, 10, 21, 9);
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

    // A task database with subtasks and dependencies.
    const { database } = await op("ann", acme, "databases.create", { title: "Tasks" });
    expect((await op("ann", acme, "tasks.enhance", { databaseId: database._id, features: ["assignee", "due", "done", "subtasks", "dependencies", "milestones"] })).added).toEqual(expect.arrayContaining(["Assignee", "Parent task", "Blocked by"]));
    const a = (await op("ann", acme, "records.create", { databaseId: database._id, title: "Design", values: { Assignee: ["bob"], Date: "2026-11-20" } })).record;
    const b = (await op("ann", acme, "records.create", { databaseId: database._id, title: "Build", values: { Assignee: ["bob"], "Blocked by": [a._id] } })).record;
    await expect(op("ann", acme, "records.update", { id: a._id, values: { "Blocked by": [b._id] } })).rejects.toThrow(/loop/);
    await op("ann", acme, "records.create", { databaseId: database._id, title: "Sketch", values: { "Parent task": [a._id], Status: "Done" } });
    expect((await op("ann", acme, "tasks.subtasks", { id: a._id })).progress).toBe(100);
    expect((await op("ann", acme, "tasks.subtasks", { id: b._id })).blockedBy[0].title).toBe("Design");

    // Bob's My work: overdue task first, from the organization.
    const work = await myWork(h.db, h.storage, { id: "bob", name: "bob" }, clock);
    expect(work.tasks.map((t) => t.title)).toEqual(["Design", "Build"]);
    expect(work.tasks[0]).toMatchObject({ overdue: true, workspace: "Acme" });

    // Two steps: Bob's manager, then any Reviewer. Due in a day, then reminded and escalated.
    const { roles } = await setCustomRoles(h.db, person("ann"), acme, [{ name: "Reviewer", caps: ["approve"] }], now());
    await setMemberProfile(h.db, person("ann"), acme, "cat", { customRoleId: roles[0].id }, now());
    await setMemberProfile(h.db, person("ann"), acme, "bob", { managerId: "ann" }, now());
    const { page } = await op("bob", acme, "pages.create", { title: "Policy" });
    const { approval } = await op("bob", acme, "approvals.request", { pageId: page._id, steps: [{ role: "manager" }, { role: roles[0].id, mode: "any" }], dueDays: 1 });
    expect(approval.reviewers).toEqual(["ann"]);
    expect((await op("ann", acme, "approvals.decide", { id: approval._id, decision: "approved" })).status).toBe("pending");
    await expect(op("ann", acme, "approvals.decide", { id: approval._id, decision: "approved" })).rejects.toThrow(/chosen reviewers/);
    clock += 2 * 86_400_000;
    expect(await approvalSweep(h.db, clock)).toBe(1);
    clock += 3 * 86_400_000;
    expect(await approvalSweep(h.db, clock)).toBeGreaterThan(0);
    expect((await op("cat", acme, "approvals.decide", { id: approval._id, decision: "approved" })).status).toBe("approved");
  });
});
