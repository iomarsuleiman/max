import type { Metadata } from "next";
import { APP_URL } from "@/lib/config";
import { GUIDES } from "@/lib/docs";
import { PRODUCTS } from "./products";

export const TAGLINE = "The open-source workspace your AI can use";
export const PITCH = "Notes, databases, forms and websites in one calm place. Free and open source, and Claude and ChatGPT can work in it with your permission.";

/** One of Max's own public pages. This list drives page metadata, share images, the sitemap and llms.txt. */
export interface PublicPage {
  path: string;
  /** Short name, used in link previews and llms.txt. */
  name: string;
  /** Browser tab and search result title, when it says more than the name. */
  title?: string;
  description: string;
  type?: "website" | "article";
  changeFrequency: "weekly" | "monthly";
  priority: number;
}

export const PUBLIC_PAGES: PublicPage[] = [
  { path: "/pricing", name: "Pricing", description: "Max is free: every feature, with no paid plan. It's open source under the MIT license, so you can also run it yourself.", changeFrequency: "monthly", priority: 0.8 },
  { path: "/integrations", name: "Integrations", description: "Connect Max with Slack, Google Calendar, Google Drive, Gmail, GitHub, Microsoft Teams, Plain, Notion, and MCP AI assistants.", changeFrequency: "weekly", priority: 0.8 },
  { path: "/connect", name: "Connect an assistant", description: "Connect ChatGPT, Claude and other Model Context Protocol (MCP) assistants to your private Max workspace.", changeFrequency: "monthly", priority: 0.7 },
  ...PRODUCTS.map((p) => ({ path: `/product/${p.slug}`, name: p.name, title: `${p.name}: ${p.title}`, description: p.description, changeFrequency: "monthly" as const, priority: 0.8 })),
  { path: "/docs", name: "Guides", description: "How to use Max: pages, organizations, collaboration, publishing, connectors and the API.", changeFrequency: "weekly", priority: 0.8 },
  ...GUIDES.map((g) => ({ path: `/docs/${g.slug}`, name: g.title, description: g.summary, type: "article" as const, changeFrequency: "monthly" as const, priority: 0.7 })),
  { path: "/docs/api-reference", name: "API reference", description: "Every operation Max's API offers to connected apps, with its permission, arguments and a place to try it.", changeFrequency: "weekly", priority: 0.7 },
  { path: "/support", name: "Support", description: "Get help with Max, connected apps (Slack, Google, GitHub, Teams, MCP), accounts, and bug reports.", changeFrequency: "monthly", priority: 0.6 },
  { path: "/privacy", name: "Privacy", description: "How Max stores your workspace, who can see shared and published pages, and how to export or delete your data.", changeFrequency: "monthly", priority: 0.5 },
  { path: "/terms", name: "Terms of service", description: "The rules for using Max, sharing work and sending feedback.", changeFrequency: "monthly", priority: 0.5 },
  { path: "/feedback-policy", name: "Feedback policy", description: "How reports become improvements, and how you control public credit.", changeFrequency: "monthly", priority: 0.5 },
];

export const publicPage = (path: string) => PUBLIC_PAGES.find((p) => p.path === path) ?? null;

function preview(title: string, description: string, url: string, image: string, type: "website" | "article" = "website"): Pick<Metadata, "alternates" | "openGraph" | "twitter"> {
  // A page's own openGraph replaces the layout's, image included, so the image is always set here.
  const images = [{ url: image, width: 1200, height: 630, alt: title }];
  return {
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: "Max", type, images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}

/** The landing's metadata, also used by /welcome (the same page, always reachable when signed in). */
export const HOME_METADATA: Metadata = {
  title: { absolute: `Max: ${TAGLINE}` },
  description: PITCH,
  ...preview(`Max: ${TAGLINE}`, PITCH, APP_URL, "/api/og"),
};

/** Title, description, canonical link and share image for one of Max's public pages. */
export function publicMetadata(path: string): Metadata {
  const page = publicPage(path);
  if (!page) return {};
  return {
    title: page.title ?? page.name,
    description: page.description,
    ...preview(`${page.name} · Max`, page.description, `${APP_URL}${page.path}`, `/api/og?page=${encodeURIComponent(page.path)}`, page.type),
  };
}
