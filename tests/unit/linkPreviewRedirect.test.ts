import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/link-preview/route";

const transport = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn(), auth: vi.fn() }));

vi.mock("node:dns/promises", () => ({ lookup: transport.lookup }));
vi.mock("node:https", () => ({ request: transport.request }));
vi.mock("@clerk/nextjs/server", () => ({ auth: transport.auth }));
vi.mock("@/lib/config", async (original) => ({ ...await original<typeof import("@/lib/config")>(), CLOUD: true }));

afterEach(() => vi.resetAllMocks());

it("requires a signed-in cloud caller before making a connection", async () => {
  transport.auth.mockResolvedValue({ userId: null });
  const request = new Request("http://localhost/api/link-preview?url=https%3A%2F%2Ffirst.example");
  expect((await GET(request)).status).toBe(401);
  expect(transport.lookup).not.toHaveBeenCalled();
});

it("pins the public connection, preserves its TLS hostname, and rejects mixed DNS on redirect", async () => {
  transport.auth.mockResolvedValue({ userId: "alice" });
  transport.lookup
    .mockResolvedValueOnce([{ address: "8.8.8.8", family: 4 }])
    .mockResolvedValueOnce([{ address: "1.1.1.1", family: 4 }, { address: "10.0.0.1", family: 4 }]);
  const destroy = vi.fn();
  transport.request.mockImplementationOnce((url, options, respond) => {
    expect(url.hostname).toBe("first.example");
    expect(options).toMatchObject({ agent: false, family: 4 });
    const pinned = vi.fn();
    options.lookup(url.hostname, {}, pinned);
    expect(pinned).toHaveBeenCalledWith(null, "8.8.8.8", 4);
    return Object.assign(new EventEmitter(), {
      end: () => respond({ statusCode: 302, headers: { location: "https://second.example" }, destroy }),
    });
  });

  const request = new Request("http://localhost/api/link-preview?url=https%3A%2F%2Ffirst.example");
  expect((await GET(request)).status).toBe(400);
  expect(transport.lookup.mock.calls.map(([name]) => name)).toEqual(["first.example", "second.example"]);
  expect(transport.request).toHaveBeenCalledTimes(1);
  expect(destroy).toHaveBeenCalledOnce();
});
