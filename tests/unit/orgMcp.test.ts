import { describe, expect, it } from "vitest";
import { setup } from "./harness";
import { execute } from "@/lib/domain/ops";
import { resolveScope } from "@/lib/domain/workspaces";
import * as orgs from "@/lib/domain/organizations";

describe("organizations over MCP", () => {
  it("creates, invites, sets roles and explains access with the UI's rules", async () => {
    const h = setup();
    let clock = Date.UTC(2026, 10, 21);
    const mcp = async <T = any>(who: string, ws: string | undefined, name: string, args: Record<string, unknown> = {}) => {
      const scope = await resolveScope(h.db, who, ws);
      const ctx = { db: h.db, storage: h.storage, ownerId: scope.ownerId, now: (clock += 1000), source: "mcp" as const, ...(scope.org ? { org: { role: scope.org.role }, actor: { id: who, name: who, image: null } } : {}) };
      return h.db.transaction(() => execute(name, args, ctx)) as Promise<T>;
    };
    await expect(mcp("ann", undefined, "orgs.create", { name: "Acme" })).rejects.toThrow(/switched on/);
    await orgs.setAccountOrganizations(h.db, { id: "root" }, "ann", true, clock);
    const { id: acme } = await mcp("ann", undefined, "orgs.create", { name: "Acme" });
    expect((await mcp("ann", undefined, "orgs.list")).organizations[0]).toMatchObject({ id: acme, role: "owner" });
    await mcp("ann", acme, "org.invite", { emails: ["bob@example.com"] });
    const bob = { id: "bob", name: "bob", image: null, email: "bob@example.com", emailVerified: true };
    await orgs.acceptInvite(h.db, bob, (await orgs.myInvitations(h.db, bob, clock))[0].id, clock);
    const icon = "https://example.com/" + "a".repeat(100) + ".png";
    await mcp("ann", acme, "org.update", { name: "Acme Studio", icon });
    expect((await mcp("ann", undefined, "workspaces.list")).workspaces.find((w: { id: string }) => w.id === acme)).toMatchObject({ name: "Acme Studio", icon });
    await expect(mcp("bob", acme, "org.update", { name: "Unauthorized" })).rejects.toThrow();
    await expect(mcp("ann", acme, "org.update", { icon: "max-asset://missing" })).rejects.toThrow(/upload an image/i);
    expect((await mcp("ann", acme, "org.details")).org.icon).toBe(icon);
    await mcp("ann", acme, "org.member.update", { accountId: "bob", title: "Engineer", department: "R&D" });
    await expect(mcp("bob", acme, "org.member.update", { accountId: "ann", title: "x" })).rejects.toThrow(/admins/);
    await expect(mcp("bob", acme, "org.member.remove", { accountId: "ann", confirm: true })).rejects.toThrow();
    await expect(mcp("bob", acme, "org.template", { key: "product-company" })).rejects.toThrow(/admins/);
    await mcp("ann", acme, "org.template", { key: "product-company" });
    const teams = await h.db.list("orgTeams", acme);
    expect(teams.map(t => t.name).sort()).toEqual(["Business", "Customers", "Design", "Engineering", "Operations", "Products", "Studio"]);
    const pages = await h.db.list("pages", acme);
    const business = pages.find(p => p.title === "Business" && p.teamspace)!;
    expect(business).toBeDefined();
    const businessAccess = await mcp("ann", acme, "org.access.explain", { pageId: business._id });
    expect(businessAccess.people.find((p: { accountId: string }) => p.accountId === "bob")).toMatchObject({ level: "none" });
    await expect(mcp("ann", acme, "org.template", { key: "product-company" })).rejects.toThrow(/already uses/);
    expect(await h.db.list("orgTeams", acme)).toHaveLength(7);
    const { page } = await mcp("ann", acme, "pages.create", { title: "Payroll" });
    await mcp("ann", acme, "access.set", { pageId: page._id, memberIds: [] });
    const why = await mcp("ann", acme, "org.access.explain", { pageId: page._id });
    expect(why.people.find((p: { accountId: string }) => p.accountId === "bob")).toMatchObject({ level: "none" });
    expect((await mcp("bob", acme, "org.directory")).people.find((p: { accountId: string }) => p.accountId === "bob")).toMatchObject({ department: "R&D" });
  });
});


it("installs both development gallery templates in an organization via MCP without creating connections or live sites",async()=>{
 const h=setup(),now=Date.now(),actor={id:"owner",name:"Owner",image:null,email:"owner@example.com",emailVerified:true};
 await orgs.setAccountOrganizations(h.db,{id:"root"},actor.id,true,now);
 const {id:org}=await orgs.createOrganization(h.db,actor,{name:"Dev team"},now);
 const scope=await resolveScope(h.db,actor.id,org);
 const call=<T=any>(name:string,args:Record<string,unknown>={})=>h.db.transaction(()=>execute(name,args,{db:h.db,storage:h.storage,ownerId:scope.ownerId,now,source:"mcp",org:{role:"owner"},actor:{id:actor.id,name:actor.name,image:null}})) as Promise<T>;
 const gallery=await call("gallery.list");
 expect(gallery.templates.map((t:{key:string})=>t.key)).toEqual(expect.arrayContaining(["software-development","customer-feedback"]));
 const a=await call("gallery.install",{key:"software-development"}),b=await call("gallery.install",{key:"customer-feedback"});
 const pages=await h.db.list("pages",org);
 expect(pages.find(p=>p._id===a.id)?.title).toBe("Software Development");
 expect(pages.find(p=>p._id===b.id)?.title).toBe("Customer Feedback");
 for(const p of pages.filter(p=>p.kind==="database"))expect((await call("databases.query",{databaseId:p._id})).total).toBe(0);
 expect(await h.db.list("connections",org)).toHaveLength(0);
 expect(await h.db.list("syncs",org)).toHaveLength(0);
 expect(await h.db.list("sites",org)).toHaveLength(0);
 expect(await h.db.list("pages",actor.id)).toHaveLength(0);
});