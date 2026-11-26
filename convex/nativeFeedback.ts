import { httpActionGeneric, makeFunctionReference } from "convex/server";
import { parseMaxFeedback, readMaxFeedbackBody } from "../lib/feedbackIntake";
const submit=makeFunctionReference<"mutation",{payload:string},{receipt?:string;rateLimited?:boolean}>("customerFeedback:submit");
export const submitNativeFeedback=httpActionGeneric(async(ctx,request)=>{
 const reply=(data:object,status:number)=>Response.json(data,{status,headers:{"Cache-Control":"no-store",...(status===429?{"Retry-After":"60"}:{})}});
 if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return reply({error:"Invalid report"},415);
 const raw=await readMaxFeedbackBody(request).catch(()=>null),input=raw===null?null:parseMaxFeedback(raw);
 if(!input)return reply({error:"Check your report and try again."},422);
 try{
  const result=await ctx.runMutation(submit,{payload:JSON.stringify(input)});
  if(result.rateLimited)return reply({error:"Too many reports. Try again shortly."},429);
  if(typeof result.receipt!=="string")throw Error("Feedback unavailable");
  return reply({ok:true,receipt:result.receipt},200);
 }catch{return reply({error:"Could not send your report. Please try again."},503);}
});
