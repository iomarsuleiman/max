import type { Db } from "./db";
import { MaxError } from "./errors";
import { getOrg, isOrgNamespace } from "./organizations";
import { usernameOf } from "./usernames";
import { accountOf } from "./workspaces";
import type { FormRow } from "./types";

/**
 * Readable form addresses: /<handle>/form/<slug>. The handle is the owner's username, or the
 * organization's address for organization forms. A slug is unique per handle; the stored
 * `linkKey` ("<account or organization>:<slug>") is unique across Max.
 */

export const FORM_SLUG = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;

/** Who a form's address belongs to: the namespace part of its key, and the handle shown in the URL. */
export async function formLinkOwner(db: Db, ownerId: string): Promise<{ key: string; handle: string } | null> {
  const ns = accountOf(ownerId);
  if (isOrgNamespace(ns)) {
    const org = await getOrg(db, ns);
    return org ? { key: ns, handle: org.slug } : null;
  }
  const handle = await usernameOf(db, ns);
  return handle ? { key: ns, handle } : null;
}

export const formLinkPath = (handle: string, slug: string) => `/${handle}/form/${slug}`;

/** Normalizes and checks a requested slug; throws a friendly validation error. */
export function cleanFormSlug(raw: string): string {
  const slug = raw.trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (!FORM_SLUG.test(slug)) throw new MaxError("VALIDATION", "Use 3–48 lowercase letters, numbers and dashes (not at the start or end).");
  return slug;
}

/** Sets (slug) or clears (null) a form's readable address. Refuses a slug another form of the same handle uses. */
export async function setFormSlug(db: Db, form: FormRow, slug: string | null, now: number): Promise<{ path: string | null }> {
  if (slug === null) {
    await db.patch("forms", form._id, { slug: null, linkKey: null, updatedAt: now });
    return { path: null };
  }
  const owner = await formLinkOwner(db, form.ownerId);
  if (!owner) throw new MaxError("VALIDATION", "Choose a username in Settings first. Your form addresses start with it.");
  const linkKey = `${owner.key}:${slug}`;
  const taken = (await db.findBy("forms", "linkKey", linkKey)).find((f) => f._id !== form._id);
  if (taken) throw new MaxError("CONFLICT", `You already use “${slug}” for another form. Pick another address.`);
  await db.patch("forms", form._id, { slug, linkKey, updatedAt: now });
  return { path: formLinkPath(owner.handle, slug) };
}

/** The published form behind /<handle>/form/<slug>, as its respondent token, or null. */
export async function tokenForFormLink(db: Db, handle: string, slug: string): Promise<string | null> {
  const name = handle.toLowerCase();
  if (!FORM_SLUG.test(slug)) return null;
  const keys: string[] = [];
  const user = (await db.findBy("usernames", "username", name))[0];
  if (user) keys.push(user.ownerId);
  const org = (await db.findBy("orgs", "slug", name))[0];
  if (org) keys.push(org.ownerId);
  for (const key of keys) {
    const form = (await db.findBy("forms", "linkKey", `${key}:${slug}`))[0];
    if (form?.publicToken && form.publishedVersionId) return form.publicToken;
  }
  return null;
}
