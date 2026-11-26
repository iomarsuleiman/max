import { describe, expect, it } from "vitest";
import { setup } from "./harness";
import { DEVELOPMENT_TEMPLATES } from "@/lib/domain/developmentTemplates";
describe("development gallery templates",()=>{
 it("installs empty independent workspaces through the existing gallery and MCP",async()=>{
  const h=setup(),call=h.as("person","mcp");
  for(const template of DEVELOPMENT_TEMPLATES){
   const a=await call("gallery.install",{key:template.key}),b=await call("gallery.install",{key:template.key});
   expect(a.id).not.toBe(b.id);
   const pages=await h.db.list("pages","person");
   const name=template.key==="software-development"?"Issues":"Private Reports";
   const first=pages.find(p=>p.parentId===a.id&&p.title===name)!;
   const second=pages.find(p=>p.parentId===b.id&&p.title===name)!;
   expect(first._id).not.toBe(second._id);
   expect((await call("databases.query",{databaseId:first._id})).total).toBe(0);
   await call("records.create",{databaseId:first._id,values:{Name:"Example",Status:"Backlog"}});
   expect((await call("databases.query",{databaseId:second._id})).total).toBe(0);
   await expect(h.as("other","mcp")("databases.query",{databaseId:first._id})).rejects.toThrow();
  }
  expect(await h.db.list("syncs","person")).toHaveLength(0);
  expect(await h.db.list("connections","person")).toHaveLength(0);
  expect(await h.db.list("sites","person")).toHaveLength(0);
 });
});
