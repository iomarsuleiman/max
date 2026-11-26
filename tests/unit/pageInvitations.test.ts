import {it,expect} from "vitest";
import {setup} from "./harness";
import {resolveAccess,sharedWithMe} from "@/lib/domain/sharing";
import * as orgs from "@/lib/domain/organizations";
import {dueEmails} from "@/lib/domain/email";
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

it("expired or deleted invitations cannot grant access",async()=>{
 const h=setup(),alice=h.as("alice"),bob=h.as("bob");
 const {page}=await alice("pages.create",{title:"Plan"});
 const a=await alice("shares.invite",{pageId:page._id,granteeId:"bob",level:"view"});
 h.advance(15*86400000);
 await expect(bob("inbox.answerPageInvitation",{id:a.share._id,action:"accept"})).rejects.toThrow(/no longer available/);
 await expect(resolveAccess(h.db,"bob",page._id)).rejects.toThrow();
 const b=await alice("shares.invite",{pageId:page._id,granteeId:"bob",level:"view"});
 await alice("pages.archive",{id:page._id});
 await expect(bob("inbox.answerPageInvitation",{id:b.share._id,action:"accept"})).rejects.toThrow(/no longer available/);
});
it("organization invitations are inbox-only and bound to verified email",async()=>{
 const h=setup(),now=Date.UTC(2026,10,8,12),owner={id:"alice",name:"Alice",image:null,email:"alice@example.com",emailVerified:true},bob={id:"bob",name:"Bob",image:null,email:"bob@example.com",emailVerified:true};
 await orgs.setAccountOrganizations(h.db,{id:"root"},owner.id,true,now);
 const {id}=await orgs.createOrganization(h.db,owner,{name:"Acme"},now);
 await orgs.inviteMembers(h.db,owner,id,[bob.email],"member",now);
 expect(await h.db.list("emails","email")).toHaveLength(0);
 expect(await orgs.myInvitations(h.db,{...bob,emailVerified:false},now)).toHaveLength(0);
 const [invite]=await orgs.myInvitations(h.db,bob,now);
 expect(invite.orgName).toBe("Acme");
 expect(await orgs.memberOf(h.db,id,bob.id)).toBeNull();
 await orgs.acceptInvite(h.db,bob,invite.id,now+1);
 expect((await orgs.memberOf(h.db,id,bob.id))?.role).toBe("member");
 expect(await orgs.myInvitations(h.db,bob,now+2)).toHaveLength(0);
 await h.db.insert("emails",{ownerId:"email",to:bob.email,subject:"Old invitation",text:"",link:null,kind:"invite",status:"pending",attempts:0,nextAt:now,lastError:null,createdAt:now,digest:false});
 expect(await dueEmails(h.db,now)).toHaveLength(0);
});
