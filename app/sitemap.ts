import type { MetadataRoute } from "next";
import { APP_URL } from "@/lib/config";
import { PUBLIC_PAGES } from "@/lib/marketing/pages";
import { getIndexableSites } from "@/lib/server/sites";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const core: MetadataRoute.Sitemap = [
    { url: APP_URL, changeFrequency: "weekly", priority: 1 },
    ...PUBLIC_PAGES.map((p) => ({ url: `${APP_URL}${p.path}`, changeFrequency: p.changeFrequency, priority: p.priority })),
  ];

  const published = await getIndexableSites();
  const seen = new Set(core.map((entry) => entry.url));
  const siteEntries: MetadataRoute.Sitemap = [];
  for (const item of published) {
    const url = `${APP_URL}${item.canonicalPath}`;
    if (seen.has(url)) continue;
    seen.add(url);
    siteEntries.push({
      url,
      lastModified: new Date(item.updatedAt),
      changeFrequency: "weekly",
      priority: item.isRoot ? 0.8 : 0.6,
    });
  }
  return [...core, ...siteEntries];
}
