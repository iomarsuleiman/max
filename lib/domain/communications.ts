/**
 * Official Max announcements and release history (Business roadmap page 20).
 *
 *  - One canonical announcement, shown on the surfaces staff choose: the What's New feed, the
 *    inbox (a "product" notification), a non-blocking banner, or a popup. Never four records.
 *  - Only platform staff with the communications power author them; organization admins keep
 *    their own page announcements (ops/insights.ts) and can never publish as "Official Max".
 *  - Audiences: everyone, chosen organizations (optionally only their owners/admins), a pilot
 *    list of emails, a language, or staff only (to test). Eligibility is checked every time an
 *    announcement is read, so someone who left an organization stops seeing it.
 *  - Text only: title, summary and body are stored and shown as plain text (no HTML), and a
 *    call-to-action may only point inside Max, so announcements can't carry scripts or phishing links.
 *  - Each person's seen / dismissed / acknowledged state is kept per announcement; dismissing never
 *    changes anything about their account. Counts are real events only.
 */
import { MaxError, notFound } from "./errors";
import type { Db } from "./db";
import type { AnnouncementRow, SettingsRow } from "./types";
import { isOrgNamespace, logEvent, PLATFORM } from "./organizations";
import { notify } from "./notifications";
import { platformRole } from "./admin";

/** Accounts on Max's staff (by verified sign-in email): the audience for test sends. */
export async function staffAccounts(db: Db) {
  const staff = (await db.listAll("settings", SCAN)).filter((s) => !isOrgNamespace(s.ownerId) && platformRole(s.email) !== null).map((s) => s.ownerId);
  // Local mode: whoever runs the server (the local owner) is its staff.
  return process.env.MAX_LOCAL_MODE === "true" ? [...staff, "local"] : staff;
}

export const CATEGORIES = ["feature", "improvement", "fix", "incident", "policy"] as const;
export const SEVERITIES = ["info", "important", "critical"] as const;
const SCAN = 5000;

export interface AnnouncementInput {
  title: string;
  summary: string;
  body?: string;
  category: (typeof CATEGORIES)[number];
  severity?: (typeof SEVERITIES)[number];
  version?: string | null;
  cta?: { label: string; href: string } | null;
  ar?: { title?: string; summary?: string; body?: string; ctaLabel?: string } | null;
  surfaces: { feed: boolean; inbox: boolean; banner: boolean; popup: boolean };
  popupMode?: "once" | "until_ack";
  audience: { kind: "all" | "orgs" | "cohort" | "staff"; orgIds?: string[]; orgRoles?: ("owner" | "admin" | "member")[]; emails?: string[]; lang?: "en" | "ar" | null };
  publishAt?: number | null;
  expiresAt?: number | null;
}

const clean = (s: string | undefined, max: number) => (s ?? "").replace(/\r/g, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max);

