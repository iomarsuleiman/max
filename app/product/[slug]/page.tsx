import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "@/components/icons";
import { PublicFrame } from "@/components/marketing/PublicFrame";
import { ProductVisual } from "@/components/marketing/ProductVisual";
import { SquiggleLabel } from "@/components/marketing/Squiggle";
import { APP_URL, CLOUD } from "@/lib/config";
import { PRODUCTS, productBySlug } from "@/lib/marketing/products";
import { serializeJsonLd } from "@/lib/server/sites";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export function generateStaticParams() {
  return PRODUCTS.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = productBySlug((await params).slug);
  if (!p) return {};
  const url = `${APP_URL}/product/${p.slug}`;
  return {
    title: `${p.name}: ${p.title}`,
    description: p.description,
    alternates: { canonical: url },
    openGraph: { title: `${p.name} · Max`, description: p.description, url, type: "website" },
  };
}

export default async function Product({ params }: Props) {
  const p = productBySlug((await params).slug);
  if (!p) notFound();
  const url = `${APP_URL}/product/${p.slug}`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebPage", "@id": url, url, name: `${p.name} · Max`, description: p.description, isPartOf: { "@id": `${APP_URL}#website` } },
      { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Max", item: APP_URL }, { "@type": "ListItem", position: 2, name: p.name, item: url }] },
    ],
  };
  return (
    <PublicFrame>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />
      <section className="mx-auto max-w-6xl px-5 pt-16 pb-10 text-center sm:px-8 sm:pt-24">
        <SquiggleLabel>{p.name}</SquiggleLabel>
        <h1 className="landing-headline mx-auto mt-8 max-w-3xl text-[44px] leading-[1.05] font-semibold tracking-[-.03em] text-balance sm:text-7xl">{p.title}</h1>
        <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-balance text-fg-2 sm:text-lg">{p.description}</p>
        <Link href={CLOUD ? "/sign-up" : "/home"} className="landing-action joy-press mt-9 inline-flex min-h-12 items-center justify-center rounded-full px-7 py-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current">
          Open Max
        </Link>
      </section>

      <section className="mx-auto max-w-5xl px-4 sm:px-8" aria-label={`${p.name} example`}>
        <div className="qd-tile rounded-[28px] p-4 sm:p-7">
          <ProductVisual slug={p.slug} />
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-20 sm:px-8" aria-labelledby="what-title">
        <h2 id="what-title" className="landing-headline text-center text-[34px] leading-tight font-semibold tracking-[-.02em] sm:text-5xl">What you get</h2>
        <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {p.sections.map((s) => (
            <li key={s.title} className="qd-tile rounded-[24px] p-6">
              <h3 className="text-lg font-semibold tracking-tight">{s.title}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-fg-2">{s.body}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="mx-auto max-w-3xl px-5 pb-20 sm:px-8" aria-labelledby="how-title">
        <h2 id="how-title" className="landing-headline text-center text-[34px] leading-tight font-semibold tracking-[-.02em] sm:text-5xl">Three steps</h2>
        <ol className="mt-10 grid gap-3">
          {p.steps.map((step, i) => (
            <li key={step} className="flex items-center gap-4 rounded-[20px] p-4 text-[16px] shadow-[0_0_0_1px_var(--line)]">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-fg text-[15px] font-semibold text-canvas">{i + 1}</span>
              {step}
            </li>
          ))}
        </ol>
        {p.slug !== "analytics" && <p className="mt-6 text-center text-[15px] text-fg-2">
          The full walkthrough is in the <Link href="/docs/forms-and-quizzes" className="underline underline-offset-4 hover:text-fg">forms, quizzes and exams guide</Link>.
        </p>}
      </section>

      <nav className="mx-auto max-w-6xl px-5 pb-16 sm:px-8" aria-label="More of Max">
        <ul className="grid gap-4 sm:grid-cols-2">
          {p.related.map((slug) => {
            const r = productBySlug(slug)!;
            return (
              <li key={slug}>
                <Link href={`/product/${slug}`} className="qd-tile group flex items-center justify-between gap-4 rounded-[24px] p-6 focus-visible:outline-2 focus-visible:outline-offset-4">
                  <span>
                    <span className="block text-[13px] font-medium text-fg-3">{r.name}</span>
                    <span className="mt-1 block text-xl font-semibold tracking-tight">{r.title}</span>
                  </span>
                  <ArrowRight className="size-5 shrink-0 text-fg-2 transition-transform group-hover:translate-x-0.5 rtl:-scale-x-100" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </PublicFrame>
  );
}
