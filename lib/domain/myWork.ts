/**
 * "My work": one view across every workspace and organization you're in: tasks assigned to you,
 * reviews waiting for you, announcements, and what's coming up. Each workspace is read through
 * execute() as you, so private pages and permissions apply exactly as they do when you open it.
 */
import type { Db, Storage } from "./db";
import { execute } from "./ops";
import { resolveScope } from "./workspaces";
import { organizationsEnabled } from "./organizations";

interface Place {
  ws: string | null;
  name: string;
  kind: "personal" | "organization";
}

async function places(db: Db, account: string): Promise<Place[]> {
  const settings = (await db.list("settings", account))[0];
  const out: Place[] = [{ ws: null, name: settings?.workspaceName?.trim() || "Personal", kind: "personal" }];
  for (const w of settings?.workspaces ?? []) out.push({ ws: w.id, name: w.name, kind: "personal" });
  if (organizationsEnabled()) {
    for (const m of await db.findBy("orgMembers", "accountId", account)) {
      if (m.status !== "active" || m.role === "guest") continue;
      const org = (await db.list("orgs", m.ownerId))[0];
      if (org) out.push({ ws: m.ownerId, name: org.name, kind: "organization" });
    }
  }
  return out.slice(0, 30);
}

export async function myWork(db: Db, storage: Storage | null, actor: { id: string; name: string }, now: number, range?: { from: string; to: string }) {
  const tasks: Record<string, unknown>[] = [];
  const reviews: Record<string, unknown>[] = [];
  const calendar: Record<string, unknown>[] = [];
  const from = range?.from ?? new Date(now - 7 * 86_400_000).toISOString().slice(0, 10);
  const to = range?.to ?? new Date(now + 42 * 86_400_000).toISOString().slice(0, 10);
  const list = await places(db, actor.id);
  for (const p of list) {
    try {
      const scope = await resolveScope(db, actor.id, p.ws ?? undefined);
      const ctx = { db, storage, ownerId: scope.ownerId, now, source: "ui" as const, ...(scope.org ? { org: { role: scope.org.role }, actor: { id: actor.id, name: actor.name, image: null } } : {}) };
      const where = { ws: p.ws, workspace: p.name, placeKind: p.kind };
      const t = (await execute("tasks.mine", { limit: 100 }, ctx, "query")) as { tasks: Record<string, unknown>[] };
      tasks.push(...t.tasks.map((x) => ({ ...x, ...where })));
      const c = (await execute("tasks.calendar", { from, to }, ctx, "query")) as { items: Record<string, unknown>[] };
      calendar.push(...c.items.map((x) => ({ ...x, ...where })));
      if (p.kind === "organization") {
        const r = (await execute("approvals.list", { mine: true }, ctx, "query")) as { approvals: Record<string, unknown>[] };
        reviews.push(...r.approvals.map((x) => ({ id: x._id, pageId: x.pageId, pageTitle: x.pageTitle, kind: x.kind, requestedByName: x.requestedByName, createdAt: x.createdAt, dueAt: x.dueAt ?? null, ...where })));
      }
    } catch {
      // A workspace that can't be read right now (suspended, left) is skipped, not fatal.
    }
  }
  const announcements = (await db.list("notifications", actor.id)).filter((n) => n.kind === "announcement").sort((a, b) => b.at - a.at).slice(0, 10).map((n) => ({ id: n._id, title: n.title, body: n.body, pageId: n.pageId, ws: n.scope, by: n.actorName, at: n.at, read: !!n.readAt }));
  const by = (k: string) => (a: Record<string, unknown>, b: Record<string, unknown>) => String(a[k] ?? "9999").localeCompare(String(b[k] ?? "9999"));
  return {
    places: list,
    tasks: tasks.sort(by("due")),
    reviews: reviews.sort((a, b) => Number(a.createdAt) - Number(b.createdAt)),
    announcements,
    calendar: calendar.sort(by("date")),
    range: { from, to },
  };
}
