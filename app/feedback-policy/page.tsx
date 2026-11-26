import type { Metadata } from "next";
import Link from "next/link";
import { PublicFrame } from "@/components/marketing/PublicFrame";
import { APP_URL } from "@/lib/config";
export const metadata:Metadata={title:"Feedback policy",description:"How reports become improvements, and how you control public credit.",alternates:{canonical:APP_URL+"/feedback-policy"}};
const sections:[string,string[]][]=[
  [
    "Sending feedback",
    [
      "Use the Max form to report bugs, crashes, suggestions or other feedback. The original report is sent to Chaos and synchronized to restricted Max storage. No page content, account identity or error stacks are automatically attached. Do not include confidential information."
    ]
  ],
  [
    "Public feedback",
    [
      "The public board contains reviewed issue summaries, dates, status and release information. Not every report becomes a public issue. Security reports, private information and abuse reports stay out of public updates."
    ]
  ],
  [
    "Optional credit",
    [
      "Reports are anonymous by default. Where available, you may explicitly provide a chosen public alias. A reviewer decides whether to publish it alongside a safe issue summary; the alias is not verified as an identity. You can withdraw it by sending your receipt privately to support."
    ]
  ],
  [
    "Fixes and releases",
    [
      "Reports can be investigated, planned, fixed or released. A proposed pull request does not mean the fix is live. Released status requires the owner to record deployment evidence and a version. Not every suggestion will be implemented."
    ]
  ],
  [
    "Deletion and retention",
    [
      "Contact support@wareed.io privately with the receipt to request deletion or withdrawal. Max removes the public credit and erases the local report copy when a verified request is processed. The original Chaos submission is queued for deletion by the authorized owner through the normal Chaos Responses dashboard. Support can resolve pending requests. Closed and released reports are eligible for local erasure after 180 days; a minimal reference prevents reimport. Anonymous public issue history may remain. Independent copies may persist."
    ]
  ],
  [
    "Security issues",
    [
      "Send security issues directly to support@wareed.io. Do not include exploit details or private data in public feedback."
    ]
  ]
];
export default function Policy(){return <PublicFrame><article className="mx-auto max-w-3xl px-4 py-14 sm:px-6"><p className="font-mono text-[11px] font-bold tracking-[.18em] text-fg-3">MAX</p><h1 className="landing-headline mt-3 text-[40px] font-semibold tracking-[-.03em] sm:text-5xl">Feedback policy</h1><p className="mt-4 text-fg-2">How reports become improvements, and how you control public credit.</p><div className="mt-10 grid gap-4">{sections.map(([heading,items])=><section key={heading} className="rounded-[24px] bg-surface p-6 shadow-[0_0_0_1px_var(--line)] sm:p-8"><h2 className="text-lg font-semibold">{heading}</h2><div className="mt-3 grid gap-3 text-[15px] leading-relaxed text-fg-2">{items.map(item=><p key={item}>{item}</p>)}</div></section>)}</div><div className="mt-8 flex flex-wrap gap-4 text-sm"><Link href="/privacy" className="underline">Privacy</Link><Link href="/support" className="underline">Support</Link><Link href="/feedback" className="underline">Send feedback</Link></div></article></PublicFrame>}