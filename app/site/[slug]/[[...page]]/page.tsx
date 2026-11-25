import type { Metadata } from "next";
import { SiteView } from "@/components/site/SiteView";
import { buildSiteJsonLd, buildSiteMetadata, getSiteSeo, serializeJsonLd } from "@/lib/server/sites";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string; page?: string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, page } = await params;
  const seo = await getSiteSeo(decodeURIComponent(slug).toLowerCase(), page?.[0] ?? null);
  return buildSiteMetadata(seo);
}

/** A published website: /site/<slug> (its home page) and /site/<slug>/<title-words>-<id>. */
export default async function Site({ params }: Props) {
  const { slug, page } = await params;
  const cleanSlug = decodeURIComponent(slug).toLowerCase();
  const pageParam = page?.[0] ?? null;
  const seo = await getSiteSeo(cleanSlug, pageParam);
  return (
    <>
      {seo && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(buildSiteJsonLd(seo)) }}
        />
      )}
      <SiteView slug={cleanSlug} pageParam={pageParam} />
    </>
  );
}
