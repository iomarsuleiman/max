import type { Metadata } from "next";
import Link from "next/link";
import { BrandIcon } from "@/components/connections/BrandIcons";
import { PublicFrame } from "@/components/marketing/PublicFrame";
import { APP_URL } from "@/lib/config";
import { providers } from "@/lib/domain/connections/providers";

export const metadata: Metadata = {
  title: "Integrations",
  description: "Connect Max with Slack, Google Calendar, Google Drive, Gmail, GitHub, Microsoft Teams, Plain, Notion, and MCP AI assistants.",
  alternates: { canonical: `${APP_URL}/integrations` },
  openGraph: {
    title: "Integrations · Max",
    description: "Connect Max with Slack, Google Calendar, Google Drive, Gmail, GitHub, Microsoft Teams, Plain, Notion, and MCP AI assistants.",
    url: `${APP_URL}/integrations`,
    type: "website",
  },
};

const BUILT_IN = [
  {
    id: "notion",
    name: "Notion",
    category: "Import",
    description: "Import Notion pages, databases, nested sub-pages, and images directly into your Max workspace.",
    reads: ["Pages, databases, and media you select during import"],
    writes: ["Nothing: Max never modifies your Notion workspace"],
    href: "/home?settings=connections",
    cta: "Import from Notion",
  },
  {
    id: "mcp",
    name: "AI Assistants (MCP)",
    category: "Assistants",
    description: "Connect Claude, ChatGPT, Cursor, and other Model Context Protocol clients to read, search, and update your workspace.",
    reads: ["Pages and databases your account can access"],
    writes: ["Creates and edits pages with revision safety and confirmation for permanent deletes"],
    href: "/connect",
    cta: "Connect an assistant",
  },
];

const STEPS = [
  {
    num: "01",
    tint: "#c5f2e5",
    title: "Sign in to Max",
    body: "Open Settings → Connections in your personal or organization workspace and pick the service you want to connect.",
  },
  {
    num: "02",
    tint: "#ffe6a1",
    title: "Approve only what you need",
    body: "Each integration asks for the narrowest scope possible — for example, Slack only posts to the channel you pick, and Gmail only reads message metadata.",
  },
  {
    num: "03",
    tint: "#ccdde7",
    title: "Disconnect anytime in one click",
    body: "Credentials are stored encrypted and erased immediately when you disconnect. Choose whether to keep or trash synced rows.",
  },
];

