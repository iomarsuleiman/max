import { describe, expect, it } from "vitest";
import { customerInsight, prepareCustomerOperations, publicFeedback, privateOperations, parsePrivateReport, upsertPublicIssue, publishEmptyFeedback } from "@/lib/domain/customerOperations";
import type { SettingsRow } from "@/lib/domain/types";
import { setup } from "./harness";
import { siteRead } from "@/lib/domain/sites";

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

it("drops unapproved fields and rejects invalid feedback metadata",()=>{
  const raw={sourceKey:"response-123",receipt:"R1",kind:"Bug",area:"Editor",version:"2.0",message:"Private report text",receivedAt:10,email:"private@example.com"};
  expect(parsePrivateReport(raw,20)).not.toHaveProperty("email");
  expect(()=>parsePrivateReport({...raw,area:"/private/page"},20)).toThrow();
});
it("does not copy raw feedback and requires release evidence",async()=>{
  const {db}=setup();
  const ctx={db,storage:null,ownerId:"admin",now:100,source:"ui" as const,platformAdmin:true};
  const roots=await db.transaction(()=>prepareCustomerOperations(ctx));
  const input={reference:"public-reference",title:"Editor issue",update:"Review in progress",status:"Reported",kind:"Bug",area:"Editor",receivedAt:10};
  await expect(upsertPublicIssue(ctx,roots.publicId,input)).rejects.toThrow(/publish the empty/i);
  await db.transaction(()=>publishEmptyFeedback(ctx,roots));
  const r=await db.transaction(()=>upsertPublicIssue(ctx,roots.publicId,input));
  await expect(upsertPublicIssue(ctx,roots.publicId,{...input,pageId:r.pageId,status:"Released"})).rejects.toThrow(/verify/i);
  const pages=await db.list("pages","admin");
  expect(pages.find(p=>p._id===r.pageId)?.title).toBe("Editor issue");
});

it("keeps private roots out of the published site and records real receipt dates",async()=>{
  const {db}=setup();
  const ctx={db,storage:null,ownerId:"admin",now:Date.UTC(2026,10,26),source:"ui" as const,platformAdmin:true};
  const roots=await db.transaction(()=>prepareCustomerOperations(ctx));
  await db.transaction(()=>publishEmptyFeedback(ctx,roots));
  const result=await db.transaction(()=>upsertPublicIssue(ctx,roots.publicId,{reference:"public-reference",title:"Editor issue",update:"Reviewed summary",status:"Investigating",kind:"Bug",area:"Editor",receivedAt:Date.UTC(2026,10,24)}));
  const docs=await db.list("documents","admin",{field:"pageId",value:result.pageId});
  expect(docs[0].text).toContain("2026-11-24");
  expect(docs[0].text).toContain("2026-11-26");
  await expect(siteRead(db,null,"feedback-board","pages.get",{id:roots.privateId},ctx.now)).rejects.toThrow();
  await expect(siteRead(db,null,"feedback-board","pages.get",{id:result.pageId},ctx.now)).resolves.toBeDefined();
});
