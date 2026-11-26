import { afterEach, describe, expect, it } from "vitest";
import { setup } from "./harness";
import * as conn from "@/lib/domain/connections";
import * as flows from "@/lib/domain/connections/flows";
import { runStep } from "@/lib/domain/connections/steps";
import { setFetcher } from "@/lib/domain/connections/providers";
import * as orgs from "@/lib/domain/organizations";

/** A pretend GitHub: issues in memory, and every request it received. */
function fakeGitHub() {
  const issues = new Map<number, { number: number; title: string; state: string; labels: { name: string }[]; updated_at: string; html_url: string }>();
  const calls: { method: string; url: string; body: unknown; auth: string | null }[] = [];
  let t = Date.UTC(2026, 10, 1);
  const add = (title: string) => {
    const n = issues.size + 1;
    issues.set(n, { number: n, title, state: "open", labels: [], updated_at: new Date((t += 60_000)).toISOString(), html_url: `https://github.com/acme/app/issues/${n}` });
    return n;
  };
  setFetcher(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, url, body, auth: (init?.headers as Record<string, string>)?.Authorization ?? null });
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
    if (url.endsWith("/user")) return json({ login: "ann" });
    const m = /\/repos\/acme\/app\/issues(?:\/(\d+))?/.exec(url);
    if (!m) return json({ message: "Not Found" }, 404);
    if (method === "GET") return json([...issues.values()].sort((a, b) => a.updated_at.localeCompare(b.updated_at)));
    if (method === "POST") {
      const n = add(body.title);
      return json(issues.get(n));
    }
    const issue = issues.get(Number(m[1]))!;
    Object.assign(issue, { ...(body.title ? { title: body.title } : {}), ...(body.state ? { state: body.state } : {}), ...(body.labels ? { labels: body.labels.map((name: string) => ({ name })) } : {}), updated_at: new Date((t += 60_000)).toISOString() });
    return json(issue);
  });
  return { issues, calls, add, edit: (n: number, patch: Partial<{ title: string; state: string }>) => Object.assign(issues.get(n)!, patch, { updated_at: new Date((t += 60_000)).toISOString() }) };
}

function world() {
  const h = setup();
  const key = crypto.getRandomValues(new Uint8Array(32));
  const host: flows.Host = { step: (name, args) => h.db.transaction(() => runStep(h.db, name, args as never, Date.now())) as never, env: {}, key, site: "https://max.test" };
  return { h, host };
}

afterEach(() => setFetcher(null));

