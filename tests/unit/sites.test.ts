import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { anyApi } from "convex/server";
import schema from "@/convex/schema";
import { convexDb } from "@/convex/convexDb";
import { setup } from "./harness";
import { ANONYMOUS, duplicateShared } from "@/lib/domain/sharing";
import { resolveOwner } from "@/lib/domain/workspaces";
import { canonicalSitePath, listIndexableSites, siteNav, siteRead, siteSearch, siteSeo, type SiteSeoInfo } from "@/lib/domain/sites";
import { buildSiteJsonLd, buildSiteMetadata, serializeJsonLd } from "@/lib/server/sites";

const convexModules = import.meta.glob("../../convex/**/*.*s");

async function world() {
  const h = setup();
  const alice = h.as("user_alice");
  const home = (await alice<{ page: { _id: string } }>("pages.create", { title: "Garden notes", icon: "🌱" })).page;
  const tomatoes = (await alice<{ page: { _id: string } }>("pages.create", { title: "Tomatoes", parentId: home._id })).page;
  await alice("documents.writeMarkdown", { pageId: tomatoes._id, markdown: "Water deeply twice a week in July." });
  const secret = (await alice<{ page: { _id: string } }>("pages.create", { title: "Diary" })).page;
  return { h, alice, home, tomatoes, secret };
}

