import { z } from "zod";
import { MaxError } from "../errors";
import { confirm, defineOp, id, type OpContext } from "./define";
import { accountOf } from "../workspaces";
import * as orgs from "../organizations";
import * as admin from "../orgAdmin";
import { seedOrganization } from "../orgSeed";

/*
 * Organizations over MCP and the API, with the same rules as the UI (lib/domain/organizations.ts
 * and orgAdmin.ts): these call the very functions the UI's calls do. Inside an organization they
 * act on it; orgs.list and orgs.create work from anywhere.
 */

async function actor(ctx: OpContext): Promise<orgs.OrgActor> {
  const who = ctx.actor?.id ?? accountOf(ctx.ownerId);
  const settings = (await ctx.db.list("settings", who))[0];
  return { id: who, name: ctx.actor?.name ?? settings?.displayName ?? "Someone", image: null, email: settings?.email ?? null, emailVerified: !!settings?.email };
}
function orgOf(ctx: OpContext) {
  if (!orgs.isOrgNamespace(ctx.ownerId)) throw new MaxError("VALIDATION", "Open an organization first (pass its id as the workspace).");
  return ctx.ownerId;
}

export const orgsList = defineOp({
  name: "orgs.list",
  kind: "query",
  title: "My organizations",
  description: "The organizations you belong to (id, name, your role), pending invitations to you, and whether you may create organizations. Use an organization's id as the workspace to work inside it.",
  input: z.object({}),
  async run(ctx) {
    const a = await actor(ctx);
    return orgs.myOrganizations(ctx.db, a, ctx.now);
  },
});

export const orgsCreate = defineOp({
  name: "orgs.create",
  kind: "mutation",
  title: "Create an organization",
  description: "Creates an organization with you as its owner and a General teamspace. Only works once Max's admins have switched organizations on for your account.",
  input: z.object({ name: z.string().min(1).max(80), description: z.string().max(500).optional() }),
  async run(ctx, input) {
    const a = await actor(ctx);
    const org = await orgs.createOrganization(ctx.db, a, input, ctx.now);
    await seedOrganization(ctx.db, ctx.storage, org.id, a, ctx.now);
    return org;
  },
});

export const orgUpdate = defineOp({
  name: "org.update",
  kind: "mutation",
  title: "Update team workspace identity",
  description: "Changes the active organization name, description or icon. Owner and admins only; uploaded icons must belong to the active organization.",
  input: z.object({ name: z.string().min(1).max(80).optional(), description: z.string().max(500).optional(), icon: z.string().max(2048).nullable().optional() }),
  run: async (ctx, patch) => orgs.updateOrganization(ctx.db, await actor(ctx), orgOf(ctx), patch, ctx.now),
});

export const orgDetails = defineOp({
  name: "org.details",
  kind: "query",
  title: "This organization",
  description: "The open organization: its policies, members (with roles and teams), teams, invitations (admins) and your role.",
  input: z.object({}),
  run: async (ctx) => orgs.organizationDetails(ctx.db, await actor(ctx), orgOf(ctx), ctx.now),
});

export const orgDirectory = defineOp({
  name: "org.directory",
  kind: "query",
  title: "Company directory",
  description: "Everyone in the organization by department: job title, custom role, manager, reports and teams.",
  input: z.object({}),
  run: async (ctx) => admin.directory(ctx.db, await actor(ctx), orgOf(ctx)),
});

export const orgInvite = defineOp({
  name: "org.invite",
  kind: "mutation",
  title: "Invite people",
  description: "Invites email addresses to the organization as members, guests, or (owner only) admins. Needs the right to invite (admins, a custom role with Invite, or the members-can-invite policy).",
  input: z.object({ emails: z.array(z.string().email()).min(1).max(50), role: z.enum(["admin", "member", "guest"]).optional() }),
  run: async (ctx, { emails, role = "member" }) => orgs.inviteMembers(ctx.db, await actor(ctx), orgOf(ctx), emails, role, ctx.now),
});

export const orgMemberUpdate = defineOp({
  name: "org.member.update",
  kind: "mutation",
  title: "Change a member",
  description: "Changes a member's role (admin, member, guest), suspends or restores them, or sets their custom role, title, department or manager. Admins only, except people setting their own title and department.",
  input: z.object({ accountId: z.string().max(256), role: z.enum(["admin", "member", "guest"]).optional(), status: z.enum(["active", "suspended"]).optional(), customRoleId: z.string().max(32).nullable().optional(), title: z.string().max(80).nullable().optional(), department: z.string().max(60).nullable().optional(), managerId: z.string().max(256).nullable().optional() }),
  async run(ctx, { accountId, role, status, ...profile }) {
    const a = await actor(ctx);
    const ns = orgOf(ctx);
    if (role) await orgs.setMemberRole(ctx.db, a, ns, accountId, role, ctx.now);
    if (status) await orgs.setMemberStatus(ctx.db, a, ns, accountId, status, ctx.now);
    if (Object.values(profile).some((v) => v !== undefined)) await admin.setMemberProfile(ctx.db, a, ns, accountId, profile, ctx.now);
    return { ok: true };
  },
});

