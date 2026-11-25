import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { InvitePage } from "@/components/marketing/InvitePage";
import { isRootSite, publicProfile } from "@/lib/server/invites";
import { buildSiteJsonLd, buildSiteMetadata, getSiteSeo, serializeJsonLd } from "@/lib/server/sites";
import { SiteView } from "@/components/site/SiteView";
import { AppRoot } from "@/components/AppRoot";
import { USERNAME } from "@/lib/domain/usernames";
import { personalSiteSlug } from "@/lib/domain/personalSites";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ handle: string }> };

async function load(handle: string) {
  const name = decodeURIComponent(handle).toLowerCase().replace(/^@/, "");
  return USERNAME.test(name) ? publicProfile(name) : null;
}

async function landingSite(handle: string) {
  if (/^[a-z0-9-]{3,40}$/.test(handle) && (await isRootSite(handle))) return getSiteSeo(handle);
  return USERNAME.test(handle) ? getSiteSeo(personalSiteSlug(handle)) : null;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const raw = decodeURIComponent((await params).handle).toLowerCase();
  const seo = await landingSite(raw);
  if (seo) return buildSiteMetadata(seo);
  const profile = await load(raw);
  if (!profile) return { title: "Not found", robots: { index: false, follow: false } };
  const title = `${profile.name} invited you to Max`;
  const description = "A calm, private home for your notes, pages and databases. Join with a card and a note waiting for you.";
  const images = [{ url: `/api/og?u=${encodeURIComponent(profile.username)}`, width: 1200, height: 630, alt: title }];
  return { title, description, openGraph: { title, description, type: "website", images }, twitter: { card: "summary_large_image", title, description, images }, robots: { index: false } };
}

/** The personal site's home, a top-level admin site, or the account's invitation to Max. */
export default async function Invite({ params }: Params) {
  const handle = decodeURIComponent((await params).handle).toLowerCase();
  const seo = await landingSite(handle);
  if (seo) {
    return (
      <AppRoot>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(buildSiteJsonLd(seo)) }} />
        <SiteView slug={seo.site.slug} pageParam={null} />
      </AppRoot>
    );
  }
  const profile = await load(handle);
  if (!profile) notFound();
  return <InvitePage profile={profile} member={null} />;
}
