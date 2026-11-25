"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Copy, ExternalLink, Globe } from "@/components/icons";
import { toast } from "sonner";
import { Button, Field, Input, Switch } from "@/components/ui";
import { useOp } from "@/lib/client/data";
import { pageSlug } from "@/lib/pageUrl";
import type { SiteRow } from "@/lib/domain/types";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { useAdminApi } from "@/lib/client/admin";

/** Whether you're one of Max's platform admins (who may publish at the top level). */
function useIsPlatformAdmin() {
  const api = useAdminApi();
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    let live = true;
    api.check().then((r) => live && setAdmin(r.admin && r.role === "admin"), () => undefined);
    return () => {
      live = false;
    };
  }, [api]);
  return admin;
}

const toSlug = (t: string) => pageSlug(t).replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "my-site";

/**
 * Publishes a page and everything inside it as a website, or updates or takes it down.
 * Lives in Share → Publish, like Notion.
 */
export function SiteForm({ page }: { page: { _id: string; title: string; icon?: string | null } }) {
  const ws = useWorkspace();
  const q = useOp<{ site: SiteRow | null }>("sites.get", { pageId: page._id });
  const site = q.data?.site ?? null;
  const [name, setName] = useState(page.title || "My site");
  const [slug, setSlug] = useState(toSlug(page.title));
  const [description, setDescription] = useState("");
  const [search, setSearch] = useState(true);
  const [indexable, setIndexable] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!site) return;
    setName(site.name);
    setSlug(site.slug);
    setDescription(site.description);
    setSearch(site.search);
    setIndexable(site.indexable !== false);
  }, [site]);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  // Sites live under your username: max.chaos.fail/<username>/<site>.
  const username = useOp<{ username: string | null }>("account.username", {}).data?.username;
  // Max's admins can also publish at the top level: max.chaos.fail/<site>.
  const isAdmin = useIsPlatformAdmin();
  const [topLevel, setTopLevel] = useState(false);
  useEffect(() => setTopLevel(!!site?.root), [site?.root]);
  const siteUrl = (s: string) => (topLevel ? `${origin}/${s}` : username ? `${origin}/${username}/${s}` : `${origin}/site/${s}`);
  const url = siteUrl(slug);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await ws.call("sites.publish", { pageId: page._id, slug, name, description, search, indexable, icon: page.icon ?? null, ...(isAdmin ? { topLevel } : {}) });
      toast.success(site ? "Site updated" : "Your site is live", { action: { label: "Open", onClick: () => window.open(url, "_blank", "noopener") } });
    } catch (err) {
      notifyError(err, "Couldn't publish the site.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" aria-label="Publish as a site">
        <Field label="Site name" htmlFor="site-name">
          <Input id="site-name" value={name} maxLength={80} required onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Address" htmlFor="site-slug" help={<span className="break-all font-mono text-[12px]">{url}</span>}>
          <Input id="site-slug" value={slug} maxLength={40} required pattern="[a-z0-9][a-z0-9-]{1,38}[a-z0-9]" onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} />
        </Field>
        {isAdmin && (
          <label className="flex items-center justify-between gap-3 text-[13px]">
            <span>
              <span className="block font-medium">Top-level address</span>
              <span className="block text-[12px] text-fg-3">Only Max&apos;s admins: {origin.replace(/^https?:\/\//, "")}/{slug} instead of under your username.</span>
            </span>
            <Switch checked={topLevel} onCheckedChange={setTopLevel} label="Top-level address" />
          </label>
        )}
        <Field label="Description" htmlFor="site-description">
          <Input id="site-description" value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} placeholder="What this site is about (optional)" />
        </Field>
        <div className="flex items-center justify-between gap-3 text-[13.5px]">
          <span>Visitors can search the site</span>
          <Switch label="Visitors can search the site" checked={search} onCheckedChange={setSearch} />
        </div>
        <div className="flex items-center justify-between gap-3 text-[13.5px]">
          <span>
            <span className="block">Search engine indexing</span>
            <span className="block text-[12px] text-fg-3">Allow search engines to index this site and include it in the sitemap.</span>
          </span>
          <Switch label="Search engine indexing" checked={indexable} onCheckedChange={setIndexable} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" variant="primary" icon={<Globe className="size-4" />} pending={busy}>
            {site ? "Update site" : "Publish site"}
          </Button>
          {site && (
            <>
              <Button size="sm" icon={<ExternalLink className="size-4" />} onClick={() => window.open(siteUrl(site.slug), "_blank", "noopener")}>
                Open
              </Button>
              <Button size="sm" variant="ghost" icon={<Copy className="size-4" />} onClick={() => void navigator.clipboard.writeText(siteUrl(site.slug)).then(() => toast.success("Link copied", { duration: 1500 }))}>
                Copy link
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="ms-auto text-danger hover:bg-danger-soft"
                onClick={async () => {
                  try {
                    await ws.call("sites.unpublish", { pageId: page._id });
                    toast.success("Site taken down");
                  } catch (err) {
                    notifyError(err);
                  }
                }}
              >
                Unpublish
              </Button>
            </>
          )}
        </div>
    </form>
  );
}
