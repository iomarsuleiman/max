import type { Metadata } from "next";
import Link from "next/link";
import { PublicFrame } from "@/components/marketing/PublicFrame";
import { APP_URL } from "@/lib/config";

export const metadata: Metadata = {
  title: "Support",
  description: "Get help with Max, connected apps (Slack, Google, GitHub, Teams, MCP), accounts, and bug reports.",
  alternates: { canonical: `${APP_URL}/support` },
  openGraph: {
    title: "Support · Max",
    description: "Get help with Max, connected apps (Slack, Google, GitHub, Teams, MCP), accounts, and bug reports.",
    url: `${APP_URL}/support`,
    type: "website",
  },
};

const SUPPORT_EMAIL = "support@wareed.io";

const sections: [string, string[]][] = [
  [
    "Contact support",
    [
      `Email us at ${SUPPORT_EMAIL} with your question, account email, and a short description of what happened. We typically reply within 1–2 business days.`,
      "For product bugs and suggestions, use Settings → About → Send feedback or max.chaos.fail/feedback. Keep the receipt if you want to withdraw public credit or request deletion. Do not post security issues or private information on the public feedback board.",
    ],
  ],
  [
    "Connected apps & integrations",
    [
      "Connect or manage Slack, Google Calendar, Google Drive, Gmail, GitHub, Microsoft Teams, Plain, Notion imports, and MCP assistants from Settings → Connections.",
      "For Slack, Max only posts messages to the specific channel you choose when connecting. It never reads your Slack messages or private channels.",
      "To disconnect an app or revoke access at any time, open Settings → Connections, click the ⋯ menu next to the service, and choose Disconnect. Max immediately erases stored credentials and stops active syncs.",
    ],
  ],
  [
    "Account, billing & data controls",
    [
      "Export your entire workspace as Markdown or JSON anytime from Settings → Data & export.",
      "Deleted pages move to Trash first and can be restored until you empty the trash.",
      "To permanently remove all workspace data or delete your account, go to Settings → My account → Danger zone.",
    ],
  ],
  [
    "Security & privacy",
    [
      "Every workspace is private by default. Max does not sell your data, show ads, or train AI models on your notes.",
      "If you discover a security issue, email support@wareed.io with details so we can investigate and respond promptly.",
    ],
  ],
];

const tints = ["#c5f2e5", "#ffe6a1", "#ccdde7", "#f6d5eb"];

export default function SupportPage() {
  return (
    <PublicFrame>
      <article className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
        <p className="font-mono text-[11px] font-bold tracking-[.18em] text-fg-3">SUPPORT</p>
        <h1 className="landing-headline mt-3 text-[40px] leading-[1.08] font-semibold tracking-[-.03em] text-balance sm:text-5xl">
          How can we help?
        </h1>
        <p className="mt-4 max-w-xl text-[17px] leading-relaxed text-fg-2">
          Reach the Max team directly, troubleshoot connected apps like Slack and Google, or browse the guides.
        </p>

        <div className="mt-8 flex flex-wrap items-center gap-3">
          <a
            href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Max Support Request")}`}
            className="inline-flex h-10 items-center rounded-full bg-fg px-5 text-[14px] font-medium text-canvas transition-opacity hover:opacity-90"
          >
            Email {SUPPORT_EMAIL}
          </a>
          <Link
            href="/docs"
            className="inline-flex h-10 items-center rounded-full px-5 text-[14px] font-medium text-fg shadow-[0_0_0_1px_var(--line-strong)] transition-colors hover:bg-hover"
          >
            Read the guides
          </Link>
          <Link
            href="/privacy"
            className="inline-flex h-10 items-center rounded-full px-5 text-[14px] font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
          >
            Privacy policy
          </Link>
        </div>

        <div className="mt-12 grid gap-4">
          {sections.map(([title, items], i) => (
            <section
              key={title}
              className="rounded-[24px] bg-surface p-6 shadow-[0_0_0_1px_var(--line),0_14px_30px_-22px_rgb(0_0_0/.3)] sm:p-8"
              aria-labelledby={`support-${i}`}
            >
              <div className="flex items-center gap-3">
                <span
                  className="grid size-8 shrink-0 place-items-center rounded-full font-mono text-[12px] font-bold text-[#2b2620]"
                  style={{ background: tints[i % tints.length] }}
                  aria-hidden
                >
                  {String(i + 1).padStart(2, "0")}
                </span>
                <h2 id={`support-${i}`} className="text-lg font-semibold tracking-tight">
                  {title}
                </h2>
              </div>
              <ul className="mt-4 grid gap-3 text-[15px] leading-relaxed text-fg-2">
                {items.map((item) => (
                  <li
                    key={item}
                    className="relative ps-5 before:absolute before:start-0 before:top-[.7em] before:size-1.5 before:rounded-full before:bg-fg-3"
                  >
                    {item}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </article>
    </PublicFrame>
  );
}
