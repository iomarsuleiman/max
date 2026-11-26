import { customerInternalMutation } from "./customerDataModel";
import { v } from "convex/values";
import { saveReport } from "./customerSync";
export const ingest=customerInternalMutation({args:{report:v.any()},handler:async(ctx,{report})=>{
 const ownerId=process.env.MAX_CUSTOMER_OPERATIONS_OWNER;
 if(!ownerId)throw new Error("Feedback owner not configured.");
 const settings=await ctx.db.query("settings").withIndex("by_owner",q=>q.eq("ownerId",ownerId)).unique();
 if(!settings)throw new Error("Feedback owner unavailable.");
 return saveReport(ctx,ownerId,report);
}});