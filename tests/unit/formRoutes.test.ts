import { describe, expect, it, vi } from "vitest";
import { MaxError } from "@/lib/domain/errors";

const mocks = vi.hoisted(() => ({ runLocalForms: vi.fn() }));

vi.mock("@/lib/server/local", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/local")>();
  return { ...actual, localModeAllowed: () => true, runLocalForms: mocks.runLocalForms };
});

import { POST } from "@/app/api/local/forms/route";

const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(new Request("http://localhost/api/local/forms", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));

describe("HTTP boundary: /api/local/forms", () => {
  it("rejects malformed bodies, unknown functions and cross-site requests before running anything", async () => {
    expect((await post("{nope")).status).toBe(400);
    expect((await post({ fn: "delete" })).status).toBe(400);
    expect((await post({ fn: "get", token: 7 })).status).toBe(400);
    expect((await post({ fn: "get", token: "x".repeat(20) }, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect(mocks.runLocalForms).not.toHaveBeenCalled();
  });

  it("maps domain errors to status codes and passes only the respondent identity", async () => {
    mocks.runLocalForms.mockRejectedValueOnce(new MaxError("NOT_FOUND", "This form doesn't exist."));
    const missing = await post({ fn: "get", token: "a".repeat(32) });
    expect(missing.status).toBe(404);
    expect((await missing.json()).error.code).toBe("NOT_FOUND");

    mocks.runLocalForms.mockRejectedValueOnce(new MaxError("LIMIT", "Slow down."));
    expect((await post({ fn: "submit", input: {} })).status).toBe(429);

    mocks.runLocalForms.mockResolvedValueOnce({ receipt: "r1", duplicate: false });
    const ok = await post({ fn: "submit", input: { token: "t" }, ownerId: "someone_else" });
    expect(ok.status).toBe(200);
    expect((await ok.json()).result).toEqual({ receipt: "r1", duplicate: false });
    // The caller can't smuggle a workspace: only the call and the local identity reach the domain.
    expect(mocks.runLocalForms).toHaveBeenLastCalledWith({ fn: "submit", input: { token: "t" } }, { id: "local", name: "You" });
  });
});
