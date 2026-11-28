import { redirect } from "next/navigation";
import Link from "next/link";
import { SignUp } from "@clerk/nextjs";
import { CLOUD } from "@/lib/config";
import { AuthFrame } from "../../AuthFrame";
import { safeReturn } from "../../returnPath";

export const metadata = { title: "Create your account" };

export default async function SignUpPage({ searchParams }: { searchParams: Promise<{ redirect_url?: string | string[] }> }) {
  if (!CLOUD) redirect("/home");
  const back = safeReturn((await searchParams).redirect_url);
  return (
    <AuthFrame>
      <SignUp routing="path" path="/sign-up" signInUrl={back ? `/sign-in?redirect_url=${encodeURIComponent(back)}` : "/sign-in"} fallbackRedirectUrl={back ?? "/home"} />
      <p className="mt-4 text-center text-xs text-fg-3">Read our <Link className="underline" href="/terms">Terms of service</Link> and <Link className="underline" href="/privacy">Privacy policy</Link>.</p>
    </AuthFrame>
  );
}
