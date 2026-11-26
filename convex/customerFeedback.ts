import { internalMutationGeneric } from "convex/server";
import { v } from "convex/values";
import { parsePrivateReport } from "../lib/domain/customerOperations";
export const ingest = internalMutationGeneric({
  args:{report:v.any()},
  handler:async(ctx,{report})=>{
    const ownerId=process.env.MAX_CUSTOMER_OPERATIONS_OWNER;
    if(!ownerId)throw new Error("Feedback owner not configured.");
    const settings=await ctx.db.query("settings").withIndex("by_owner",q=>q.eq("ownerId",ownerId)).unique();
    if(!settings)throw new Error("Feedback owner unavailable.");
    const now=Date.now(),input=parsePrivateReport(report,now);
    const prior=await ctx.db.query("customerFeedbackReports").withIndex("by_owner_source",q=>q.eq("ownerId",ownerId).eq("sourceKey",input.sourceKey)).unique();
    if(prior)return {duplicate:true};
    await ctx.db.insert("customerFeedbackReports",{...input,ownerId,importedAt:now,updatedAt:now});
    return {duplicate:false};
  }
});
