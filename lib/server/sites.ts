import "server-only";
import type { Metadata } from "next";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { APP_URL, CLOUD, CONVEX_URL } from "@/lib/config";
import type { SiteSeoInfo, SitemapSiteEntry } from "@/lib/domain/sites";
import { localDb, localModeAllowed } from "./local";

/** Public SEO lookup for a published site and optional subpage (cloud & local parity). */
export async function getSiteSeo(slug: string, pageParam?: string | null): Promise<SiteSeoInfo | null> {
  try {
    const clean = slug.trim().toLowerCase();
    if (!clean) return null;
    if (CLOUD) {
      return (await new ConvexHttpClient(CONVEX_URL).query(anyApi.sites.seo, { slug: clean, pageParam: pageParam ?? null })) as SiteSeoInfo | null;
    }
    if (!localModeAllowed()) return null;
    return (await import("@/lib/domain/sites")).siteSeo(await localDb(), clean, pageParam ?? null);
  } catch {
    return null;
  }
}

/** Lists all indexable published site pages for dynamic sitemap generation (cloud & local parity). */
export async function getIndexableSites(): Promise<SitemapSiteEntry[]> {
  try {
    if (CLOUD) {
      return (await new ConvexHttpClient(CONVEX_URL).query(anyApi.sites.sitemap, {})) as SitemapSiteEntry[];
    }
    if (!localModeAllowed()) return [];
    return (await import("@/lib/domain/sites")).listIndexableSites(await localDb());
  } catch {
    return [];
  }
}

/** Escapes characters that could break out of an inline `<script type="application/ld+json">` tag. */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Builds complete Next.js Metadata (canonical, robots, OG, Twitter) for a published website page. */
export function buildSiteMetadata(seo: SiteSeoInfo | null): Metadata {
  if (!seo) {
    return { title: "Site not found", robots: { index: false, follow: false } };
  }
  const title = seo.page.isRoot ? seo.site.name : `${seo.page.title} · ${seo.site.name}`;
  const description =
    (seo.page.isRoot ? seo.site.description || seo.excerpt : seo.excerpt || seo.site.description) ||
    `${seo.site.name} — published with Max.`;
  const canonicalUrl = `${APP_URL}${seo.canonicalPath}`;
  const ogParams = new URLSearchParams({ s: seo.site.slug });
  if (!seo.page.isRoot) ogParams.set("p", seo.page._id);
  const ogImage = `${APP_URL}/api/og?${ogParams.toString()}`;
  const images = [{ url: ogImage, width: 1200, height: 630, alt: title }];
  const robots = seo.site.indexable ? { index: true, follow: true } : { index: false, follow: false };

  return {
    title: { absolute: title },
    description,
    alternates: { canonical: canonicalUrl },
    robots,
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      siteName: seo.site.name,
      type: seo.page.isRoot ? "website" : "article",
      ...(seo.page.isRoot
        ? {}
        : {
            publishedTime: new Date(seo.page.createdAt).toISOString(),
            modifiedTime: new Date(seo.page.updatedAt).toISOString(),
          }),
      images,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images,
    },
  };
}

/** Builds schema.org JSON-LD graph (`WebSite`, `WebPage`/`Article`, `BreadcrumbList`) for a published site page. */
export function buildSiteJsonLd(seo: SiteSeoInfo): Record<string, unknown> {
  const siteRootPath = seo.site.slug.startsWith("~") ? `/${seo.handle}` : seo.breadcrumbs[0]?.path ?? seo.canonicalPath;
  const siteUrl = `${APP_URL}${siteRootPath}`;
  const pageUrl = `${APP_URL}${seo.canonicalPath}`;
  const description =
    (seo.page.isRoot ? seo.site.description || seo.excerpt : seo.excerpt || seo.site.description) ||
    `${seo.site.name} — published with Max.`;

  const website: Record<string, unknown> = {
    "@type": "WebSite",
    "@id": `${siteUrl}#website`,
    name: seo.site.name,
    url: siteUrl,
    ...(seo.site.description ? { description: seo.site.description } : {}),
  };

  const pageNode: Record<string, unknown> = {
    "@type": seo.page.isRoot ? "WebPage" : "Article",
    "@id": `${pageUrl}#page`,
    url: pageUrl,
    name: seo.page.isRoot ? seo.site.name : seo.page.title,
    ...(seo.page.isRoot ? {} : { headline: seo.page.title }),
    description,
    isPartOf: { "@id": `${siteUrl}#website` },
    datePublished: new Date(seo.page.createdAt).toISOString(),
    dateModified: new Date(seo.page.updatedAt).toISOString(),
  };

  const breadcrumb: Record<string, unknown> = {
    "@type": "BreadcrumbList",
    itemListElement: seo.breadcrumbs.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.title,
      item: `${APP_URL}${crumb.path}`,
    })),
  };

  return {
    "@context": "https://schema.org",
    "@graph": [website, pageNode, breadcrumb],
  };
}