describe("provider connections", () => {
  it("syncs GitHub issues both ways without duplicates, asks when both sides change, and never exposes tokens", async () => {
    const gh = fakeGitHub();
    gh.add("Login is slow");
    gh.add("Dark mode");
    const { h, host } = world();
    const ann = { id: "ann", name: "Ann" };
    const token = "github_pat_" + "a".repeat(40);
    const { connection } = (await flows.connectWithKey(host, ann, { provider: "github", workspace: null, key: token })) as { connection: conn.ConnectionView };
    expect(connection.account).toBe("@ann");
    // The token is sealed at rest and never in what the UI reads.
    expect(JSON.stringify(await conn.listConnections(h.db, ann, null))).not.toContain(token);
    expect(JSON.stringify(await h.db.list("connections", "ann"))).not.toContain(token);
    await expect(conn.listConnections(h.db, { id: "bob" }, null)).resolves.toMatchObject({ connections: [] });

    const { sync, databaseId } = await h.db.transaction(() => conn.createSync(h.db, ann, { connectionId: connection.id, object: "issues", direction: "two_way", config: { repo: "acme/app" }, conflictPolicy: "ask" }, Date.UTC(2026, 10, 1)));
    await flows.runSync(host, sync.id, "manual");
    const rows = async () => (await h.db.list("pages", "ann", { field: "databaseId", value: databaseId })).filter((p) => !p.archivedAt);
    expect((await rows()).map((r) => r.title).sort()).toEqual(["Dark mode", "Login is slow"]);
    expect(gh.calls.find((c) => c.url.includes("/issues"))?.auth).toBe(`Bearer ${token}`);

    // Running again changes nothing (no duplicates, nothing pushed back).
    await h.db.patch("syncs", sync.id, { nextRunAt: 0 });
    await flows.runSync(host, sync.id);
    expect(await rows()).toHaveLength(2);
    expect(gh.calls.filter((c) => c.method !== "GET")).toHaveLength(0);

    // GitHub changes come in; Max changes go out; a new Max row becomes an issue.
    gh.edit(1, { title: "Login is slow on mobile" });
    await flows.runSync(host, sync.id);
    const login = (await rows()).find((r) => r.title.startsWith("Login"))!;
    expect(login.title).toBe("Login is slow on mobile");
    const call = <T = any>(op: string, args: Record<string, unknown>) => h.as("ann")<T>(op, args);
    await call("records.update", { id: login._id, values: { title: "Login is slow (iOS)" } }).catch(() => call("pages.update", { id: login._id, title: "Login is slow (iOS)" }));
    await call("records.create", { databaseId, title: "Export to CSV" });
    await flows.runSync(host, sync.id);
    expect(gh.issues.get(1)!.title).toBe("Login is slow (iOS)");
    expect([...gh.issues.values()].map((i) => i.title)).toContain("Export to CSV");
    await flows.runSync(host, sync.id);
    expect(await rows()).toHaveLength(3);

    // Both sides change: nothing is overwritten until someone chooses.
    gh.edit(2, { title: "Dark mode (GitHub)" });
    const dark = (await rows()).find((r) => r.title === "Dark mode")!;
    await call("pages.update", { id: dark._id, title: "Dark mode (Max)" });
    await flows.runSync(host, sync.id);
    const { conflicts } = await conn.syncHistory(h.db, ann, sync.id);
    expect(conflicts).toHaveLength(1);
    expect(gh.issues.get(2)!.title).toBe("Dark mode (GitHub)");
    await h.db.transaction(() => conn.resolveConflict(h.db, ann, conflicts[0].id, "max", Date.now()));
    await flows.runSync(host, sync.id);
    expect(gh.issues.get(2)!.title).toBe("Dark mode (Max)");

    // Disconnecting erases the credentials and stops syncing; the rows stay.
    await h.db.transaction(() => conn.disconnect(h.db, ann, connection.id, false, Date.now()));
    expect((await h.db.get("connections", connection.id))!.secret).toBeNull();
    expect(await rows()).toHaveLength(3);
  });

  it("follows the organization's app policy: blocked, approval required, then allowed", async () => {
    fakeGitHub();
    const { h, host } = world();
    const now = Date.now();
    await orgs.setAccountOrganizations(h.db, { id: "root" }, "ann", true, now);
    const { id: acme } = await orgs.createOrganization(h.db, { id: "ann", name: "Ann", image: null, email: "ann@example.com", emailVerified: true }, { name: "Acme" }, now);
    await orgs.inviteMembers(h.db, { id: "ann", name: "Ann", image: null, email: "ann@example.com", emailVerified: true }, acme, ["bob@example.com"], "member", now);
    const bobActor = { id: "bob", name: "Bob", image: null, email: "bob@example.com", emailVerified: true };
    await orgs.acceptInvite(h.db, bobActor, (await orgs.myInvitations(h.db, bobActor, now))[0].id, now);
    const key = "github_pat_" + "b".repeat(40);
    const bob = { id: "bob", name: "Bob" };

    await h.db.transaction(() => conn.setAppPolicy(h.db, { id: "ann" }, acme, { blocked: ["github"] }, now));
    await expect(flows.connectWithKey(host, bob, { provider: "github", workspace: acme, key })).rejects.toThrow(/doesn't allow/);
    await h.db.transaction(() => conn.setAppPolicy(h.db, { id: "ann" }, acme, { blocked: [], approval: ["github"] }, now));
    await expect(flows.connectWithKey(host, bob, { provider: "github", workspace: acme, key })).rejects.toThrow(/approve/);
    const { id } = await h.db.transaction(() => conn.requestApproval(h.db, bob, acme, "github", "For the roadmap", now));
    await expect(h.db.transaction(() => conn.decideApproval(h.db, bob, id, "approved", now))).rejects.toThrow(/admins/);
    await h.db.transaction(() => conn.decideApproval(h.db, { id: "ann" }, id, "approved", now));
    await expect(flows.connectWithKey(host, bob, { provider: "github", workspace: acme, key })).resolves.toBeTruthy();
    // Bob's own connection: Ann (admin) sees it; another member wouldn't.
    expect((await conn.listConnections(h.db, { id: "ann" }, acme)).connections).toHaveLength(1);
  });
});

it("binds pending OAuth to the account and browser and revokes it on suspension", async () => {
  const { h } = world();
  const now = Date.now();
  const ann = { id: "ann", name: "Ann", image: null, email: "ann@example.com", emailVerified: true };
  const bob = { id: "bob", name: "Bob", image: null, email: "bob@example.com", emailVerified: true };
  await orgs.setAccountOrganizations(h.db, { id: "root" }, ann.id, true, now);
  const { id: org } = await orgs.createOrganization(h.db, ann, { name: "Acme" }, now);
  await orgs.inviteMembers(h.db, ann, org, [bob.email], "member", now);
  await orgs.acceptInvite(h.db, bob, (await orgs.myInvitations(h.db, bob, now))[0].id, now);
  const { id } = await conn.beginOAuth(h.db, bob, { provider: "github", workspace: org, state: "issued-state", browserBindingHash: "browser-proof", verifierSealed: "sealed" }, now);
  await expect(conn.takePending(h.db, "issued-state", ann.id, "browser-proof", now)).rejects.toThrow();
  await expect(conn.takePending(h.db, "issued-state", bob.id, "wrong-browser", now)).rejects.toThrow();
  await expect(conn.takePending(h.db, "issued-state", bob.id, "browser-proof", now)).resolves.toMatchObject({ id });
  await orgs.setMemberStatus(h.db, ann, org, bob.id, "suspended", now);
  await expect(conn.finishOAuth(h.db, { id, secret: "sealed provider credentials", expiresAt: null, scopes: [], account: "bob", meta: {} }, now)).rejects.toThrow();
  expect(await h.db.get("connections", id)).toMatchObject({ status: "disconnected", secret: null, verifier: null });
});


it("imports GitHub issues into the Software Development template without any GitHub writes or local workflow loss", async () => {
 const gh=fakeGitHub();gh.add("Imported issue");
 const {h,host}=world();const actor={id:"ann",name:"Ann"};
 const {id:root}=await h.as("ann")("gallery.install",{key:"software-development"});
 const pages=await h.db.list("pages","ann");
 const target=pages.find(p=>p.parentId===root&&p.title==="Issues")!;
 const {connection}=await flows.connectWithKey(host,actor,{provider:"github",workspace:null,key:"github_pat_"+"a".repeat(40)}) as {connection:conn.ConnectionView};
 const {sync}=await h.db.transaction(()=>conn.createSync(h.db,actor,{connectionId:connection.id,object:"issues",direction:"import",config:{repo:"acme/app"},databaseId:target._id},Date.now()));
 expect(sync.direction).toBe("import");
 const after=(await h.db.get("pages",target._id))!;
 expect(after.properties?.length).toBe(target.properties?.length);
 expect(await flows.runSync(host,sync.id,"manual")).toMatchObject({ran:true,created:1,pushed:0});
 const rows=async()=> (await h.db.list("pages","ann",{field:"databaseId",value:target._id})).filter(p=>!p.isTemplate&&!p.archivedAt);
 const [row]=await rows();expect(row.title).toBe("Imported issue");
 await h.as("ann","mcp")("records.update",{id:row._id,values:{Status:"In review","PR URL":"https://github.com/acme/app/pull/2"}});
 gh.edit(1,{title:"Updated issue"});
 expect(await flows.runSync(host,sync.id,"manual")).toMatchObject({ran:true,updated:1,pushed:0});
 expect(await rows()).toHaveLength(1);
 const [updated]=await rows();expect(updated.title).toBe("Updated issue");
 const status=after.properties!.find(p=>p.name==="Status")!;
 expect(updated.values?.[status.id]).toBe(status.options!.find(o=>o.name==="In review")!.id);
 expect(gh.calls.every(c=>c.method==="GET")).toBe(true);
 const query=h.as("ann","mcp");
 expect((await query("databases.query",{databaseId:target._id})).total).toBe(1);
 const open=after.views!.find(v=>v.name==="Open issues")!;
 const prs=after.views!.find(v=>v.name==="Pull requests")!;
 expect((await query("databases.query",{databaseId:target._id,viewId:open.id})).total).toBe(1);
 expect((await query("databases.query",{databaseId:target._id,viewId:prs.id})).total).toBe(0);
});