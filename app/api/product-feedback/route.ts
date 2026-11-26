import { readMaxFeedbackBody } from "@/lib/feedbackIntake";
export const dynamic="force-dynamic";
export const runtime="nodejs";
export async function POST(request:Request){
 const headers={"Cache-Control":"no-store"};
 const reply=(error:string,status:number)=>Response.json({error},{status,headers});
 if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return reply("Invalid report",415);
 const body=await readMaxFeedbackBody(request).catch(()=>null);
 if(body===null)return reply("Invalid report",422);
 try{
  const url=new URL(process.env.NEXT_PUBLIC_CONVEX_URL??"");
  if(url.protocol!=="https:"||!url.hostname.endsWith(".convex.cloud")||url.username||url.password||url.pathname!=="/"||url.search||url.hash)throw Error("Invalid backend");
  url.hostname=url.hostname.replace(/\.convex\.cloud$/,".convex.site");
  url.pathname="/product-feedback";
  const res=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body,redirect:"error",signal:AbortSignal.timeout(14000)});
  const result=await res.json();
  if(res.ok&&result.ok===true&&typeof result.receipt==="string")return Response.json({ok:true,receipt:result.receipt},{headers});
  return reply("Could not send your report. Please try again.",res.status===422?422:res.status===429?429:503);
 }catch{return reply("Could not send your report. Please try again.",503);}
}
