"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Copy, ExternalLink, Globe } from "@/components/icons";
import { toast } from "sonner";
import { Button, Field, Input, Select, Spinner, Switch } from "@/components/ui";
import { useOp } from "@/lib/client/data";
import { pageSlug, personalSitePagePath } from "@/lib/pageUrl";
import type { SiteRow } from "@/lib/domain/types";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { useAdminApi } from "@/lib/client/admin";

function useIsPlatformAdmin() {
  const api = useAdminApi();
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    let live = true;
    api.check().then((r) => live && setAdmin(r.admin && r.role === "admin"), () => undefined);
    return () => { live = false; };
  }, [api]);
  return admin;
}

type Page = { _id: string; title: string; icon?: string | null };
type Mode = "personal" | "standalone";
type SiteSettings = Pick<SiteRow, "slug" | "name" | "icon" | "description" | "search" | "indexable">;
type PublishState = {
  site: SiteRow | null;
  handle: string | null;
  mainSite: (SiteSettings & { homeId: string }) | null;
  inMainSite: boolean;
};

function toSlug(title: string) {
  const slug = pageSlug(title).replace(/[^a-z0-9-]/g, "").slice(0, 40).replace(/^-+|-+$/g, "");
  return slug.length >= 3 ? slug : slug ? `${slug}-site` : "my-site";
}

function standalonePath(slug: string, handle: string | null, topLevel: boolean) {
  return topLevel ? `/${slug}` : `/${handle || "site"}/${slug}`;
}

export function SiteForm({ page, preview, legacy }: { page: Page; preview: ReactNode; legacy?: ReactNode }) {
  const q = useOp<PublishState>("sites.get", { pageId: page._id });
  if (q.error) return <div className="grid gap-3"><p role="alert" className="text-[13px] text-danger">{q.error.message}</p>{legacy}</div>;
  if (!q.data) return <Spinner aria-label="Loading publishing settings" />;
  const { site, inMainSite } = q.data;
  const currentMode = inMainSite ? "personal" : site ? "standalone" : null;
  return <PublishForm key={`${page._id}:${currentMode}`} page={page} state={q.data} currentMode={currentMode} preview={preview} legacy={legacy} />;
}

function PublishForm({ page, state, currentMode, preview, legacy }: { page: Page; state: PublishState; currentMode: Mode | null; preview: ReactNode; legacy?: ReactNode }) {
  const [mode, setMode] = useState<Mode>(currentMode ?? "standalone");
  const [busy, setBusy] = useState(false);
  const { site, handle, mainSite } = state;
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const personalBase = `/${handle}`;
  const livePath = currentMode === "personal" && mainSite
    ? mainSite.homeId === page._id ? personalBase : personalSitePagePath(personalBase, page._id, page.title)
    : site ? standalonePath(site.slug, handle, !!site.root) : null;
  const liveUrl = livePath ? `${origin}${livePath}` : null;
  const settings = mode === "personal" ? mainSite : site;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      {liveUrl ? (
        <div className="grid min-w-0 gap-2">
          <p className="text-[14px] font-semibold">Live on the web</p>
          <span className="break-all rounded-md bg-surface-2 px-2 py-1.5 font-mono text-[12px] text-fg-2">{liveUrl}</span>
          <div className="flex gap-2">
            <Button size="sm" icon={<ExternalLink className="size-4" />} onClick={() => window.open(liveUrl, "_blank", "noopener")}>Open</Button>
            <Button size="sm" variant="ghost" icon={<Copy className="size-4" />} onClick={() => void navigator.clipboard.writeText(liveUrl).then(() => toast.success("Link copied"), (err) => notifyError(err))}>Copy link</Button>
          </div>
        </div>
      ) : legacy ?? preview}
      <Field label="Publish destination" htmlFor="site-destination">
        <Select<Mode>
          id="site-destination"
          label="Publish destination"
          disabled={busy}
          value={mode}
          onChange={setMode}
          options={[
            { value: "personal", label: handle ? `Add to /${handle}` : "Add to your main site", disabled: !handle },
            { value: "standalone", label: "Publish as a separate site" },
          ]}
          className="w-full"
        />
      </Field>
      {!handle && <p className="text-[12px] text-fg-3">Set a handle in your account settings to use a personal site. Organization pages can be published as separate sites.</p>}
      <SiteSettingsForm key={mode} {...{ page, mode, currentMode, settings, handle, origin, busy, setBusy }} existingTopLevel={!!site?.root} homeId={mainSite?.homeId} hasLegacy={!!legacy} />
      {liveUrl && legacy && (
        <details className="text-[13px]">
          <summary className="cursor-pointer text-fg-3">Existing public page link</summary>
          <div className="mt-2">{legacy}</div>
        </details>
      )}
    </div>
  );
}

