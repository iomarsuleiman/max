import { mutationGeneric, queryGeneric, paginationOptsValidator, type GenericDataModel, type GenericMutationCtx } from "convex/server";
import { ConvexError, v } from "convex/values";
import * as admin from "../lib/domain/admin";
import { customerInsight, prepareCustomerOperations, publishEmptyFeedback, parsePrivateReport, upsertPublicIssue } from "../lib/domain/customerOperations";
import type { SettingsRow } from "../lib/domain/types";
import { listReports, platformRole, setModeration, setReportStatus, staffCan, submitReport, type StaffAction } from "../lib/domain/admin";
import { connectionsHealth } from "../lib/domain/connections";
import { convexDb } from "./convexDb";
import { purger } from "./organizations";
import { reviewIntegration, reviewQueue, setVerified } from "../lib/domain/integrations";
import { setAccountOrganizations } from "../lib/domain/organizations";
import { guard } from "./sharing";
import { startCustomerSync, redactCredit, eraseReport, saveReport, type StoredReport } from "./customerSync";
import { customerQuery, customerMutation } from "./customerDataModel";

/**
 * The platform admin dashboard. Only signed-in people with a VERIFIED email listed in
 * MAX_ADMIN_EMAILS (may act) or MAX_SUPPORT_EMAILS (read-only) get past adminOf:
 *   npx convex env set MAX_ADMIN_EMAILS you@example.com
 * Platform roles are separate from organization roles; they never open page contents.
 */

type Identity = { subject: string; email?: string; emailVerified?: boolean; name?: string };

/** Any staff role may look; changing something needs a role that allows `need`. */
async function adminOf(ctx: { auth: { getUserIdentity(): Promise<Identity | null> } }, need: StaffAction | "view" = "delete") {
  const identity = await ctx.auth.getUserIdentity();
  const role = identity && identity.emailVerified !== false ? platformRole(identity.email) : null;
  if (!identity || !role) throw new ConvexError({ code: "FORBIDDEN", message: "This page is for Max's admins." });
  if (need !== "view" && !staffCan(role, need)) throw new ConvexError({ code: "FORBIDDEN", message: "Your staff role can't change that." });
  return { ...identity, role, actor: { id: identity.subject, name: identity.name ?? identity.email ?? "Max admin" } };
}
const viewer = (ctx: { auth: { getUserIdentity(): Promise<Identity | null> } }) => adminOf(ctx, "view");

const writer = (ctx: unknown) => convexDb((ctx as GenericMutationCtx<GenericDataModel>).db);

export const check = queryGeneric({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    const role = identity && identity.emailVerified !== false ? platformRole(identity.email) : null;
    return { admin: !!role, role };
  },
});

export const overview = queryGeneric({
  args: { at: v.number() },
  handler: async (ctx, a) => {
    await viewer(ctx);
    return guard(() => admin.adminOverview(convexDb(ctx.db), a.at));
  },
});

export const growth = queryGeneric({
  args: { at: v.number() },
  handler: async (ctx, a) => {
    await viewer(ctx);
    return guard(() => admin.adminGrowth(convexDb(ctx.db), a.at));
  },
});

export const investigateAccess = queryGeneric({
  args: { orgId: v.string(), userId: v.optional(v.union(v.string(), v.null())), pageId: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, a) => {
    await viewer(ctx);
    return guard(() => admin.adminInvestigateAccess(convexDb(ctx.db), a));
  },
});

const page = { search: v.optional(v.string()), offset: v.optional(v.number()), limit: v.optional(v.number()) };

export const users = queryGeneric({
  args: page,
  handler: async (ctx, a) => {
    await viewer(ctx);
    return guard(() => admin.adminUsers(convexDb(ctx.db), a));
  },
});

export const user = queryGeneric({
  args: { userId: v.string() },
  handler: async (ctx, a) => {
    await viewer(ctx);
    return guard(() => admin.adminUser(convexDb(ctx.db), a.userId));
  },
});

export const organizations = queryGeneric({
  args: { ...page, at: v.number(), status: v.optional(v.union(v.literal("active"), v.literal("suspended"), v.literal("banned"))), sort: v.optional(v.union(v.literal("newest"), v.literal("oldest"), v.literal("largest"), v.literal("recent"))) },
  handler: async (ctx, { at, ...a }) => {
    await viewer(ctx);
    return guard(() => admin.adminOrganizations(convexDb(ctx.db), a, at));
  },
});

