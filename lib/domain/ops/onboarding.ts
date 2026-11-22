import { z } from "zod";
import { MaxError } from "../errors";
import { defineOp } from "./define";
import { getSettingsRow, upsertSettings } from "./helpers";
import { accountOf } from "../workspaces";
import * as orgs from "../organizations";
import { seedOrganization } from "../orgSeed";
import { galleryInstall } from "./templates";

/**
 * First-run onboarding: what someone will use Max for, whether it's just them or a team, and what
 * they do. Answers shape their starting pages (gallery templates) and, if organizations are on for
 * them, their first organization. Max's admins see the answers in aggregate (and per person).
 */

export const USES = ["notes", "tasks", "projects", "wiki", "writing", "planning", "studying", "meetings", "reading", "website"] as const;
export const ROLES = ["student", "engineering", "design", "product", "marketing", "sales", "operations", "founder", "teacher", "freelance", "other"] as const;

/** The starter pages each use suggests (gallery keys). */
export const STARTERS: Record<(typeof USES)[number], string | null> = {
  notes: "journal",
  tasks: "projects-tasks",
  projects: "projects-tasks",
  wiki: "wiki",
  writing: "content-calendar",
  planning: "weekly-planner",
  studying: "reading-list",
  meetings: "meeting-notes",
  reading: "reading-list",
  website: null,
};

export const onboardingSave = defineOp({
  name: "account.onboarding",
  kind: "mutation",
  title: "First-run setup",
  description: "Saves first-run answers (uses, audience, role, team size), and on finish adds the chosen starter templates and, for teams with organizations switched on, creates the first organization. `skip` ends onboarding without changes.",
  uiOnly: true,
  input: z.object({
    uses: z.array(z.enum(USES)).max(USES.length).optional(),
    audience: z.enum(["personal", "team", "school"]).optional(),
    role: z.enum(ROLES).nullable().optional(),
    teamSize: z.enum(["2-10", "11-50", "51-200", "200+"]).nullable().optional(),
    name: z.string().trim().max(80).optional(),
    theme: z.enum(["light", "dark", "system"]).optional(),
    accent: z.enum(["blue", "purple", "pink", "red", "orange", "green", "teal", "graphite"]).optional(),
    starters: z.array(z.string().max(40)).max(6).optional(),
    organizationName: z.string().trim().max(80).optional(),
    finish: z.boolean().optional(),
    skip: z.boolean().optional(),
  }),
  async run(ctx, input) {
    if (ctx.ownerId.startsWith("org_")) throw new MaxError("VALIDATION", "Onboarding belongs to your own account.");
    const s = await getSettingsRow(ctx);
    const prev = s?.onboarding ?? { startedAt: ctx.now };
    const next = {
      ...prev,
      ...(input.uses ? { uses: [...new Set(input.uses)] } : {}),
      ...(input.audience ? { audience: input.audience } : {}),
      ...(input.role !== undefined ? { role: input.role } : {}),
      ...(input.teamSize !== undefined ? { teamSize: input.teamSize } : {}),
      ...(input.skip ? { skipped: true, completedAt: ctx.now } : {}),
      ...(input.finish ? { completedAt: ctx.now } : {}),
    };
    await upsertSettings(ctx, { onboarding: next, ...(input.name ? { displayName: input.name } : {}), ...(input.theme ? { theme: input.theme } : {}), ...(input.accent ? { accent: input.accent } : {}) });
    const result: { starters: string[]; organizationId: string | null; firstPageId: string | null } = { starters: [], organizationId: null, firstPageId: null };
    if (!input.finish) return result;
    // Starter pages, in the person's own workspace.
    const allowed = new Set(Object.values(STARTERS).filter(Boolean) as string[]);
    for (const key of [...new Set(input.starters ?? [])].filter((k) => allowed.has(k))) {
      const r = (await galleryInstall.run(ctx, { key })) as { id?: string };
      const id = r.id ?? null;
      result.firstPageId ??= id;
      result.starters.push(key);
    }
    // A first organization, when organizations are switched on for this person.
    if (input.audience !== "personal" && input.organizationName) {
      const account = accountOf(ctx.ownerId);
      if (await orgs.canCreateOrganizations(ctx.db, account)) {
        const actor = { id: account, name: input.name || s?.displayName || "You", image: null, email: s?.email ?? null, emailVerified: !!s?.email };
        const org = await orgs.createOrganization(ctx.db, actor, { name: input.organizationName }, ctx.now);
        await seedOrganization(ctx.db, ctx.storage, org.id, actor, ctx.now);
        result.organizationId = org.id;
      }
    }
    return result;
  },
});
