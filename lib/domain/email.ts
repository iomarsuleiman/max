/**
 * Transactional email: organization invitations and the notifications that need attention
 * (reviews, access requests, membership, connections that need reconnecting). Sent through
 * Resend when RESEND_API_KEY and MAX_EMAIL_FROM are set; otherwise nothing is queued and the
 * in-app inbox is the only channel. Each person can switch email off per kind in Settings.
 * Emails carry a title, one line and a link: never page content.
 */
import type { Db } from "./db";
import type { NotificationKind } from "./types";

export const EMAIL_KINDS: NotificationKind[] = ["approval", "access", "membership", "apps", "announcement"];
export const RETRY_MS = [5 * 60_000, 30 * 60_000, 3 * 3600_000];

export const emailConfigured = () => !!(process.env.RESEND_API_KEY && process.env.MAX_EMAIL_FROM);

export async function queueEmail(db: Db, input: { to: string; subject: string; text: string; link: string | null; kind: string }, now: number) {
  if (!emailConfigured() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.to)) return 0;
  await db.insert("emails", { ownerId: "email", to: input.to.toLowerCase().slice(0, 320), subject: input.subject.replace(/[\r\n]+/g, " ").slice(0, 200), text: input.text.slice(0, 2000), link: input.link, kind: input.kind, status: "pending", attempts: 0, nextAt: now, lastError: null, createdAt: now });
  return 1;
}

/** Queues an email for a notification, if this person has an email and hasn't turned it off. */
export async function emailForNotification(db: Db, recipient: string, kind: NotificationKind, title: string, body: string | null, pageId: string | null, now: number) {
  if (!emailConfigured() || !EMAIL_KINDS.includes(kind)) return 0;
  const settings = (await db.list("settings", recipient))[0];
  if (!settings?.email || settings.emailPrefs?.[kind] === false) return 0;
  return queueEmail(db, { to: settings.email, subject: title, text: body ?? "", link: pageId ? `/p/${pageId}` : "/home", kind }, now);
}

export async function dueEmails(db: Db, now: number) {
  return (await db.findBy("emails", "status", "pending")).filter((e) => e.nextAt <= now).slice(0, 50).map((e) => ({ id: e._id, to: e.to, subject: e.subject, text: e.text, link: e.link, attempts: e.attempts }));
}

export async function markEmail(db: Db, id: string, ok: boolean, error: string | null, now: number) {
  const e = await db.get("emails", id);
  if (!e) return;
  if (ok) return db.delete("emails", e._id);
  const attempts = e.attempts + 1;
  await db.patch("emails", e._id, attempts > RETRY_MS.length ? { status: "failed", attempts, lastError: error } : { attempts, nextAt: now + RETRY_MS[attempts - 1], lastError: error });
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Sends one email through Resend. Network: actions and local mode only. */
export async function sendEmail(e: { to: string; subject: string; text: string; link: string | null }, site: string): Promise<{ ok: boolean; error: string | null }> {
  const url = e.link ? `${site.replace(/\/$/, "")}${e.link}` : site;
  const text = `${e.text ? `${e.text}\n\n` : ""}Open in Max: ${url}\n\nYou can turn these emails off in Max → Settings → Notifications.`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1d1d1f;max-width:520px"><p style="font-size:17px;font-weight:600;margin:0 0 8px">${esc(e.subject)}</p>${e.text ? `<p style="margin:0 0 16px;color:#555">${esc(e.text)}</p>` : ""}<p><a href="${esc(url)}" style="display:inline-block;background:#2f5fd0;color:#fff;padding:8px 14px;border-radius:8px;text-decoration:none">Open in Max</a></p><p style="font-size:12px;color:#888;margin-top:24px">You can turn these emails off in Max → Settings → Notifications.</p></div>`;
  try {
    const res = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: process.env.MAX_EMAIL_FROM, to: [e.to], subject: e.subject, text, html }), signal: AbortSignal.timeout(15_000) });
    return res.ok ? { ok: true, error: null } : { ok: false, error: `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message.slice(0, 200) : "Failed" };
  }
}
