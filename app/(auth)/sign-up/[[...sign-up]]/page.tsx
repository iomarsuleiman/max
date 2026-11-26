import { redirect } from "next/navigation";
import Link from "next/link";
import { SignUp } from "@clerk/nextjs";
import { CLOUD } from "@/lib/config";
import { AuthFrame } from "../../AuthFrame";

export const metadata = { title: "Create your account" };

export default function SignUpPage() {
  if (!CLOUD) redirect("/home");
  return (
    <AuthFrame>
      <SignUp routing="path" path="/sign-up" signInUrl="/sign-in" fallbackRedirectUrl="/home" />
      <p className="mt-4 text-center text-xs text-fg-3">Read our <Link className="underline" href="/terms">Terms of service</Link> and <Link className="underline" href="/privacy">Privacy policy</Link>.</p>
    </AuthFrame>
  );
}
