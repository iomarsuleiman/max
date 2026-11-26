import { customerInternalMutation } from "./customerDataModel";
import { v } from "convex/values";
import { makeFunctionReference } from "convex/server";
import { parseMaxFeedback, feedbackSubmissionKey } from "../lib/feedbackIntake";

// Public anonymous intake only; no caller-controlled destination, receipt, identity or status.
export const submit=customerInternalMutation({args:{payload:v.string()},handler:async(ctx,{payload})=>{
 const input=parseMaxFeedback(payload),ownerId=process.env.MAX_CUSTOMER_OPERATIONS_OWNER;
 if(!input||!ownerId)throw new Error("Feedback unavailable");
 const settings=await ctx.db.query("settings").withIndex("by_owner",q=>q.eq("ownerId",ownerId)).unique();
 if(!settings)throw new Error("Feedback unavailable");
 const sourceKey="max_"+await feedbackSubmissionKey(input);
 const previous=await ctx.db.query("customerFeedbackReports").withIndex("by_owner_source",q=>q.eq("ownerId",ownerId).eq("sourceKey",sourceKey)).unique();
 if(previous){if(previous.erasedAt||!previous.receipt)throw new Error("Feedback unavailable");return {receipt:previous.receipt};}
 const now=Date.now(),minute=Math.floor(now/60000);
 const rate=await ctx.db.query("customerFeedbackRate").withIndex("by_owner",q=>q.eq("ownerId",ownerId)).unique();
 const count=rate?.minute===minute?rate.count:0;
 if(count>=120)return {rateLimited:true as const};
 if(rate)await ctx.db.patch(rate._id,{minute,count:count+1});else await ctx.db.insert("customerFeedbackRate",{ownerId,minute,count:1});
 const receipt=crypto.randomUUID();
 const id=await ctx.db.insert("customerFeedbackReports",{ownerId,sourceKey,receipt,kind:input.kind,area:input.area,version:input.version,message:input.message,receivedAt:now,importedAt:now,updatedAt:now,...(input.publicAlias?{publicAlias:input.publicAlias}:{})});
 await ctx.scheduler.runAfter(0,makeFunctionReference<"mutation">("customerSync:mirrorNewReport"),{reportId:id});
 return {receipt};
}});
