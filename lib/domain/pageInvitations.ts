import type { Db } from "./db";
import { MaxError,notFound } from "./errors";
import { isCustomerPrivate } from "./customerPrivacy";
import { getOrg,isOrgNamespace,orgAccess,memberOf } from "./organizations";
import { accountOf } from "./workspaces";
import { assertSharingStanding,atLeast,resolveAccess } from "./sharing";
import type { PageInvitationRow } from "./types";
async function valid(db:Db,i:PageInvitationRow,now:number){
 if(i.expiresAt<=now)return null;
 const p=await db.get("pages",i.pageId);
 if(!p||p.ownerId!==i.ownerId||p.archivedAt||p.isTemplate||await isCustomerPrivate(db,p))return null;
 if(isOrgNamespace(i.ownerId)){
  const org=await getOrg(db,i.ownerId);if(!org)return null;
  const m=await memberOf(db,i.ownerId,i.invitedBy);if(m&&m.status!=="active")return null;
  if(!org.policies.allowGuests&&!await orgAccess(db,i.granteeId,i.ownerId))return null;
 }
 try{
  await assertSharingStanding(db,i.ownerId,i.invitedBy,true);
  await assertSharingStanding(db,i.ownerId,i.granteeId,false);
  if(!atLeast((await resolveAccess(db,i.invitedBy,i.pageId)).level,"full_access"))return null;
  // An archived ancestor must not leave an invitation capable of granting access.
  let current=p;const seen=new Set<string>();
  while(current.parentId||current.databaseId){if(seen.has(current._id))return null;seen.add(current._id);const up=await db.get("pages",(current.parentId??current.databaseId)!);if(!up||up.archivedAt||up.ownerId!==i.ownerId)return null;current=up;}
 }catch(e){if(e instanceof MaxError)return null;throw e;}
 return p;
}
export async function listPageInvitations(db:Db,account:string,now:number){
 const out=[];
 for(const i of (await db.findBy("pageInvitations","granteeId",account)).sort((a,b)=>b.createdAt-a.createdAt)){
  const p=await valid(db,i,now);if(!p)continue;
  const ownerName=isOrgNamespace(i.ownerId)?(await getOrg(db,i.ownerId))?.name??null:(await db.list("settings",accountOf(i.ownerId)))[0]?.displayName??null;
  out.push({id:i._id,title:p.title,ownerName,level:i.level,createdAt:i.createdAt});
  if(out.length>=100)break;
 }
 return out;
}
export async function answerPageInvitation(db:Db,account:string,id:string,action:"accept"|"decline",now:number){
 const i=await db.get("pageInvitations",id);
 if(!i||i.granteeId!==account)throw notFound("invitation");
 if(action==="decline"){await db.delete("pageInvitations",id);return {ok:true};}
 if(!await valid(db,i,now))throw new MaxError("CONFLICT","This invitation is no longer available.");
 const existing=(await db.list("shares",i.ownerId,{field:"pageId",value:i.pageId})).find(s=>s.granteeId===account);
 if(!existing){const {_id,expiresAt,...share}=i;await db.insert("shares",{...share,createdAt:now});}
 await db.delete("pageInvitations",id);return {ok:true};
}
