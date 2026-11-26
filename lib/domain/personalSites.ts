import type { Db } from "./db";
import type { PageRow } from "./types";
import { accountOf, ownerFor } from "./workspaces";

// Outside the standalone slug and page ID alphabets. The stored key survives handle changes.
export const PERSONAL_SITE_KEY = "~";
export const personalSiteSlug = (handle: string) => `${PERSONAL_SITE_KEY}${handle}`;
export const MAX_SITE_PAGES = 2000;

export async function personalSite(db: Db, account: string) {
  const [site] = await db.list("sites", account, { field: "pageId", value: PERSONAL_SITE_KEY });
  return site?.personal ? site : null;
}

export async function personalSiteRoots(db: Db, account: string, ids: string[]): Promise<PageRow[]> {
  const [[settings], pages] = await Promise.all([
    db.list("settings", account),
    Promise.all(ids.map((id) => db.get("pages", id))),
  ]);
  const owners = new Set([account, ...(settings?.workspaces ?? []).map(({ id }) => ownerFor(account, id))]);
  const candidates = pages.filter((page): page is PageRow => !!page && owners.has(page.ownerId) && isSiteEntry(page));
  const visible = await Promise.all(candidates.map((page) => hasLiveAncestors(db, page)));
  return candidates.filter((_, index) => visible[index]);
}

export function isSiteEntry(page: PageRow) {
  return page.kind === "page" && !page.databaseId && !page.isTemplate && !page.archivedAt && !page.customerPrivate;
}

async function hasLiveAncestors(db: Db, page: PageRow) {
  let parentId = page.parentId;
  for (let depth = 0; parentId && depth < 50; depth++) {
    const parent = await db.get("pages", parentId);
    if (!parent || parent.ownerId !== page.ownerId || parent.archivedAt || parent.isTemplate || parent.customerPrivate) return false;
    parentId = parent.parentId ?? parent.databaseId;
  }
  return !parentId;
}

/** Check whether the current branch reaches a site entry within the same workspace. */
export async function isUnderSiteEntry(db: Db, page: PageRow, rootIds: readonly string[], excluded = new Set<string>(), hasSeparateSite?: (path: readonly string[]) => Promise<boolean>) {
  const entries = new Set(rootIds);
  if (!entries.size || excluded.has(page._id)) return false;
  const path: string[] = [];
  let parentId = page.parentId;
  for (let depth = 0; parentId && depth < 40; depth++) {
    const parent = await db.get("pages", parentId);
    if (!parent || parent.ownerId !== page.ownerId || parent.archivedAt || parent.isTemplate || parent.customerPrivate) return false;
    if (entries.has(parentId)) return !hasSeparateSite || !(await hasSeparateSite(path));
    if (excluded.has(parentId)) return false;
    path.push(parentId);
    parentId = parent.parentId;
  }
  return false;
}

export async function removePersonalSiteEntry(db: Db, page: PageRow, now: number) {
  const site = await personalSite(db, accountOf(page.ownerId));
  if (!site?.personal) return;
  const { homeId, excludedIds } = site.personal;
  const rootIds = site.personal.rootIds.filter((id) => id !== page._id);
  const wasEntry = rootIds.length !== site.personal.rootIds.length;
  const exclude = await isUnderSiteEntry(db, page, rootIds, new Set(excludedIds));
  if (!wasEntry && !exclude) return;
  if (!rootIds.length) {
    await db.delete("sites", site._id);
    return;
  }
  await db.patch("sites", site._id, {
    personal: {
      homeId: homeId === page._id ? rootIds[0] : homeId,
      rootIds,
      excludedIds: exclude ? [...new Set([...excludedIds, page._id])] : excludedIds,
    },
    updatedAt: now,
  });
}
