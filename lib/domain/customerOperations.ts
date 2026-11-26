import type { GalleryNode, GalleryProperty } from "./gallery";
import type { SettingsRow } from "./types";
import type { OpContext } from "./ops/define";
import { accountOf } from "./workspaces";
import { isOrgNamespace } from "./organizations";
import { MaxError } from "./errors";
import { galleryMetrics, installNode } from "./ops/templates";
import { allPages, descendants, pageLimit } from "./ops/helpers";
import { sitesPublish } from "./ops/sites";
import { recordsCreate, recordsUpdate } from "./ops/databases";
import { documentsWriteMarkdown } from "./ops/documents";

const uses = ["notes","tasks","projects","wiki","writing","planning","studying","meetings","reading","website"];
const roles = ["student","engineering","design","product","marketing","sales","operations","founder","teacher","freelance","other"];
const audiences = ["personal","team","school"];
const sizes = ["2-10","11-50","51-200","200+"];
const allowed = (value: unknown, choices: string[]) => typeof value === "string" && choices.includes(value) ? value : null;
const time = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 8640000000000000 ? value : null;
export function customerInsight(s: SettingsRow) {
  if (!s.ownerId || isOrgNamespace(s.ownerId) || accountOf(s.ownerId) !== s.ownerId) return null;
  const o = s.onboarding;
  return {
    accountId: s.ownerId,
    name: s.displayName?.slice(0,80) || "Unnamed account",
    joinedAt: time(s.joinedAt),
    onboardingStatus: o?.skipped ? "Skipped" : o?.completedAt ? "Completed" : o ? "In progress" : "Unknown",
    startedAt: time(o?.startedAt),
    completedAt: time(o?.completedAt),
    audience: allowed(o?.audience, audiences),
    uses: [...new Set((Array.isArray(o?.uses) ? o.uses : []).filter(u => uses.includes(u)))],
    role: allowed(o?.role, roles),
    teamSize: o?.audience === "team" ? allowed(o.teamSize, sizes) : null,
    lastActive: null,
    activation: null,
  };
}
export type CustomerInsight = NonNullable<ReturnType<typeof customerInsight>>;

const text = (name: string): GalleryProperty => ({ name, type: "text" });
const date = (name: string): GalleryProperty => ({ name, type: "date" });
const choice = (name: string, names: string[], type: "select" | "status" | "multi_select" = "select"): GalleryProperty => ({ name,type,options:names.map(name=>({name,color:"gray"})) });
const kinds = ["Bug","Crash","Feature request","Feedback"];
const areas = ["Settings","Editor","Pages","Database","Workspace","Account","Recovery","Other"];
export function feedbackArea(value:unknown) { return typeof value==="string" && areas.includes(value.trim()) ? value.trim() : "Other"; }
export function feedbackVersion(value:unknown) { return typeof value==="string" && /^[A-Za-z0-9.+-]{1,64}$/.test(value.trim()) ? value.trim() : "Unknown"; }
export const privateOperations: GalleryNode = {
  title: "Customer operations (private)", icon:"lucide:lock",
  markdown: "Private managed databases. Account labels are pseudonymous; names stay in the owner-only admin view. Private Reports includes the submitted description for the authorized reviewer. Mirrored rows are synchronized daily and removed when their source is deleted. Do not include private information in reports; never publish this database.",
  children: [
    { title:"Customer Insights", database:{ properties:[
      text("Account reference"),date("Joined"),choice("Onboarding",["Unknown","In progress","Completed","Skipped"],"status"),choice("Audience",audiences),choice("Intended uses",uses,"multi_select"),choice("Role",roles),choice("Team size",sizes),date("Started"),date("Completed"),date("Last reviewed"),text("Research notes")
    ],views:[{name:"All users",type:"table"},{name:"Onboarding",type:"board",groupBy:"Onboarding"},{name:"Audience",type:"board",groupBy:"Audience"}]}},
    { title:"Private Reports", database:{ properties:[
      text("Source reference"),text("Description"),date("Received"),choice("Type",kinds),choice("Area",areas),text("Version"),choice("Severity",["Untriaged","Low","Medium","High","Critical"]),choice("Status",["New","Investigating","Needs information","Planned","In progress","Awaiting approval","Merged","Released","Closed"],"status"),choice("Public eligibility",["Pending review","Approved","Private only"]),choice("Public status",["Reported","Investigating","Under consideration","Planned","In progress","Fixed","Released","Closed"]),{name:"PR URL",type:"url"},date("Investigated"),date("Fixed"),date("Merged"),date("Released"),text("Release version"),text("Evidence")
    ],views:[{name:"Inbox",type:"table"},{name:"By status",type:"board",groupBy:"Status"}]}}
  ]
};
export const publicFeedback: GalleryNode = {
  title:"Max Feedback", icon:"lucide:message-circle",
  markdown:"See what has been reported and what has changed in Max. [Send feedback](https://max.chaos.fail/feedback).\n\nOnly reviewed public summaries belong here.",
  children:[{title:"Public Feedback",database:{properties:[
    choice("Type",kinds),choice("Area",areas),choice("Status",["Reported","Investigating","Under consideration","Planned","In progress","Fixed","Released","Closed"],"status"),date("Reported on"),date("Last updated"),date("Released on"),text("Release version"),text("Credit"),text("Public update"),text("Public reference")
  ],views:[{name:"Latest updates",type:"table",sort:{property:"Last updated",direction:"desc"}},{name:"By status",type:"board",groupBy:"Status"}],templates:[{title:"New public issue",markdown:"## Summary\n\n## Timeline\n\n## Release notes",values:{Status:"Reported",Credit:"Anonymous"}}]}}]
};

