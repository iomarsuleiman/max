import { describe, expect, it } from "vitest";
import { customerInsight, prepareCustomerOperations, publicFeedback, privateOperations } from "@/lib/domain/customerOperations";
import type { SettingsRow } from "@/lib/domain/types";
import { setup } from "./harness";

describe("customer operations",()=>{
  it("projects only allowed onboarding fields, including skipped and legacy accounts",()=>{
    const s={ownerId:"person",displayName:"Example",email:"private@example.com",onboarding:{startedAt:1,completedAt:2,skipped:true,uses:["notes","notes","secret"],audience:"team",teamSize:"2-10"}} as unknown as SettingsRow;
    expect(customerInsight(s)).toMatchObject({onboardingStatus:"Skipped",uses:["notes"],teamSize:"2-10",activation:null});
    expect(customerInsight(s)).not.toHaveProperty("email");
    expect(customerInsight({...s,onboarding:null})?.onboardingStatus).toBe("Unknown");
    expect(customerInsight({...s,ownerId:"org_example"})).toBeNull();
  });
  it("requires platform admin and creates distinct empty roots idempotently",async()=>{
    const {db}=setup();
    const ctx={db,storage:null,ownerId:"admin",now:100,source:"ui" as const,platformAdmin:true};
    await expect(prepareCustomerOperations({...ctx,platformAdmin:false})).rejects.toThrow();
    const roots=await db.transaction(()=>prepareCustomerOperations(ctx));
    expect(roots.privateId).not.toBe(roots.publicId);
    expect(await prepareCustomerOperations(ctx,roots)).toEqual(roots);
    const pages=await db.list("pages","admin");
    expect(pages.find(p=>p._id===roots.privateId)?.title).toBe(privateOperations.title);
    expect(pages.find(p=>p._id===roots.publicId)?.title).toBe(publicFeedback.title);
    expect(pages.filter(p=>p.databaseId&&!p.isTemplate)).toHaveLength(0);
    expect(await db.list("sites","admin")).toHaveLength(0);
  });
});
