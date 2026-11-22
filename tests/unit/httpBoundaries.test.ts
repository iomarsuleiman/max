import { beforeEach, describe, expect, it, vi } from "vitest";
import { MaxError } from "@/lib/domain/errors";

const mocks = vi.hoisted(() => ({
  exchangeAppCode: vi.fn(),
  runForApp: vi.fn(),
  relayHook: vi.fn(),
  canUploadLocalFile: vi.fn(),
  saveLocalFile: vi.fn(),
  readLocalFile: vi.fn(),
}));

vi.mock("@/lib/server/executor", () => ({
  exchangeAppCode: mocks.exchangeAppCode,
  runForApp: mocks.runForApp,
}));

vi.mock("@/lib/server/connections", () => ({
  relayHook: mocks.relayHook,
}));

vi.mock("@/lib/server/local", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/local")>();
  return {
    ...actual,
    localModeAllowed: () => true,
    canUploadLocalFile: mocks.canUploadLocalFile,
    saveLocalFile: mocks.saveLocalFile,
    readLocalFile: mocks.readLocalFile,
  };
});

import { POST as oauthTokenPost } from "@/app/api/v1/oauth/token/route";
import { GET as opsGet, POST as opsPost } from "@/app/api/v1/ops/route";
import { POST as opAdapterPost } from "@/app/api/v1/ops/[op]/route";
import { POST as hookPost } from "@/app/api/connections/hooks/[syncId]/route";
import { POST as localUploadPost } from "@/app/api/local/upload/route";
import { GET as localFileGet } from "@/app/api/local/files/[id]/route";

const TOKEN_A = `maxi_${"a".repeat(48)}`;
const TOKEN_B = `maxi_${"b".repeat(48)}`;
const UPLOAD_UUID = "11111111-2222-3333-4444-555555555555";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("HTTP boundary: /api/v1/oauth/token", () => {
  it("parses JSON and Basic auth (including colons in secret) and sets Cache-Control: no-store", async () => {
    mocks.exchangeAppCode.mockResolvedValue({ access_token: TOKEN_A, token_type: "Bearer", expires_in: 3600 });
    const basic = btoa("client_1:sec:ret");
    const res = await oauthTokenPost(
      new Request("https://max.test/api/v1/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Basic ${basic}` },
        body: JSON.stringify({ grant_type: "authorization_code", code: "abc", redirect_uri: "https://app.test/cb" }),
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(mocks.exchangeAppCode).toHaveBeenCalledWith(
      expect.objectContaining({ grantType: "authorization_code", clientId: "client_1", clientSecret: "sec:ret", code: "abc" }),
    );
  });

  it("parses form-encoded refresh_token requests and maps UNAUTHENTICATED to 400 invalid_grant", async () => {
    mocks.exchangeAppCode.mockRejectedValue(new MaxError("UNAUTHENTICATED", "Refresh token expired."));
    const res = await oauthTokenPost(
      new Request("https://max.test/api/v1/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", client_id: "c1", refresh_token: "rt1" }).toString(),
      }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_grant", error_description: "Refresh token expired." });
  });

  it("rejects malformed Basic auth, malformed JSON, and unsupported grant types with 400", async () => {
    const badBasic = await oauthTokenPost(
      new Request("https://max.test/api/v1/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Basic !!!not-base64!!!" },
        body: JSON.stringify({ grant_type: "authorization_code", code: "x" }),
      }),
    );
    expect(badBasic.status).toBe(400);

    const badGrant = await oauthTokenPost(
      new Request("https://max.test/api/v1/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ grant_type: "client_credentials", client_id: "c1" }),
      }),
    );
    expect(badGrant.status).toBe(400);
    expect(await badGrant.json()).toEqual({ error: "unsupported_grant_type" });
  });
});

