import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AppRoot } from "@/components/AppRoot";
import { PublicFormPage } from "@/components/forms/FormRespond";
import { formTokenForLink, publicFormForServer } from "@/lib/server/forms";

type Props = { params: Promise<{ handle: string; slug: string }> };

async function tokenFor(params: Props["params"]) {
  const { handle, slug } = await params;
  const h = decodeURIComponent(handle).toLowerCase().replace(/^@/, "");
  const s = decodeURIComponent(slug).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(h) || !/^[a-z0-9-]{3,48}$/.test(s)) return null;
  return formTokenForLink(h, s);
}

// Like /f/<token>: private to whoever has the address, never indexed.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const token = await tokenFor(params);
  const initial = token ? await publicFormForServer(token) : null;
  return { title: initial?.form.title || "Form", description: initial?.form.description?.slice(0, 160) || "A form on Max.", robots: { index: false, follow: false } };
}

/** A form, quiz or exam at its readable address: /<username or organization>/form/<slug>. */
export default async function FormAtAddress({ params }: Props) {
  const token = await tokenFor(params);
  if (!token) notFound();
  return (
    <AppRoot>
      <PublicFormPage token={token} initial={await publicFormForServer(token)} />
    </AppRoot>
  );
}
