import { describe, expect, it } from "vitest";
import { setup } from "./harness";
import { execute } from "@/lib/domain/ops";
import { resolveScope } from "@/lib/domain/workspaces";
import * as orgs from "@/lib/domain/organizations";
import { tokenForFormLink } from "@/lib/domain/formLinks";
import { loadPublicForm } from "@/lib/domain/formRespond";

const person = (id: string): orgs.OrgActor => ({ id, name: id, image: null, email: `${id}@example.com`, emailVerified: true });

describe("readable form addresses", () => {
  it("resolves /<username>/form/<slug>, refuses duplicates, and stops when the link is reset", async () => {
    const h = setup();
    const alice = h.as("user_alice");
    const bob = h.as("user_bob");
    const { pageId } = await alice<{ pageId: string }>("forms.create", { title: "Feedback", questions: [{ id: "q", type: "short_text", title: "Hi" }] });
    // No username yet: a clear message rather than a broken link.
    await expect(alice("forms.setLink", { pageId, slug: "feedback" })).rejects.toThrow(/username/);
    await alice("account.setUsername", { username: "alice" });
    await expect(alice("forms.setLink", { pageId, slug: "No Good!" })).rejects.toThrow(/lowercase/);
    const set = await alice<{ path: string }>("forms.setLink", { pageId, slug: "Team Feedback" });
    expect(set.path).toBe("/alice/form/team-feedback");
    // Not published yet: the address leads nowhere.
    expect(await tokenForFormLink(h.db, "alice", "team-feedback")).toBeNull();
    const pub = await alice<{ link: string }>("forms.publish", { pageId });
    const token = await tokenForFormLink(h.db, "ALICE", "team-feedback");
    expect(token).toBe(pub.link.slice(3));
    expect((await loadPublicForm(h.db, token!, null, Date.now())).form.title).toBe("Feedback");
    const state = await alice<{ form: { customLink: string; linkHandle: string } }>("forms.get", { pageId });
    expect(state.form).toMatchObject({ customLink: "/alice/form/team-feedback", linkHandle: "alice" });

    // The same slug on another of Alice's forms is refused; Bob may use it under his own name.
    const second = await alice<{ pageId: string }>("forms.create", { title: "Other" });
    await expect(alice("forms.setLink", { pageId: second.pageId, slug: "team-feedback" })).rejects.toThrow(/already use/);
    await bob("account.setUsername", { username: "bobby" });
    const bobs = await bob<{ pageId: string }>("forms.create", { title: "Bob's" });
    await bob("forms.setLink", { pageId: bobs.pageId, slug: "team-feedback" });
    await bob("forms.publish", { pageId: bobs.pageId });
    expect(await tokenForFormLink(h.db, "bobby", "team-feedback")).not.toBe(token);
    // Someone else can't set or clear Alice's address.
    await expect(bob("forms.setLink", { pageId, slug: null })).rejects.toThrow();
    expect(await tokenForFormLink(h.db, "alice", "team-feedback")).toBe(token);

    // Resetting the link revokes the address too; removing it works the same way.
    await alice("forms.rotateLink", { pageId });
    expect(await tokenForFormLink(h.db, "alice", "team-feedback")).toBeNull();
    await alice("forms.setLink", { pageId, slug: "team-feedback" });
    expect(await tokenForFormLink(h.db, "alice", "team-feedback")).not.toBeNull();
    await alice("forms.setLink", { pageId, slug: null });
    expect(await tokenForFormLink(h.db, "alice", "team-feedback")).toBeNull();
    // Unknown handles and malformed slugs are simply not found.
    expect(await tokenForFormLink(h.db, "nobody", "team-feedback")).toBeNull();
    expect(await tokenForFormLink(h.db, "alice", "../x")).toBeNull();
  });

  it("uses the organization's address for organization forms", async () => {
    const h = setup();
    let clock = Date.UTC(2026, 11, 1);
    const now = () => (clock += 1000);
    await orgs.setAccountOrganizations(h.db, { id: "root" }, "ann", true, now());
    const { id: acme } = await orgs.createOrganization(h.db, person("ann"), { name: "Acme" }, now());
    const op = async <T = any>(who: string, name: string, args: Record<string, unknown> = {}) => {
      const scope = await resolveScope(h.db, who, acme);
      const ctx = { db: h.db, storage: h.storage, ownerId: scope.ownerId, now: now(), source: "ui" as const, ...(scope.org ? { org: { role: scope.org.role }, actor: { id: who, name: who, image: null } } : {}) };
      return h.db.transaction(() => execute(name, args, ctx)) as Promise<T>;
    };
    const { pageId } = await op<{ pageId: string }>("ann", "forms.create", { title: "Onboarding quiz", settings: { access: "signed_in" } });
    const set = await op<{ path: string }>("ann", "forms.setLink", { pageId, slug: "onboarding" });
    const slug = (await orgs.getOrg(h.db, (await resolveScope(h.db, "ann", acme)).ownerId.split(":")[0]))!.slug;
    expect(set.path).toBe(`/${slug}/form/onboarding`);
    const pub = await op<{ link: string }>("ann", "forms.publish", { pageId });
    expect(await tokenForFormLink(h.db, slug, "onboarding")).toBe(pub.link.slice(3));
  });
});