export const organization = queryGeneric({
  args: { orgId: v.string(), at: v.number() },
  handler: async (ctx, a) => {
    await viewer(ctx);
    return guard(() => admin.adminOrganization(convexDb(ctx.db), a.orgId, a.at));
  },
});

export const audit = queryGeneric({
  args: { scope: v.optional(v.string()), action: v.optional(v.string()), actor: v.optional(v.string()), before: v.optional(v.number()), limit: v.optional(v.number()) },
  handler: async (ctx, a) => {
    await viewer(ctx);
    return guard(() => admin.adminAudit(convexDb(ctx.db), a));
  },
});

export const orgAction = mutationGeneric({
  args: {
    orgId: v.string(),
    action: v.union(v.literal("moderate"), v.literal("recover"), v.literal("limits"), v.literal("removeMember"), v.literal("delete")),
    status: v.optional(v.union(v.literal("active"), v.literal("suspended"), v.literal("banned"))),
    reason: v.optional(v.string()),
    accountId: v.optional(v.string()),
    maxMembers: v.optional(v.union(v.number(), v.null())),
    maxPages: v.optional(v.union(v.number(), v.null())),
    maxStorageMb: v.optional(v.union(v.number(), v.null())),
    confirmName: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    const me = await adminOf(ctx, a.action === "delete" ? "delete" : a.action === "moderate" ? "moderate" : "orgs");
    const db = writer(ctx);
    const now = Date.now();
    const reason = a.reason ?? "";
    return guard(async () => {
      if (a.action === "moderate") return admin.setOrgModeration(db, me.actor, a.orgId, a.status ?? "active", reason, now);
      if (a.action === "recover") return admin.recoverOrgOwnership(db, me.actor, a.orgId, a.accountId ?? "", reason, now);
      if (a.action === "limits") return admin.setOrgLimits(db, me.actor, a.orgId, { maxMembers: a.maxMembers, maxPages: a.maxPages, maxStorageMb: a.maxStorageMb }, now);
      if (a.action === "removeMember") return admin.adminRemoveOrgMember(db, me.actor, a.orgId, a.accountId ?? "", reason, now);
      return admin.adminDeleteOrg(db, me.actor, a.orgId, a.confirmName ?? "", reason, purger(ctx as GenericMutationCtx<GenericDataModel>), now);
    });
  },
});

/** Switches organizations on or off for one account (off for everyone until switched on). */
export const setOrganizations = mutationGeneric({
  args: { userId: v.string(), on: v.boolean() },
  handler: async (ctx, a) => {
    const me = await adminOf(ctx, "features");
    return guard(() => setAccountOrganizations(writer(ctx), me.actor, a.userId, a.on, Date.now()));
  },
});

export const apps = queryGeneric({
  args: {},
  handler: async (ctx) => {
    await viewer(ctx);
    return guard(() => reviewQueue(convexDb(ctx.db)));
  },
});

/** Connected services across Max: which providers are set up, failing syncs, failed posts. No secrets or content. */
export const connections = queryGeneric({
  args: { at: v.optional(v.number()) },
  handler: async (ctx) => {
    await viewer(ctx);
    return guard(() => connectionsHealth(convexDb(ctx.db), process.env));
  },
});

export const reviewApp = mutationGeneric({
  args: { appId: v.string(), decision: v.union(v.literal("published"), v.literal("rejected"), v.literal("suspended")), note: v.optional(v.string()) },
  handler: async (ctx, a) => {
    const me = await adminOf(ctx, "apps");
    return guard(() => reviewIntegration(writer(ctx), me.actor, a.appId, a.decision, a.note ?? "", Date.now()));
  },
});

export const verifyApp = mutationGeneric({
  args: { appId: v.string(), verified: v.boolean() },
  handler: async (ctx, a) => {
    const me = await adminOf(ctx, "apps");
    return guard(() => setVerified(writer(ctx), me.actor, a.appId, a.verified, Date.now()));
  },
});

export const reports = queryGeneric({
  args: {},
  handler: async (ctx) => {
    await viewer(ctx);
    return guard(() => listReports(convexDb(ctx.db)));
  },
});

export const setStatus = mutationGeneric({
  args: { userId: v.string(), status: v.union(v.literal("active"), v.literal("suspended"), v.literal("banned")), reason: v.string() },
  handler: async (ctx, a) => {
    const me = await adminOf(ctx, "people");
    return guard(() => setModeration(writer(ctx), me.subject, a.userId, a.status, a.reason, Date.now()));
  },
});