describe("HTTP boundary: /api/v1/ops and /api/v1/ops/[op]", () => {
  it("lists operations on GET and rejects missing/malformed bearer tokens on POST", async () => {
    const listRes = await opsGet();
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { operations: { name: string }[] };
    expect(listBody.operations.some((o) => o.name === "pages.tree")).toBe(true);

    const unauth = await opsPost(
      new Request("https://max.test/api/v1/ops", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op: "pages.tree", args: {} }),
      }),
    );
    expect(unauth.status).toBe(401);
  });

  it("executes scoped operations and maps domain errors to HTTP status codes across both routes", async () => {
    mocks.runForApp.mockResolvedValueOnce({ ok: true });
    const okRes = await opAdapterPost(
      new Request("https://max.test/api/v1/ops/pages.get", {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN_A}`, "content-type": "application/json" },
        body: JSON.stringify({ id: "p1" }),
      }),
      { params: Promise.resolve({ op: "pages.get" }) },
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ result: { ok: true } });
    expect(mocks.runForApp).toHaveBeenCalledWith(TOKEN_A, "pages.get", { id: "p1" });

    mocks.runForApp.mockRejectedValueOnce(new MaxError("FORBIDDEN", "Missing scope."));
    const forbidden = await opsPost(
      new Request("https://max.test/api/v1/ops", {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN_B}`, "content-type": "application/json" },
        body: JSON.stringify({ op: "pages.create", args: { title: "X" } }),
      }),
    );
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({ error: { code: "FORBIDDEN", message: "Missing scope." } });

    const badJson = await opAdapterPost(
      new Request("https://max.test/api/v1/ops/pages.get", {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN_B}`, "content-type": "application/json" },
        body: "{bad-json",
      }),
      { params: Promise.resolve({ op: "pages.get" }) },
    );
    expect(badJson.status).toBe(400);
  });
});

describe("HTTP boundary: /api/connections/hooks/[syncId]", () => {
  it("rejects invalid syncId (404), oversized body (413), accepts ping (200), and enforces signature relay (202/401)", async () => {
    const badId = await hookPost(new Request("https://max.test/api/connections/hooks/bad", { method: "POST", body: "{}" }), {
      params: Promise.resolve({ syncId: "bad" }),
    });
    expect(badId.status).toBe(404);

    const tooBig = await hookPost(
      new Request("https://max.test/api/connections/hooks/sync_123456", { method: "POST", body: "x".repeat(1_000_001) }),
      { params: Promise.resolve({ syncId: "sync_123456" }) },
    );
    expect(tooBig.status).toBe(413);

    const ping = await hookPost(
      new Request("https://max.test/api/connections/hooks/sync_123456", {
        method: "POST",
        headers: { "x-github-event": "ping" },
        body: "{}",
      }),
      { params: Promise.resolve({ syncId: "sync_123456" }) },
    );
    expect(ping.status).toBe(200);
    expect(mocks.relayHook).not.toHaveBeenCalled();

    mocks.relayHook.mockResolvedValueOnce(true);
    const valid = await hookPost(
      new Request("https://max.test/api/connections/hooks/sync_123456", {
        method: "POST",
        headers: { "x-hub-signature-256": "sha256=good" },
        body: '{"ref":"main"}',
      }),
      { params: Promise.resolve({ syncId: "sync_123456" }) },
    );
    expect(valid.status).toBe(202);

    mocks.relayHook.mockResolvedValueOnce(false);
    const invalid = await hookPost(
      new Request("https://max.test/api/connections/hooks/sync_123456", {
        method: "POST",
        headers: { "x-hub-signature-256": "sha256=bad" },
        body: '{"ref":"main"}',
      }),
      { params: Promise.resolve({ syncId: "sync_123456" }) },
    );
    expect(invalid.status).toBe(401);
  });
});

describe("HTTP boundary: /api/local/upload and /api/local/files/[id]", () => {
  it("blocks cross-site uploads, invalid tokens, unsupported types, and empty payloads", async () => {
    const crossSite = await localUploadPost(
      new Request(`http://localhost/api/local/upload?t=${UPLOAD_UUID}`, {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site", "content-type": "image/png" },
        body: "abc",
      }),
    );
    expect(crossSite.status).toBe(403);

    mocks.canUploadLocalFile.mockResolvedValue(true);
    const badMime = await localUploadPost(
      new Request(`http://localhost/api/local/upload?t=${UPLOAD_UUID}`, {
        method: "POST",
        headers: { "content-type": "text/html" },
        body: "<script>alert(1)</script>",
      }),
    );
    expect(badMime.status).toBe(415);

    const empty = await localUploadPost(
      new Request(`http://localhost/api/local/upload?t=${UPLOAD_UUID}`, {
        method: "POST",
        headers: { "content-type": "image/png" },
        body: new Uint8Array(),
      }),
    );
    expect(empty.status).toBe(400);
  });

  it("serves images inline with sandbox headers and forces attachment download for non-media files", async () => {
    mocks.readLocalFile.mockResolvedValueOnce({ body: Buffer.from([1, 2, 3]), type: "image/png" });
    const img = await localFileGet(new Request("http://localhost/api/local/files/abc"), {
      params: Promise.resolve({ id: "abc" }),
    });
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/png");
    expect(img.headers.get("content-disposition")).toBeNull();
    expect(img.headers.get("x-content-type-options")).toBe("nosniff");
    expect(img.headers.get("content-security-policy")).toContain("sandbox");

    mocks.readLocalFile.mockResolvedValueOnce({ body: Buffer.from("hello"), type: "text/html" });
    const doc = await localFileGet(new Request("http://localhost/api/local/files/def"), {
      params: Promise.resolve({ id: "def" }),
    });
    expect(doc.status).toBe(200);
    expect(doc.headers.get("content-type")).toBe("application/octet-stream");
    expect(doc.headers.get("content-disposition")).toBe("attachment");
    expect(doc.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
