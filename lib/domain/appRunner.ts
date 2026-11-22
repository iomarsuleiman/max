/**
 * Runs one operation for a connected app's token: checks the token, a per-app rate limit
 * (calls per minute per installation), then execute() with the app's scopes and page limits.
 * Shared by convex/integrations.ts and local mode.
 */
import { MaxError } from "./errors";
import type { Db, Storage } from "./db";
import { execute } from "./ops";
import { appForToken, recordAppCall } from "./integrations";

export const APP_RATE_PER_MINUTE = 300;
export const DEFAULT_ORG_RATE_PER_MINUTE = 1000;

export async function runAsApp(db: Db, storage: Storage | null, token: string, op: string, args: unknown, now: number) {
  const app = await appForToken(db, token, now);
  if (!app) throw new MaxError("UNAUTHENTICATED", "That app token is invalid, expired or was disconnected.");
  const inst = await db.get("installations", app.installationId);
  const window = Math.floor(now / 60_000);
  const used = inst?.rateWindow === window ? (inst.rateCount ?? 0) : 0;
  if (used >= APP_RATE_PER_MINUTE) throw new MaxError("LIMIT", `Too many requests: up to ${APP_RATE_PER_MINUTE} a minute per connection. Try again shortly.`, { retryAfterSeconds: 60 - Math.floor((now % 60_000) / 1000) });

  // Organization-wide app rate limit and daily quota across all installed apps.
  if (app.ownerId.startsWith("org_")) {
    const policy = (await db.list("appPolicies", app.ownerId))[0];
    const orgLimit = policy?.orgRatePerMinute ?? DEFAULT_ORG_RATE_PER_MINUTE;
    const orgUsed = policy?.rateWindow === window ? (policy.rateCount ?? 0) : 0;
    if (orgLimit > 0 && orgUsed >= orgLimit) {
      throw new MaxError("LIMIT", `Organization API limit reached: up to ${orgLimit} requests a minute across all apps. Try again shortly.`, { retryAfterSeconds: 60 - Math.floor((now % 60_000) / 1000) });
    }
    const dayWindow = Math.floor(now / 86_400_000);
    const dayUsed = policy?.dayWindow === dayWindow ? (policy.dayCount ?? 0) : 0;
    const dailyQuota = policy?.orgDailyQuota ?? null;
    if (dailyQuota && dailyQuota > 0 && dayUsed >= dailyQuota) {
      const secsUntilMidnight = 86_400 - Math.floor((now % 86_400_000) / 1000);
      throw new MaxError("LIMIT", `Organization daily API quota reached (${dailyQuota.toLocaleString("en")} requests/day). Resets at UTC midnight.`, { retryAfterSeconds: secsUntilMidnight });
    }
    if (policy) {
      await db.patch("appPolicies", policy._id, { rateWindow: window, rateCount: orgUsed + 1, dayWindow, dayCount: dayUsed + 1 });
    } else {
      await db.insert("appPolicies", { ownerId: app.ownerId, mode: "open", allowed: [], blocked: [], approval: [], rateWindow: window, rateCount: 1, dayWindow, dayCount: 1, updatedAt: now, updatedBy: "system" });
    }
  }

  await db.patch("installations", app.installationId, { rateWindow: window, rateCount: used + 1 });
  const outbox = { queued: 0 };
  const result = await execute(op, args, {
    db,
    storage,
    ownerId: app.ownerId,
    now,
    source: "app",
    actor: app.actor,
    appScopes: app.scopes,
    appResources: app.resources,
    outbox,
    ...(app.ownerId.startsWith("org_") ? { org: { role: "member" as const } } : {}),
  });
  await recordAppCall(db, app.installationId, op, true, now);
  return { result, queued: outbox.queued };
}

/** A failed call is recorded on its own (the failed change itself was rolled back). */
export async function recordFailedAppCall(db: Db, token: string, op: string, now: number) {
  const app = await appForToken(db, token, now);
  if (app) await recordAppCall(db, app.installationId, op, false, now);
}