export const setReport = mutationGeneric({
  args: { id: v.string(), status: v.union(v.literal("open"), v.literal("resolved")) },
  handler: async (ctx, a) => {
    await adminOf(ctx, "reports");
    return guard(() => setReportStatus(writer(ctx), a.id, a.status, Date.now()));
  },
});

/** Anyone can report a problem, signed in or not. */
export const report = mutationGeneric({
  args: {
    kind: v.union(v.literal("bug"), v.literal("content"), v.literal("other")),
    message: v.string(),
    url: v.optional(v.union(v.string(), v.null())),
    pageId: v.optional(v.union(v.string(), v.null())),
    siteSlug: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, a) => {
    const identity = (await ctx.auth.getUserIdentity()) as Identity | null;
    const reporter = identity ? { id: identity.subject, name: identity.name ?? null, email: identity.email ?? null } : null;
    return guard(() => submitReport(writer(ctx), reporter, a, Date.now()));
  },
});

export const notices = queryGeneric({
  args: {},
  handler: async (ctx) => {
    await viewer(ctx);
    return guard(() => admin.listPlatformNotices(convexDb(ctx.db)));
  },
});

/** Signed-in users fetch active platform notices / What's New popups for their workspace kind. */
export const activeNotices = queryGeneric({
  args: { inOrg: v.optional(v.boolean()) },
  handler: async (ctx, a) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return { notices: [] };
    return guard(() => admin.activePlatformNotices(convexDb(ctx.db), { inOrg: !!a.inOrg }, Date.now()));
  },
});

export const createNotice = mutationGeneric({
  args: {
    kind: v.union(v.literal("whats_new"), v.literal("update"), v.literal("popup"), v.literal("maintenance")),
    title: v.string(),
    body: v.string(),
    ctaLabel: v.optional(v.union(v.string(), v.null())),
    ctaUrl: v.optional(v.union(v.string(), v.null())),
    audience: v.optional(v.union(v.literal("all"), v.literal("org_only"), v.literal("personal_only"))),
    showAsPopup: v.optional(v.boolean()),
    expiresInDays: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, a) => {
    const me = await adminOf(ctx, "reports");
    return guard(() => admin.createPlatformNotice(writer(ctx), me.actor, a, Date.now()));
  },
});

export const updateNotice = mutationGeneric({
  args: {
    id: v.string(),
    active: v.optional(v.boolean()),
    showAsPopup: v.optional(v.boolean()),
    title: v.optional(v.string()),
    body: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    await adminOf(ctx, "reports");
    return guard(() => admin.updatePlatformNotice(writer(ctx), a.id, a));
  },
});

export const deleteNotice = mutationGeneric({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    await adminOf(ctx, "reports");
    return guard(() => admin.deletePlatformNotice(writer(ctx), a.id));
  },
});

