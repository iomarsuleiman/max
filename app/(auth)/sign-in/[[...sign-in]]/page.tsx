import { redirect } from "next/navigation";
import { SignIn } from "@clerk/nextjs";
import { CLOUD } from "@/lib/config";
import { AuthFrame } from "../../AuthFrame";
import { safeReturn } from "../../returnPath";

export const metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ redirect_url?: string | string[] }> }) {
  if (!CLOUD) redirect("/home");
  const back = safeReturn((await searchParams).redirect_url);
  // Already signed in (say, from a form that asked before sign-in had loaded): go straight back.
  if (back) {
    const { auth } = await import("@clerk/nextjs/server");
    if ((await auth()).userId) redirect(back);
  }
  return (
    <AuthFrame>
      <SignIn routing="path" path="/sign-in" signUpUrl={back ? `/sign-up?redirect_url=${encodeURIComponent(back)}` : "/sign-up"} fallbackRedirectUrl={back ?? "/home"} />
    </AuthFrame>
  );
}
