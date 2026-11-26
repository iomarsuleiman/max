import { z } from "zod";
import { accountOf } from "../workspaces";
import { isOrgNamespace } from "../organizations";
import { inbox, markRead, NOTIFICATION_KINDS } from "../notifications";
import { dueReminders } from "../reminders";
import { EMAIL_KINDS, emailConfigured } from "../email";
import type { NotificationKind } from "../types";
import { defineOp, id, type OpContext } from "./define";
import { getSettingsRow, requirePage, upsertSettings } from "./helpers";
import { MaxError } from "../errors";
import { listPageInvitations, answerPageInvitation } from "../pageInvitations";

/** The inbox belongs to the person, whichever workspace or organization the call runs in. */
const me = (ctx: OpContext) => (isOrgNamespace(ctx.ownerId) ? (ctx.actor?.id ?? "") : accountOf(ctx.ownerId));

export const inboxList = defineOp({
  name: "inbox.list",
  kind: "query",
  title: "List inbox",
  description: "Your notifications across workspaces and organizations, newest first (mentions, comments, assignments, reviews, access requests, membership, automations), plus tasks assigned to you in this workspace that are due soon or overdue.",
  input: z.object({ unreadOnly: z.boolean().optional(), limit: z.number().int().min(1).max(200).optional() }),
  async run(ctx, input) {
    const settings = await getSettingsRow(ctx);
    const reminders = settings?.notificationPrefs?.reminder === false ? [] : await dueReminders(ctx, me(ctx));
    return { ...(await inbox(ctx.db, me(ctx), input)), reminders, pageInvitations:await listPageInvitations(ctx.unrestrictedDb??ctx.db,me(ctx),ctx.now) };
  },
});

export const inboxMarkRead = defineOp({
  name: "inbox.markRead",
  kind: "mutation",
  title: "Mark notifications read",
  description: "Marks notifications read (or unread with read: false). Pass ids, or all: true.",
  input: z.object({ ids: z.array(id).max(200).optional(), all: z.boolean().optional(), read: z.boolean().optional() }),
  async run(ctx, { ids, all, read = true }) {
    return markRead(ctx.db, me(ctx), all ? "all" : (ids ?? []), ctx.now, read);
  },
});

export const inboxPreferences = defineOp({
  name: "inbox.preferences",
  kind: "mutation",
  title: "Notification preferences",
  description: "Turns kinds of notifications on or off (`set`), and their emails (`email`, for the kinds that can be emailed). Returns every kind with its current state.",
  input: z.object({ set: z.record(z.string(), z.boolean()).optional(), email: z.record(z.string(), z.boolean()).optional(), quietHours: z.object({ from: z.number().int().min(0).max(23), to: z.number().int().min(0).max(23), tz: z.string().max(64) }).nullable().optional(), emailDigest: z.boolean().optional() }),
  async run(ctx, { set, email, quietHours, emailDigest }) {
    const settings = await getSettingsRow(ctx);
    const prefs = { ...(settings?.notificationPrefs ?? {}) };
    const mail = { ...(settings?.emailPrefs ?? {}) };
    for (const [k, v] of Object.entries(set ?? {})) if (NOTIFICATION_KINDS.some((x) => x.kind === k)) prefs[k as NotificationKind] = v;
    for (const [k, v] of Object.entries(email ?? {})) if (EMAIL_KINDS.includes(k as NotificationKind)) mail[k as NotificationKind] = v;
    if (quietHours?.tz) {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: quietHours.tz });
      } catch {
        throw new MaxError("VALIDATION", "That isn't a time zone.");
      }
    }
    if (set || email || quietHours !== undefined || emailDigest !== undefined) await upsertSettings(ctx, { notificationPrefs: prefs, emailPrefs: mail, ...(quietHours !== undefined ? { quietHours } : {}), ...(emailDigest !== undefined ? { emailDigest } : {}) });
    const after = await getSettingsRow(ctx);
    return { emailReady: emailConfigured(), quietHours: after?.quietHours ?? null, emailDigest: !!after?.emailDigest, mutedPages: after?.mutedPages?.length ?? 0, kinds: NOTIFICATION_KINDS.map((k) => ({ ...k, on: prefs[k.kind] !== false, email: EMAIL_KINDS.includes(k.kind) ? mail[k.kind] !== false : null })) };
  },
});

export const pagesMute = defineOp({
  name: "pages.mute",
  kind: "mutation",
  title: "Mute a page's notifications",
  description: "Stops (muted: true) or restarts notifications about one page for you: comments, mentions and changes. Reviews and access requests still come through.",
  input: z.object({ id, muted: z.boolean() }),
  async run(ctx, { id: pageId, muted }) {
    await requirePage(ctx, pageId);
    const s = await getSettingsRow(ctx);
    const list = new Set(s?.mutedPages ?? []);
    if (muted) list.add(pageId);
    else list.delete(pageId);
    await upsertSettings(ctx, { mutedPages: [...list].slice(-500) });
    return { muted };
  },
});

export const inboxAnswerPageInvitation=defineOp({name:"inbox.answerPageInvitation",kind:"mutation",title:"Answer a page invitation",description:"Accept or decline a pending invitation addressed to the signed-in account.",uiOnly:true,input:z.object({id,action:z.enum(["accept","decline"])}),async run(ctx,{id,action}){return answerPageInvitation(ctx.unrestrictedDb??ctx.db,me(ctx),id,action,ctx.now);}});
