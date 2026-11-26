import type { Metadata } from "next";
import Link from "next/link";
import { PublicFrame } from "@/components/marketing/PublicFrame";
import { APP_URL } from "@/lib/config";
export const metadata:Metadata={title:"Terms of service",description:"The rules for using Max, sharing work and sending feedback.",alternates:{canonical:APP_URL+"/terms"}};
const sections:[string,string[]][]=[
  [
    "Your account",
    [
      "Keep your sign-in secure. You are responsible for the actions you take and for the access you give other people and connected tools. Organization members must respect their workspace’s permissions."
    ]
  ],
  [
    "Your content",
    [
      "You retain your rights in content you create. You allow Max to store, process and transmit it as necessary to provide the features you choose, including sharing, publishing, backups and integrations. Only publish or share content you have permission to disclose."
    ]
  ],
  [
    "Acceptable use",
    [
      "Do not use Max to distribute unlawful material, abuse other users, compromise accounts, circumvent access controls or send spam. We may restrict access to protect the service or other people."
    ]
  ],
  [
    "Feedback and AI-assisted review",
    [
      "Feedback is voluntary. We may use reports and suggestions to investigate problems and improve Max. Reviewed summaries may appear on the public feedback board; a public alias is optional and requires your opt-in. See the Feedback policy and Privacy page. Automated tools may help propose fixes, but no report grants permission to merge or deploy changes."
    ]
  ],
  [
    "Service and availability",
    [
      "Max is currently offered without a subscription fee. Features and availability may change. We will communicate material changes where practicable. Keep copies of important work and review any public sharing settings. Nothing in these terms limits rights that cannot lawfully be waived."
    ]
  ],
  [
    "Ending use",
    [
      "You can stop using Max and use its export and deletion controls. Organization data, independent copies and separately submitted anonymous reports may need separate handling. See Privacy for the relevant controls."
    ]
  ],
  [
    "Questions",
    [
      "Contact support@wareed.io about these terms or service issues."
    ]
  ]
];
export default function Policy(){return <PublicFrame><article className="mx-auto max-w-3xl px-4 py-14 sm:px-6"><p className="font-mono text-[11px] font-bold tracking-[.18em] text-fg-3">MAX</p><h1 className="landing-headline mt-3 text-[40px] font-semibold tracking-[-.03em] sm:text-5xl">Terms of service</h1><p className="mt-4 text-fg-2">The rules for using Max, sharing work and sending feedback.</p><div className="mt-10 grid gap-4">{sections.map(([heading,items])=><section key={heading} className="rounded-[24px] bg-surface p-6 shadow-[0_0_0_1px_var(--line)] sm:p-8"><h2 className="text-lg font-semibold">{heading}</h2><div className="mt-3 grid gap-3 text-[15px] leading-relaxed text-fg-2">{items.map(item=><p key={item}>{item}</p>)}</div></section>)}</div><div className="mt-8 flex flex-wrap gap-4 text-sm"><Link href="/privacy" className="underline">Privacy</Link><Link href="/support" className="underline">Support</Link><Link href="/feedback" className="underline">Send feedback</Link></div></article></PublicFrame>}