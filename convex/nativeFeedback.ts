import { httpActionGeneric, makeFunctionReference } from "convex/server";
import { ConvexHttpClient } from "convex/browser";
import { parseMaxFeedback, readMaxFeedbackBody } from "../lib/feedbackIntake";

const SHARE_ID="y4h9v9c43d";
const FORM_FIELDS={kind:"qb89e8cad1a",message:"qff64dd6583",area:"q4e9d6d55ea",version:"qbc34d35e5d",alias:"q9870ac6dfe"} as const;
type Form={state:string;definition:{fields:{id:string;type:string;options?:{id:string;label:string}[]}[]}};
type Submission={responseId:string;status:string;receiptCode:string};
const getForm=makeFunctionReference<"query",{shareId:string},Form>("respond:getPublicForm");
const submit=makeFunctionReference<"mutation",{shareId:string;submissionKey:string;language:"en";final:boolean;answers:Record<string,string>},Submission>("respond:submitResponse");
export const submitNativeFeedback=httpActionGeneric(async(ctx,request)=>{
 const reply=(data:object,status:number)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
 if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return reply({error:"Invalid report"},415);
 const raw=await readMaxFeedbackBody(request).catch(()=>null),input=raw===null?null:parseMaxFeedback(raw);
 if(!input)return reply({error:"Check your report and try again."},422);
 try{
  if(!process.env.MAX_CUSTOMER_OPERATIONS_OWNER)throw Error("Owner not configured");
  const url=new URL(process.env.MAX_CHAOS_CONVEX_URL??"");
  if(url.protocol!=="https:"||!url.hostname.endsWith(".convex.cloud")||url.username||url.password||url.pathname!=="/"||url.search||url.hash)throw Error("Invalid form deployment");
  const client=new ConvexHttpClient(url.origin,{logger:false});
  const form=await client.query(getForm,{shareId:SHARE_ID});
  if(form.state!=="open")throw Error("Form unavailable");
  const field=(id:string,type:string)=>form.definition.fields.find(f=>f.id===id&&f.type===type);
  const kind=field(FORM_FIELDS.kind,"choice"),option=kind?.options?.find(o=>o.label===input.kind);
  if(!option||!field(FORM_FIELDS.message,"textarea")||!field(FORM_FIELDS.area,"text")||!field(FORM_FIELDS.version,"text")||(input.publicAlias&&!field(FORM_FIELDS.alias,"text")))throw Error("Form configuration unavailable");
  // Bind the retry key to the normalized payload, so a changed payload cannot reuse a receipt.
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(input)));
  const submissionKey=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
  const result=await client.mutation(submit,{shareId:SHARE_ID,submissionKey,language:"en",final:true,answers:{[FORM_FIELDS.kind]:option.id,[FORM_FIELDS.message]:input.message,[FORM_FIELDS.area]:input.area,[FORM_FIELDS.version]:input.version,...(input.publicAlias?{[FORM_FIELDS.alias]:input.publicAlias}:{})}});
  if(result.status!=="completed"||typeof result.responseId!=="string"||typeof result.receiptCode!=="string")throw Error("Submission incomplete");
  await ctx.runMutation(makeFunctionReference<"mutation">("customerFeedback:ingest"),{report:{sourceKey:"response_"+result.responseId,receipt:result.receiptCode,receivedAt:Date.now(),kind:input.kind,area:input.area,version:input.version,message:input.message,...(input.publicAlias?{publicAlias:input.publicAlias}:{})}});
  return reply({ok:true,receipt:result.receiptCode},200);
 }catch{return reply({error:"Could not send your report. Please try again."},503);}
});
