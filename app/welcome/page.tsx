import { LandingContent } from "@/components/marketing/Landing";
import { CLOUD } from "@/lib/config";
import { HOME_METADATA } from "@/lib/marketing/pages";

export const metadata = HOME_METADATA;
export default async function Welcome() {
  if (!CLOUD) return <LandingContent signedIn />;
  const { auth } = await import("@clerk/nextjs/server");
  return <LandingContent signedIn={!!(await auth()).userId} />;
}
