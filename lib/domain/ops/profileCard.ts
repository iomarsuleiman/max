import { z } from "zod";
import { accountOf } from "../workspaces";
import { usernameOf } from "../usernames";
import { defineOp } from "./define";
import { getSettingsRow } from "./helpers";
import { settingsUpdate } from "./account";
import { profileCardSchema } from "../profileCardSchema";
import { profileCardSvg } from "../profileCardImage";
import { MaxError } from "../errors";
import { FOUNDER_NAME, FOUNDER_NOTE, INVITE_NOTE, MAKER_NOTE, writeNote } from "../../welcomeNote";

export const profileCardGet = defineOp({
  name: "profileCard.get",
  kind: "query",
  title: "Read my workspace card",
  description:
    "Returns your private customizable Max card, including name, subtitle, biography, palette, artwork and pattern, plus your member number (your place among everyone who joined Max) and the handwritten note on its back. Other accounts' cards are inaccessible.",
  input: z.object({}),
  async run(ctx) {
    const settings = await getSettingsRow(ctx);
    const saved = profileCardSchema.safeParse(settings?.profileCard);
    const memberNumber = (await ctx.db.memberNumber(accountOf(ctx.ownerId))) ?? undefined;
    // The note on the back: from whoever invited you (their note, or the default one signed by them),
    // otherwise from Max's maker. Only the inviter's name and note are shared, nothing else.
    const memberName = settings?.displayName?.trim() || (saved.success ? saved.data.name : "") || "friend";
    const inviter = settings?.invitedBy ? (await ctx.db.list("settings", settings.invitedBy))[0] ?? null : null;
    // Member No. 1 built Max: their card thanks them, signed by themselves. Everyone else who found
    // Max on their own gets member No. 1's note, signed with their name.
    const founderId = memberNumber === 1 ? null : await ctx.db.memberByNumber(1);
    const founder = founderId ? (await ctx.db.list("settings", founderId))[0] : null;
    const note = inviter
      ? { from: inviter.displayName?.trim() || "A friend", text: writeNote(inviter.inviteNote?.trim() || INVITE_NOTE, memberName), invited: true }
      : memberNumber === 1
        ? { from: memberName === "friend" ? "You" : memberName.split(/\s+/)[0], text: writeNote(MAKER_NOTE, memberName), invited: false }
        : { from: founder?.displayName?.trim() || FOUNDER_NAME, text: writeNote(FOUNDER_NOTE, memberName), invited: false };
    return {
      note,
      card: saved.success ? { ...saved.data, createdAt: settings?.joinedAt ?? saved.data.createdAt, name: settings?.displayName?.trim() || saved.data.name, memberNumber } : null,
      memberNumber: memberNumber ?? null,
      joinedAt: settings?.joinedAt ?? null,
      username: await usernameOf(ctx.db, ctx.ownerId),
      // How many people joined through your link. Just the number: who they are stays private.
      invited: await ctx.db.invitedCount(accountOf(ctx.ownerId)),
    };
  },
});
export const profileCardUpdate = defineOp({
  name: "profileCard.update",
  kind: "mutation",
  title: "Customize my workspace card",
  description:
    "Saves your private workspace card with the same validation as Max's card editor. This does not change your sign-in identity or publish a public profile.",
  input: z.object({ card: profileCardSchema }),
  async run(ctx, { card }) {
    const { settings } = await settingsUpdate.run(ctx, { profileCard: card, profileCardOnboarded: true });
    return { card: profileCardSchema.parse(settings.profileCard) };
  },
});
export const profileCardExport = defineOp({
  name: "profileCard.export",
  kind: "query",
  title: "Export my workspace card",
  description:
    "Returns a self-contained SVG of your saved card using Max's native card renderer. No private information is uploaded or published. Use profileCard_exportPng for a PNG image.",
  input: z.object({}),
  async run(ctx) {
    const { card } = await profileCardGet.run(ctx, {});
    if (!card) throw new MaxError("NOT_FOUND", "Create your card in My Account or with profileCard_update first.");
    return { ...profileCardSvg(card), filename: "max-workspace-card.svg", mimeType: "image/svg+xml" };
  },
});
