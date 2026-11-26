"use client";
import { useState } from "react";
import { useConvex } from "convex/react";
import { anyApi } from "convex/server";
import { Button, Field, Input, Select, Switch, Textarea } from "@/components/ui";
type Report={_id:string;kind:string;area:string;message:string;receivedAt:number;publicStatus?:string;publicPageId?:string;publicAlias?:string;creditWithdrawnAt?:number};
const statuses=["Reported","Investigating","Under consideration","Planned","In progress","Fixed","Released","Closed"];
export function CustomerReports(){
  const convex=useConvex();
  const [json,setJson]=useState("");
  const [rows,setRows]=useState<Report[]>([]);
  const [cursor,setCursor]=useState<string|null>(null);
  const [done,setDone]=useState(false);
  const [selected,setSelected]=useState<string|null>(null);
  const [title,setTitle]=useState("");
  const [update,setUpdate]=useState("");
  const [status,setStatus]=useState("Reported");
  const [version,setVersion]=useState("");
  const [evidence,setEvidence]=useState("");
  const [confirm,setConfirm]=useState(false);
  const [publishCredit,setPublishCredit]=useState(false);
  const [receipt,setReceipt]=useState("");
  const active=rows.find(r=>r._id===selected);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [pending,setPending]=useState<{id:string;sourceKey:string;receipt:string}[]>([]);
  const [pendingCursor,setPendingCursor]=useState<string|null>(null);
  const loadPending=async(cursor:string|null=null)=>{const r=await convex.query(anyApi.admin.customerPendingSourceErasure,{paginationOpts:{cursor,numItems:50}}) as {page:{id:string;sourceKey:string;receipt:string}[];continueCursor:string;isDone:boolean};setPending(prev=>cursor?[...new Map([...prev,...r.page].map(x=>[x.id,x])).values()]:r.page);setPendingCursor(r.isDone?null:r.continueCursor);};
  const run=async(fn:()=>Promise<void>)=>{setBusy(true);setNotice("");try{await fn()}catch{setNotice("Could not complete this action. Check the report and owner access.")}finally{setBusy(false)}};
  const load=async(next:string|null)=>{
    const r=await convex.query(anyApi.admin.customerReports,{paginationOpts:{cursor:next,numItems:25}}) as {page:Report[];continueCursor:string;isDone:boolean};
    setRows(prev=>next?[...new Map([...prev,...r.page].map(x=>[x._id,x])).values()]:r.page);setCursor(r.continueCursor);setDone(r.isDone);
  };
  const select=(r:Report)=>{setSelected(r._id);setTitle("");setUpdate("");setStatus(r.publicStatus??"Reported");setVersion("");setEvidence("");setConfirm(false);setPublishCredit(false);setReceipt("");};
  return <section className="settings-card grid gap-4 py-4">
    <h2 className="font-semibold">Private reports</h2>
    <p className="text-sm text-fg-2">Owner-only intake. Raw reports stay here. Native Max submissions and optional signed Chaos webhooks appear here. For backfill, import verified responses from the ordinary Chaos dashboard. Publish the empty board before saving public updates.</p>
    <Field label="Report JSON" htmlFor="report-json" help="sourceKey, receipt, kind, area, version, message, receivedAt (milliseconds)."><Textarea id="report-json" value={json} onChange={e=>setJson(e.target.value)} rows={4}/></Field>
    <div className="flex flex-wrap gap-2"><Button disabled={busy||!json.trim()} onClick={()=>void run(async()=>{const report=JSON.parse(json);await convex.mutation(anyApi.admin.customerReportImport,{report});setJson("");await load(null);setNotice("Report saved.");})}>Import report</Button><Button disabled={busy} onClick={()=>void run(()=>load(null))}>Load reports</Button></div>
    {rows.map(r=><div key={r._id} className="grid gap-2 border-t border-line pt-3"><div className="flex justify-between gap-2"><span className="text-sm">{r.kind} · {r.area} · {new Date(r.receivedAt).toLocaleDateString()}</span><Button size="sm" disabled={busy} onClick={()=>select(r)}>Review public update</Button></div><p className="whitespace-pre-wrap break-words text-sm text-fg-2">{r.message}</p>{r.publicStatus&&<p className="text-xs text-fg-3">Public status: {r.publicStatus}</p>}</div>)}
    {!done&&cursor&&<Button disabled={busy} onClick={()=>void run(()=>load(cursor))}>Load more</Button>}
    {selected&&<div className="grid gap-3 border-t border-line pt-4">
      <h3 className="font-medium">Public update</h3>
      <Field label="Public title" htmlFor="public-title"><Input id="public-title" value={title} maxLength={180} onChange={e=>{setTitle(e.target.value);setConfirm(false)}}/></Field>
      <Field label="Public summary" htmlFor="public-update"><Textarea id="public-update" value={update} maxLength={1200} onChange={e=>{setUpdate(e.target.value);setConfirm(false)}}/></Field>
      <Select label="Public status" value={status} onChange={v=>{setStatus(v);setConfirm(false)}} options={statuses.map(value=>({value,label:value}))}/>
      {status==="Released"&&<><Field label="Release version" htmlFor="release-version"><Input id="release-version" value={version} onChange={e=>{setVersion(e.target.value);setConfirm(false)}}/></Field><Field label="Verified deployment evidence (private)" htmlFor="release-evidence"><Input id="release-evidence" value={evidence} onChange={e=>{setEvidence(e.target.value);setConfirm(false)}}/></Field></>}
      {active?.publicAlias&&!active.creditWithdrawnAt&&<div className="flex items-center gap-2"><Switch label="Publish consented alias" checked={publishCredit} onCheckedChange={v=>{setPublishCredit(v);setConfirm(false)}}/><span className="text-sm">Credit: {active.publicAlias}</span></div>}
      <div className="flex items-center gap-2"><Switch label="Public text reviewed" checked={confirm} onCheckedChange={setConfirm}/><span className="text-sm">I checked this summary for private information and verified any release claim.</span></div>
      <Button disabled={busy||!confirm||!title.trim()||!update.trim()||(status==="Released"&&(!version.trim()||!evidence.trim()))} onClick={()=>void run(async()=>{await convex.mutation(anyApi.admin.customerReportReview,{id:selected,title,update,status,version,releaseEvidence:evidence,publishCredit,confirm:true});setSelected(null);setConfirm(false);await load(null);setNotice("Public issue updated.");})}>Save reviewed update</Button>
      <Field label="Receipt for verified privacy request" htmlFor="privacy-receipt"><Input id="privacy-receipt" value={receipt} onChange={e=>setReceipt(e.target.value)} /></Field><div className="flex flex-wrap gap-2">{(["withdraw","erase"] as const).map(action=><Button key={action} variant="ghost" disabled={busy||!receipt.trim()} onClick={()=>{if(!window.confirm(action==="erase"?"Erase the Max copy and queue deletion of the Chaos original after verifying the request?":"Remove public credit after verifying the request?"))return;void run(async()=>{await convex.mutation(anyApi.admin.customerReportPrivacy,{id:selected,receipt,action,confirm:true});setSelected(null);setReceipt("");await load(null);setNotice("Privacy request applied. Source erasure may still be pending.");});}}>{action==="erase"?"Request erasure":"Withdraw credit"}</Button>)}</div>
    </div>}
    <div className="grid gap-2 border-t border-line pt-3"><h3 className="font-medium">Pending source erasure</h3><p className="text-sm text-fg-2">Delete the original in the <a className="underline" href="https://chaos.fail/dashboard/forms/m97fjpfrantkxg8v7hb5g8v5vx8jzvyr/responses" target="_blank" rel="noreferrer">Chaos Responses dashboard</a> using its reference or receipt. Only confirm after verifying deletion.</p><Button disabled={busy} onClick={()=>void run(()=>loadPending())}>Load pending erasures</Button>{pending.map(r=><div key={r.id} className="grid gap-2 text-xs break-all"><span>{r.sourceKey} · Receipt: {r.receipt||"Check in Chaos"}</span><Button disabled={busy} onClick={()=>{if(window.confirm("Confirm that the original has been deleted in Chaos?"))void run(async()=>{await convex.mutation(anyApi.admin.customerConfirmSourceErasure,{id:r.id,confirm:true});await loadPending();});}}>Confirm source deleted</Button></div>)}{pendingCursor&&<Button disabled={busy} onClick={()=>void run(()=>loadPending(pendingCursor))}>Load more pending erasures</Button>}</div>
    {notice&&<p role="status" className="text-sm text-fg-2">{notice}</p>}
  </section>;
}
