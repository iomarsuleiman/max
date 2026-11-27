import type { Metadata } from "next";
import { PublicFormPage } from "@/components/forms/FormRespond";

type Props = { params: Promise<{ token: string }> };

// Form links are private to whoever has them: never indexed.
export const metadata: Metadata = { title: "Form", robots: { index: false, follow: false } };

export default async function FormLink({ params }: Props) {
  const { token } = await params;
  return <PublicFormPage token={/^[A-Za-z0-9]{16,64}$/.test(token) ? token : "invalid-token-0000"} />;
}
