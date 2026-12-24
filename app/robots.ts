import type { MetadataRoute } from "next";
import { APP_URL } from "@/lib/config";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        // Link-preview images are served from the API; crawlers must be able to fetch them.
        allow: ["/", "/api/og"],
        disallow: [
          "/home",
          "/p/",
          "/s/",
          "/w/",
          "/trash",
          "/templates",
          "/graph",
          "/admin",
          "/org",
          "/apps",
          "/forms",
          "/work",
          "/whats-new",
          "/sign-in",
          "/sign-up",
          "/api/",
          "/mcp",
        ],
      },
    ],
    sitemap: `${APP_URL}/sitemap.xml`,
  };
}