/** Separate from normal workspace/MCP permissions. No cross-account content or emails. */
async function customerOwner(ctx: {auth:{getUserIdentity():Promise<Identity|null>}}) {
  const me = await adminOf(ctx, "delete");
  if (me.role !== "admin" || me.emailVerified !== true || !process.env.MAX_CUSTOMER_OPERATIONS_OWNER || me.subject !== process.env.MAX_CUSTOMER_OPERATIONS_OWNER) {
    throw new ConvexError({code:"FORBIDDEN",message:"Customer operations is restricted to the configured platform owner."});
  }
  return me;
}
export const customerInsights = customerQuery({
  args:{paginationOpts:paginationOptsValidator},
  handler:async(ctx,{paginationOpts})=>{
    const me=await customerOwner(ctx);
    const batch=await ctx.db.query("settings").paginate({...paginationOpts,numItems:Math.min(100,Math.max(1,paginationOpts.numItems))});
    const rows=batch.page.map(s=>customerInsight({...s,joinedAt:s.joinedAt??s._creationTime} as unknown as SettingsRow)).filter(r=>r!==null);
    const linked=await Promise.all(rows.map(async row=>{const m=await ctx.db.query("customerMirrorRows").withIndex("by_owner_kind_source",q=>q.eq("ownerId",me.subject).eq("kind","account").eq("sourceId",row.accountId)).unique();return {...row,...(m?{mirrorPageId:m.pageId}:{})};}));
    return {rows:linked,cursor:batch.continueCursor,done:batch.isDone};
  },
});
export const customerOperationsSetup = customerMutation({
  args:{},
  handler:async(ctx)=>{
    const me=await customerOwner(ctx);
    const settings=await ctx.db.query("settings").withIndex("by_owner",q=>q.eq("ownerId",me.subject)).unique();
    if (!settings) throw new ConvexError({code:"NOT_FOUND",message:"Open your personal workspace first."});
    return guard(async()=>{
      const roots=await prepareCustomerOperations({db:writer(ctx),storage:null,ownerId:me.subject,now:Date.now(),source:"ui",platformAdmin:true},settings.customerOperations);
      await ctx.db.patch(settings._id,{customerOperations:roots});
      await startCustomerSync(ctx,me.subject);
      return roots;
    });
  },
});
export const customerOperationsPublish = customerMutation({
  args:{confirm:v.boolean()},
  handler:async(ctx,{confirm})=>{
    const me=await customerOwner(ctx);
    if (!confirm) throw new ConvexError({code:"VALIDATION",message:"Confirm the empty public board."});
    const settings=await ctx.db.query("settings").withIndex("by_owner",q=>q.eq("ownerId",me.subject)).unique();
    if (!settings?.customerOperations) throw new ConvexError({code:"NOT_FOUND",message:"Prepare customer operations first."});
    return guard(()=>publishEmptyFeedback({db:writer(ctx),storage:null,ownerId:me.subject,now:Date.now(),source:"ui",platformAdmin:true},settings.customerOperations));
  },
});

// Private feedback uses a dedicated table, not a shareable workspace page. An explicit owner
// import can be retried; the original source report never flows into the public projection.
export const customerReportImport = customerMutation({
  args:{report:v.any()},
  handler:async(ctx,{report})=>{
    const me=await customerOwner(ctx);
    return guard(async()=>{
      const now=Date.now(),input=parsePrivateReport(report,now);
      delete input.publicAlias; // Manual imports cannot assert public-credit consent.
      return saveReport(ctx,me.subject,input);
    });
  },
});
export const customerReports = customerQuery({
  args:{paginationOpts:paginationOptsValidator},
  handler:async(ctx,{paginationOpts})=>{
    const me=await customerOwner(ctx);
    const batch=await ctx.db.query("customerFeedbackReports").withIndex("by_owner",q=>q.eq("ownerId",me.subject)).order("desc").paginate({...paginationOpts,numItems:Math.min(50,Math.max(1,paginationOpts.numItems))});
    return {...batch,page:batch.page.filter(r=>!r.erasedAt).map(({receipt:_receipt,...r})=>r)};
  },
});
export const customerReportReview = customerMutation({
  args:{id:v.string(),title:v.string(),update:v.string(),status:v.string(),version:v.optional(v.string()),releaseEvidence:v.optional(v.string()),publishCredit:v.optional(v.boolean()),confirm:v.boolean()},
  handler:async(ctx,a)=>{
    const me=await customerOwner(ctx);
    if(!a.confirm) throw new ConvexError({code:"VALIDATION",message:"Review the public text first."});
    const id=ctx.db.normalizeId("customerFeedbackReports",a.id);
    const report=id?await ctx.db.get(id):null;
    if(!report||report.ownerId!==me.subject||report.erasedAt) throw new ConvexError({code:"NOT_FOUND",message:"Report not found."});
    const settings=await ctx.db.query("settings").withIndex("by_owner",q=>q.eq("ownerId",me.subject)).unique();
    if(!settings?.customerOperations) throw new ConvexError({code:"NOT_FOUND",message:"Prepare customer operations first."});
    return guard(async()=>{
      const now=Date.now();
      const reference=report.publicReference??crypto.randomUUID();
      const result=await upsertPublicIssue({db:writer(ctx),storage:null,ownerId:me.subject,now,source:"ui",platformAdmin:true},settings.customerOperations.publicId,{
        pageId:report.publicPageId,reference,title:a.title,update:a.update,status:a.status,kind:report.kind,area:report.area,receivedAt:report.receivedAt,previousStatus:report.publicStatus,releasedAt:report.releasedAt,version:a.version,releaseEvidence:a.releaseEvidence,credit:a.publishCredit&&!report.creditWithdrawnAt?report.publicAlias:undefined
      });
      await ctx.db.patch(report._id,{publicPageId:result.pageId,publicReference:reference,publicStatus:a.status,releasedAt:result.releasedAt,closedAt:["Released","Closed"].includes(a.status)?(report.closedAt??now):undefined,releaseEvidence:a.status==="Released"?a.releaseEvidence?.trim().slice(0,2000):undefined,updatedAt:now});
      return {pageId:result.pageId};
    });
  },
});