/** Only a verified platform owner may invoke this from the admin transport. Creates empty,
 * separate roots; a retry finds the exact saved IDs rather than copying data again. */
export async function prepareCustomerOperations(ctx: OpContext, existing?: { privateId:string; publicId:string }) {
  if (!ctx.platformAdmin || ctx.source !== "ui" || ctx.viaShare || ctx.ownerId !== accountOf(ctx.ownerId) || isOrgNamespace(ctx.ownerId)) throw new MaxError("FORBIDDEN","Platform owner only.");
  const pages = await allPages(ctx);
  if (existing) {
    const valid = [existing.privateId,existing.publicId].every(id=>pages.some(p=>p._id===id && !p.archivedAt && p.parentId===null && p.kind==="page"));
    if (!valid || existing.privateId === existing.publicId) throw new MaxError("CONFLICT","The saved roots were moved or removed. Review them before continuing.");
    const privateIds=new Set([existing.privateId,...descendants(pages,existing.privateId).map(p=>p._id)]);
    for(const p of pages.filter(p=>privateIds.has(p._id))) if(!p.customerPrivate) await ctx.db.patch("pages",p._id,{customerPrivate:true});
    return existing;
  }
  if (pages.some(p=>!p.archivedAt && !p.parentId && !p.databaseId && [privateOperations.title,publicFeedback.title].includes(p.title))) throw new MaxError("CONFLICT","A customer operations page already exists. Rename it before installing.");
  if (pages.length + galleryMetrics(privateOperations).count + galleryMetrics(publicFeedback).count > await pageLimit(ctx)) throw new MaxError("LIMIT","Not enough room for the customer operations pages.");
  const privateId = await installNode(ctx,privateOperations,null);
  const privatePages=await allPages(ctx);
  const privateIds=new Set([privateId,...descendants(privatePages,privateId).map(p=>p._id)]);
  for(const p of privatePages.filter(p=>privateIds.has(p._id))) await ctx.db.patch("pages",p._id,{customerPrivate:true});
  const publicId = await installNode(ctx,publicFeedback,null);
  return {privateId,publicId};
}

/** Explicit publish only. Do not publish arbitrary caller-provided IDs or private linked views. */
export async function publishEmptyFeedback(ctx: OpContext, roots: {privateId:string;publicId:string}) {
  if (!ctx.platformAdmin || ctx.source !== "ui" || ctx.viaShare || ctx.ownerId !== accountOf(ctx.ownerId) || isOrgNamespace(ctx.ownerId)) throw new MaxError("FORBIDDEN","Platform owner only.");
  const pages = await allPages(ctx);
  const root = pages.find(p=>p._id===roots.publicId && p.parentId===null && p.kind==="page" && !p.archivedAt);
  if (!root || roots.privateId===roots.publicId) throw new MaxError("CONFLICT","Review the public root first.");
  const children = pages.filter(p=>p.parentId===root._id && !p.archivedAt);
  if (children.length!==1 || children[0].title!=="Public Feedback" || children[0].kind!=="database" ||
      pages.some(p=>!p.archivedAt && !p.isTemplate && (p.databaseId===children[0]._id || p.parentId===children[0]._id))) throw new MaxError("CONFLICT","Publish the empty board first, then add reviewed public issues.");
  return sitesPublish.run(ctx,{pageId:root._id,name:"Max Feedback",mode:"standalone",slug:"feedback-board",topLevel:true,search:true,indexable:false});
}

// Only the normalized product feedback form fields cross the intake boundary.
export function publicAlias(value:unknown):string|undefined {return typeof value==="string"&&/^[\p{L}\p{M}\p{N} _-]{1,40}$/u.test(value.trim())?value.trim():undefined;}
export function parsePrivateReport(raw: unknown, now: number) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new MaxError("VALIDATION","Invalid report.");
  const r=raw as Record<string,unknown>;
  const string=(key:string,max:number,min=1)=>{
    const value=r[key];
    if(typeof value!=="string" || value.trim().length<min || value.length>max) throw new MaxError("VALIDATION","Invalid "+key+".");
    return value.trim();
  };
  const sourceKey=string("sourceKey",100,8),receipt=string("receipt",100,0),kind=string("kind",32),area=string("area",32),version=string("version",64),message=string("message",2000,1);
  const receivedAt=r.receivedAt;
  if(!/^[A-Za-z0-9_-]+$/.test(sourceKey)||!kinds.includes(kind)||!areas.includes(area)||typeof receivedAt!=="number"||!Number.isSafeInteger(receivedAt)||receivedAt<=0||receivedAt>now) throw new MaxError("VALIDATION","Invalid report metadata.");
  const alias=publicAlias(r.publicAlias);
  return {sourceKey,receipt,kind,area,version,message,receivedAt,...(alias?{publicAlias:alias}:{})};
}