function SiteSettingsForm({ page, mode, currentMode, settings, handle, origin, existingTopLevel, homeId, hasLegacy, busy, setBusy }: {
  page: Page;
  mode: Mode;
  currentMode: Mode | null;
  settings: SiteSettings | null;
  handle: string | null;
  origin: string;
  existingTopLevel: boolean;
  homeId?: string;
  hasLegacy: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const ws = useWorkspace();
  const isAdmin = useIsPlatformAdmin();
  const personal = mode === "personal";
  const [name, setName] = useState(settings?.name ?? (page.title.trim().slice(0, 80) || "My site"));
  const [slug, setSlug] = useState(personal ? "" : settings?.slug ?? toSlug(page.title));
  const [description, setDescription] = useState(settings?.description ?? "");
  const [search, setSearch] = useState(settings?.search ?? true);
  const [indexable, setIndexable] = useState(settings?.indexable ?? true);
  const [topLevel, setTopLevel] = useState(existingTopLevel);
  const [home, setHome] = useState(false);
  const [addAllRoots, setAddAllRoots] = useState(false);
  const address = personal ? `/${handle}` : standalonePath(slug, handle, topLevel);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const { site } = await ws.call<{ site: SiteRow }>("sites.publish", {
        pageId: page._id, mode, name, description, search, indexable,
        ...(personal ? { home, addAllRoots } : { slug, icon: page.icon ?? null, ...(isAdmin ? { topLevel } : {}) }),
      });
      setAddAllRoots(false);
      setHome(false);
      const path = personal
        ? site.pageId === page._id ? address : personalSitePagePath(address, page._id, page.title)
        : standalonePath(site.slug, handle, !!site.root);
      toast.success(currentMode ? "Site updated" : "Your site is live", { action: { label: "Open", onClick: () => window.open(path, "_blank", "noopener") } });
    } catch (err) {
      notifyError(err, "Couldn't publish the site.");
    } finally {
      setBusy(false);
    }
  };
  const unpublish = async () => {
    setBusy(true);
    try {
      await ws.call("sites.unpublish", { pageId: page._id });
      toast.success(currentMode === "personal" ? `Removed from /${handle}` : "Site taken down");
    } catch (err) {
      notifyError(err, "Couldn't unpublish the site.");
    } finally {
      setBusy(false);
    }
  };
  const options = (
    <div className="grid min-w-0 gap-3">
      <Field label="Description" htmlFor="site-description">
        <Input id="site-description" value={description} maxLength={200} onChange={(event) => setDescription(event.target.value)} placeholder="Optional" />
      </Field>
      <div className="flex items-center justify-between gap-3 text-[13px]">
        <span>Visitors can search the site</span>
        <Switch label="Visitors can search the site" checked={search} onCheckedChange={setSearch} />
      </div>
      <div className="flex items-center justify-between gap-3 text-[13px]">
        <span>Search engine indexing</span>
        <Switch label="Search engine indexing" checked={indexable} onCheckedChange={setIndexable} />
      </div>
    </div>
  );
  return (
    <form onSubmit={submit} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" aria-label="Site settings">
      {personal ? (
        <>
          <p className="break-all text-[12px] text-fg-3">{origin}{address}</p>
          {homeId && homeId !== page._id && <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={home} onChange={(event) => setHome(event.target.checked)} />Set as {address} home page</label>}
          {homeId === page._id && <p className="text-[13px]">This is the home page for {address}.</p>}
          <label className="flex items-start gap-2 text-[13px]">
            <input type="checkbox" className="mt-0.5" checked={addAllRoots} onChange={(event) => setAddAllRoots(event.target.checked)} />
            <span>Add all root pages in this workspace<span className="block text-[12px] text-fg-3">Publishes their subpages too and moves any of those roots with separate sites.</span></span>
          </label>
        </>
      ) : (
        <>
          <Field label="Address" htmlFor="site-slug" help={<span className="break-all font-mono text-[12px]">{origin}{address}</span>}>
            <Input id="site-slug" value={slug} maxLength={40} required pattern="[a-z0-9][a-z0-9\x2d]{1,38}[a-z0-9]" onChange={(event) => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} />
          </Field>
          {isAdmin && (
            <div className="flex items-center justify-between gap-3 text-[13px]">
              <span>Top-level address</span>
              <Switch checked={topLevel} onCheckedChange={setTopLevel} label="Top-level address" />
            </div>
          )}
        </>
      )}
      <Field label="Site name" htmlFor="site-name">
        <Input id="site-name" value={name} maxLength={80} required onChange={(event) => setName(event.target.value)} />
      </Field>
      {currentMode ? options : (
        <details className="text-[13px]">
          <summary className="cursor-pointer text-fg-3">Site settings</summary>
          <div className="mt-2">{options}</div>
        </details>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" variant="primary" icon={<Globe className="size-4" />} pending={busy}>{currentMode ? "Update site" : hasLegacy ? "Publish site" : "Publish"}</Button>
        {currentMode && <Button size="sm" variant="ghost" className="ms-auto text-danger hover:bg-danger-soft" disabled={busy} onClick={() => void unpublish()}>
          {currentMode === "personal" ? `Remove from /${handle}` : "Unpublish"}
        </Button>}
      </div>
    </form>
  );
}
