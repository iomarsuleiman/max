"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, BookOpen, Building2, CalendarDays, Check, ClipboardList, Code2, Globe, Layers3, Lightbulb, ListChecks, Megaphone, MoreHorizontal, NotebookPen, Palette, PenLine, Settings2, Sparkles, StickyNote, User, Users, Zap } from "@/components/icons";
import { ProfileCard, type CardNote } from "@/components/profile/ProfileCard";
import { artFor } from "@/components/profile/ProfileCardEditor";
import { defaultProfileCard, type ProfileCard as Card } from "@/lib/domain/profileCard";
import { profileCardSchema } from "@/lib/domain/profileCardSchema";
import { inviteUrl } from "@/lib/domain/profileCardImage";
import { useOp } from "@/lib/client/data";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { LogoMark } from "@/components/brand/Logo";
import { Button, Input, cn } from "@/components/ui";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { useMyOrgs } from "@/lib/client/organizations";
import { switchWorkspace } from "@/lib/client/workspace";
import { pageHref } from "@/lib/pageUrl";

type Icon = Parameters<typeof Doodle>[0]["icon"];
interface Option {
  value: string;
  label: string;
  hint?: string;
  icon: Icon;
  color: string;
}

const USES: (Option & { starter: string | null })[] = [
  { value: "notes", label: "Notes and journal", hint: "Thoughts, days, ideas", icon: NotebookPen, color: DOODLE.amber, starter: "journal" },
  { value: "tasks", label: "Tasks and to-dos", hint: "Keep track of what's next", icon: ListChecks, color: DOODLE.mint, starter: "projects-tasks" },
  { value: "projects", label: "Projects", hint: "Plans, owners, deadlines", icon: ClipboardList, color: DOODLE.violet, starter: "projects-tasks" },
  { value: "wiki", label: "Docs and wiki", hint: "Knowledge everyone can find", icon: Layers3, color: DOODLE.blue, starter: "wiki" },
  { value: "writing", label: "Writing", hint: "Drafts, posts, a content calendar", icon: PenLine, color: DOODLE.pink, starter: "content-calendar" },
  { value: "planning", label: "Planning my week", hint: "Days, goals, routines", icon: CalendarDays, color: DOODLE.teal, starter: "weekly-planner" },
  { value: "meetings", label: "Meeting notes", hint: "Agendas and decisions", icon: Users, color: DOODLE.orange, starter: "meeting-notes" },
  { value: "studying", label: "Studying", hint: "Courses, notes, reading", icon: Lightbulb, color: DOODLE.lilac, starter: "reading-list" },
  { value: "reading", label: "Reading list", hint: "Books and articles", icon: BookOpen, color: DOODLE.sage, starter: "reading-list" },
  { value: "website", label: "A website", hint: "Publish pages to the web", icon: Globe, color: DOODLE.red, starter: null },
];
const AUDIENCES: Option[] = [
  { value: "personal", label: "Just me", hint: "My own private space", icon: User, color: DOODLE.pink },
  { value: "team", label: "My team or company", hint: "Shared pages, tasks and reviews", icon: Building2, color: DOODLE.violet },
  { value: "school", label: "School", hint: "Classes, notes and group work", icon: BookOpen, color: DOODLE.teal },
];
const ROLES: Option[] = [
  { value: "student", label: "Student", icon: Lightbulb, color: DOODLE.lilac },
  { value: "engineering", label: "Engineering", icon: Code2, color: DOODLE.teal },
  { value: "design", label: "Design", icon: Palette, color: DOODLE.pink },
  { value: "product", label: "Product", icon: Layers3, color: DOODLE.blue },
  { value: "marketing", label: "Marketing", icon: Megaphone, color: DOODLE.orange },
  { value: "sales", label: "Sales", icon: Zap, color: DOODLE.amber },
  { value: "operations", label: "Operations", icon: Settings2, color: DOODLE.sage },
  { value: "founder", label: "Founder", icon: Sparkles, color: DOODLE.violet },
  { value: "teacher", label: "Teacher", icon: BookOpen, color: DOODLE.mint },
  { value: "freelance", label: "Freelance", icon: StickyNote, color: DOODLE.red },
  { value: "other", label: "Something else", icon: MoreHorizontal, color: DOODLE.gray },
];
const SIZES = ["2-10", "11-50", "51-200", "200+"] as const;
const ACCENTS = [
  { value: "blue", color: "oklch(0.55 0.12 250)" },
  { value: "purple", color: "oklch(0.55 0.12 300)" },
  { value: "pink", color: "oklch(0.58 0.14 350)" },
  { value: "red", color: "oklch(0.56 0.16 27)" },
  { value: "orange", color: "oklch(0.64 0.14 50)" },
  { value: "green", color: "oklch(0.55 0.11 155)" },
  { value: "teal", color: "oklch(0.56 0.09 195)" },
  { value: "graphite", color: "oklch(0.45 0.01 260)" },
] as const;
const STARTER_LABEL: Record<string, { label: string; icon: Icon; color: string }> = {
  journal: { label: "Journal", icon: NotebookPen, color: DOODLE.amber },
  "projects-tasks": { label: "Projects and tasks", icon: ListChecks, color: DOODLE.mint },
  wiki: { label: "Wiki", icon: Layers3, color: DOODLE.blue },
  "content-calendar": { label: "Content calendar", icon: PenLine, color: DOODLE.pink },
  "weekly-planner": { label: "Weekly planner", icon: CalendarDays, color: DOODLE.teal },
  "meeting-notes": { label: "Meeting notes", icon: Users, color: DOODLE.orange },
  "reading-list": { label: "Reading list", icon: BookOpen, color: DOODLE.sage },
};

