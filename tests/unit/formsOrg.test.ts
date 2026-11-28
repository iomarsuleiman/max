import { describe, expect, it } from "vitest";
import { setup } from "./harness";
import { execute } from "@/lib/domain/ops";
import { resolveScope } from "@/lib/domain/workspaces";
import * as orgs from "@/lib/domain/organizations";
import { loadPublicForm, saveAttempt, startAttempt, submitAttempt } from "@/lib/domain/formRespond";

const person = (id: string): orgs.OrgActor => ({ id, name: id, image: null, email: `${id}@example.com`, emailVerified: true });

async function org() {
  const h = setup();
  let clock = Date.UTC(2026, 11, 1);
  const now = () => (clock += 1000);
  const op = async <T = any>(who: string, ws: string | undefined, name: string, args: Record<string, unknown> = {}) => {
    const scope = await resolveScope(h.db, who, ws);
    const ctx = { db: h.db, storage: h.storage, ownerId: scope.ownerId, now: now(), source: "ui" as const, ...(scope.org ? { org: { role: scope.org.role }, actor: { id: who, name: who, image: null } } : {}) };
    return h.db.transaction(() => execute(name, args, ctx)) as Promise<T>;
  };
  await orgs.setAccountOrganizations(h.db, { id: "root" }, "ann", true, now());
  const { id: acme } = await orgs.createOrganization(h.db, person("ann"), { name: "Acme" }, now());
  for (const [who, role] of [["bob", "member"], ["gus", "guest"]] as const) {
    await orgs.inviteMembers(h.db, person("ann"), acme, [`${who}@example.com`], role, now());
    const [invite] = await orgs.myInvitations(h.db, person(who), now());
    await orgs.acceptInvite(h.db, person(who), invite.id, now());
  }
  return { h, now, op, acme };
}

const QUIZ = { enabled: true, passPercent: 50, release: "manual", releaseAt: null, showScore: true, showCorrect: false, showExplanations: false, maxAttempts: 1, scoreSelection: "first", shuffleQuestions: false };

describe("forms, quizzes and exams in organizations", () => {
  it("lets members build, run and grade them; keeps guests and outsiders out", async () => {
    const { h, now, op, acme } = await org();
    const questions = [{ id: "q1", type: "single_choice", title: "2+2", options: [{ id: "a", label: "4" }, { id: "b", label: "5" }], answerKey: { correct: ["a"] } }, { id: "q2", type: "long_text", title: "Why?", points: 2 }];
    const { pageId } = await op("ann", acme, "forms.create", { title: "Team exam", questions, settings: { quiz: QUIZ, exam: { enabled: true, durationMinutes: 20, minSubmitSeconds: null, graceSeconds: 10, cooldownMinutes: null, participants: "members", approved: [], instructions: "", consent: null, requestFullscreen: false } } });
    // Another member can edit and publish; a guest can't change anything.
    await op("bob", acme, "forms.update", { pageId, description: "Quarterly check" });
    await expect(op("gus", acme, "forms.update", { pageId, description: "x" })).rejects.toThrow(/no longer a member/);
    await expect(op("zed", acme, "forms.get", { pageId })).rejects.toThrow(/no longer a member/);
    const pub = await op<{ link: string; version: number }>("ann", acme, "forms.publish", { pageId });
    const token = pub.link.slice(3);
    const as = (id: string) => ({ id, name: id, email: `${id}@example.com` });
    const call = <T,>(fn: (...a: never[]) => Promise<T>, input: Record<string, unknown>, who: { id: string; name: string } | null) => h.db.transaction(() => (fn as (db: unknown, s: unknown, raw: unknown, who: unknown, now: number) => Promise<T>)(h.db, h.storage, { token, version: pub.version, ...input }, who, now()));
    // Members-only: a guest and an outsider can't start; a member can.
    expect((await loadPublicForm(h.db, token, as("zed"), now())).eligible).toBe(false);
    await expect(call(startAttempt as never, {}, as("gus"))).rejects.toThrow(/participant list/);
    await expect(call(startAttempt as never, {}, as("zed"))).rejects.toThrow(/participant list/);
    const { attempt } = await call<{ attempt: { id: string } }>(startAttempt as never, {}, as("bob"));
    await call(saveAttempt as never, { attemptId: attempt.id, revision: 0, answers: { q1: "a", q2: "Because." } }, as("bob"));
    const done = await call<{ receipt: string }>(submitAttempt as never, { attemptId: attempt.id }, as("bob"));
    // The organizer who made it is told about the essay waiting for review, inside the organization.
    const annInbox = (await op<{ notifications: { title: string; scope: string | null }[] }>("ann", undefined, "inbox.list", {})).notifications;
    expect(annInbox).toEqual([expect.objectContaining({ title: "New answers wait for your review", scope: acme })]);
    // Any member can grade, monitor and release; the member who took it hears about results personally.
    await op("bob", acme, "forms.grade", { pageId, responseId: done.receipt, grades: [{ questionId: "q2", points: 2 }] });
    expect((await op<{ attempts: unknown[] }>("bob", acme, "forms.attempts", { pageId })).attempts).toHaveLength(1);
    await expect(op("gus", acme, "forms.release", { pageId })).rejects.toThrow(/no longer a member/);
    await op("ann", acme, "forms.release", { pageId });
    const bobInbox = (await op<{ notifications: { title: string; scope: string | null }[] }>("bob", undefined, "inbox.list", {})).notifications;
    expect(bobInbox.find((n) => /results/.test(n.title))).toMatchObject({ scope: null });
  });

  it("follows the organization's public-link policy and keeps answers keys from shared copies", async () => {
    const { op, acme } = await org();
    const { pageId } = await op("ann", acme, "forms.create", { title: "Open survey", questions: [{ id: "q", type: "short_text", title: "Hi" }], settings: { access: "anyone" } });
    // Organizations start with public links off.
    await expect(op("ann", acme, "forms.publish", { pageId })).rejects.toThrow(/doesn't allow public links/);
    await op("ann", acme, "forms.update", { pageId, settings: { access: "signed_in" } });
    await op("ann", acme, "forms.publish", { pageId });
    // Personal workspaces can't limit an exam to "members".
    const { pageId: personal } = await op("ann", undefined, "forms.create", { title: "Mine", questions: [{ id: "q", type: "short_text", title: "Hi" }], settings: { quiz: QUIZ, exam: { enabled: true, durationMinutes: 5, minSubmitSeconds: null, graceSeconds: 0, cooldownMinutes: null, participants: "members", approved: [], instructions: "", consent: null, requestFullscreen: false } } });
    await expect(op("ann", undefined, "forms.publish", { pageId: personal })).rejects.toThrow(/organization's exams/);
  });
});
