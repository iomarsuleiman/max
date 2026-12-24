import { z } from "zod";
import { isCustomerPrivate } from "../customerPrivacy";
import { MaxError } from "../errors";
import { defineOp, id } from "./define";
import { requirePage } from "./helpers";
import { accountOf } from "../workspaces";
import { isOrgNamespace } from "../organizations";
import { usernameOf } from "../usernames";
import { isSiteEntry, isUnderSiteEntry, MAX_SITE_PAGES, PERSONAL_SITE_KEY, personalSite, personalSiteRoots, personalSiteSlug, removePersonalSiteEntry } from "../personalSites";
import type { OpContext } from "./define";

const canUsePersonalSite = (ctx: OpContext) => !isOrgNamespace(ctx.ownerId) && ctx.ownerId !== "anon" && !ctx.viaShare && ctx.source !== "app";

/** Addresses that would clash with Max itself or mislead visitors. */
const RESERVED = new Set(["feedback", "form", "feedback-policy", "terms", "p", "s", "w", "org", "apps", "forms", "connect", "integrations", "pricing", "product", "privacy", "welcome", "graph", "templates", "trash", "mcp", "robots.txt", "sitemap.xml", "manifest", "www", "app", "api", "admin", "max", "home", "site", "sites", "help", "support", "mail", "status", "docs", "blog", "login", "signin", "signup", "join", "settings", "static", "assets", "cdn"]);
const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, "Use 3–40 lowercase letters, numbers and hyphens (not at the start or end).");

export const sitesGet = defineOp({
  name: "sites.get",
  kind: "query",
  title: "Get a page's website",
  description: "Returns the website published from a page (its address, name, icon, description and whether visitors can search), or null.",
  input: z.object({ pageId: id }),
  async run(ctx, { pageId }) {
    const page = await requirePage(ctx, pageId);
    const [standaloneSites, personal] = await Promise.all([
      ctx.db.list("sites", ctx.ownerId, { field: "pageId", value: pageId }),
      canUsePersonalSite(ctx) ? Promise.all([
        usernameOf(ctx.db, ctx.ownerId), personalSite(ctx.db, accountOf(ctx.ownerId)),
      ]) : null,
    ]);
    const standalone = standaloneSites[0] ?? null;
    const [handle, personalRecord] = personal ?? [null, null];
    const main = handle ? personalRecord : null;
    const roots = main?.personal ? await personalSiteRoots(ctx.db, main.ownerId, main.personal.rootIds) : [];
    const homeId = roots.find((root) => root._id === main?.personal?.homeId)?._id ?? roots[0]?._id;
    const mainSite = main && handle && homeId ? {
      slug: personalSiteSlug(handle), name: main.name, icon: main.icon, description: main.description,
      search: main.search, indexable: main.indexable ?? true, homeId,
    } : null;
    let inMainSite = roots.some((root) => root._id === pageId);
    if (!inMainSite && !standalone && main?.personal && page.parentId) {
      inMainSite = await isUnderSiteEntry(
        ctx.db, page, roots.map((root) => root._id), new Set(main.personal.excludedIds),
        async (path) => {
          const sites = await Promise.all(path.map((id) => ctx.db.list("sites", page.ownerId, { field: "pageId", value: id })));
          return sites.some((rows) => rows.some((site) => !site.personal));
        },
      );
    }
    return { site: standalone, handle, mainSite, inMainSite, canPublishTopLevel: !!ctx.platformAdmin };
  },
});

export const sitesList = defineOp({
  name: "sites.list",
  kind: "query",
  title: "List my websites",
  description: "Lists the standalone sites and the personal site with entries in this workspace.",
  input: z.object({}),
  async run(ctx) {
    const sites = (await ctx.db.list("sites", ctx.ownerId)).filter((site) => !site.personal);
    const handle = canUsePersonalSite(ctx) ? await usernameOf(ctx.db, ctx.ownerId) : null;
    const main = handle ? await personalSite(ctx.db, accountOf(ctx.ownerId)) : null;
    if (handle && main?.personal) {
      const roots = await personalSiteRoots(ctx.db, main.ownerId, main.personal.rootIds);
      if (roots.some((root) => root.ownerId === ctx.ownerId)) {
        const home = roots.find((root) => root._id === main.personal?.homeId) ?? roots[0];
        sites.push({ ...main, slug: personalSiteSlug(handle), pageId: home._id });
      }
    }
    return { sites: sites.sort((a, b) => b.updatedAt - a.updatedAt) };
  },
});

