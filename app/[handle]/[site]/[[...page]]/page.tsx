import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SiteView } from "@/components/site/SiteView";
import { AppRoot } from "@/components/AppRoot";
import { isRootSite, siteHandle } from "@/lib/server/invites";
import { buildSiteJsonLd, buildSiteMetadata, getSiteSeo, serializeJsonLd } from "@/lib/server/sites";
import { personalSiteSlug } from "@/lib/domain/personalSites";
import { USERNAME } from "@/lib/domain/usernames";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ handle: string; site: string; page?: string[] }> };

async function resolveRoute(params: Props["params"]) {
  const { handle, site, page } = await params;
  const top = decodeURIComponent(handle).toLowerCase();
  if (/^[a-z0-9-]{3,40}$/.test(top) && (await isRootSite(top))) {
    return { slug: top, pageParam: decodeURIComponent(site), valid: true as const };
  }
  if (USERNAME.test(top) && site.startsWith("~") && !page?.length) {
    return { slug: personalSiteSlug(top), pageParam: site.slice(1), valid: site.length > 1 };
  }
  const slug = decodeURIComponent(site).toLowerCase();
  if (!/^[a-z0-9-]{3,40}$/.test(slug)) return { slug, pageParam: null, valid: false as const };
  const owner = await siteHandle(slug);
  if (owner !== top) return { slug, pageParam: page?.[0] ?? null, valid: false as const };
  return { slug, pageParam: page?.[0] ?? null, valid: true as const };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const resolved = await resolveRoute(params);
  if (!resolved.valid) return { title: "Not found", robots: { index: false, follow: false } };
  const seo = await getSiteSeo(resolved.slug, resolved.pageParam);
  return buildSiteMetadata(seo);
}

/** A published website under its owner's username: max.chaos.fail/<username>/<site>/<page>. */
export default async function UserSite({ params }: Props) {
  const resolved = await resolveRoute(params);
  if (!resolved.valid) notFound();
  const seo = await getSiteSeo(resolved.slug, resolved.pageParam);
  if (resolved.slug.startsWith("~") && !seo) notFound();
  return (
    <AppRoot>
      {seo && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(buildSiteJsonLd(seo)) }}
        />
      )}
      <SiteView slug={resolved.slug} pageParam={resolved.pageParam} />
    </AppRoot>
  );
}
