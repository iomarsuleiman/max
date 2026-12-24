import { redirect } from "next/navigation";
import { APP_URL, CLOUD, REPO_URL } from "@/lib/config";
import { LandingContent } from "@/components/marketing/Landing";
import { HOME_METADATA, PITCH } from "@/lib/marketing/pages";
import { serializeJsonLd } from "@/lib/server/sites";

export const metadata = HOME_METADATA;

const LANDING_JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${APP_URL}#website`,
      name: "Max",
      url: APP_URL,
      description: PITCH,
    },
    {
      "@type": "SoftwareApplication",
      name: "Max",
      applicationCategory: "ProductivityApplication",
      operatingSystem: "Web",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      license: "https://opensource.org/license/mit",
      sameAs: [REPO_URL],
      url: APP_URL,
      description: PITCH,
      featureList: ["Pages and databases", "Forms and surveys", "Quizzes with server-side grading", "Timed exams", "Charts and dashboards", "Sharing and organizations", "Website publishing", "MCP server for AI assistants"],
    },
  ],
};

export default async function Landing({ searchParams }: { searchParams: Promise<{ signed_out?: string }> }) {
  if (!CLOUD) redirect("/home");
  const { signed_out } = await searchParams;
  const { auth } = await import("@clerk/nextjs/server");
  const signedIn = !!(await auth()).userId;
  if (signedIn && !signed_out) redirect("/home");
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(LANDING_JSON_LD) }} />
      <LandingContent signedIn={signedIn} />
    </>
  );
}
