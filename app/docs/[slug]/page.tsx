import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PublicFrame } from "@/components/marketing/PublicFrame";
import { APP_URL } from "@/lib/config";
import { GUIDES } from "@/lib/docs";
import { serializeJsonLd } from "@/lib/server/sites";
import { GuideArticle } from "../Guide";

export function generateStaticParams() {
  return GUIDES.map((g) => ({ slug: g.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const guide = GUIDES.find((g) => g.slug === slug);
  if (!guide) return {};
  const url = `${APP_URL}/docs/${guide.slug}`;
  return {
    title: guide.title,
    description: guide.summary,
    alternates: { canonical: url },
    openGraph: { title: `${guide.title} · Max`, description: guide.summary, url, type: "article" },
    twitter: { card: "summary_large_image", title: `${guide.title} · Max`, description: guide.summary },
  };
}

export default async function GuidePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const at = GUIDES.findIndex((g) => g.slug === slug);
  if (at < 0) notFound();
  const guide = GUIDES[at];
  const url = `${APP_URL}/docs/${guide.slug}`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "TechArticle",
        headline: guide.title,
        description: guide.summary,
        url,
        publisher: { "@type": "Organization", name: "Max", url: APP_URL },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Guides", item: `${APP_URL}/docs` },
          { "@type": "ListItem", position: 2, name: guide.title, item: url },
        ],
      },
    ],
  };
  return (
    <PublicFrame>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />
      <GuideArticle guide={guide} prev={GUIDES[at - 1] ?? null} next={GUIDES[at + 1] ?? null} />
    </PublicFrame>
  );
}