export const orgMemberRemove = defineOp({
  name: "org.member.remove",
  kind: "mutation",
  title: "Remove a member",
  description: "Removes someone from the organization at once (they lose access to everything in it). Optionally hands their tasks and pages to `reassignTo`. Needs confirm: true after telling the user.",
  destructive: true,
  input: z.object({ accountId: z.string().max(256), reassignTo: z.string().max(256).nullable().optional(), confirm }),
  async run(ctx, { accountId, reassignTo, confirm: ok }) {
    if (ok !== true) throw new MaxError("CONFIRMATION_REQUIRED", "Confirm with the user, then pass confirm: true.");
    return orgs.removeMember(ctx.db, await actor(ctx), orgOf(ctx), accountId, ctx.now, reassignTo ?? null);
  },
});

export const orgTeamSave = defineOp({
  name: "org.team.save",
  kind: "mutation",
  title: "Create or change a team",
  description: "Creates a team (no id) or changes one: name, description, members (account ids), or archives it. Needs the right to manage teams.",
  input: z.object({ id: id.optional(), name: z.string().min(1).max(60).optional(), description: z.string().max(300).optional(), memberIds: z.array(z.string().max(256)).max(1000).optional(), archived: z.boolean().optional() }),
  async run(ctx, { id: teamId, ...patch }) {
    const a = await actor(ctx);
    if (!teamId) {
      if (!patch.name) throw new MaxError("VALIDATION", "Give the team a name.");
      return orgs.createTeam(ctx.db, a, orgOf(ctx), { name: patch.name, description: patch.description, memberIds: patch.memberIds }, ctx.now);
    }
    return orgs.updateTeam(ctx.db, a, orgOf(ctx), teamId, patch, ctx.now);
  },
});

export const orgRoles = defineOp({
  name: "org.roles",
  kind: "mutation",
  title: "Custom roles",
  description: "Returns the organization's custom roles and the powers they can have; with `roles`, replaces them (admins). Powers: invite, manage_teams, publish, export, view_insights, view_audit, announce, manage_apps, approve.",
  input: z.object({ roles: z.array(z.object({ id: z.string().max(32).optional(), name: z.string().min(1).max(40), description: z.string().max(200).optional(), caps: z.array(z.string().max(32)) })).max(20).optional() }),
  async run(ctx, { roles }) {
    const a = await actor(ctx);
    const ns = orgOf(ctx);
    if (roles) await admin.setCustomRoles(ctx.db, a, ns, roles, ctx.now);
    const org = (await ctx.db.list("orgs", ns))[0]!;
    return admin.rolesOf(org);
  },
});

export const orgAccessExplain = defineOp({
  name: "org.access.explain",
  kind: "query",
  title: "Who can open a page, and why",
  description: "Every member's access to a page (edit, comment, view or none) with the reason: their role, a private page's list or team, everyone else's level, or open to the organization. Guests too. Use it to explain why someone can or can't do something.",
  input: z.object({ pageId: id }),
  run: async (ctx, { pageId }) => admin.effectiveAccess(ctx.db, await actor(ctx), orgOf(ctx), pageId),
});

export const orgAccessReview = defineOp({
  name: "org.access.review",
  kind: "query",
  title: "Access review",
  description: "Admins: everything that grants access (private pages and who's on them, people outside the organization, admins and custom roles, apps and connected services) and when it was last reviewed.",
  input: z.object({}),
  run: async (ctx) => admin.accessReview(ctx.db, await actor(ctx), orgOf(ctx), ctx.now),
});

export const orgAuditList = defineOp({
  name: "org.audit",
  kind: "query",
  title: "Organization activity log",
  description: "Who did what in the organization (membership, roles, sharing, apps, settings), newest first. Filter by action text. Needs the audit-log power.",
  input: z.object({ action: z.string().max(60).optional(), before: z.number().optional(), limit: z.number().int().min(1).max(200).optional() }),
  run: async (ctx, filter) => orgs.orgAuditLog(ctx.db, await actor(ctx), orgOf(ctx), filter),
});

export const orgTemplate = defineOp({
  name: "org.template",
  kind: "mutation",
  title: "Add a starter template",
  description: "Adds a starter structure to the organization: product-company, company-wiki, departments, onboarding, projects, meetings or sop (procedure, policy, project brief and incident note templates).",
  input: z.object({ key: z.enum(["product-company", "company-wiki", "departments", "onboarding", "projects", "meetings", "sop"]) }),
  run: async (ctx, { key }) => admin.applyOrgTemplate(ctx.db, ctx.storage, await actor(ctx), orgOf(ctx), key, ctx.now),
});
