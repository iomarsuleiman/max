import { internalActionGeneric, internalMutationGeneric, internalQueryGeneric, makeFunctionReference, type GenericMutationCtx, type GenericDataModel } from "convex/server";
import { v } from "convex/values";
import { convexDb, convexStorage } from "./convexDb";
import { customerInsight, feedbackArea, feedbackVersion, parsePrivateReport, publicAlias } from "../lib/domain/customerOperations";
import type { SettingsRow } from "../lib/domain/types";
import type { OpContext } from "../lib/domain/ops/define";
import { recordsCreate, recordsUpdate } from "../lib/domain/ops/databases";
import { removePageCompletely } from "../lib/domain/ops/pages";
import { descendants } from "../lib/domain/ops/helpers";
type Ctx=GenericMutationCtx<GenericDataModel>;
type Kind="account"|"report";
const DAY=86400000;
const owner=()=>process.env.MAX_CUSTOMER_OPERATIONS_OWNER;
const kindValidator=v.union(v.literal("account"),v.literal("report"));
const mutation=(name:string)=>makeFunctionReference<"mutation">("customerSync:"+name);
const action=(name:string)=>makeFunctionReference<"action">("customerSync:"+name);
async function config(ctx:Ctx,ownerId:string){
 const settings=await ctx.db.query("settings").withIndex("by_owner",q=>q.eq("ownerId",ownerId)).unique();
 return settings?.customerOperations as {privateId:string;publicId:string}|undefined;
}
async function state(ctx:Ctx,ownerId:string,kind:Kind){return ctx.db.query("customerSyncRuns").withIndex("by_owner_kind",q=>q.eq("ownerId",ownerId).eq("kind",kind)).unique();}
function domain(ctx:Ctx,ownerId:string):OpContext{return {db:convexDb(ctx.db),storage:convexStorage(ctx.storage,key=>ctx.scheduler.runAfter(0,makeFunctionReference<"action">("r2:deleteObject"),{key})),ownerId,source:"ui",now:Date.now(),platformAdmin:true};}
const iso=(t:number|null|undefined)=>t?new Date(t).toISOString().slice(0,10):null;
async function mirrorDb(ctx:Ctx,ownerId:string,kind:Kind){
 const roots=await config(ctx,ownerId);if(!roots)throw new Error("Prepare customer operations first");
 const d=domain(ctx,ownerId),root=await d.db.get("pages",roots.privateId);
 const children=await d.db.list("pages",ownerId,{field:"parentId",value:roots.privateId});
 const name=kind==="account"?"Customer Insights":"Private Reports";
 const db=children.find(p=>p.title===name&&p.kind==="database"&&!p.archivedAt);
 if(!root||root.ownerId!==ownerId||root.archivedAt||root.parentId||!root.customerPrivate||!db||!db.customerPrivate||db.automations?.length)throw new Error("Managed database moved, modified or removed");
 return {d,db};
}
async function mirror(ctx:Ctx,ownerId:string,kind:Kind,sourceId:string,runId:string,values:Record<string,unknown>,sourceCreatedAt?:number){
 const {d,db}=await mirrorDb(ctx,ownerId,kind);
 let prior=await ctx.db.query("customerMirrorRows").withIndex("by_owner_kind_source",q=>q.eq("ownerId",ownerId).eq("kind",kind).eq("sourceId",sourceId)).unique();
 if(kind==="account"&&prior?.sourceCreatedAt!==undefined&&sourceCreatedAt!==undefined&&prior.sourceCreatedAt!==sourceCreatedAt){await removeMirror(ctx,ownerId,kind,sourceId);prior=null;}
 const label=prior?.label??crypto.randomUUID();
 const row=prior?await d.db.get("pages",prior.pageId):null;
 const fields={...values,Name:(kind==="account"?"Customer ":"Report ")+label.slice(0,8),[kind==="account"?"Account reference":"Source reference"]:kind==="account"?label:sourceId};
 let pageId:string;
 if(row&&row.ownerId===ownerId&&row.databaseId===db._id&&row.customerPrivate&&!row.archivedAt){
  await recordsUpdate.run(d,{id:row._id,values:fields});pageId=row._id;
 }else{
  if(row)throw new Error("Restore managed mirror row before syncing");
  const result=await recordsCreate.run(d,{databaseId:db._id,values:{...(kind==="report"?{Status:"New"}:{}),...fields}});
  pageId=result.record._id;await d.db.patch("pages",pageId,{customerPrivate:true});
 }
 if(prior)await ctx.db.patch(prior._id,{pageId,lastSeenRun:runId,sourceCreatedAt});
 else await ctx.db.insert("customerMirrorRows",{ownerId,kind,sourceId,pageId,label,lastSeenRun:runId,...(sourceCreatedAt===undefined?{}:{sourceCreatedAt})});
}
async function removeMirror(ctx:Ctx,ownerId:string,kind:Kind,sourceId:string){
 const map=await ctx.db.query("customerMirrorRows").withIndex("by_owner_kind_source",q=>q.eq("ownerId",ownerId).eq("kind",kind).eq("sourceId",sourceId)).unique();
 if(!map)return;
 const d=domain(ctx,ownerId),p=await d.db.get("pages",map.pageId);
 if(p&&p.ownerId===ownerId&&p.customerPrivate){
  const pages=await d.db.list("pages",ownerId);
  for(const child of descendants(pages,p._id))await removePageCompletely(d,child);
  await removePageCompletely(d,p);
 }
 await ctx.db.delete(map._id);
}
export type StoredReport={_id:string;ownerId:string;sourceKey:string;receipt:string;kind:string;area:string;version:string;message:string;receivedAt:number;importedAt:number;publicPageId?:string;publicStatus?:string;publicAlias?:string;creditWithdrawnAt?:number;erasedAt?:number;closedAt?:number;sourceUpdatedAt?:number;lastSeenRun?:string;missingSince?:number;releasedAt?:number;sourceErasePending?:boolean};
export async function redactCredit(ctx:Ctx,ownerId:string,report:StoredReport){
 if(!report.publicPageId)return;
 const d=domain(ctx,ownerId),row=await d.db.get("pages",report.publicPageId);
 if(!row||row.ownerId!==ownerId||!row.databaseId)return;
 const db=await d.db.get("pages",row.databaseId);
 const credit=db?.ownerId===ownerId?db.properties?.find(p=>p.name==="Credit"&&p.type==="text"):null;
 if(credit)await d.db.patch("pages",row._id,{values:{...row.values,[credit.id]:"Anonymous"},updatedAt:Date.now()});
}
export async function eraseReport(ctx:Ctx,report:StoredReport,eraseSource=true){
 await redactCredit(ctx,report.ownerId,report);
 await removeMirror(ctx,report.ownerId,"report",report.sourceKey);
 const id=ctx.db.normalizeId("customerFeedbackReports",report._id);
 if(id)await ctx.db.patch(id,{message:"",receipt:eraseSource?report.receipt:"",publicAlias:undefined,releaseEvidence:undefined,creditWithdrawnAt:Date.now(),erasedAt:Date.now(),sourceErasePending:eraseSource,updatedAt:Date.now()});
 if(id&&eraseSource&&report.receipt&&process.env.MAX_FEEDBACK_ERASURE_KEY)await ctx.scheduler.runAfter(0,action("eraseSource"),{reportId:String(id)});
}
export async function saveReport(ctx:Ctx,ownerId:string,raw:unknown,runId?:string){
 const now=Date.now(),input=parsePrivateReport(raw,now);
 const prior=await ctx.db.query("customerFeedbackReports").withIndex("by_owner_source",q=>q.eq("ownerId",ownerId).eq("sourceKey",input.sourceKey)).unique();
 const r=raw as Record<string,unknown>;
 const sourceUpdatedAt=typeof r.sourceUpdatedAt==="number"&&Number.isFinite(r.sourceUpdatedAt)?r.sourceUpdatedAt:input.receivedAt;
 if(prior){
  if(prior.erasedAt){if(runId)await ctx.db.patch(prior._id,{lastSeenRun:runId,missingSince:undefined,...(prior.sourceErasePending&&input.receipt?{receipt:input.receipt}:{})});return {id:prior._id,duplicate:true};}
  if(runId&&sourceUpdatedAt>=(prior.sourceUpdatedAt??prior.receivedAt)){
   if(prior.publicAlias!==input.publicAlias)await redactCredit(ctx,ownerId,prior as unknown as StoredReport);
   await ctx.db.patch(prior._id,{...input,publicAlias:prior.creditWithdrawnAt?undefined:input.publicAlias,sourceUpdatedAt,lastSeenRun:runId,missingSince:undefined,updatedAt:now});
  }else if(runId)await ctx.db.patch(prior._id,{lastSeenRun:runId,missingSince:undefined});
  return {id:prior._id,duplicate:true};
 }
 const id=await ctx.db.insert("customerFeedbackReports",{ownerId,...input,sourceUpdatedAt,...(runId?{lastSeenRun:runId}:{}),importedAt:now,updatedAt:now});
 return {id,duplicate:false};
}
export async function startCustomerSync(ctx:Ctx,ownerId:string){
 if(ownerId!==owner()||!await config(ctx,ownerId))return;
 for(const kind of ["account","report"] as const){
  const remote=!!(process.env.MAX_CHAOS_FEEDBACK_SYNC_URL&&process.env.MAX_FEEDBACK_SYNC_KEY);
  const prior=await state(ctx,ownerId,kind),now=Date.now();
  if(prior&&prior.phase!=="done"&&prior.phase!=="failed"&&now-prior.updatedAt<30*60000)continue;
  const runId=crypto.randomUUID(),phase=kind==="account"?"scan":remote?"fetch":"local";
  const fields={ownerId,kind,runId,phase,cursor:null,startedAt:now,updatedAt:now};
  if(prior)await ctx.db.patch(prior._id,{...fields,error:undefined});else await ctx.db.insert("customerSyncRuns",fields);
  if(kind==="account")await ctx.scheduler.runAfter(0,mutation("accountBatch"),{runId,cursor:null,cleanup:false});
  else if(remote)await ctx.scheduler.runAfter(0,action("fetchReports"),{runId,cursor:null});
  else await ctx.scheduler.runAfter(0,mutation("reportCleanup"),{runId,cursor:null});
 }
}
export const start=internalMutationGeneric({args:{},handler:async ctx=>{const id=owner();if(id)await startCustomerSync(ctx,id);}});
export const fail=internalMutationGeneric({args:{runId:v.string(),kind:kindValidator},handler:async(ctx,{runId,kind})=>{const id=owner();if(!id)return;const s=await state(ctx,id,kind);if(!s||s.runId!==runId||s.phase==="done")return;if(kind==="report"&&s.phase==="fetch"){await ctx.db.patch(s._id,{phase:"local",cursor:null,error:"Chaos unavailable. Local retention and mirrors will continue; no source-deletion inference.",updatedAt:Date.now()});await ctx.scheduler.runAfter(0,mutation("reportCleanup"),{runId,cursor:null});}else await ctx.db.patch(s._id,{phase:"failed",error:"Sync stopped. Check deployment configuration and database structure.",updatedAt:Date.now()});}});
export const accountBatch=internalMutationGeneric({
 args:{runId:v.string(),cursor:v.union(v.string(),v.null()),cleanup:v.boolean()},
 handler:async(ctx,{runId,cursor,cleanup})=>{
  const id=owner();if(!id)return;const s=await state(ctx,id,"account");
  if(!s||s.runId!==runId||s.cursor!==cursor||s.phase!==(cleanup?"cleanup":"scan"))return;
  if(!cleanup){
   const batch=await ctx.db.query("settings").paginate({cursor,numItems:15});
   for(const row of batch.page){
    const u=customerInsight({...row,joinedAt:row.joinedAt??row._creationTime} as unknown as SettingsRow);if(!u)continue;
    await mirror(ctx,id,"account",u.accountId,runId,{Joined:iso(u.joinedAt),Onboarding:u.onboardingStatus,Audience:u.audience,"Intended uses":u.uses,Role:u.role,"Team size":u.teamSize,Started:iso(u.startedAt),Completed:iso(u.completedAt),"Last reviewed":iso(Date.now())},row._creationTime);
   }
   await ctx.db.patch(s._id,{phase:batch.isDone?"cleanup":"scan",cursor:batch.isDone?null:batch.continueCursor,updatedAt:Date.now()});
   await ctx.scheduler.runAfter(0,mutation("accountBatch"),{runId,cursor:batch.isDone?null:batch.continueCursor,cleanup:batch.isDone});
  }else{
   const batch=await ctx.db.query("customerMirrorRows").withIndex("by_owner_kind",q=>q.eq("ownerId",id).eq("kind","account")).paginate({cursor,numItems:25});
   for(const m of batch.page){
    if(m.lastSeenRun===runId)continue;
    const source=await ctx.db.query("settings").withIndex("by_owner",q=>q.eq("ownerId",m.sourceId)).unique();
    if(!source)await removeMirror(ctx,id,"account",m.sourceId);
   }
   await ctx.db.patch(s._id,{phase:batch.isDone?"done":"cleanup",cursor:batch.isDone?null:batch.continueCursor,updatedAt:Date.now(),...(batch.isDone?{lastSuccess:Date.now()}: {})});
   if(!batch.isDone)await ctx.scheduler.runAfter(0,mutation("accountBatch"),{runId,cursor:batch.continueCursor,cleanup:true});
  }
 }
});
export const fetchReports=internalActionGeneric({
 args:{runId:v.string(),cursor:v.union(v.string(),v.null())},
 handler:async(ctx,{runId,cursor})=>{
  try{
   const url=new URL(process.env.MAX_CHAOS_FEEDBACK_SYNC_URL??""),key=process.env.MAX_FEEDBACK_SYNC_KEY??"";
   if(url.protocol!=="https:"||!url.hostname.endsWith(".convex.site")||url.username||url.password||url.pathname!=="/api/max-feedback-sync"||url.search||url.hash||key.length<32)throw new Error("Invalid sync configuration");
   if(cursor)url.searchParams.set("cursor",cursor);
   const res=await fetch(url,{headers:{authorization:"Bearer "+key},redirect:"error",signal:AbortSignal.timeout(20000)});
   if(!res.ok)throw new Error("Source unavailable");
   const data=await res.json();
   if(!Array.isArray(data.rows)||data.rows.length>50||typeof data.done!=="boolean"||typeof data.cursor!=="string"||data.cursor.length>4096||(!data.done&&data.cursor===cursor))throw new Error("Invalid source page");
   await ctx.runMutation(mutation("reportBatch"),{runId,cursor,rows:data.rows,next:data.cursor,done:data.done});
  }catch{await ctx.runMutation(mutation("fail"),{runId,kind:"report"});}
 }
});
export const reportBatch=internalMutationGeneric({
 args:{runId:v.string(),cursor:v.union(v.string(),v.null()),rows:v.array(v.any()),next:v.string(),done:v.boolean()},
 handler:async(ctx,{runId,cursor,rows,next,done})=>{
  const id=owner();if(!id)return;const s=await state(ctx,id,"report");if(!s||s.runId!==runId||s.phase!=="fetch"||s.cursor!==cursor)return;
  for(const raw of rows){
   if(!raw||typeof raw!=="object"||typeof raw.message!=="string")throw new Error("Invalid source report");
   const kind=["Bug","Crash","Feature request","Feedback"].includes(raw.kind)?raw.kind:"Feedback";
   const message=raw.message.trim().slice(0,2000)||"(No description supplied)";
   await saveReport(ctx,id,{...raw,kind,message,area:feedbackArea(raw.area),version:feedbackVersion(raw.version),publicAlias:publicAlias(raw.publicAlias)},runId);
  }
  await ctx.db.patch(s._id,{phase:done?"cleanup":"fetch",cursor:done?null:next,updatedAt:Date.now()});
  if(done)await ctx.scheduler.runAfter(0,mutation("reportCleanup"),{runId,cursor:null});else await ctx.scheduler.runAfter(0,action("fetchReports"),{runId,cursor:next});
 }
});
export const reportCleanup=internalMutationGeneric({
 args:{runId:v.string(),cursor:v.union(v.string(),v.null())},
 handler:async(ctx,{runId,cursor})=>{
  const id=owner();if(!id)return;const s=await state(ctx,id,"report");if(!s||s.runId!==runId||(s.phase!=="cleanup"&&s.phase!=="local")||s.cursor!==cursor)return;
  const batch=await ctx.db.query("customerFeedbackReports").withIndex("by_owner",q=>q.eq("ownerId",id)).paginate({cursor,numItems:15});
  for(const raw of batch.page){
   const r=raw as unknown as StoredReport;if(r.erasedAt){if(r.sourceErasePending&&s.phase==="cleanup"&&r.lastSeenRun!==runId&&r.importedAt<s.startedAt){if(r.missingSince&&r.missingSince<s.startedAt){await ctx.db.patch(raw._id,{sourceErasePending:false,sourceErasedAt:Date.now(),receipt:"",missingSince:undefined});continue;}await ctx.db.patch(raw._id,{missingSince:r.missingSince??Date.now()});}if(r.sourceErasePending&&r.receipt&&process.env.MAX_FEEDBACK_ERASURE_KEY)await ctx.scheduler.runAfter(0,action("eraseSource"),{reportId:String(raw._id)});continue;}
   if(r.closedAt&&r.closedAt<=Date.now()-180*DAY){await eraseReport(ctx,r);continue;}
   if(s.phase==="cleanup"&&r.importedAt<s.startedAt&&r.lastSeenRun!==runId){if(r.missingSince&&r.missingSince<s.startedAt){await eraseReport(ctx,r,false);continue;}await ctx.db.patch(raw._id,{missingSince:r.missingSince??Date.now()});}
   await mirror(ctx,id,"report",r.sourceKey,runId,{Received:iso(r.receivedAt),Type:r.kind,Area:r.area,Version:r.version,"Public status":r.publicStatus??null,Released:iso(r.releasedAt)});
  }
  await ctx.db.patch(s._id,{phase:batch.isDone?(s.error?"failed":"done"):s.phase,cursor:batch.isDone?null:batch.continueCursor,updatedAt:Date.now(),...(batch.isDone&&!s.error?{lastSuccess:Date.now()}: {})});
  if(!batch.isDone)await ctx.scheduler.runAfter(0,mutation("reportCleanup"),{runId,cursor:batch.continueCursor});
 }
});
export const pendingErase=internalQueryGeneric({
 args:{reportId:v.string()},handler:async(ctx,{reportId})=>{
  const id=ctx.db.normalizeId("customerFeedbackReports",reportId),r=id?await ctx.db.get(id):null;
  if(!r||r.ownerId!==owner()||!r.erasedAt||!r.sourceErasePending||!r.receipt)return null;
  return {sourceKey:r.sourceKey,receipt:r.receipt};
 }
});
export const eraseDone=internalMutationGeneric({
 args:{reportId:v.string()},handler:async(ctx,{reportId})=>{
  const id=ctx.db.normalizeId("customerFeedbackReports",reportId),r=id?await ctx.db.get(id):null;
  if(r&&r.ownerId===owner()&&r.erasedAt&&r.sourceErasePending)await ctx.db.patch(r._id,{sourceErasePending:false,sourceErasedAt:Date.now(),receipt:"",updatedAt:Date.now()});
 }
});
export const eraseSource=internalActionGeneric({
 args:{reportId:v.string()},handler:async(ctx,{reportId})=>{
  const key=process.env.MAX_FEEDBACK_ERASURE_KEY;
  if(!key||key.length<32||key===process.env.MAX_FEEDBACK_SYNC_KEY)return;
  try{
   const url=new URL(process.env.MAX_CHAOS_FEEDBACK_SYNC_URL??"");
   if(url.protocol!=="https:"||!url.hostname.endsWith(".convex.site")||url.username||url.password||url.pathname!=="/api/max-feedback-sync"||url.search||url.hash)return;
   url.pathname="/api/max-feedback-erase";
   const data=await ctx.runQuery(makeFunctionReference<"query">("customerSync:pendingErase"),{reportId});
   if(!data)return;
   const res=await fetch(url,{method:"POST",headers:{authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify(data),redirect:"error",signal:AbortSignal.timeout(20000)});
   if(res.status===204)await ctx.runMutation(mutation("eraseDone"),{reportId});
  }catch{/* Pending requests are retried by the daily cleanup. Never log receipts or report content. */}
 }
});

// Account deletion schedules this independently of the daily scan. Re-created accounts get a fresh mirror.
export const accountErased=internalMutationGeneric({
 args:{accountId:v.string(),requestedAt:v.number()},handler:async(ctx,{accountId,requestedAt})=>{
  const id=owner();if(!id)return;
  const map=await ctx.db.query("customerMirrorRows").withIndex("by_owner_kind_source",q=>q.eq("ownerId",id).eq("kind","account").eq("sourceId",accountId)).unique();
  if(map&&map.sourceCreatedAt!==undefined&&map.sourceCreatedAt>requestedAt)return;
  if(map)await removeMirror(ctx,id,"account",accountId);
 }
});
