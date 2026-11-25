import { LandingContent } from "@/components/marketing/Landing";
import { CLOUD } from "@/lib/config";

export const metadata = { title: "A little space for your whole world" };
export default async function Welcome() {
  if (!CLOUD) return <LandingContent signedIn />;
  const { auth } = await import("@clerk/nextjs/server");
  return <LandingContent signedIn={!!(await auth()).userId} />;
}
