import { afterEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/account/reverify/route";

const clerk = vi.hoisted(() => ({ auth: vi.fn() }));

vi.mock("@clerk/nextjs/server", async (original) => ({
  ...(await original<typeof import("@clerk/nextjs/server")>()),
  auth: clerk.auth,
}));
vi.mock("@/lib/config", async (original) => ({ ...(await original<typeof import("@/lib/config")>()), CLOUD: true }));

afterEach(() => vi.resetAllMocks());

it("rejects unauthenticated callers", async () => {
  clerk.auth.mockResolvedValue({ userId: null, has: vi.fn() });
  const res = await POST();
  expect(res.status).toBe(401);
});

it("returns a Clerk reverification hint when the session has not recently reverified", async () => {
  const has = vi.fn().mockReturnValue(false);
  clerk.auth.mockResolvedValue({ userId: "user_123", has });

  const res = await POST();
  expect(has).toHaveBeenCalledWith({ reverification: "strict" });
  expect(res.status).toBe(403);
  await expect(res.json()).resolves.toMatchObject({
    clerk_error: {
      type: "forbidden",
      reason: "reverification-error",
      metadata: { reverification: "strict" },
    },
  });
});

it("succeeds when the session meets strict reverification", async () => {
  const has = vi.fn().mockReturnValue(true);
  clerk.auth.mockResolvedValue({ userId: "user_123", has });

  const res = await POST();
  expect(has).toHaveBeenCalledWith({ reverification: "strict" });
  expect(res.status).toBe(200);
  await expect(res.json()).resolves.toEqual({ ok: true });
});
