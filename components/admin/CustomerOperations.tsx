"use client";
import { useEffect, useState } from "react";
import { useConvex } from "convex/react";
import { anyApi } from "convex/server";
import Link from "next/link";
import { Button, Select, Switch } from "@/components/ui";
import { CustomerReports } from "./CustomerReports";
import type { CustomerInsight } from "@/lib/domain/customerOperations";

export function CustomerOperations() {
  const convex=useConvex();
  const [rows,setRows]=useState<(CustomerInsight & {mirrorPageId?:string})[]>([]);
  const [cursor,setCursor]=useState<string|null>(null);
  const [done,setDone]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [filter,setFilter]=useState("all");
  const [roots,setRoots]=useState<{privateId:string;publicId:string}|null>(null);
  const [confirm,setConfirm]=useState(false);
  const [published,setPublished]=useState(false);
  const [syncInfo,setSyncInfo]=useState<{runs:{kind:string;phase:string;lastSuccess:number|null;error:string|null}[];reportSyncConfigured:boolean;sourceErasePending:boolean;sourceEraseConfigured:boolean}|null>(null);
  const refreshSync=async()=>{const r=await convex.query(anyApi.admin.customerSyncStatus,{}) as {roots:{privateId:string;publicId:string}|null;runs:{kind:string;phase:string;lastSuccess:number|null;error:string|null}[];reportSyncConfigured:boolean;sourceErasePending:boolean;sourceEraseConfigured:boolean;published:boolean};setRoots(r.roots);setPublished(r.published);setSyncInfo(r);};
  const syncNow=async()=>{setBusy(true);setError("");try{await convex.mutation(anyApi.admin.customerSyncNow,{});await refreshSync();}catch{setError("Could not start sync.");}finally{setBusy(false);}};
  const load=async (next:string|null)=>{
    setBusy(true);setError("");
    try{
      const r=await convex.query(anyApi.admin.customerInsights,{paginationOpts:{cursor:next,numItems:50}}) as {rows:(CustomerInsight & {mirrorPageId?:string})[];cursor:string;done:boolean};
      setRows(prior=>next?[...new Map([...prior,...r.rows].map(row=>[row.accountId,row])).values()]:r.rows);setCursor(r.cursor);setDone(r.done);
    }catch{setError("Could not load customer insights. Check the configured platform owner.");}finally{setBusy(false);}
  };
  // The first page is explicit; do not read cross-account data just by opening the tab.
  useEffect(()=>{setRows([]);setCursor(null);setDone(false);},[convex]);
  const prepare=async()=>{
    setBusy(true);setError("");
    try{setRoots(await convex.mutation(anyApi.admin.customerOperationsSetup,{}) as {privateId:string;publicId:string});}
    catch{setError("Could not prepare the pages. Check the platform owner and existing roots.");}finally{setBusy(false);}
  };
  const publish=async()=>{
    setBusy(true);setError("");
    try{await convex.mutation(anyApi.admin.customerOperationsPublish,{confirm:true});setPublished(true);}
    catch{setError("Could not publish the empty board. Check its content and address.");}finally{setBusy(false);}
  };
  const visible=rows.filter(row=>filter==="all" || row.onboardingStatus===filter);
  return <section className="mt-6 grid min-w-0 gap-4">
    <div className="settings-card grid gap-3 py-4">
      <h2 className="font-semibold">Customer operations</h2>
      <p className="text-sm text-fg-2">Live onboarding answers, not observed usage. Native databases use pseudonymous account labels; names and raw reports stay in the owner-only view.</p>
      <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={()=>void load(null)}>Load / refresh users</Button><Button disabled={busy} onClick={()=>void prepare()}>Prepare workspace pages</Button><Button disabled={busy} onClick={()=>void syncNow()}>Sync now</Button><Button disabled={busy} onClick={()=>void refreshSync().catch(()=>setError("Could not load sync status."))}>Refresh sync status</Button></div>
      {roots&&<div className="grid gap-2 text-sm"><Link href={"/p/"+roots.privateId}>Private operations</Link><Link href={"/p/"+roots.publicId}>{published?"Public feedback workspace":"Public feedback draft"}</Link><div className="flex items-center gap-2"><Switch checked={confirm} onCheckedChange={setConfirm} label="I reviewed the empty public board and want to publish it."/><span>I reviewed the empty public board and want to publish it.</span></div><Button disabled={!confirm||busy||published} onClick={()=>void publish()}>Publish empty board</Button>{published&&<Link href="/feedback-board">Open public feedback</Link>}</div>}
      {syncInfo&&<div className="grid gap-1 text-xs text-fg-3">{!syncInfo.reportSyncConfigured&&<p>Chaos reconciliation is not configured; local retention and mirrors still run.</p>}{syncInfo.sourceErasePending&&<p>Source erasure pending{syncInfo.sourceEraseConfigured?" · Retrying automatically":" · Configure the separate erasure key"}</p>}{syncInfo.runs.map(r=><p key={r.kind}>{r.kind}: {r.phase} · Last success: {r.lastSuccess?new Date(r.lastSuccess).toLocaleString():"Never"}{r.error?" · "+r.error:""}</p>)}</div>}
      {error&&<p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
    <div className="flex flex-wrap items-center gap-2"><Select label="Onboarding status" value={filter} onChange={setFilter} options={["all","Unknown","In progress","Completed","Skipped"].map(value=>({value,label:value==="all"?"All statuses":value}))}/><span className="text-xs text-fg-3">{rows.length} accounts loaded{done?" · End of list":""}</span></div>
    <div className="overflow-x-auto rounded-lg border border-line"><table className="w-full text-start text-sm"><thead><tr>{["User","Joined","Onboarding","Audience","Intended uses","Role","Team size"].map(h=><th key={h} className="px-3 py-2 text-start font-medium">{h}</th>)}</tr></thead><tbody>{visible.map(r=><tr key={r.accountId} className="border-t border-line">{[r.mirrorPageId?<Link key="user" href={"/p/"+r.mirrorPageId} className="underline underline-offset-2">{r.name}</Link>:r.name,r.joinedAt?new Date(r.joinedAt).toLocaleDateString():"—",r.onboardingStatus,r.audience??"—",r.uses.join(", ")||"—",r.role??"—",r.teamSize??"—"].map((v,i)=><td key={i} className="px-3 py-2">{v}</td>)}</tr>)}</tbody></table></div>
    {cursor&&!done&&<Button disabled={busy} onClick={()=>void load(cursor)}>Load more</Button>}
    <CustomerReports />
    <p className="text-xs text-fg-3">Activation and retention unavailable until meaningful event telemetry is verified. Existing admin growth metrics remain available separately.</p>
  </section>;
}
