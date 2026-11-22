"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BookOpen, CheckCheck, ShieldAlert, Sparkles, X, Zap } from "@/components/icons";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { Button, Dialog, EmptyState, Skeleton, cn } from "@/components/ui";
import { timeAgo } from "@/lib/client/format";
import { inQuietHours } from "@/lib/domain/email";
import { useWorkspace } from "@/components/workspace/context";
import { CATEGORY_LABEL, localized, readerLang, useCommsApi, useWhatsNew, type Announcement, type Category } from "@/lib/client/communications";

export const CATEGORY_DOODLE: Record<Category, [Parameters<typeof Doodle>[0]["icon"], string]> = {
  feature: [Sparkles, DOODLE.violet],
  improvement: [Zap, DOODLE.amber],
  fix: [CheckCheck, DOODLE.mint],
  incident: [ShieldAlert, DOODLE.red],
  policy: [BookOpen, DOODLE.blue],
};

/** "Official Max" label: incidents and critical notices are marked so ordinary ones can't pass as them. */
export function OfficialTag({ a }: { a: Pick<Announcement, "category" | "severity" | "test"> }) {
  const alarm = a.category === "incident" || a.severity === "critical";
  return (
    <span className={cn("inline-flex h-5 items-center gap-1 rounded-full px-2 text-[11px] font-medium", alarm ? "bg-danger-soft text-danger" : "bg-accent-soft text-accent-text")}>
      Official Max · {CATEGORY_LABEL[a.category]}
      {a.test && <span className="opacity-70">· test</span>}
    </span>
  );
}

/** Plain text with paragraphs and "- " bullets: announcements never carry HTML. */
function Body({ text }: { text: string }) {
  return (
    <div className="mt-2 grid gap-2 text-[14px] leading-relaxed text-fg-2">
      {text.split(/\n{2,}/).map((para, i) =>
        /^- /m.test(para) ? (
          <ul key={i} className="list-disc ps-5">
            {para.split("\n").filter((l) => l.trim()).map((l, j) => <li key={j}>{l.replace(/^- /, "")}</li>)}
          </ul>
        ) : (
          <p key={i} className="whitespace-pre-line">{para}</p>
        ),
      )}
    </div>
  );
}