const STEPS = ["welcome", "card", "uses", "audience", "role", "look", "start"] as const;
type Step = (typeof STEPS)[number];

/** A choice tile: a hand-drawn icon, a label and a hint; selected tiles get the accent ring and a check. */
function Tile({ o, on, onClick, compact }: { o: Option; on: boolean; onClick: () => void; compact?: boolean }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      onClick={onClick}
      className={cn(
        "onb-tile group relative flex items-center gap-3 rounded-xl bg-overlay/80 text-start shadow-[0_0_0_1px_var(--line)] backdrop-blur transition-[box-shadow,transform] hover:-translate-y-px hover:shadow-[0_0_0_1px_var(--line-strong),0_6px_18px_-8px_oklch(0_0_0/0.25)]",
        compact ? "px-3 py-2.5" : "px-3.5 py-3",
        on && "shadow-[0_0_0_2px_var(--accent)] hover:shadow-[0_0_0_2px_var(--accent)]",
      )}
    >
      <Doodle icon={o.icon} color={o.color} size={compact ? 18 : 22} />
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-medium">{o.label}</span>
        {o.hint && !compact && <span className="block text-[12.5px] text-fg-3">{o.hint}</span>}
      </span>
      <span className={cn("grid size-5 shrink-0 place-items-center rounded-full transition-colors", on ? "bg-accent text-accent-fg" : "shadow-[inset_0_0_0_1.5px_var(--line-strong)]")} aria-hidden>
        {on && <Check className="size-3" />}
      </span>
    </button>
  );
}

function Frame({ step, title, subtitle, children }: { step: Step; title: ReactNode; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div key={step} className="onb-step w-full">
      <h1 className="text-balance text-[30px] font-bold leading-tight tracking-tight sm:text-[38px]">{title}</h1>
      {subtitle && <p className="mt-2 text-[15px] text-fg-2">{subtitle}</p>}
      <div className="mt-7">{children}</div>
    </div>
  );
}

/**
 * First-run onboarding, Arc-style: one question at a time on a calm, moving wash of color.
 * What it learns (uses, personal or team, role) sets up starter pages and, for teams with
 * organizations switched on, the first organization. Shown once, to new accounts only.
 */