export default function IntegrationsPage() {
  return (
    <PublicFrame>
      <article className="mx-auto max-w-5xl px-4 py-14 sm:px-6">
        <div className="max-w-2xl">
          <p className="font-mono text-[11px] font-bold tracking-[.18em] text-fg-3">INTEGRATIONS</p>
          <h1 className="landing-headline mt-3 text-[40px] leading-[1.08] font-semibold tracking-[-.03em] text-balance sm:text-5xl">
            Connect Max to the tools you already use
          </h1>
          <p className="mt-4 text-[17px] leading-relaxed text-fg-2">
            Sync GitHub issues, Google Calendar events, Drive folders, Gmail tasks, and Plain support threads into Max databases — or post updates to Slack and Microsoft Teams.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/home?settings=connections"
              className="inline-flex h-10 items-center rounded-full bg-fg px-5 text-[14px] font-medium text-canvas transition-opacity hover:opacity-90"
            >
              Open Connections in Max
            </Link>
            <Link
              href="/support"
              className="inline-flex h-10 items-center rounded-full px-5 text-[14px] font-medium text-fg shadow-[0_0_0_1px_var(--line-strong)] transition-colors hover:bg-hover"
            >
              Support
            </Link>
            <Link
              href="/privacy"
              className="inline-flex h-10 items-center rounded-full px-5 text-[14px] font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
            >
              Privacy policy
            </Link>
          </div>
        </div>

        <section className="mt-14" aria-labelledby="integrations-catalog">
          <h2 id="integrations-catalog" className="font-mono text-[11px] font-bold tracking-[.16em] text-fg-3">
            AVAILABLE INTEGRATIONS
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {providers().map((p) => (
              <div
                key={p.id}
                id={p.id}
                className="flex flex-col rounded-[22px] bg-surface p-5 shadow-[0_0_0_1px_var(--line),0_14px_30px_-24px_rgb(0_0_0/.3)]"
              >
                <div className="flex items-center gap-3">
                  <BrandIcon id={p.id} size={36} />
                  <div className="min-w-0">
                    <h3 className="truncate text-[15.5px] font-semibold tracking-tight text-fg">{p.name}</h3>
                    <p className="text-[12px] text-fg-3">{p.category}</p>
                  </div>
                </div>
                <p className="mt-3 text-[13.5px] leading-relaxed text-fg-2">{p.description}</p>
                <dl className="mt-4 grid gap-1.5 border-t border-line pt-3 text-[12px] leading-snug text-fg-3">
                  <div>
                    <dt className="inline font-medium text-fg-2">Reads: </dt>
                    <dd className="inline">{p.reads[0]}</dd>
                  </div>
                  <div>
                    <dt className="inline font-medium text-fg-2">Writes: </dt>
                    <dd className="inline">{p.writes[0]}</dd>
                  </div>
                </dl>
                <div className="mt-auto pt-4">
                  <Link
                    href={`/home?settings=connections`}
                    className="inline-flex h-8 items-center rounded-lg px-3 text-[12.5px] font-medium text-fg shadow-[0_0_0_1px_var(--line-strong)] transition-colors hover:bg-hover"
                  >
                    Connect {p.name} →
                  </Link>
                </div>
              </div>
            ))}
            {BUILT_IN.map((b) => (
              <div
                key={b.id}
                id={b.id}
                className="flex flex-col rounded-[22px] bg-surface p-5 shadow-[0_0_0_1px_var(--line),0_14px_30px_-24px_rgb(0_0_0/.3)]"
              >
                <div className="flex items-center gap-3">
                  <BrandIcon id={b.id} size={36} />
                  <div className="min-w-0">
                    <h3 className="truncate text-[15.5px] font-semibold tracking-tight text-fg">{b.name}</h3>
                    <p className="text-[12px] text-fg-3">{b.category}</p>
                  </div>
                </div>
                <p className="mt-3 text-[13.5px] leading-relaxed text-fg-2">{b.description}</p>
                <dl className="mt-4 grid gap-1.5 border-t border-line pt-3 text-[12px] leading-snug text-fg-3">
                  <div>
                    <dt className="inline font-medium text-fg-2">Reads: </dt>
                    <dd className="inline">{b.reads[0]}</dd>
                  </div>
                  <div>
                    <dt className="inline font-medium text-fg-2">Writes: </dt>
                    <dd className="inline">{b.writes[0]}</dd>
                  </div>
                </dl>
                <div className="mt-auto pt-4">
                  <Link
                    href={b.href}
                    className="inline-flex h-8 items-center rounded-lg px-3 text-[12.5px] font-medium text-fg shadow-[0_0_0_1px_var(--line-strong)] transition-colors hover:bg-hover"
                  >
                    {b.cta} →
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-16" aria-labelledby="how-it-works">
          <h2 id="how-it-works" className="font-mono text-[11px] font-bold tracking-[.16em] text-fg-3">
            HOW IT WORKS
          </h2>
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            {STEPS.map((s) => (
              <div
                key={s.num}
                className="rounded-[22px] bg-surface p-6 shadow-[0_0_0_1px_var(--line),0_14px_30px_-24px_rgb(0_0_0/.3)]"
              >
                <span
                  className="grid size-8 place-items-center rounded-full font-mono text-[12px] font-bold text-[#2b2620]"
                  style={{ background: s.tint }}
                  aria-hidden
                >
                  {s.num}
                </span>
                <h3 className="mt-4 text-[16px] font-semibold tracking-tight text-fg">{s.title}</h3>
                <p className="mt-2 text-[14px] leading-relaxed text-fg-2">{s.body}</p>
              </div>
            ))}
          </div>
        </section>
      </article>
    </PublicFrame>
  );
}