describe("published websites", () => {
  it("publishes a page and what's inside it, and nothing else", async () => {
    const { h, alice, home, tomatoes, secret } = await world();
    await alice("sites.publish", { pageId: home._id, slug: "garden", name: "My garden" });
    const { site, nav } = await siteNav(h.db, "garden");
    expect(site).toMatchObject({ slug: "garden", name: "My garden", icon: "🌱", search: true, rootId: home._id });
    expect(nav.map((n) => n.title)).toEqual(["Garden notes", "Tomatoes"]);
    const doc = (await siteRead(h.db, h.storage, "garden", "documents.get", { pageId: tomatoes._id, format: "markdown" }, Date.now())) as { markdown: string };
    expect(doc.markdown).toContain("Water deeply");
    // Pages outside the site, and anything but reading, stay private.
    await expect(siteRead(h.db, h.storage, "garden", "documents.get", { pageId: secret._id }, Date.now())).rejects.toThrow();
    await expect(siteRead(h.db, h.storage, "garden", "pages.update", { id: tomatoes._id, title: "x" }, Date.now())).rejects.toThrow(/isn't available/);
    await expect(siteRead(h.db, h.storage, "garden", "comments.list", { pageId: tomatoes._id }, Date.now())).rejects.toThrow(/isn't available/);
    // Breadcrumbs start at the site's home.
    const got = (await siteRead(h.db, h.storage, "garden", "pages.get", { id: tomatoes._id }, Date.now())) as { breadcrumbs: { title: string }[] };
    expect(got.breadcrumbs.map((b) => b.title)).toEqual(["Garden notes", "Tomatoes"]);
  });

  it("lets a visitor duplicate a page from the site, and nothing outside it", async () => {
    const { h, alice, home, tomatoes, secret } = await world();
    await alice("sites.publish", { pageId: home._id, slug: "garden", name: "My garden" });
    const bob = { id: "user_bob", name: "Bob", image: null };
    const copy = await h.db.transaction(() => duplicateShared(h.db, bob, home._id, Date.now(), null, bob.id, "garden"));
    expect(copy).toMatchObject({ title: "Garden notes", copied: 2 });
    await expect(h.db.transaction(() => duplicateShared(h.db, bob, secret._id, Date.now(), null, bob.id, "garden"))).rejects.toThrow();
    await expect(h.db.transaction(() => duplicateShared(h.db, { id: "user_alice", name: "Alice", image: null }, tomatoes._id, Date.now(), null, "user_alice", "garden"))).rejects.toThrow(/already yours/);
  });

  it("searches the site, guards addresses, and takes a site down", async () => {
    const { h, alice, home, secret } = await world();
    await alice("sites.publish", { pageId: home._id, slug: "garden", name: "My garden" });
    expect((await siteSearch(h.db, "garden", "twice a week")).results.map((r) => r.title)).toEqual(["Tomatoes"]);
    expect((await siteSearch(h.db, "garden", "diary")).results).toEqual([]);
    await expect(alice("sites.publish", { pageId: secret._id, slug: "garden", name: "Taken" })).rejects.toThrow(/taken/);
    await expect(alice("sites.publish", { pageId: secret._id, slug: "admin", name: "Reserved" })).rejects.toThrow(/reserved/);
    await expect(alice("sites.publish", { pageId: secret._id, slug: "No Spaces!", name: "Bad" })).rejects.toThrow();
    const other = h.as("user_bob");
    await expect(other("sites.publish", { pageId: home._id, slug: "mine", name: "Not yours" })).rejects.toThrow();
    // Updating keeps one site per page; search can be turned off.
    await alice("sites.publish", { pageId: home._id, slug: "my-garden", name: "Garden", search: false });
    await expect(siteNav(h.db, "garden")).rejects.toThrow();
    await expect(siteSearch(h.db, "my-garden", "water")).rejects.toThrow(/off/);
    await alice("sites.unpublish", { pageId: home._id });
    await expect(siteNav(h.db, "my-garden")).rejects.toThrow();
  });

  it("keeps private relation and rollup values out of published database queries", async () => {
    const { h, alice, home } = await world();
    const { database: publicDb } = await alice<{ database: { _id: string } }>("databases.create", { title: "Public", parentId: home._id });
    const { database: privateDb } = await alice<{ database: { _id: string } }>("databases.create", { title: "Private" });
    const { property: price } = await alice<{ property: { id: string } }>("properties.add", { databaseId: privateDb._id, name: "Price", type: "number" });
    const { record: privateRow } = await alice<{ record: { _id: string } }>("records.create", { databaseId: privateDb._id, values: { Name: "Private", Price: 8675309 } });
    const { property: relation } = await alice<{ property: { id: string } }>("properties.add", { databaseId: publicDb._id, name: "Items", type: "relation", relationDatabaseId: privateDb._id });
    const { property: rollup } = await alice<{ property: { id: string } }>("properties.add", {
      databaseId: publicDb._id, name: "Total", type: "rollup", rollup: { relationPropertyId: relation.id, targetPropertyId: price.id, fn: "sum" },
    });
    await alice("records.create", { databaseId: publicDb._id, values: { Name: "Public row", Items: [privateRow._id] } });
    await alice("sites.publish", { pageId: home._id, slug: "garden", name: "Garden" });
    const query = (args: object) => siteRead(h.db, h.storage, "garden", "databases.query", { databaseId: publicDb._id, ...args }, Date.now());
    const publicResult = await query({});
    expect(publicResult).toMatchObject({ total: 1, records: [{ title: "Public row", values: {} }] });
    expect(JSON.stringify(publicResult)).not.toContain(rollup.id);
    expect(JSON.stringify(publicResult)).not.toContain(privateRow._id);
    expect(await query({ search: "8675309" })).toMatchObject({ total: 0 });
    expect(await alice("databases.query", { databaseId: publicDb._id, search: "8675309" })).toMatchObject({ total: 1 });
  });
});

describe("top-level site addresses", () => {
  it("are for Max's admins only, and never take someone's username", async () => {
    const { execute } = await import("@/lib/domain/ops");
    const { setup } = await import("./harness");
    const { isRootSite } = await import("@/lib/domain/usernames");
    const h = setup();
    const run = (who: string, op: string, args: Record<string, unknown>, platformAdmin = false) => h.db.transaction(() => execute(op, args, { db: h.db, storage: h.storage, ownerId: who, now: Date.now(), source: "ui", platformAdmin }));
    const page = ((await run("user_a", "pages.create", { title: "Docs" })) as { page: { _id: string } }).page;
    await expect(run("user_a", "sites.publish", { pageId: page._id, slug: "docs-hub", name: "Docs", topLevel: true })).rejects.toThrow(/admins/);
    await run("user_a", "sites.publish", { pageId: page._id, slug: "docs-hub", name: "Docs" });
    expect(await isRootSite(h.db, "docs-hub")).toBe(false);
    const own = ((await run("root", "pages.create", { title: "Home" })) as { page: { _id: string } }).page;
    await run("user_b", "account.setUsername", { username: "taken" });
    await expect(run("root", "sites.publish", { pageId: own._id, slug: "taken", name: "Home", topLevel: true }, true)).rejects.toThrow(/username/);
    await run("root", "sites.publish", { pageId: own._id, slug: "company", name: "Home", topLevel: true }, true);
    expect(await isRootSite(h.db, "company")).toBe(true);
    // Republishing without admin rights (e.g. an assistant) keeps it where it is.
    await run("root", "sites.publish", { pageId: own._id, slug: "company", name: "Home 2" });
    expect(await isRootSite(h.db, "company")).toBe(true);
    await expect(run("user_c", "account.setUsername", { username: "company" })).rejects.toThrow(/taken/);
  });
});

describe("published website SEO, canonicals, indexing and structured data", () => {
  it("computes canonical paths, excerpts, breadcrumbs, and respects indexing controls in sitemap and metadata", async () => {
    const { h, alice, home, tomatoes, secret } = await world();
    await alice("account.setUsername", { username: "alice" });
    await alice("sites.publish", { pageId: home._id, slug: "garden", name: "My garden", description: "Seasonal planting notes" });

    // Root site SEO
    const rootSeo = await siteSeo(h.db, "garden");
    expect(rootSeo).not.toBeNull();
    expect(rootSeo!.canonicalPath).toBe("/alice/garden");
    expect(rootSeo!.site.indexable).toBe(true);
    expect(rootSeo!.breadcrumbs).toEqual([{ _id: home._id, title: "My garden", path: "/alice/garden" }]);

    // Subpage SEO includes document excerpt and breadcrumbs
    const subSeo = await siteSeo(h.db, "garden", `tomatoes-${tomatoes._id}`);
    expect(subSeo).not.toBeNull();
    expect(subSeo!.canonicalPath).toBe(`/alice/garden/tomatoes-${tomatoes._id}`);
    expect(subSeo!.excerpt).toContain("Water deeply");
    expect(subSeo!.breadcrumbs.map((b) => b.title)).toEqual(["My garden", "Tomatoes"]);

    // Private pages outside the published site are never exposed
    expect(await siteSeo(h.db, "garden", secret._id)).toBeNull();

    // Canonical path formats: root site vs handle vs fallback
    expect(canonicalSitePath({ slug: "docs", root: true }, "alice")).toBe("/docs");
    expect(canonicalSitePath({ slug: "garden" }, "alice")).toBe("/alice/garden");
    expect(canonicalSitePath({ slug: "garden" }, null)).toBe("/site/garden");

    // Sitemap lists both root and subpage while indexable is true
    const listed = await listIndexableSites(h.db);
    expect(listed.map((e) => e.canonicalPath)).toEqual(["/alice/garden", `/alice/garden/tomatoes-${tomatoes._id}`]);

    // Metadata and JSON-LD builders
    const meta = buildSiteMetadata(subSeo);
    expect(meta.title).toEqual({ absolute: "Tomatoes · My garden" });
    expect(meta.robots).toEqual({ index: true, follow: true });
    expect(meta.alternates?.canonical).toContain(`/alice/garden/tomatoes-${tomatoes._id}`);
    const ld = buildSiteJsonLd(subSeo!);
    const graph = ld["@graph"] as Record<string, unknown>[];
    expect(graph.map((n) => n["@type"])).toEqual(["WebSite", "Article", "BreadcrumbList"]);
    expect(serializeJsonLd({ title: "</script><script>alert(1)</script>" })).not.toContain("<");

    // Turning off search engine indexing removes site from sitemap and sets noindex
    await alice("sites.publish", { pageId: home._id, slug: "garden", name: "My garden", indexable: false });
    const noIndexSeo = await siteSeo(h.db, "garden");
    expect(noIndexSeo!.site.indexable).toBe(false);
    expect(buildSiteMetadata(noIndexSeo).robots).toEqual({ index: false, follow: false });
    expect(await listIndexableSites(h.db)).toEqual([]);
  });
});

describe.each(["MemoryDb", "convexDb"] as const)("personal site on %s", (adapter) => {
  async function personalWorld() {
    const h = setup();
    const cloud = convexTest(schema, convexModules);
    const actor = (subject: string) => cloud.withIdentity({ subject, name: subject });
    const as = (subject: string) => <T = unknown>(op: string, args: Record<string, unknown>, ws?: string, kind: "query" | "mutation" = "mutation"): Promise<T> => {
      if (adapter === "MemoryDb") return h.as(ws ? `${subject}~${ws}` : subject)<T>(op, args);
      const input = { op, args, ...(ws ? { ws } : {}) };
      return kind === "query" ? actor(subject).query(anyApi.ops.query, input) : actor(subject).mutation(anyApi.ops.mutation, input);
    };
    const call = as("alice");
    const nav = (slug = "~alice"): Promise<Awaited<ReturnType<typeof siteNav>>> => adapter === "MemoryDb" ? siteNav(h.db, slug) : cloud.query(anyApi.sites.nav, { slug });
    const seo = (slug: string, pageParam?: string): Promise<SiteSeoInfo | null> => adapter === "MemoryDb" ? siteSeo(h.db, slug, pageParam) : cloud.query(anyApi.sites.seo, { slug, pageParam });
    const read = (slug: string, op: string, args: Record<string, unknown>) => adapter === "MemoryDb"
      ? siteRead(h.db, h.storage, slug, op, args, Date.now())
      : cloud.query(anyApi.sites.read, { slug, op, args });
    const search = (q: string) => adapter === "MemoryDb" ? siteSearch(h.db, "~alice", q) : cloud.query(anyApi.sites.search, { slug: "~alice", q });
    const create = async (title: string, parentId?: string) => (await call<{ page: { _id: string } }>("pages.create", { title, ...(parentId ? { parentId } : {}) })).page._id;
    const publish = (pageId: string, options: Record<string, unknown> = {}) => call("sites.publish", { pageId, mode: "personal", name: "Alice's site", ...options });
    const foreignPage = async (): Promise<string> => {
      const args = { title: "Bob's page" };
      const { page } = adapter === "MemoryDb"
        ? await h.as("bob")<{ page: { _id: string } }>("pages.create", args)
        : await cloud.withIdentity({ subject: "bob" }).mutation(anyApi.ops.mutation, { op: "pages.create", args });
      return page._id;
    };
    await call("account.setUsername", { username: "alice" });
    const duplicate = (site: string, pageId: string, subject = "bob", ws?: string): Promise<{ id: string; title: string; copied: number }> => adapter === "MemoryDb"
      ? h.db.transaction(async () => duplicateShared(h.db, { id: subject, name: subject, image: null }, pageId, Date.now(), null, await resolveOwner(h.db, subject, ws), site))
      : (subject === ANONYMOUS ? cloud : actor(subject)).mutation(anyApi.sharing.duplicate, { site, pageId, linkToken: null, ...(ws ? { ws } : {}) });
    const seedAsset = (ownerId: string, pageId: string, name: string) => {
      const row = { ownerId, pageId, name, type: "image/png", size: 3, alt: "", storageId: name, createdAt: Date.now() };
      return adapter === "MemoryDb"
        ? h.db.transaction(() => h.db.insert("assets", row))
        : cloud.run((ctx) => convexDb(ctx.db).insert("assets", row));
    };
    return { call, nav, seo, read, search, create, publish, foreignPage, duplicate, seedAsset, bob: as("bob") };
  }

  it.each(["standalone", "~alice"])("duplicates the public subtree of %s", async (site) => {
    const { call, nav, create, publish, duplicate, seedAsset, bob } = await personalWorld();
    const home = await create("Home");
    const child = await create("Child", home);
    const secret = await create("Secret");
    const image = await seedAsset("alice", child, "public.png");
    const privateImage = await seedAsset("alice", secret, "private.png");
    const foreignImage = await seedAsset("other", child, "foreign.png");
    await call("documents.writeMarkdown", {
      pageId: child,
      markdown: `<callout>Public content</callout>\n\n![Public](max-asset://${image})\n\n![Private](max-asset://${privateImage})\n\n![Foreign](max-asset://${foreignImage})`,
    });
    if (site === "~alice") await publish(home);
    else await call("sites.publish", { pageId: home, slug: site, name: "Standalone" });
    const { site: address } = await nav(site);
    const { workspace } = await bob<{ workspace: { id: string } }>("workspaces.create", { name: "Copies" });
    const copy = await duplicate(address.slug, address.rootId, "bob", workspace.id);
    expect(copy).toMatchObject({ title: "Home", copied: 2 });
    const { pages } = await bob<{ pages: { _id: string; title: string }[] }>("pages.children", { parentId: copy.id }, workspace.id, "query");
    expect(pages).toMatchObject([{ title: "Child" }]);
    const { blocks } = await bob<{ blocks: { type: string; props: { url?: string } }[] }>("documents.get", { pageId: pages[0]._id }, workspace.id, "query");
    expect(blocks).toEqual(expect.arrayContaining([expect.objectContaining({ type: "callout" })]));
    const urls = blocks.filter((block) => block.type === "image").map((block) => block.props.url);
    expect(urls).toEqual([expect.stringMatching(/^max-asset:\/\//), "", ""]);
    expect(urls[0]).not.toBe(`max-asset://${image}`);
    await expect(duplicate(address.slug, child)).resolves.toMatchObject({ title: "Child", copied: 1 });
    await expect(duplicate(address.slug, address.rootId, "alice")).resolves.toMatchObject({ title: "Home", copied: 2 });
    await expect(duplicate(address.slug, secret, "alice")).rejects.toThrow();
    await expect(duplicate(address.slug, home, ANONYMOUS)).rejects.toThrow(/Sign in/);
    await call("sites.unpublish", { pageId: home });
    await expect(duplicate(address.slug, home)).rejects.toThrow();
  });

  it("uses one home and exposes only selected branches across nav, page reads, SEO, and search", async () => {
    const { call, nav, seo, read, search, create, publish } = await personalWorld();
    const first = await create("First");
    const hiddenParent = await create("Private parent");
    const second = await create("Second", hiddenParent);
    const child = await create("Second child", second);
    const secret = await create("Private sibling", hiddenParent);
    const standalone = await create("Standalone");
    await call("sites.publish", { pageId: standalone, slug: "alice", name: "Standalone" });
    await expect(nav()).rejects.toThrow();
    await publish(first);
    await publish(second);
    expect((await nav()).site.rootId).toBe(first);
    await publish(second, { home: true });
    expect((await nav()).nav).toEqual([
      expect.objectContaining({ _id: second, parentId: null }),
      expect.objectContaining({ _id: first, parentId: null }),
      expect.objectContaining({ _id: child, parentId: second }),
    ]);
    expect(await seo("~alice")).toMatchObject({ canonicalPath: "/alice", page: { _id: second } });
    expect(await seo("~alice", child)).toMatchObject({ canonicalPath: `/alice/~second-child-${child}` });
    expect(await seo("alice")).toMatchObject({ canonicalPath: "/alice/alice", page: { _id: standalone } });
    expect(await seo("~alice", standalone)).toBeNull();
    expect(await seo("alice", first)).toBeNull();
    expect(await read("~alice", "pages.get", { id: second })).toMatchObject({ page: { parentId: null }, breadcrumbs: [{ _id: second }] });
    for (const id of [hiddenParent, secret, standalone]) {
      await expect(read("~alice", "documents.get", { pageId: id })).rejects.toThrow();
    }
    expect(await search("private")).toEqual({ results: [] });
    await call("account.setUsername", { username: "alice.new" });
    expect(await seo("~alice")).toBeNull();
    expect(await seo("~alice.new")).toMatchObject({ canonicalPath: "/alice.new", page: { _id: second } });
  });

  it("atomically switches modes, keeps removed nested branches private, and replaces the home", async () => {
    const { call, nav, seo, read, create, publish } = await personalWorld();
    const parent = await create("Parent");
    const child = await create("Child", parent);
    const leaf = await create("Leaf", child);
    await publish(parent);
    await publish(child, { home: true });
    await expect(call("sites.publish", { pageId: child, slug: "admin", name: "Reserved" })).rejects.toThrow();
    expect((await nav()).site.rootId).toBe(child);
    await call("sites.publish", { pageId: child, slug: "child-site", name: "Child" });
    expect((await nav()).site.rootId).toBe(parent);
    expect(await read("~alice", "pages.children", { parentId: parent })).toEqual({ pages: [] });
    await expect(read("~alice", "pages.get", { id: leaf })).rejects.toThrow();
    expect(await seo("child-site", leaf)).toMatchObject({ page: { _id: leaf } });
    await call("sites.unpublish", { pageId: child });
    expect(await seo("~alice", child)).toBeNull();
    expect(await seo("child-site")).toBeNull();
    await publish(child);
    expect(await seo("~alice", leaf)).toMatchObject({ page: { _id: leaf } });
    await call("sites.unpublish", { pageId: child });
    expect(await seo("~alice", leaf)).toBeNull();
    await call("sites.unpublish", { pageId: parent });
    expect(await seo("~alice")).toBeNull();
  });

  it("resolves publishing settings across separate-site boundaries", async () => {
    const { call, create, publish, bob } = await personalWorld();
    const home = await create("Home");
    const branch = await create("Branch", home);
    const leaf = await create("Leaf", branch);
    const sibling = await create("Sibling", home);
    const get = (pageId: string) => call("sites.get", { pageId }, undefined, "query");

    // Publish the separate branch first so it blocks the leaf without an explicit exclusion.
    await call("sites.publish", { pageId: branch, slug: "branch-site", name: "Branch" });
    await publish(home);
    expect(await get(leaf)).toMatchObject({ inMainSite: false, mainSite: { homeId: home }, site: null });
    expect(await get(branch)).toMatchObject({ inMainSite: false, site: { slug: "branch-site" } });
    await expect(bob("sites.get", { pageId: leaf }, undefined, "query")).rejects.toThrow();

    expect(await get(sibling)).toMatchObject({ inMainSite: true, mainSite: { homeId: home } });
  });

  it("bulk publishes live root pages in the current workspace and rejects foreign page IDs", async () => {
    const { call, nav, read, create, publish, foreignPage } = await personalWorld();
    const home = await create("Home");
    const root = await create("Root");
    const child = await create("Nested", root);
    const archived = await create("Archived");
    await call("pages.archive", { id: archived });
    await call("sites.publish", { pageId: root, slug: "root-site", name: "Root" });
    await publish(home, { addAllRoots: true });
    expect((await nav()).nav).toEqual(expect.arrayContaining([
      expect.objectContaining({ _id: home, parentId: null }),
      expect.objectContaining({ _id: root, parentId: null }),
      expect.objectContaining({ _id: child, parentId: root }),
    ]));
    await expect(nav("root-site")).rejects.toThrow();
    await expect(read("~alice", "pages.get", { id: archived })).rejects.toThrow();
    const foreign = await foreignPage();
    await expect(publish(foreign, { addAllRoots: true })).rejects.toThrow();
    await expect(read("~alice", "pages.get", { id: foreign })).rejects.toThrow();
    await call("pages.archive", { id: home });
    expect((await nav()).site.rootId).toBe(root);
  });

  it("shares one home across personal workspaces while keeping unpublished roots scoped", async () => {
    const { call, nav, read, create, publish } = await personalWorld();
    const home = await create("Home");
    const { workspace, pageId } = await call<{ workspace: { id: string }; pageId: string }>("workspaces.create", { name: "Second workspace" });
    await publish(home, { addAllRoots: true });
    await expect(read("~alice", "pages.get", { id: pageId })).rejects.toThrow();
    await expect(publish(pageId)).rejects.toThrow();
    await call("sites.publish", { pageId, mode: "personal", name: "Shared home" }, workspace.id);
    expect((await nav()).site).toMatchObject({ rootId: home, name: "Shared home" });
    expect(await read("~alice", "pages.get", { id: pageId })).toMatchObject({ page: { _id: pageId } });
    await call("sites.unpublish", { pageId }, workspace.id);
    await expect(read("~alice", "pages.get", { id: pageId })).rejects.toThrow();
  });
});
