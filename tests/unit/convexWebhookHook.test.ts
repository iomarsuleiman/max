import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { anyApi } from "convex/server";
import schema from "@/convex/schema";

const modules = import.meta.glob("../../convex/**/*.*s");
const SERVER_SECRET = "s".repeat(48);

describe("Convex inbound provider webhook verification", () => {
  const previousSecret = process.env.MAX_SERVER_SECRET;

  beforeEach(() => {
    process.env.MAX_SERVER_SECRET = SERVER_SECRET;
  });

  afterEach(() => {
    if (previousSecret === undefined) delete process.env.MAX_SERVER_SECRET;
    else process.env.MAX_SERVER_SECRET = previousSecret;
  });

  it("rejects invalid/missing signatures without scheduling, and accepts valid HMAC signatures", async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    const hookSecret = "github_webhook_secret_1234567890";

    const syncId = await t.run(async (ctx) => {
      const connectionId = await ctx.db.insert("connections", {
        ownerId: "alice",
        provider: "github",
        scope: "personal",
        accountLabel: "alice",
        accountExternalId: "gh_1",
        scopes: ["repo"],
        status: "active",
        encryptedAccess: "enc",
        encryptedRefresh: null,
        expiresAt: null,
        lastError: null,
        createdBy: "alice",
        createdAt: now,
        updatedAt: now,
      });
      return ctx.db.insert("syncs", {
        ownerId: "alice",
        connectionId,
        provider: "github",
        object: "issues",
        direction: "import",
        databaseId: "db_1",
        config: {},
        mapping: {},
        conflictPolicy: "provider_wins",
        intervalMinutes: 15,
        status: "active",
        hookSecret,
        nextRunAt: now + 60_000,
        lastRunAt: null,
        lastError: null,
        createdBy: "alice",
        createdAt: now,
        updatedAt: now,
      });
    });

    const payload = JSON.stringify({ action: "opened", issue: { number: 42 } });
    const bad = await t.mutation(anyApi.connections.hook, {
      secret: SERVER_SECRET,
      syncId,
      body: payload,
      signature: "sha256=0000000000000000000000000000000000000000000000000000000000000000",
    });
    expect(bad).toEqual({ ok: false });

    const validSig = `sha256=${createHmac("sha256", hookSecret).update(payload).digest("hex")}`;
    const good = await t.mutation(anyApi.connections.hook, {
      secret: SERVER_SECRET,
      syncId,
      body: payload,
      signature: validSig,
    });
    expect(good).toEqual({ ok: true });
  });
});