/** One release note as it appears in What's New (also the admin preview). */
export function AnnouncementCard({ a, lang, onCta }: { a: Announcement; lang?: "en" | "ar"; onCta?: () => void }) {
  const t = localized(a, lang);
  const [icon, color] = CATEGORY_DOODLE[a.category];
  return (
    <li dir={t.dir} className="settings-card relative list-none py-4">
      {!a.seen && <span className="absolute end-4 top-4 size-2 rounded-full bg-accent" aria-label="New" />}
      <div className="flex flex-wrap items-center gap-2">
        <Doodle icon={icon} color={color} size={18} />
        <OfficialTag a={a} />
        {a.version && <span className="font-mono text-[11.5px] text-fg-3">v{a.version}</span>}
        <span className="text-[12px] text-fg-3">{new Date(a.at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}</span>
      </div>
      <h2 className="mt-2 text-[17px] font-semibold">{t.title}</h2>
      <p className="mt-0.5 text-[14px] text-fg-2">{t.summary}</p>
      {t.body && <Body text={t.body} />}
      {a.cta && (
        <Link href={a.cta.href} onClick={onCta} className="mt-3 inline-flex h-8 items-center rounded-full bg-accent px-3.5 text-[13px] font-medium text-accent-fg">
          {t.ctaLabel}
        </Link>
      )}
    </li>
  );
}

/** What's New: Max's release notes and notices, newest first, with your own read state. */
export function WhatsNew() {
  const q = useWhatsNew();
  const api = useCommsApi();
  const [cat, setCat] = useState<Category | "all">("all");
  const marked = useRef(false);
  const items = q.data?.items ?? [];
  // Opening the page marks what's on it as seen (real views only).
  useEffect(() => {
    if (marked.current || !q.data?.unread) return;
    marked.current = true;
    void api.call("mark", { id: "all", what: "all_seen", lang: readerLang() }).catch(() => undefined);
  }, [q.data, api]);
  const shown = items.filter((a) => cat === "all" || a.category === cat);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" id="page-scroll">
      <div className="mx-auto w-full max-w-[760px] px-4 pb-24 pt-8 sm:px-10">
        <p className="font-mono text-[11px] font-bold tracking-[.16em] text-fg-3">WHAT&apos;S NEW</p>
        <h1 className="mt-1 text-[30px] font-bold tracking-tight">Updates from Max</h1>
        <p className="mt-1 text-[13.5px] text-fg-2">New features, improvements and fixes. Max updates by itself: there&apos;s nothing to install.</p>
        <div className="mt-5 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Category">
          {(["all", "feature", "improvement", "fix", "incident", "policy"] as const).map((c) => (
            <button key={c} type="button" role="radio" aria-checked={cat === c} onClick={() => setCat(c)} className={cn("h-7 rounded-full px-3 text-[12.5px] shadow-[0_0_0_1px_var(--line)] transition-colors", cat === c ? "bg-accent-soft font-medium text-accent-text shadow-none" : "text-fg-2 hover:bg-hover")}>
              {c === "all" ? "Everything" : CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
        {!q.data ? (
          <div className="mt-6 grid gap-3"><Skeleton className="h-32" /><Skeleton className="h-32" /></div>
        ) : shown.length === 0 ? (
          <EmptyState icon={<Sparkles />} title="Nothing new yet" body="Release notes from Max's team will appear here." className="mt-10" />
        ) : (
          <ol className="mt-6 grid gap-4" aria-label="Updates">
            {shown.map((a) => (
              <AnnouncementCard key={a.id} a={a} onCta={() => void api.call("mark", { id: a.id, what: "clicked" }).catch(() => undefined)} />
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

/** A slim, non-blocking banner for one announcement; dismissing it only hides it for you. */
export function UpdateBanner() {
  const q = useWhatsNew();
  const api = useCommsApi();
  const a = q.data?.banner;
  if (!a) return null;
  return <BannerBar a={a} onCta={() => void api.call("mark", { id: a.id, what: "clicked" }).catch(() => undefined)} onDismiss={() => void api.call("mark", { id: a.id, what: "dismissed" }).catch(() => undefined)} />;
}

export function BannerBar({ a, lang, onCta, onDismiss }: { a: Announcement; lang?: "en" | "ar"; onCta?: () => void; onDismiss?: () => void }) {
  const t = localized(a, lang);
  const alarm = a.category === "incident" || a.severity === "critical";
  return (
    <div role="status" dir={t.dir} className={cn("flex items-center gap-3 border-b border-line px-4 py-2 text-[13px]", alarm ? "bg-danger-soft" : "bg-accent-soft")}>
      <Doodle icon={CATEGORY_DOODLE[a.category][0]} color={CATEGORY_DOODLE[a.category][1]} size={15} />
      <span className="min-w-0 flex-1 truncate">
        <b className="font-semibold">{t.title}</b> <span className="text-fg-2">{t.summary}</span>
      </span>
      {a.cta && (
        <Link href={a.cta.href} onClick={onCta} className="shrink-0 font-medium text-accent-text hover:underline">
          {t.ctaLabel}
        </Link>
      )}
      <Link href="/whats-new" className="hidden shrink-0 text-fg-3 hover:text-fg sm:inline">Details</Link>
      <button type="button" aria-label="Dismiss" onClick={onDismiss} className="grid size-6 shrink-0 place-items-center rounded-md text-fg-3 hover:bg-hover hover:text-fg">
        <X className="size-3.5" />
      </button>
    </div>
  );
}

/**
 * A popup for a major announcement. Never while you're typing in a page (it waits until you
 * stop), at most one at a time, and once (or until acknowledged when staff require it).
 */
export function UpdatePopup() {
  const q = useWhatsNew();
  const quietHours = useWorkspace().settings?.quietHours ?? null;
  const api = useCommsApi();
  const a = q.data?.popup ?? null;
  const [quiet, setQuiet] = useState(true);
  useEffect(() => {
    if (!a) return;
    const check = () => {
      const el = document.activeElement as HTMLElement | null;
      const typing = !!el && (el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA");
      // Quiet hours hold back everything but critical notices.
      setQuiet(typing || (a.severity !== "critical" && inQuietHours(quietHours, Date.now())));
    };
    check();
    const t = window.setInterval(check, 2000);
    return () => window.clearInterval(t);
  }, [a, quietHours]);
  if (!a || quiet) return null;
  const close = (what: "seen" | "acknowledged") => void api.call("mark", { id: a.id, what, lang: readerLang() }).catch(() => undefined);
  return (
    <Dialog open onOpenChange={(o) => !o && a.popupMode !== "until_ack" && close("seen")} title={localized(a).title} hideTitle size="md">
      <PopupContent a={a} onClose={close} onCta={() => void api.call("mark", { id: a.id, what: "clicked" }).catch(() => undefined)} />
    </Dialog>
  );
}

export function PopupContent({ a, lang, onClose, onCta }: { a: Announcement; lang?: "en" | "ar"; onClose?: (what: "seen" | "acknowledged") => void; onCta?: () => void }) {
  const t = localized(a, lang);
  const [icon, color] = CATEGORY_DOODLE[a.category];
  const close = (what: "seen" | "acknowledged") => onClose?.(what);
  return (
    <>
      <div dir={t.dir} className="grid gap-3 px-6 pb-6 pt-2 text-center">
        <div className="mx-auto"><Doodle icon={icon} color={color} size={40} /></div>
        <div className="mx-auto"><OfficialTag a={a} /></div>
        <h2 className="text-[22px] font-bold tracking-tight">{t.title}</h2>
        <p className="text-[14.5px] text-fg-2">{t.summary}</p>
        {t.body && <div className="text-start"><Body text={t.body} /></div>}
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          {a.popupMode !== "until_ack" && <Button variant="ghost" onClick={() => close("seen")}>Later</Button>}
          {a.cta ? (
            <Link href={a.cta.href} onClick={() => (close("acknowledged"), onCta?.())} className="inline-flex h-9 items-center rounded-full bg-accent px-4 text-[13.5px] font-medium text-accent-fg">
              {t.ctaLabel}
            </Link>
          ) : null}
          <Button variant={a.cta ? "secondary" : "primary"} onClick={() => close("acknowledged")}>{a.popupMode === "until_ack" ? "I understand" : "Got it"}</Button>
        </div>
        <p className="text-[12px] text-fg-3">{timeAgo(a.at)} · <Link href="/whats-new" className="underline underline-offset-2" onClick={() => close("seen")}>All updates</Link></p>
      </div>
    </>
  );
}
