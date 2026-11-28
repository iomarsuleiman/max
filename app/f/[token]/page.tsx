import type { Metadata } from "next";
import { PublicFormPage } from "@/components/forms/FormRespond";
import { publicFormForServer } from "@/lib/server/forms";

type Props = { params: Promise<{ token: string }> };

const validToken = (token: string) => (/^[A-Za-z0-9]{16,64}$/.test(token) ? token : "invalid-token-0000");

// Form links are private to whoever has them: never indexed. The title helps people recognise the tab.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const initial = await publicFormForServer(validToken((await params).token));
  const robots = { index: false, follow: false };
  return { title: initial?.form.title || "Form", description: initial?.form.description?.slice(0, 160) || "A form on Max.", robots };
}

export default async function FormLink({ params }: Props) {
  const token = validToken((await params).token);
  return <PublicFormPage token={token} initial={await publicFormForServer(token)} />;
}