/** Links in announcements stay inside Max: a path like /work or /docs/…, never another site. */
export function safeHref(href: string): string {
  const h = href.trim();
  if (!/^\/(?!\/)[A-Za-z0-9\-._~/?#=&%]*$/.test(h) || h.includes("\\")) throw new MaxError("VALIDATION", "Links must go somewhere inside Max, like /work or /docs/reviews.");
  return h.slice(0, 300);
}

function normalize(input: AnnouncementInput) {
  const title = clean(input.title, 120);
  const summary = clean(input.summary, 300);
  if (!title || !summary) throw new MaxError("VALIDATION", "An announcement needs a title and a one-line summary.");
  if (!CATEGORIES.includes(input.category)) throw new MaxError("VALIDATION", "Pick a category.");
  const s = input.surfaces;
  if (!s.feed && !s.inbox && !s.banner && !s.popup) throw new MaxError("VALIDATION", "Pick at least one place to show it.");
  const kind = input.audience.kind;
  const emails = [...new Set((input.audience.emails ?? []).map((e) => e.trim().toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)))].slice(0, 500);
  const orgIds = [...new Set((input.audience.orgIds ?? []).filter(isOrgNamespace))].slice(0, 200);
  if (kind === "orgs" && !orgIds.length) throw new MaxError("VALIDATION", "Choose at least one organization.");
  if (kind === "cohort" && !emails.length) throw new MaxError("VALIDATION", "Add the pilot group's email addresses.");
  if (input.publishAt && input.expiresAt && input.expiresAt <= input.publishAt) throw new MaxError("VALIDATION", "It has to expire after it's published.");
  return {
    title,
    summary,
    body: clean(input.body, 6000),
    category: input.category,
    severity: SEVERITIES.includes(input.severity ?? "info") ? (input.severity ?? "info") : "info",
    version: clean(input.version ?? "", 40) || null,
    cta: input.cta?.label?.trim() && input.cta.href ? { label: clean(input.cta.label, 40), href: safeHref(input.cta.href) } : null,
    ar: input.ar && (input.ar.title || input.ar.summary) ? { title: clean(input.ar.title, 120), summary: clean(input.ar.summary, 300), body: clean(input.ar.body, 6000), ctaLabel: clean(input.ar.ctaLabel, 40) } : null,
    surfaces: { feed: !!s.feed, inbox: !!s.inbox, banner: !!s.banner, popup: !!s.popup },
    popupMode: input.popupMode === "until_ack" ? ("until_ack" as const) : ("once" as const),
    audience: { kind, orgIds: kind === "orgs" ? orgIds : [], orgRoles: kind === "orgs" ? (input.audience.orgRoles ?? []).filter((r) => ["owner", "admin", "member"].includes(r)) : [], emails: kind === "cohort" ? emails : [], lang: input.audience.lang === "ar" || input.audience.lang === "en" ? input.audience.lang : null },
    publishAt: input.publishAt ?? null,
    expiresAt: input.expiresAt ?? null,
  };
}

/* ── Staff ───────────────────────────────────────────────────────────────── */

export async function createAnnouncement(db: Db, staff: { id: string; name?: string | null }, input: AnnouncementInput, now: number) {
  const row = { ownerId: PLATFORM, ...normalize(input), status: "draft" as const, createdBy: staff.id, createdByName: staff.name ?? null, approvedBy: null, publishedAt: null, revisions: [], delivered: 0, createdAt: now, updatedAt: now };
  const id = await db.insert("announcements", row);
  await logEvent(db, PLATFORM, staff, "comms.created", id, row.title, now);
  return { id };
}

export async function updateAnnouncement(db: Db, staff: { id: string; name?: string | null }, id: string, input: AnnouncementInput, now: number) {
  const a = await getAnnouncement(db, id);
  if (a.status === "withdrawn" || a.status === "archived") throw new MaxError("CONFLICT", "Withdrawn and archived announcements can't be edited. Duplicate it instead.");
  const next = normalize(input);
  // Edits to something people may already have seen are kept as revisions.
  const revisions = a.status === "draft" ? a.revisions : [{ at: now, by: staff.id, title: a.title, summary: a.summary, body: a.body }, ...a.revisions].slice(0, 30);
  await db.patch("announcements", a._id, { ...next, revisions, updatedAt: now });
  await logEvent(db, PLATFORM, staff, "comms.updated", a._id, next.title, now);
  return { ok: true };
}

async function getAnnouncement(db: Db, id: string) {
  const a = await db.get("announcements", id);
  if (!a || a.ownerId !== PLATFORM) throw notFound("announcement");
  return a;
}

/** Who would get it: the eligible people now (counted, never listed beyond the count). */
export async function audienceSize(db: Db, input: Pick<AnnouncementInput, "audience">) {
  const staffIds = await staffAccounts(db);
  const people = (await db.listAll("settings", SCAN)).filter((s) => !isOrgNamespace(s.ownerId));
  let n = 0;
  for (const p of people) if (await eligible(db, input.audience as AnnouncementRow["audience"], p, staffIds)) n++;
  return { eligible: n, of: people.length };
}

/** Whether one person is in an announcement's audience, right now. */
async function eligible(db: Db, audience: AnnouncementRow["audience"], person: SettingsRow, staffIds: string[]) {
  if (audience.lang && (person.locale ?? "en") !== audience.lang) return false;
  if (audience.kind === "all") return true;
  if (audience.kind === "staff") return staffIds.includes(person.ownerId);
  if (audience.kind === "cohort") return !!person.email && (audience.emails ?? []).map((e) => e.toLowerCase()).includes(person.email.toLowerCase());
  const memberships = await db.findBy("orgMembers", "accountId", person.ownerId);
  const roles = audience.orgRoles ?? [];
  return memberships.some((m) => m.status === "active" && (audience.orgIds ?? []).includes(m.ownerId) && (!roles.length || roles.includes(m.role as "owner" | "admin" | "member")));
}

/**
 * Publishing: now, or at `publishAt`. Broad or critical announcements need the title typed back
 * (`confirmTitle`), and critical ones a second staff member's approval when `requireApproval`.
 */
export async function publishAnnouncement(db: Db, staff: { id: string; name?: string | null }, id: string, opts: { confirmTitle?: string; approve?: boolean }, now: number) {
  const a = await getAnnouncement(db, id);
  if (!["draft", "paused", "scheduled", "testing"].includes(a.status)) throw new MaxError("CONFLICT", `It's ${a.status}.`);
  const broad = a.audience.kind === "all" || a.severity === "critical";
  if (broad && opts.confirmTitle?.trim() !== a.title) throw new MaxError("VALIDATION", "Type the announcement's title to confirm sending it to this many people.", { needsConfirmation: true });
  if (a.severity === "critical" && a.createdBy === staff.id && !a.approvedBy) throw new MaxError("FORBIDDEN", "A critical announcement needs another staff member to approve and publish it.");
  const scheduled = !!a.publishAt && a.publishAt > now;
  await db.patch("announcements", a._id, { status: scheduled ? "scheduled" : "published", publishedAt: scheduled ? null : now, approvedBy: a.createdBy !== staff.id ? staff.id : a.approvedBy, updatedAt: now });
  await logEvent(db, PLATFORM, staff, scheduled ? "comms.scheduled" : "comms.published", a._id, `${a.title} → ${a.audience.kind}`, now);
  return { status: scheduled ? "scheduled" : "published" };
}

/** Sends it to staff only, to check every surface before publishing. */
export async function testAnnouncement(db: Db, staff: { id: string; name?: string | null }, id: string, now: number) {
  const a = await getAnnouncement(db, id);
  if (a.status !== "draft" && a.status !== "testing") throw new MaxError("CONFLICT", "Only drafts can be tested.");
  await db.patch("announcements", a._id, { status: "testing", updatedAt: now });
  await logEvent(db, PLATFORM, staff, "comms.tested", a._id, a.title, now);
  return { status: "testing" };
}

export async function setAnnouncementStatus(db: Db, staff: { id: string; name?: string | null }, id: string, status: "paused" | "withdrawn" | "archived" | "draft", now: number) {
  const a = await getAnnouncement(db, id);
  await db.patch("announcements", a._id, { status, updatedAt: now });
  // Withdrawn: it disappears from inboxes too.
  if (status === "withdrawn") {
    for (const p of (await db.listAll("settings", SCAN)).filter((x) => !isOrgNamespace(x.ownerId))) {
      for (const n of await db.list("notifications", p.ownerId)) if (n.key === `product:${a._id}`) await db.delete("notifications", n._id);
    }
  }
  await logEvent(db, PLATFORM, staff, `comms.${status}`, a._id, a.title, now);
  return { status };
}

/** Staff list with real counts: eligible, delivered to inboxes, seen, dismissed, acknowledged. */
export async function listAnnouncements(db: Db) {
  const rows = (await db.list("announcements", PLATFORM)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 200);
  const receipts = await db.list("announcementReceipts", PLATFORM);
  return {
    announcements: rows.map((a) => {
      const mine = receipts.filter((r) => r.announcementId === a._id);
      return { ...a, ownerId: undefined, stats: { delivered: a.delivered ?? 0, seen: mine.filter((r) => r.seenAt).length, dismissed: mine.filter((r) => r.dismissedAt).length, acknowledged: mine.filter((r) => r.ackAt).length, clicked: mine.filter((r) => r.clickedAt).length } };
    }),
  };
}

/**
 * The scheduler (every few minutes): publishes what's due, expires what's past, and delivers
 * inbox copies to everyone eligible (once each: the notification key is the announcement).
 */
export async function deliverAnnouncements(db: Db, now: number) {
  const staffIds = await staffAccounts(db);
  let delivered = 0;
  for (const a of await db.list("announcements", PLATFORM)) {
    if (a.status === "scheduled" && a.publishAt && a.publishAt <= now) {
      await db.patch("announcements", a._id, { status: "published", publishedAt: now });
      a.status = "published";
    }
    if ((a.status === "published" || a.status === "testing") && a.expiresAt && a.expiresAt <= now) {
      await db.patch("announcements", a._id, { status: "expired" });
      continue;
    }
    if (!a.surfaces.inbox || (a.status !== "published" && a.status !== "testing")) continue;
    const audience = a.status === "testing" ? { ...a.audience, kind: "staff" as const } : a.audience;
    let n = 0;
    for (const p of (await db.listAll("settings", SCAN)).filter((s) => !isOrgNamespace(s.ownerId))) {
      if (!(await eligible(db, audience, p, staffIds))) continue;
      const already = (await db.list("notifications", p.ownerId)).some((x) => x.key === `product:${a._id}`);
      if (already) continue;
      const text = p.locale === "ar" && a.ar?.title ? a.ar : a;
      n += await notify(db, [p.ownerId], { kind: "product", ownerId: null, pageId: null, actor: { id: "max", name: "Max" }, title: `${a.category === "incident" ? "Incident: " : ""}${text.title}`, body: text.summary ?? a.summary, key: `product:${a._id}` }, now);
    }
    if (n) await db.patch("announcements", a._id, { delivered: (a.delivered ?? 0) + n });
    delivered += n;
  }
  return { delivered };
}

/* ── Everyone ────────────────────────────────────────────────────────────── */

/** What's New for one person: live announcements they're eligible for, with their own read state. */
export async function whatsNew(db: Db, accountId: string, now: number, lang?: "en" | "ar") {
  const staffIds = await staffAccounts(db);
  // A brand-new account may not have its settings row yet: it still gets "everyone" updates.
  const me = (await db.list("settings", accountId))[0] ?? ({ ownerId: accountId } as SettingsRow);
  // Remember the language this person reads Max in, for language-targeted announcements.
  const person = lang && me.locale !== lang ? { ...me, locale: lang } : me;
  const receipts = new Map((await db.list("announcementReceipts", PLATFORM)).filter((r) => r.accountId === accountId).map((r) => [r.announcementId, r]));
  const items = [];
  for (const a of (await db.list("announcements", PLATFORM)).sort((x, y) => (y.publishedAt ?? y.updatedAt) - (x.publishedAt ?? x.updatedAt))) {
    const live = (a.status === "published" || (a.status === "testing" && staffIds.includes(accountId))) && (!a.expiresAt || a.expiresAt > now);
    if (!live) continue;
    const audience = a.status === "testing" ? { ...a.audience, kind: "staff" as const } : a.audience;
    if (!(await eligible(db, audience, person, staffIds))) continue;
    const r = receipts.get(a._id);
    items.push({ id: a._id, title: a.title, summary: a.summary, body: a.body, category: a.category, severity: a.severity, version: a.version, cta: a.cta, ar: a.ar, surfaces: a.surfaces, popupMode: a.popupMode, test: a.status === "testing", at: a.publishedAt ?? a.updatedAt, seen: !!r?.seenAt, dismissed: !!r?.dismissedAt, acknowledged: !!r?.ackAt });
  }
  const feed = items.filter((i) => i.surfaces.feed || i.surfaces.inbox);
  return {
    items: feed.slice(0, 100),
    unread: feed.filter((i) => !i.seen).length,
    banner: items.find((i) => i.surfaces.banner && !i.dismissed) ?? null,
    popup: items.find((i) => i.surfaces.popup && (i.popupMode === "until_ack" ? !i.acknowledged : !i.seen && !i.dismissed)) ?? null,
    locale: person.locale ?? "en",
  };
}

/** Records what someone did with an announcement. Dismissing only hides it for them; it changes nothing else. */
export async function markAnnouncement(db: Db, accountId: string, id: string, what: "seen" | "dismissed" | "acknowledged" | "clicked" | "all_seen", now: number, lang?: "en" | "ar") {
  if (lang) {
    const me = (await db.list("settings", accountId))[0];
    if (me && me.locale !== lang) await db.patch("settings", me._id, { locale: lang });
  }
  const receipts = (await db.list("announcementReceipts", PLATFORM)).filter((r) => r.accountId === accountId);
  const ids = what === "all_seen" ? (await db.list("announcements", PLATFORM)).filter((a) => a.status === "published").map((a) => a._id) : [id];
  for (const aid of ids) {
    const a = await db.get("announcements", aid);
    if (!a || a.ownerId !== PLATFORM) continue;
    const r = receipts.find((x) => x.announcementId === aid);
    const field = what === "all_seen" ? "seenAt" : what === "seen" ? "seenAt" : what === "dismissed" ? "dismissedAt" : what === "acknowledged" ? "ackAt" : "clickedAt";
    if (r) {
      if (!r[field]) await db.patch("announcementReceipts", r._id, { [field]: now, ...(field !== "seenAt" && !r.seenAt ? { seenAt: now } : {}) });
    } else await db.insert("announcementReceipts", { ownerId: PLATFORM, announcementId: aid, accountId, seenAt: now, dismissedAt: field === "dismissedAt" ? now : null, ackAt: field === "ackAt" ? now : null, clickedAt: field === "clickedAt" ? now : null });
  }
  return { ok: true };
}
