import type { Db } from "./db";
import type { PageRow } from "./types";
/** Follow both page and database-row ancestry. Unknown/cyclic ancestors fail closed. */
export async function isCustomerPrivate(db:Db,page:PageRow):Promise<boolean>{
  let current:PageRow=page;const seen=new Set<string>();
  for(let depth=0;depth<60;depth++){
    if(current.customerPrivate)return true;
    if(seen.has(current._id))return true;seen.add(current._id);
    const parent=current.parentId??current.databaseId;if(!parent)return false;
    const next=await db.get("pages",parent);if(!next||next.ownerId!==page.ownerId)return true;current=next;
  }
  return true;
}
