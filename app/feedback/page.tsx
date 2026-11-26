import type { Metadata } from "next";
import { ProductFeedbackForm } from "@/components/feedback/ProductFeedback";

export const metadata: Metadata = {
  title: "Send feedback",
  robots: { index: false, follow: false },
};

/** Independent of the authenticated workspace, also accessible after a root-level crash. */
export default function FeedbackPage() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col justify-center px-4 py-10 sm:px-6">
      <section className="grid min-w-0 gap-5 rounded-xl bg-overlay p-5 shadow-[0_0_0_1px_var(--line)] sm:p-6" aria-labelledby="feedback-title">
        <div>
          <p className="mb-2 text-xs text-fg-3">Max</p>
          <h1 id="feedback-title" className="text-xl font-semibold tracking-tight">Send feedback</h1>
          <p className="mt-1 text-sm text-fg-2">Report a problem or tell us what could be better.</p>
        </div>
        <ProductFeedbackForm area="Recovery" crash />
      </section>
    </main>
  );
}
