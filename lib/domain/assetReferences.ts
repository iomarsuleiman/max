import type { Db, Storage } from "./db";
import { keyBelongsTo, R2_PREFIX } from "./r2";
import type { Tables } from "./types";
import { accountOf } from "./workspaces";

export async function deleteAssetReference(db: Db, storage: Storage | null, asset: Tables["assets"]) {
  await db.delete("assets", asset._id);
  // A borrowed copy has no authority to delete its source blob.
  if (!storage || asset.borrowed) return;
  if ((await db.findBy("assets", "storageId", asset.storageId)).length) return;
  if (asset.storageId.startsWith(R2_PREFIX) &&
      !(await keyBelongsTo(asset.storageId.slice(R2_PREFIX.length), accountOf(asset.ownerId)))) return;
  await storage.remove(asset.storageId);
}
