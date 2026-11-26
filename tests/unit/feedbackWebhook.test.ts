import {describe,expect,it} from "vitest";
import {parseFeedbackEvent,verifyFeedbackSignature} from "@/lib/domain/feedbackWebhook";
const now=1795700000000;
const event={version:"1",type:"response.completed",data:{item:{id:"form_m97fjpfrantkxg8v7hb5g8v5vx8jzvyr"},response:{id:"response_123",status:"completed",submittedAt:now-1000},answers:[{fieldId:"qb89e8cad1a",text:"Bug"},{fieldId:"qff64dd6583",text:"Something broke"},{fieldId:"q4e9d6d55ea",text:"Editor"},{fieldId:"qbc34d35e5d",text:"2.0.0"},{fieldId:"private",text:"not copied"}]}};
describe("Chaos feedback receiver",()=>{
 it("accepts only the configured form and fields",()=>{
  expect(parseFeedbackEvent(JSON.stringify(event),now)).toEqual({sourceKey:"response_123",receipt:"",receivedAt:now-1000,kind:"Bug",message:"Something broke",area:"Editor",version:"2.0.0"});
  expect(parseFeedbackEvent(JSON.stringify({...event,data:{...event.data,item:{id:"form_other"}}}),now)).toBeNull();
 });
 it("checks timestamp, raw body, and signature",async()=>{
  const secret="whsec_"+"a".repeat(64),t=String(now/1000),body=JSON.stringify(event),enc=new TextEncoder();
  const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const sig=Array.from(new Uint8Array(await crypto.subtle.sign("HMAC",key,enc.encode(t+"."+body))),x=>x.toString(16).padStart(2,"0")).join("");
  const h="t="+t+",v1="+sig;
  expect(await verifyFeedbackSignature(secret,h,body,now)).toBe(true);
  expect(await verifyFeedbackSignature(secret,h,body+" ",now)).toBe(false);
  expect(await verifyFeedbackSignature(secret,h,body,now+301000)).toBe(false);
 });
});

it("accepts responses without optional area or version and normalizes hosted-form metadata",()=>{
  const optional={...event,data:{...event.data,answers:event.data.answers.filter(a=>!["q4e9d6d55ea","qbc34d35e5d"].includes(a.fieldId))}};
  expect(parseFeedbackEvent(JSON.stringify(optional),now)).toMatchObject({area:"Other",version:"Unknown"});
  const other={...event,data:{...event.data,answers:event.data.answers.map(a=>a.fieldId==="q4e9d6d55ea"?{...a,text:"custom area"}:a)}};
  expect(parseFeedbackEvent(JSON.stringify(other),now)).toMatchObject({area:"Other"});
});