export const publicStatuses=["Reported","Investigating","Under consideration","Planned","In progress","Fixed","Released","Closed"] as const;
export async function upsertPublicIssue(ctx:OpContext, rootId:string, input:{
  pageId?:string; reference:string; title:string; update:string; status:string; kind:string; area:string;
  receivedAt:number; previousStatus?:string; releasedAt?:number; version?:string; releaseEvidence?:string; credit?:string;
}) {
  if(!ctx.platformAdmin||ctx.source!=="ui"||ctx.viaShare||isOrgNamespace(ctx.ownerId)||accountOf(ctx.ownerId)!==ctx.ownerId) throw new MaxError("FORBIDDEN","Platform owner only.");
  const title=input.title.trim(),update=input.update.trim();
  // Public summaries are explicitly authored by the owner; never derive them from raw feedback.
  if(!title||title.length>180||!update||update.length>1200||/[<>\r\n]/.test(title)||/[<>]/.test(update)||!publicStatuses.some(s=>s===input.status)||!kinds.includes(input.kind)||!areas.includes(input.area)) throw new MaxError("VALIDATION","Check public summary and status.");
  if(input.previousStatus==="Released"&&input.status!=="Released") throw new MaxError("VALIDATION","Create a new issue if a released fix regresses.");
  if(input.status==="Released"&&(!input.version?.trim()||input.version.length>64||!input.releaseEvidence?.trim()||input.releaseEvidence.length>2000)) throw new MaxError("VALIDATION","Verify the deployment and provide a version and private evidence before marking Released.");
  const pages=await allPages(ctx);
  const root=pages.find(p=>p._id===rootId&&p.kind==="page"&&p.parentId===null&&!p.archivedAt);
  const children=pages.filter(p=>p.parentId===rootId&&!p.archivedAt);
  if(!root||children.length!==1||children[0].kind!=="database"||children[0].title!=="Public Feedback") throw new MaxError("CONFLICT","Review the public board structure.");
  const database=children[0];
  const sites=await ctx.db.list("sites",ctx.ownerId,{field:"pageId",value:rootId});
  if(!sites.some(s=>s.root && s.slug==="feedback-board" && !s.personal)) throw new MaxError("CONFLICT","Publish the empty public board before reviewing reports.");
  const expected=publicFeedback.children![0].database!.properties;
  const props=database.properties??[];
  if(props.length!==expected.length+1 || props.filter(p=>p.type==="title"&&p.name==="Name").length!==1 || expected.some(p=>props.filter(x=>x.name===p.name&&x.type===p.type).length!==1) || database.automations?.length) throw new MaxError("CONFLICT","Restore the original public database schema and remove automations before publishing updates.");
  const iso=(n:number)=>new Date(n).toISOString().slice(0,10);
  const releasedAt=input.status==="Released"?(input.releasedAt??ctx.now):undefined;
  const values:Record<string,unknown>={Name:title,Type:input.kind,Area:input.area,Status:input.status,"Reported on":iso(input.receivedAt),"Last updated":iso(ctx.now),"Released on":releasedAt?iso(releasedAt):null,"Release version":releasedAt?input.version:null,Credit:publicAlias(input.credit)??"Anonymous","Public update":update,"Public reference":input.reference};
  const event="- "+iso(ctx.now)+" — "+input.status;
  if(!input.pageId){
    const result=await recordsCreate.run(ctx,{databaseId:database._id,values,markdown:"## Timeline\n\n- "+iso(input.receivedAt)+" — Reported"+(input.status==="Reported"?"":"\n"+event)});
    return {pageId:result.record._id,releasedAt};
  }
  const page=pages.find(p=>p._id===input.pageId&&p.databaseId===database._id&&!p.archivedAt&&!p.isTemplate);
  if(!page) throw new MaxError("CONFLICT","The public issue was moved or removed.");
  await recordsUpdate.run(ctx,{id:page._id,values});
  if(input.previousStatus!==input.status) {
    const doc=(await ctx.db.list("documents",ctx.ownerId,{field:"pageId",value:page._id}))[0];
    await documentsWriteMarkdown.run(ctx,{pageId:page._id,markdown:event,mode:"append",baseRevision:doc?.revision});
  }
  return {pageId:page._id,releasedAt};
}
