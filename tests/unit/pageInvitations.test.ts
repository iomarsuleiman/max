import {it,expect} from "vitest";
import {setup} from "./harness";
import {resolveAccess,sharedWithMe} from "@/lib/domain/sharing";
import {answerPageInvitation,listPageInvitations} from "@/lib/domain/pageInvitations";
it("requires acceptance before a direct share grants access",async()=>{
 const h=setup(),alice=h.as("alice"),bob=h.as("bob");
 const {page}=await alice("pages.create",{title:"Plan"});
 const r=await alice("shares.invite",{pageId:page._id,granteeId:"bob",level:"edit"});
 expect(r.pending).toBe(true);
 expect(await sharedWithMe(h.db,"bob")).toHaveLength(0);
 await expect(resolveAccess(h.db,"bob",page._id)).rejects.toThrow();
 expect(await listPageInvitations(h.db,"bob",Date.UTC(2026,10,8,12,1))).toHaveLength(1);
 await expect(answerPageInvitation(h.db,"cara",r.share._id,"accept",Date.UTC(2026,10,8,12,1))).rejects.toThrow();
 await bob("inbox.answerPageInvitation",{id:r.share._id,action:"accept"});
 expect((await resolveAccess(h.db,"bob",page._id)).level).toBe("edit");
 expect(await sharedWithMe(h.db,"bob")).toHaveLength(1);
 expect(await listPageInvitations(h.db,"bob",Date.UTC(2026,10,8,12,1))).toHaveLength(0);
});
it("decline and revoke do not grant access",async()=>{
 const h=setup(),alice=h.as("alice"),bob=h.as("bob");
 const {page}=await alice("pages.create",{title:"Plan"});
 const invite=()=>alice("shares.invite",{pageId:page._id,granteeId:"bob",level:"view"});
 const a=await invite();await bob("inbox.answerPageInvitation",{id:a.share._id,action:"decline"});
 const b=await invite();await alice("shares.revokeInvitation",{id:b.share._id});
 await expect(resolveAccess(h.db,"bob",page._id)).rejects.toThrow();
});
