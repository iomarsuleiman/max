import { feedbackArea, feedbackVersion, parsePrivateReport } from "./customerOperations";
const FORM_ID="form_m97fjpfrantkxg8v7hb5g8v5vx8jzvyr";
export const MAX_WEBHOOK_BYTES=32*1024;
const encoder=new TextEncoder();
export async function verifyFeedbackSignature(secret:string,header:string,body:string,now:number){
  if(!/^whsec_[a-f0-9]{64}$/.test(secret)||header.length>1024)return false;
  let t:string|undefined;
  const signatures:string[]=[];
  for(const part of header.split(",")){
    const [k,v]=part.trim().split("=");
    if(k==="t"){if(t!==undefined)return false;t=v;}
    else if(k==="v1"&&/^[a-f0-9]{64}$/.test(v??""))signatures.push(v);
  }
  if(!t||!/^\d{1,12}$/.test(t)||!signatures.length||Math.abs(now/1000-Number(t))>300)return false;
  const key=await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  const data=encoder.encode(t+"."+body);
  return (await Promise.all(signatures.map(sig=>crypto.subtle.verify("HMAC",key,Uint8Array.from(sig.match(/../g)!,x=>parseInt(x,16)),data)))).some(Boolean);
}
export function parseFeedbackEvent(body:string,now:number){
  const e=JSON.parse(body);
  if(e?.version!=="1")throw new Error("Unsupported event.");
  if(e.type==="webhook.test")return null;
  if(e.type!=="response.completed"||e.data?.item?.id!==FORM_ID)return null;
  if(e.data.response?.status!=="completed"||!Array.isArray(e.data.answers))throw new Error("Missing completed response or answers.");
  const answers=e.data.answers as {fieldId:string;label?:string;type?:string;text:unknown;value:unknown}[];
  const get=(id:string)=>answers.find(a=>a.fieldId===id)?.text;
  return parsePrivateReport({sourceKey:e.data.response.id,receipt:"",receivedAt:e.data.response.submittedAt,kind:get("qb89e8cad1a"),message:get("qff64dd6583"),area:feedbackArea(get("q4e9d6d55ea")),version:feedbackVersion(get("qbc34d35e5d")),publicAlias:answers.find(a=>a.type==="text"&&a.label==="Public credit (optional)")?.text},now);
}
export async function readFeedbackWebhook(request:Request){
  const reader=request.body?.getReader();
  if(!reader)throw new Error("Missing body.");
  let bytes=0,body="";
  const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)return body+decoder.decode();
      bytes+=value.byteLength;
      if(bytes>MAX_WEBHOOK_BYTES){await reader.cancel();throw new Error("Oversized body.");}
      body+=decoder.decode(value,{stream:true});
    }
  }finally{reader.releaseLock();}
}
