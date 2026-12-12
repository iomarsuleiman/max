import type { ReactNode } from "react";
import type { Metadata } from "next";
import { PublicFrame } from "@/components/marketing/PublicFrame";
import { APP_URL } from "@/lib/config";

export const metadata: Metadata = {
  title: "Privacy",
  description: "How Max stores your workspace, who can see shared and published pages, and how to export or delete your data.",
  alternates: { canonical: `${APP_URL}/privacy` },
  openGraph: {
    title: "Privacy · Max",
    description: "How Max stores your workspace, who can see shared and published pages, and how to export or delete your data.",
    url: `${APP_URL}/privacy`,
    type: "website",
  },
};

const sections: [string, ReactNode[]][] = [
  ["What Max stores", [
    "Your account identity (name, email and sign-in details) is handled by our sign-in provider, Clerk.",
    "Your pages, databases, files and preferences are stored using Max’s data infrastructure (including Convex and Cloudflare R2 where configured). Personal workspaces are associated with your account; shared workspaces belong to the organization.",
    "When an assistant is connected, Max logs which operation it ran and whether it succeeded, never the content of your notes.",
  ]],
  ["Who can see your workspace", [
    "Personal workspaces are private by default. Organization workspaces are accessible according to their membership and permissions. The server checks access to every workspace operation.",
    "When you share a page, the people you invite (and, if you turn it on, anyone signed in to Max with its link) can open that page and the pages inside it, at the level you chose: view, comment, edit or full access. They never see the pages above it or anything else in your workspace.",
    "While a shared page is open, the people on it see each other's names, pictures and cursors, and edits are sent to everyone in the page as they're typed.",
    "If you publish a page to the web, anyone with its link can read that page and the pages inside it without an account. Published sites can be indexable or non-indexable, depending on your publishing settings. Search engines and other visitors may retain copies. Turn publishing off from the Share menu at any time.",
    "Anyone a page is shared with, or who has its published link, can duplicate it into their own workspace. Their copy is theirs; changing your sharing later doesn't remove it.",
    "To invite someone by email, Max checks whether that email belongs to a Max account. A signed-in person can learn that an email has an account this way, as in other tools that share by email.",
    "Connected assistants act with the access you give them, including managing who a page is shared with, and you can revoke them at any time in Settings → Connections.",
  ]],
  ["Your membership card", [
    "Your card shows the name you choose, the date you joined and your member number (your place among everyone who joined Max). It's kept in your account and only leaves it when you download or share it.",
    "The card's QR code opens Max's invitation page and includes only your member number, never your name, email or workspace.",
  ]],
  ["What Max doesn't do", [
    "Max doesn't sell your data, show ads, or use your notes to train AI models.",
    "Max does not attach the text of your pages or raw error stacks automatically to product feedback. Do not include private material in a report.",
  ]],
  ["Google API data and Limited Use", [
    <>
      Max&apos;s use and transfer to any other app of information received from Google APIs adheres to the{" "}
      <a className="underline underline-offset-2" href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">
        Google API Services User Data Policy
      </a>
      , including the Limited Use requirements.
    </>,
    "Optional Google connectors request only the scopes you explicitly enable: Google Calendar events (calendar.events), Google Drive file metadata (drive.metadata.readonly), and Gmail message metadata (gmail.metadata). Sign-in with Google uses only your basic profile and email.",
    "Google OAuth tokens are encrypted at rest and used solely to sync the items you connect into your workspace. Max does not transfer Google user data to third parties for advertising, data brokering, or surveillance, and does not use data obtained through Google Workspace APIs to develop, improve, or train generalized AI or machine learning models.",
    "You can disconnect any Google connector at any time in Settings → Connections (which deletes stored tokens and stops syncing) or revoke access directly in your Google Account permissions.",
  ]],
  ["Onboarding and customer insights", [
    "We use the answers you choose to give during onboarding (intended uses, audience, role and team size) to tailor setup and understand adoption. The configured platform owner may review account-level answers. Managed workspace mirrors use pseudonymous labels, not emails, account IDs or page content. These answers describe intended use, not observed activity.",
    "If you delete your account data, its settings are removed and the managed mirror is scheduled for removal; the daily sync reconciles any missed deletions. Copies you independently exported are not controlled by that sync.",
  ]],
  ["Feedback and public credit", [
    "When you submit product feedback, the description, category, selected area, app version and receipt are stored in Max’s restricted feedback storage and its protected review database. We use them to investigate issues, prioritize changes and review fixes. Automated review may assist with code proposals; a human approves merge and public updates.",
    "Public feedback is a separate, reviewed summary, not the original report. Credit is anonymous unless you explicitly provide a public alias for that purpose and the reviewer approves publication. Never submit another person’s name or private information. You may withdraw public credit or request deletion by contacting support with your receipt.",
    "The Max copy of closed or released reports is scheduled for erasure after 180 days. A minimal source reference is retained to prevent deleted reports being restored. The private report description, receipt and alias are erased, and any public credit is withdrawn. Anonymous public issue history may remain. External copies and search caches may not disappear immediately.",
  ]],
  ["Your controls", [
    "Export everything as Markdown or JSON from Settings → Data.",
    "Trash keeps deleted pages until you empty it; emptying the trash deletes them permanently.",
    "Settings → My account → Danger zone removes your account workspace data, subject to organization ownership, shared copies, necessary records and the account-deletion flow. For an anonymous feedback report, use its receipt to request removal separately.",
  ]],
  ["Contact and requests", ["Email support@wareed.io for questions about privacy, access, correction, deletion or public credit. For feedback, include the receipt privately, not in a public post."]],
];

const tints = ["#ffe6a1", "#c5f2e5", "#f6d5eb", "#e3f3bd", "#ccdde7", "#f9d5a1"];

export default function Privacy() {
  return (
    <PublicFrame>
      <article className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
        <p className="font-mono text-[11px] font-bold tracking-[.18em] text-fg-3">PRIVACY</p>
        <h1 className="landing-headline mt-3 text-[40px] leading-[1.08] font-semibold tracking-[-.03em] text-balance sm:text-5xl">How Max handles your data</h1>
        <p className="mt-4 max-w-xl text-[17px] leading-relaxed text-fg-2">A plain description of what&apos;s stored, who can see it, and how to take it with you or delete it.</p>
        <div className="mt-12 grid gap-4">
          {sections.map(([title, items], i) => (
            <section key={title} className="rounded-[24px] bg-surface p-6 shadow-[0_0_0_1px_var(--line),0_14px_30px_-22px_rgb(0_0_0/.3)] sm:p-8" aria-labelledby={`privacy-${i}`}>
              <div className="flex items-center gap-3">
                <span className="grid size-8 shrink-0 place-items-center rounded-full font-mono text-[12px] font-bold text-[#2b2620]" style={{ background: tints[i % tints.length] }} aria-hidden>
                  {String(i + 1).padStart(2, "0")}
                </span>
                <h2 id={`privacy-${i}`} className="text-lg font-semibold tracking-tight">{title}</h2>
              </div>
              <ul className="mt-4 grid gap-3 text-[15px] leading-relaxed text-fg-2">
                {items.map((item, idx) => (
                  <li key={idx} className="relative ps-5 before:absolute before:start-0 before:top-[.7em] before:size-1.5 before:rounded-full before:bg-fg-3">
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
