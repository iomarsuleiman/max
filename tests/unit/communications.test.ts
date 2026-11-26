import { afterEach, describe, expect, it } from "vitest";
import { setup } from "./harness";
import * as comms from "@/lib/domain/communications";
import * as orgs from "@/lib/domain/organizations";
import { dueEmails, emailForNotification, inQuietHours } from "@/lib/domain/email";
import { notify } from "@/lib/domain/notifications";

const person = (id: string): orgs.OrgActor => ({ id, name: id, image: null, email: `${id}@example.com`, emailVerified: true });
const env = { ...process.env };
/** An account with its sign-in email (set at sign-in, not through settings). */
async function withEmail(h: ReturnType<typeof setup>, id: string) {
  await h.as(id)("settings.update", { displayName: id });
  const row = (await h.db.list("settings", id))[0];
  await h.db.patch("settings", row._id, { email: `${id}@example.com` });
}
afterEach(() => {
  process.env = { ...env };
});

describe("official Max announcements", () => {
  it("reaches only its audience, schedules, records real reads, and can be withdrawn everywhere", async () => {
    process.env.MAX_ADMIN_EMAILS = "omar@example.com";
    const h = setup();
    let now = Date.UTC(2026, 10, 22, 9);
    for (const id of ["omar", "ann", "bob"]) await withEmail(h, id);
    await orgs.setAccountOrganizations(h.db, { id: "root" }, "ann", true, now);
    const { id: acme } = await orgs.createOrganization(h.db, person("ann"), { name: "Acme" }, now);
    const staff = { id: "omar", name: "Omar" };
    const base = { title: "Timelines", summary: "Plan projects as bars.", category: "feature" as const, surfaces: { feed: true, inbox: true, banner: true, popup: false }, audience: { kind: "orgs" as const, orgIds: [acme] } };

    // Links stay inside Max; scripts are just text.
    await expect(comms.createAnnouncement(h.db, staff, { ...base, cta: { label: "Go", href: "https://evil.example" } }, now)).rejects.toThrow(/inside Max/);
    await expect(comms.createAnnouncement(h.db, staff, { ...base, cta: { label: "Go", href: "//evil.example" } }, now)).rejects.toThrow(/inside Max/);
    const { id } = await comms.createAnnouncement(h.db, staff, { ...base, body: "<script>x</script>", cta: { label: "Try it", href: "/work" }, ar: { title: "الجداول الزمنية", summary: "خطط مشاريعك" } }, now);
    expect((await comms.audienceSize(h.db, base)).eligible).toBe(1);

    // Tested on staff only, then published to Acme: Ann sees it, Bob doesn't.
    await comms.testAnnouncement(h.db, staff, id, now);
    await comms.deliverAnnouncements(h.db, now);
    expect((await comms.whatsNew(h.db, "omar", now)).items[0]).toMatchObject({ test: true });
    expect((await comms.whatsNew(h.db, "ann", now)).items).toHaveLength(0);
    await comms.publishAnnouncement(h.db, staff, id, {}, now);
    await comms.deliverAnnouncements(h.db, now);
    await comms.deliverAnnouncements(h.db, now); // idempotent
    const ann = await comms.whatsNew(h.db, "ann", now, "ar");
    expect(ann).toMatchObject({ unread: 1, banner: { id } });
    expect((await h.db.list("notifications", "ann")).filter((n) => n.kind === "product")).toHaveLength(1);
    expect((await comms.whatsNew(h.db, "bob", now)).items).toHaveLength(0);

    // Dismissing the banner hides only the banner, for Ann only.
    await comms.markAnnouncement(h.db, "ann", id, "dismissed", now);
    const after = await comms.whatsNew(h.db, "ann", now);
    expect(after.banner).toBeNull();
    expect(after.unread).toBe(0);
    expect((await comms.listAnnouncements(h.db)).announcements[0].stats).toMatchObject({ delivered: 2, seen: 1, dismissed: 1 }) // the staff test + Ann;

    // Broad announcements need the title typed back; scheduled ones wait for their time.
    const { id: all } = await comms.createAnnouncement(h.db, staff, { ...base, title: "Max 3", audience: { kind: "all" }, publishAt: now + 3_600_000 }, now);
    await expect(comms.publishAnnouncement(h.db, staff, all, {}, now)).rejects.toThrow(/Type the announcement/);
    expect((await comms.publishAnnouncement(h.db, staff, all, { confirmTitle: "Max 3" }, now)).status).toBe("scheduled");
    expect((await comms.whatsNew(h.db, "bob", now)).items).toHaveLength(0);
    now += 2 * 3_600_000;
    await comms.deliverAnnouncements(h.db, now);
    expect((await comms.whatsNew(h.db, "bob", now)).items.map((i) => i.title)).toEqual(["Max 3"]);

    // Withdrawn: gone from the feed and from inboxes.
    await comms.setAnnouncementStatus(h.db, staff, id, "withdrawn", now);
    expect((await comms.whatsNew(h.db, "ann", now)).items.map((i) => i.title)).toEqual(["Max 3"]);
    expect((await h.db.list("notifications", "ann")).filter((n) => n.key === `product:${id}`)).toHaveLength(0);
  });

  it("holds email in quiet hours and folds a digest into one email", async () => {
    process.env.RESEND_API_KEY = "re_test";
    process.env.MAX_EMAIL_FROM = "Max <hi@example.com>";
    const h = setup();
    await withEmail(h, "ann");
    const now = Date.UTC(2026, 10, 22, 23); // 23:00 UTC
    expect(inQuietHours({ from: 22, to: 7, tz: "UTC" }, now)).toBe(true);
    await h.as("ann")("inbox.preferences", { quietHours: { from: 22, to: 7, tz: "UTC" }, emailDigest: true });
    await emailForNotification(h.db, "ann", "approval", "Review “Plan”", null, "p1", now);
    await emailForNotification(h.db, "ann", "access", "Bob asked to join", null, "p2", now);
    expect(await dueEmails(h.db, now)).toHaveLength(0);
    const morning = await dueEmails(h.db, Date.UTC(2026, 10, 23, 8));
    expect(morning).toHaveLength(1);
    expect(morning[0]).toMatchObject({ subject: "2 updates in Max" });
  });
});

describe("notification delivery", () => {
  it("does not deliver the same event twice, but preserves independent later events", async () => {
    const h = setup();
    const now = Date.UTC(2026, 10, 22, 9);
    const input = { kind: "mention" as const, ownerId: "workspace", pageId: "p1", actor: { id: "bob" }, title: "Mention", body: "Hello" };
    await notify(h.db, ["ann", "ann"], input, now);
    await notify(h.db, ["ann"], input, now);
    expect(await h.db.list("notifications", "ann")).toHaveLength(1);
    await notify(h.db, ["ann"], input, now + 1000);
    expect(await h.db.list("notifications", "ann")).toHaveLength(2);
  });
});