export const sitesPublish = defineOp({
  name: "sites.publish",
  kind: "mutation",
  title: "Publish a page as a website",
  description:
    "Publishes a page and its subpages as a standalone site with its own slug, or adds them to the personal site at /<your handle>. Calling it again updates settings or switches destinations. Anyone with the address can read the published pages.",
  input: z.object({
    pageId: id,
    mode: z.enum(["standalone", "personal"]).optional(),
    slug: slug.optional(),
    home: z.boolean().optional().describe("Make this page the personal site's home page."),
    addAllRoots: z.boolean().optional().describe("Publish all eligible root pages in this workspace to the personal site, moving any standalone root sites."),
    name: z.string().trim().min(1).max(80),
    icon: z.string().max(2048).nullable().optional(),
    description: z.string().trim().max(200).optional(),
    search: z.boolean().optional(),
    indexable: z.boolean().optional().describe("Allow search engines to index this site and list it in the sitemap (default true)."),
    topLevel: z.boolean().optional().describe("Publish at the top level (max.wareed.io/<slug>). Max's platform admins only; everyone else's sites live at /<username>/<slug>."),
  }),
  async run(ctx, input) {
    const page = await requirePage(ctx, input.pageId);
    if(await isCustomerPrivate(ctx.db,page)) throw new MaxError("FORBIDDEN","Customer operations cannot be published.");
    if (page.kind !== "page" || page.isTemplate) throw new MaxError("VALIDATION", "Publish a page (not a database or template) as a website.");
    if (input.mode === "personal") {
      if (!canUsePersonalSite(ctx)) throw new MaxError("FORBIDDEN", "Personal sites can only publish pages from your own workspaces.");
      const handle = await usernameOf(ctx.db, ctx.ownerId);
      if (!handle) throw new MaxError("VALIDATION", "Set a handle before publishing to your personal site.");
      if (!isSiteEntry(page) || input.topLevel) throw new MaxError("VALIDATION", "Choose an eligible page for your personal site.");
      const ownerId = accountOf(ctx.ownerId);
      const existing = await personalSite(ctx.db, ownerId);
      const prior = existing?.personal;
      const added = new Set([page._id]);
      if (input.addAllRoots) {
        const roots = await ctx.db.list("pages", ctx.ownerId, { field: "parentId", value: null });
        for (const root of roots) if (isSiteEntry(root)) added.add(root._id);
      }
      const rootIds = [...new Set([...(prior?.rootIds ?? []), ...added])];
      if (rootIds.length > MAX_SITE_PAGES) throw new MaxError("LIMIT", "Too many entries for one published site.");
      const liveRoots = await personalSiteRoots(ctx.db, ownerId, rootIds);
      if (!liveRoots.some((root) => root._id === page._id)) throw new MaxError("VALIDATION", "This page is inside an unpublished template or archived branch.");
      const homeId = input.home ? page._id : liveRoots.find((root) => root._id === prior?.homeId)?._id ?? liveRoots[0]?._id ?? page._id;
      const fields = {
        name: input.name,
        icon: input.icon === undefined ? existing ? existing.icon : page.icon : input.icon,
        description: input.description ?? existing?.description ?? "",
        search: input.search ?? existing?.search ?? true,
        indexable: input.indexable ?? existing?.indexable ?? true,
        updatedAt: ctx.now,
        personal: { homeId, rootIds, excludedIds: (prior?.excludedIds ?? []).filter((id) => !added.has(id)) },
      };
      const row = { ownerId, pageId: PERSONAL_SITE_KEY, slug: PERSONAL_SITE_KEY, createdAt: existing?.createdAt ?? ctx.now, ...fields };
      const sites = input.addAllRoots ? await ctx.db.list("sites", ctx.ownerId) : await ctx.db.list("sites", ctx.ownerId, { field: "pageId", value: page._id });
      for (const site of sites) if (added.has(site.pageId)) await ctx.db.delete("sites", site._id);
      const _id = existing ? existing._id : await ctx.db.insert("sites", row);
      if (existing) await ctx.db.patch("sites", _id, fields);
      return { site: { ...row, _id, slug: personalSiteSlug(handle), pageId: homeId } };
    }
    const address = input.slug;
    if (!address) throw new MaxError("VALIDATION", "Enter a site address.");
    if (input.topLevel && !ctx.platformAdmin) throw new MaxError("FORBIDDEN", "Only Max's admins publish at the top level. Your site lives at /your-username/address.");
    if(address==="feedback-board"&&!ctx.platformAdmin)throw new MaxError("FORBIDDEN","This address belongs to Max.");
    const existing = (await ctx.db.list("sites", ctx.ownerId, { field: "pageId", value: input.pageId }))[0];
    // A site keeps the address it already has, even if Max reserved that word later.
    if (RESERVED.has(address) && existing?.slug !== address) throw new MaxError("VALIDATION", `“${address}” is reserved. Pick another address.`);
    const taken = (await ctx.db.findBy("sites", "slug", address)).find((s) => s.pageId !== input.pageId || s.ownerId !== ctx.ownerId);
    if (taken) throw new MaxError("CONFLICT", `The address “${address}” is taken. Try another.`);
    // Unchanged unless asked; only an admin's request can make a site top-level.
    const root = input.topLevel === undefined ? !!existing?.root : input.topLevel && !!ctx.platformAdmin;
    if (root && (await ctx.db.findBy("usernames", "username", address)).length) throw new MaxError("CONFLICT", `“${address}” is someone's username. Pick another address.`);
    const indexable = input.indexable === undefined ? (existing?.indexable ?? true) : input.indexable;
    const fields = { slug: address, root, indexable, name: input.name, icon: input.icon === undefined ? (existing?.icon ?? page.icon) : input.icon, description: input.description ?? existing?.description ?? "", search: input.search ?? existing?.search ?? true, updatedAt: ctx.now };
    if (canUsePersonalSite(ctx)) await removePersonalSiteEntry(ctx.db, page, ctx.now);
    if (existing) {
      await ctx.db.patch("sites", existing._id, fields);
      return { site: { ...existing, ...fields } };
    }
    const row = { ownerId: ctx.ownerId, pageId: input.pageId, createdAt: ctx.now, ...fields };
    const _id = await ctx.db.insert("sites", row);
    return { site: { _id, ...row } };
  },
});

export const sitesUnpublish = defineOp({
  name: "sites.unpublish",
  kind: "mutation",
  title: "Unpublish a website",
  description: "Takes a page's website offline. The pages stay in your workspace.",
  input: z.object({ pageId: id }),
  async run(ctx, { pageId }) {
    const page = await requirePage(ctx, pageId, { allowArchived: true });
    if (canUsePersonalSite(ctx)) await removePersonalSiteEntry(ctx.db, page, ctx.now);
    for (const s of await ctx.db.list("sites", ctx.ownerId, { field: "pageId", value: pageId })) await ctx.db.delete("sites", s._id);
    return { ok: true };
  },
});