export const customerSyncNow=customerMutation({args:{},handler:async ctx=>{const me=await customerOwner(ctx);await startCustomerSync(ctx,me.subject);return {ok:true};}});
export const customerSyncStatus=customerQuery({args:{},handler:async ctx=>{
 const me=await customerOwner(ctx);
 const settings=await ctx.db.query("settings").withIndex("by_owner",q=>q.eq("ownerId",me.subject)).unique();
 const runs=await Promise.all((["account","report"] as const).map(kind=>ctx.db.query("customerSyncRuns").withIndex("by_owner_kind",q=>q.eq("ownerId",me.subject).eq("kind",kind)).unique()));
 const published=!!settings?.customerOperations&& (await convexDb(ctx.db as unknown as GenericMutationCtx<GenericDataModel>["db"]).list("sites",me.subject,{field:"pageId",value:settings.customerOperations.publicId})).some(s=>s.root&&s.slug==="feedback-board");
 const pending=await ctx.db.query("customerFeedbackReports").withIndex("by_owner_pending",q=>q.eq("ownerId",me.subject).eq("sourceErasePending",true)).first();
 return {roots:settings?.customerOperations??null,published,sourceErasePending:!!pending,runs:runs.filter(Boolean).map(r=>({kind:r!.kind,phase:!["done","failed"].includes(r!.phase)&&Date.now()-r!.updatedAt>30*60000?"stalled":r!.phase,lastSuccess:r!.lastSuccess??null,updatedAt:r!.updatedAt,error:r!.error??null})),webhookConfigured:!!process.env.MAX_CHAOS_FEEDBACK_WEBHOOK_SECRET};
}});
export const customerReportPrivacy=customerMutation({
 args:{id:v.string(),receipt:v.string(),action:v.union(v.literal("withdraw"),v.literal("erase")),confirm:v.boolean()},
 handler:async(ctx,a)=>{
  const me=await customerOwner(ctx);
  if(!a.confirm||!a.receipt.trim())throw new ConvexError({code:"VALIDATION",message:"Verify the request with its receipt first."});
  const id=ctx.db.normalizeId("customerFeedbackReports",a.id);const report=id?await ctx.db.get(id):null;
  if(!report||report.ownerId!==me.subject||!report.receipt||report.receipt!==a.receipt.trim())throw new ConvexError({code:"NOT_FOUND",message:"Receipt not verified. Backfill the report from Chaos first."});
  if(a.action==="erase")await eraseReport(ctx,report as unknown as StoredReport);
  else{await redactCredit(ctx,me.subject,report as unknown as StoredReport);await ctx.db.patch(report._id,{publicAlias:undefined,creditWithdrawnAt:Date.now(),updatedAt:Date.now()});}
  return {ok:true};
 }
});

/** The Chaos owner deletes the original using the normal Responses UI. Never infer success. */
export const customerPendingSourceErasure=customerQuery({args:{paginationOpts:paginationOptsValidator},handler:async(ctx,{paginationOpts})=>{
 const me=await customerOwner(ctx);
 const batch=await ctx.db.query("customerFeedbackReports").withIndex("by_owner_pending",q=>q.eq("ownerId",me.subject).eq("sourceErasePending",true)).paginate({...paginationOpts,numItems:Math.min(50,Math.max(1,paginationOpts.numItems))});
 return {...batch,page:batch.page.map(r=>({id:r._id,sourceKey:r.sourceKey,receipt:r.receipt}))};
}});
export const customerConfirmSourceErasure=customerMutation({args:{id:v.id("customerFeedbackReports"),confirm:v.boolean()},handler:async(ctx,{id,confirm})=>{
 const me=await customerOwner(ctx);
 const r=await ctx.db.get(id);
 if(!confirm||!r||r.ownerId!==me.subject||!r.erasedAt||!r.sourceErasePending)throw new ConvexError({code:"VALIDATION",message:"Confirm deletion of the original in Chaos first."});
 await ctx.db.patch(id,{sourceErasePending:false,sourceErasedAt:Date.now(),receipt:"",updatedAt:Date.now()});
 return {ok:true};
}});