export function Onboarding({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const router = useRouter();
  const mine = useMyOrgs().data;
  const s = ws.settings;
  const [step, setStep] = useState<Step>("welcome");
  const [name, setName] = useState(s?.displayName ?? "");
  const [uses, setUses] = useState<string[]>([]);
  const [audience, setAudience] = useState<"personal" | "team" | "school" | null>(null);
  const [teamSize, setTeamSize] = useState<string | null>(null);
  const [orgName, setOrgName] = useState("");
  const [role, setRole] = useState<string | null>(null);
  const [starters, setStarters] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const at = STEPS.indexOf(step);
  const suggested = useMemo(() => [...new Set(USES.filter((u) => uses.includes(u.value)).map((u) => u.starter).filter(Boolean) as string[])], [uses]);
  const chosen = starters ?? suggested.slice(0, 3);
  const canCreateOrg = !!mine?.enabled && !!mine.canCreate;
  // Their membership card: made here, with their name, member number and the note on the back.
  const cardInfo = useOp<{ memberNumber: number | null; note: CardNote; username: string | null }>("profileCard.get", {});
  const memberNumber = cardInfo.data?.memberNumber ?? undefined;
  const cardName = name.trim() || s?.displayName?.trim() || ws.identity.name || "You";
  const savedCard = profileCardSchema.safeParse(s?.profileCard);
  const card: Card = { ...(savedCard.success ? savedCard.data : { ...defaultProfileCard(cardName), ...artFor(memberNumber) }), name: cardName, createdAt: s?.joinedAt ?? undefined, memberNumber };

  const save = (patch: Record<string, unknown>) => ws.call("account.onboarding", patch).catch(() => undefined);
  const go = (next: Step) => setStep(next);
  const next = () => {
    if (step === "welcome") {
      if (name.trim() && name.trim() !== s?.displayName) void save({ name: name.trim() });
      return go("card");
    }
    if (step === "card") {
      void ws.call("profileCard.update", { card: { ...card, memberNumber: undefined } }).catch(() => undefined);
      return go("uses");
    }
    if (step === "uses") return void save({ uses }), go("audience");
    if (step === "audience") return void save({ audience, teamSize }), go("role");
    if (step === "role") return void save({ role }), go("look");
    if (step === "look") return go("start");
    return void finish();
  };
  const back = () => at > 0 && go(STEPS[at - 1]);
  const ready = step === "uses" ? uses.length > 0 : step === "audience" ? !!audience : true;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && !(e.target instanceof HTMLTextAreaElement) && ready && !busy) {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const finish = async () => {
    setBusy(true);
    try {
      const r = await ws.call<{ organizationId: string | null; firstPageId: string | null }>("account.onboarding", { finish: true, uses, audience: audience ?? undefined, role, teamSize, starters: chosen, organizationName: audience !== "personal" && canCreateOrg && orgName.trim() ? orgName.trim() : undefined });
      setDone(true);
      window.setTimeout(() => {
        if (r.organizationId) switchWorkspace(r.organizationId, "/org?tab=members");
        else if (r.firstPageId) router.push(pageHref(r.firstPageId));
        onClose();
      }, 1400);
    } catch (e) {
      notifyError(e);
      setBusy(false);
    }
  };
  const skip = () => (onClose(), void ws.call("account.onboarding", { skip: true }).catch((e) => notifyError(e)));
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const first = (name.trim() || s?.displayName || "").split(" ")[0];

  return (
    <div role="dialog" aria-modal aria-label="Set up Max" className="onb-light fixed inset-0 z-[90] overflow-y-auto bg-canvas text-fg">
      <div className="onb-wash pointer-events-none fixed inset-0" aria-hidden>
        <span className="onb-blob onb-blob-a" />
        <span className="onb-blob onb-blob-b" />
        <span className="onb-blob onb-blob-c" />
      </div>
      <div className="relative mx-auto flex min-h-full w-full max-w-[640px] flex-col px-5 pb-10 pt-6 sm:px-8">
        <header className="flex items-center gap-3">
          <LogoMark className="size-6 text-fg" />
          <ol className="flex flex-1 items-center justify-center gap-1.5" aria-label={`Step ${at + 1} of ${STEPS.length}`}>
            {STEPS.map((x, i) => (
              <li key={x} className={cn("h-1.5 rounded-full transition-all duration-300", i === at ? "w-6 bg-accent" : i < at ? "w-1.5 bg-fg-3" : "w-1.5 bg-line-strong")} />
            ))}
          </ol>
          {!done && (
            <button type="button" onClick={skip} className="text-[13px] text-fg-3 hover:text-fg">
              Skip
            </button>
          )}
        </header>

        <main className="flex flex-1 flex-col justify-center py-10">
          {done ? (
            <div className="onb-step text-center">
              <div className="mx-auto mb-5 w-fit"><Doodle icon={Sparkles} color={DOODLE.amber} size={44} /></div>
              <h1 className="text-[34px] font-bold tracking-tight">Your space is ready{first ? `, ${first}` : ""}.</h1>
              <p className="mt-2 text-[15px] text-fg-2">Taking you in…</p>
            </div>
          ) : step === "welcome" ? (
            <Frame step={step} title={<>Welcome to Max{first ? <>, <span className="text-accent-text">{first}</span></> : null}.</>} subtitle="A little space for your whole world. A few quick questions and it's set up the way you'll use it.">
              <label className="block max-w-sm">
                <span className="mb-1.5 block text-[13px] font-medium text-fg-2">What should we call you?</span>
                <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Your name" className="h-11 text-[15px]" />
              </label>
            </Frame>
          ) : step === "card" ? (
            <Frame step={step} title={first ? `Here's your card, ${first}` : "Here's your card"} subtitle={memberNumber ? `Member No. ${memberNumber.toLocaleString("en-US")}. Tap it to read the note on the back.` : "Tap it to read the note on the back."}>
              <div className="mx-auto w-full max-w-[360px]">
                <ProfileCard card={card} note={cardInfo.data?.note ?? { text: "", from: "" }} invite={inviteUrl(memberNumber, cardInfo.data?.username)} />
              </div>
              <p className="mt-5 text-center text-[13px] text-fg-3">Share or download it any time from Settings → About.</p>
            </Frame>
          ) : step === "uses" ? (
            <Frame step={step} title="What will you use Max for?" subtitle="Pick as many as you like. We'll suggest pages to start with.">
              <div className="grid gap-2 sm:grid-cols-2">
                {USES.map((o) => <Tile key={o.value} o={o} on={uses.includes(o.value)} onClick={() => setUses((l) => toggle(l, o.value))} />)}
              </div>
            </Frame>
          ) : step === "audience" ? (
            <Frame step={step} title="Who's it for?" subtitle="Personal workspaces stay private. Teams work together in an organization.">
              <div className="grid gap-2">
                {AUDIENCES.map((o) => <Tile key={o.value} o={o} on={audience === o.value} onClick={() => setAudience(o.value as typeof audience)} />)}
              </div>
              {audience && audience !== "personal" && (
                <div className="onb-step mt-5 grid gap-4 rounded-xl bg-overlay/70 p-4 shadow-[0_0_0_1px_var(--line)] backdrop-blur">
                  <div>
                    <p className="mb-2 text-[13px] font-medium text-fg-2">How many people?</p>
                    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Team size">
                      {SIZES.map((z) => (
                        <button key={z} type="button" role="radio" aria-checked={teamSize === z} onClick={() => setTeamSize(z)} className={cn("h-8 rounded-full px-3 text-[13px] shadow-[0_0_0_1px_var(--line)] transition-colors", teamSize === z ? "bg-accent text-accent-fg shadow-none" : "hover:bg-hover")}>
                          {z}
                        </button>
                      ))}
                    </div>
                  </div>
                  {canCreateOrg ? (
                    <label className="block">
                      <span className="mb-1.5 block text-[13px] font-medium text-fg-2">Name your organization (optional)</span>
                      <Input value={orgName} onChange={(e) => setOrgName(e.target.value)} maxLength={80} placeholder={audience === "school" ? "e.g. Class of 2027" : "e.g. Acme"} className="h-10" />
                      <span className="mt-1 block text-[12px] text-fg-3">You&apos;ll be its owner and can invite people right after.</span>
                    </label>
                  ) : (mine?.invitations.length ?? 0) > 0 ? (
                    <p className="text-[13px] text-fg-2">You&apos;ve been invited to {mine!.invitations.map((i) => i.orgName).join(", ")}. Join from the sidebar once you&apos;re in.</p>
                  ) : (
                    <p className="text-[13px] text-fg-3">Organizations are opening up gradually. We&apos;ve noted that you&apos;d like one, and you can join one any time you&apos;re invited.</p>
                  )}
                </div>
              )}
            </Frame>
          ) : step === "role" ? (
            <Frame step={step} title="What do you do?" subtitle="Optional. It helps us make Max better for people like you.">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {ROLES.map((o) => <Tile key={o.value} o={o} compact on={role === o.value} onClick={() => setRole(role === o.value ? null : o.value)} />)}
              </div>
            </Frame>
          ) : step === "look" ? (
            <Frame step={step} title="Pick your color" subtitle="Buttons, links and highlights use it. Change it any time in Settings → Preferences.">
              <div className="grid gap-6">
                <div>
                  <p className="mb-2 text-[13px] font-medium text-fg-2">Accent color</p>
                  <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label="Accent color">
                    {ACCENTS.map((a) => (
                      <button key={a.value} type="button" role="radio" aria-checked={(s?.accent ?? "blue") === a.value} aria-label={a.value} onClick={() => void ws.updateSettings({ accent: a.value })} className={cn("size-9 rounded-full transition-transform hover:scale-110", (s?.accent ?? "blue") === a.value && "ring-2 ring-fg ring-offset-2 ring-offset-canvas")} style={{ background: a.color }} />
                    ))}
                  </div>
                </div>
              </div>
            </Frame>
          ) : (
            <Frame step={step} title="Start with a few pages" subtitle={suggested.length ? "Picked from your answers. Keep, add or remove any." : "Add a ready-made page or two, or start from a blank page."}>
              <div className="grid gap-2 sm:grid-cols-2">
                {Object.entries(STARTER_LABEL).map(([k, v]) => (
                  <Tile key={k} compact o={{ value: k, label: v.label, icon: v.icon, color: v.color }} on={chosen.includes(k)} onClick={() => setStarters(toggle(chosen, k))} />
                ))}
              </div>
            </Frame>
          )}
        </main>

        {!done && (
          <footer className="flex items-center gap-3">
            {at > 0 ? (
              <Button variant="ghost" icon={<ArrowLeft className="size-3.5 flip-rtl" />} onClick={back}>
                Back
              </Button>
            ) : (
              <span />
            )}
            <span className="flex-1" />
            <span className="hidden text-[12px] text-fg-3 sm:inline touch:hidden">Press Enter ↵</span>
            <Button variant="primary" size="md" className="h-10 rounded-full px-5" pending={busy} disabled={!ready} onClick={next}>
              {step === "start" ? "Open Max" : "Continue"} <ArrowRight className="size-4 flip-rtl" />
            </Button>
          </footer>
        )}
      </div>
    </div>
  );
}
