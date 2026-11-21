import Link from "next/link";
import { PublicFrame } from "@/components/marketing/PublicFrame";
import { appOperations } from "@/lib/server/apiSpec";
import { SCOPES } from "@/lib/domain/integrations";
import { TryIt } from "./TryIt";

export const metadata = { title: "API reference", description: "Every operation Max's API offers to connected apps, with its permission, arguments and a place to try it." };

/** Generated from the operations themselves, so it's always what the server accepts. */
export default function ApiReference() {
  const ops = appOperations();
  const groups = new Map<string, typeof ops>();
  for (const o of ops) groups.set(o.name.split(".")[0], [...(groups.get(o.name.split(".")[0]) ?? []), o]);
  return (
    <PublicFrame>
      <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <p className="text-fg-3 text-sm">
          <Link href="/docs" className="underline-offset-4 hover:underline">Guides</Link> · Publish and connect
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">API reference</h1>
        <p className="text-fg-2 mt-3 leading-relaxed">
          Each operation is <code className="font-mono text-[13px]">POST /api/v1/ops</code> with <code className="font-mono text-[13px]">{"{ op, args }"}</code>, or <code className="font-mono text-[13px]">POST /api/v1/ops/&lt;op&gt;</code> with the arguments as the body, sent with <code className="font-mono text-[13px]">Authorization: Bearer maxi_…</code>. Also as <a className="underline" href="/api/v1/openapi.json">OpenAPI</a> and a <a className="underline" href="/api/v1/sdk.ts">TypeScript SDK</a>. How to get a token: <Link className="underline" href="/docs/api">Build on Max</Link>.
        </p>
        <TryIt operations={ops.map((o) => o.name)} />
        <nav aria-label="Groups" className="mt-8 flex flex-wrap gap-1.5 text-[13px]">
          {[...groups.keys()].map((g) => (
            <a key={g} href={`#${g}`} className="bg-surface-2 rounded-full px-2.5 py-1 hover:underline">{g}</a>
          ))}
        </nav>
        {[...groups].map(([g, list]) => (
          <section key={g} id={g} className="scroll-mt-20">
            <h2 className="mt-10 text-lg font-semibold">{g}</h2>
            <div className="mt-3 grid gap-3">
              {list.map((o) => (
                <details key={o.name} id={o.name} className="rounded-lg p-3 shadow-[0_0_0_1px_var(--line)]">
                  <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-2 gap-y-1">
                    <code className="font-mono text-[13.5px] font-medium">{o.name}</code>
                    <span className="text-fg-2 text-[13.5px]">{o.title}</span>
                    <span className="text-fg-3 ms-auto text-[12px]">{SCOPES[o.scope].label}</span>
                  </summary>
                  <p className="text-fg-2 mt-2 text-[14px] leading-relaxed">{o.description}</p>
                  <pre dir="ltr" className="bg-surface-2 mt-2 max-h-80 overflow-auto rounded-md p-2.5 font-mono text-[12px]">{JSON.stringify(o.schema, null, 2)}</pre>
                </details>
              ))}
            </div>
          </section>
        ))}
      </article>
    </PublicFrame>
  );
}
