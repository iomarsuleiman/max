import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { APP_URL, CLOUD } from "@/lib/config";
import { LandingContent } from "@/components/marketing/Landing";
import { serializeJsonLd } from "@/lib/server/sites";

export const metadata: Metadata = {
  alternates: { canonical: APP_URL },
};

const LANDING_JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${APP_URL}#website`,
      name: "Max",
      url: APP_URL,
      description: "A calm, private workspace for notes, databases, forms and quizzes, shared with the people you work with.",
    },
    {
      "@type": "SoftwareApplication",
      name: "Max",
      applicationCategory: "ProductivityApplication",
      operatingSystem: "Web",
      url: APP_URL,
      description: "A calm, private workspace for notes, databases, forms and quizzes, shared with the people you work with.",
      featureList: ["Pages and databases", "Forms and surveys", "Quizzes with server-side grading", "Timed exams", "Charts and dashboards", "Sharing and organizations", "Website publishing"],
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
