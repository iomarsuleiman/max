import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routePattern } from "@/lib/routePattern";
import { CredentialGate, RateLimit } from "@/lib/server/rateLimit";

const mocks = vi.hoisted(() => ({ runForApp: vi.fn(), exchangeAppCode: vi.fn(), ownerForToken: vi.fn(), runLocal: vi.fn(), findPersonByEmail: vi.fn() }));
vi.mock("@/lib/server/executor", () => ({ runForApp: mocks.runForApp, exchangeAppCode: mocks.exchangeAppCode, ownerForToken: mocks.ownerForToken, runForOwner: vi.fn() }));
vi.mock("@/lib/server/people", () => ({ findPersonByEmail: mocks.findPersonByEmail }));
vi.mock("@/lib/server/local", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/server/local")>()), runLocal: mocks.runLocal }));

/** Thrown from the copy of the errors module the freshly loaded routes use. */
const fail = async (code: "UNAUTHENTICATED" | "NOT_FOUND"): Promise<never> => {
  const { MaxError } = await import("@/lib/domain/errors");
  throw new MaxError(code, "No.");
};
const hex = (i: number) => i.toString(16).padStart(48, "0");
const post = (url: string, headers: Record<string, string>, body: string) => new Request(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body });

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv("VERCEL", "1");
});
afterEach(() => vi.unstubAllEnvs());

describe("RateLimit", () => {
  const here = new Request("https://max.test", { headers: { "x-vercel-forwarded-for": "7.7.7.7" } });

  it("limits per key, starts over with the window, and stays bounded without locking others out", () => {
    const limit = new RateLimit(2, 1000, 3);
    expect([limit.take("a", 0), limit.take("a", 1), limit.take("a", 2)]).toEqual([true, true, false]);
    expect(limit.spent("a", 2)).toBe(true);
    expect(limit.take("a", 1000)).toBe(true);
    for (let i = 0; i < 50; i++) expect(limit.take(`made-up-${i}`, 1001)).toBe(true);
    expect(limit.size).toBe(3);
    expect(limit.take("someone-new", 1002)).toBe(true);
  });

  it("only believes the address header where the platform sets it", () => {
    const from = (ip: string) => new Request("https://max.test", { headers: { "x-vercel-forwarded-for": ip } });
    const gate = new CredentialGate(2);
    gate.enter(from("1.1.1.1"), "a")!.failed();
    gate.enter(from("1.1.1.1"), "b")!.failed();
    expect(gate.enter(from("1.1.1.1"), "guess")).toBeNull();
    expect(gate.enter(from("2.2.2.2"), "guess")).not.toBeNull();
    vi.stubEnv("VERCEL", "");
    // Elsewhere the header is the caller's own claim, so changing it gains nothing.
    for (let i = 0; i < 40; i++) gate.enter(from(`3.3.3.${i}`), `c${i}`)!.failed();
    expect(gate.enter(from("4.4.4.4"), "guess")).toBeNull();
  });

  it("counts guesses as they're sent, so a burst can't slip past together", () => {
    const gate = new CredentialGate(5);
    const burst = Array.from({ length: 50 }, (_, i) => gate.enter(here, `guess-${i}`));
    expect(burst.filter(Boolean)).toHaveLength(5);
    // What wasn't a wrong credential is given back.
    burst.slice(0, 2).forEach((a) => a!.unchecked());
    burst[2]!.worked();
    expect(Array.from({ length: 5 }, (_, i) => gate.enter(here, `later-${i}`)).filter(Boolean)).toHaveLength(3);
  });

  it("doesn't let one revoked key that keeps retrying block its address", () => {
    const gate = new CredentialGate(5);
    const tries = Array.from({ length: 100 }, () => {
      const attempt = gate.enter(here, "revoked");
      attempt?.failed();
      return !!attempt;
    });
    expect(tries.filter(Boolean)).toHaveLength(5);
    expect(gate.enter(here, "a colleague's key")).not.toBeNull();
  });

  it("keeps trusting a credential for as long as it's in use", () => {
    vi.useFakeTimers({ now: 0 });
    try {
      const gate = new CredentialGate(1);
      gate.enter(here, "in use")!.worked();
      for (let minute = 5; minute <= 60; minute += 5) {
        vi.setSystemTime(minute * 60_000);
        gate.enter(here, `wrong-${minute}`)!.failed();
        expect(gate.enter(here, "someone new")).toBeNull();
        gate.enter(here, "in use")!.worked();
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("guessing at credentials", () => {
  const ip = { "x-vercel-forwarded-for": "9.9.9.9" };

  it("/api/v1/ops stops reaching the database, without blocking an app whose token works", async () => {
    const { POST } = await import("@/app/api/v1/ops/route");
    const { POST: byName } = await import("@/app/api/v1/ops/[op]/route");
    const good = `maxi_${"a".repeat(48)}`;
    mocks.runForApp.mockImplementation(async (token: string) => {
      return token === good ? { ok: true } : fail("UNAUTHENTICATED");
    });
    const call = (token: string) => POST(post("https://max.test/api/v1/ops", { ...ip, authorization: `Bearer ${token}` }, '{"op":"pages.tree"}'));
    expect((await call(good)).status).toBe(200);
    const statuses = [];
    for (let i = 0; i < 400; i++) statuses.push((await call(`maxi_${hex(i)}`)).status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(300);
    expect(statuses.filter((s) => s === 429)).toHaveLength(100);
    expect(mocks.runForApp).toHaveBeenCalledTimes(301);
    expect((await call(good)).status).toBe(200);
    // The same limit holds on the other address for the same API.
    const other = await byName(post("https://max.test/api/v1/ops/pages.tree", { ...ip, authorization: `Bearer maxi_${hex(999)}` }, "{}"), { params: Promise.resolve({ op: "pages.tree" }) });
    expect(other.status).toBe(429);
  });

  it("/api/v1/ops doesn't come to trust a made-up token through an unknown operation", async () => {
    const { POST } = await import("@/app/api/v1/ops/route");
    mocks.runForApp.mockImplementation((_t: string, op: string) => fail(op === "nope" ? "NOT_FOUND" : "UNAUTHENTICATED"));
    const call = (token: string, op: string) => POST(post("https://max.test/api/v1/ops", { ...ip, authorization: `Bearer ${token}` }, JSON.stringify({ op })));
    await call(`maxi_${hex(1000)}`, "nope");
    for (let i = 0; i < 300; i++) await call(`maxi_${hex(i)}`, "pages.tree");
    expect((await call(`maxi_${hex(1000)}`, "pages.tree")).status).toBe(429);
  });

  it("/mcp stops looking up wrong access tokens", async () => {
    const { POST } = await import("@/app/mcp/route");
    mocks.ownerForToken.mockResolvedValue(null);
    const statuses = [];
    for (let i = 0; i < 100; i++) statuses.push((await POST(post("https://max.test/mcp", { ...ip, authorization: `Bearer max_${hex(i)}` }, "{}"))).status);
    expect(mocks.ownerForToken).toHaveBeenCalledTimes(30);
    expect(statuses.slice(0, 30).every((s) => s === 401) && statuses.slice(30).every((s) => s === 429)).toBe(true);
  });

  it("/api/v1/oauth/token stops failed exchanges and answers a body that isn't an object", async () => {
    const { POST } = await import("@/app/api/v1/oauth/token/route");
    mocks.exchangeAppCode.mockImplementation(() => fail("UNAUTHENTICATED"));
    const attempt = (i: number) => POST(post("https://max.test/api/v1/oauth/token", ip, JSON.stringify({ client_id: `c${i}`, code: "x" })));
    for (let i = 0; i < 40; i++) await attempt(i);
    expect(mocks.exchangeAppCode).toHaveBeenCalledTimes(30);
    expect((await attempt(41)).status).toBe(429);
    // A client id is public: an app that's working doesn't open the door to guesses made in its name.
    mocks.exchangeAppCode.mockImplementation(async ({ clientSecret }: { clientSecret: string | null }) => (clientSecret === "right" ? {} : fail("UNAUTHENTICATED")));
    const as = (from: string, body: object) => POST(post("https://max.test/api/v1/oauth/token", { "x-vercel-forwarded-for": from }, JSON.stringify({ client_id: "app", ...body })));
    expect((await as("5.5.5.5", { client_secret: "right", code: "x" })).status).toBe(200);
    const guesses = [];
    for (let i = 0; i < 40; i++) guesses.push((await as("5.5.5.5", { code: `guess-${i}` })).status);
    expect(guesses.filter((s) => s === 429)).toHaveLength(10);
    expect((await as("5.5.5.5", { client_secret: "right", code: "y" })).status).toBe(200);
    for (const body of ["null", "[]", "3"]) expect((await POST(post("https://max.test/api/v1/oauth/token", {}, body))).status).toBe(400);
  });

  it("/api/people can't be used to test a list of addresses", async () => {
    const { GET } = await import("@/app/api/people/route");
    mocks.findPersonByEmail.mockImplementation(() => fail("NOT_FOUND"));
    const statuses = [];
    for (let i = 0; i < 105; i++) statuses.push((await GET(new Request(`http://localhost/api/people?email=p${i}@example.com`))).status);
    // An organization invite takes 50 addresses at a time, and starts over if one is mistyped.
    expect(statuses.slice(0, 100).every((s) => s === 404)).toBe(true);
    expect(mocks.findPersonByEmail).toHaveBeenCalledTimes(100);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe("local mode answers only on addresses no website can borrow", () => {
  const ask = async (host: string, extra: Record<string, string> = {}) => {
    const { POST } = await import("@/app/api/local/ops/route");
    return (await POST(post(`http://${host}/api/local/ops`, { host, "sec-fetch-site": "same-origin", ...extra }, '{"op":"pages.tree"}'))).status;
  };
  beforeEach(() => mocks.runLocal.mockResolvedValue({ pages: [] }));

  it("refuses a rebound domain before touching the workspace", async () => {
    for (const host of ["evil.example:3000", "localhost.evil.example", "127.0.0.1.evil.example", "evil.example."]) expect(await ask(host), host).toBe(403);
    expect(mocks.runLocal).not.toHaveBeenCalled();
    const { GET: events } = await import("@/app/api/local/events/route");
    const { GET: file } = await import("@/app/api/local/files/[id]/route");
    const { POST: upload } = await import("@/app/api/local/upload/route");
    const { POST: sharing } = await import("@/app/api/local/sharing/route");
    const { POST: sites } = await import("@/app/api/local/sites/route");
    const headers = { host: "evil.example" };
    expect((await events(new Request("http://evil.example/api/local/events", { headers }))).status).toBe(403);
    expect((await file(new Request("http://evil.example/api/local/files/x", { headers }), { params: Promise.resolve({ id: "abcdefgh12" }) })).status).toBe(403);
    expect((await upload(post("http://evil.example/api/local/upload", headers, "x"))).status).toBe(403);
    expect((await sites(post("http://evil.example/api/local/sites", headers, '{"fn":"nav","slug":"notes"}'))).status).toBe(403);
    expect((await sharing(post("http://evil.example/api/local/sharing", headers, '{"fn":"withMe"}'))).status).toBe(403);
  });

  it("still works at home, by address, and on names the owner lists", async () => {
    for (const host of ["localhost:3000", "app.localhost", "127.0.0.1:3000", "192.168.1.20:3000", "[::1]:3000", "nas:3000", "studio.local:3000"]) expect(await ask(host), host).toBe(200);
    expect(await ask("notes.example.com")).toBe(403);
    vi.stubEnv("MAX_LOCAL_HOSTS", "other.example, Notes.example.com");
    expect(await ask("notes.example.com")).toBe(200);
  });

  it("still refuses cross-site requests and bodies that aren't an operation", async () => {
    expect(await ask("localhost:3000", { "sec-fetch-site": "cross-site" })).toBe(403);
    const { POST } = await import("@/app/api/local/ops/route");
    for (const body of ["null", "{}", '{"op":5}']) expect((await POST(post("http://localhost/api/local/ops", {}, body))).status).toBe(400);
  });
});

describe("Web Vitals logs", () => {
  it("never hold a share link, form link, page or person", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const { POST } = await import("@/app/api/vitals/route");
    const secrets = ["/s/SECRET1/page-SECRET2", "/f/SECRET3", "/p/salary-review-SECRET4", "/omar/SECRET5", "/SECRET6", "/omar/form/SECRET7", "/s/SECRET8?x=SECRET9"];
    for (const route of secrets) await POST(post("https://max.test/api/vitals", {}, JSON.stringify({ name: "LCP", value: 812.3456, rating: "good", route })));
    await POST(post("https://max.test/api/vitals", {}, JSON.stringify({ name: "SECRET10", value: 1 })));
    await POST(post("https://max.test/api/vitals", {}, JSON.stringify({ name: "LCP", value: 1, rating: "SECRET11", route: { a: "SECRET12" } })));
    const lines = info.mock.calls.map((c) => String(c[0]));
    expect(lines).toHaveLength(secrets.length + 1);
    expect(lines.join("\n")).not.toMatch(/SECRET|omar|salary/);
    expect(JSON.parse(lines[0])).toEqual({ level: "info", type: "web-vital", name: "LCP", value: 812.35, rating: "good", route: "/s/:id" });
    info.mockRestore();
  });

  it("keeps our own public pages readable", () => {
    expect(["/", "/docs/getting-started", "/product/forms", "/pricing", "/home/", "/graph"].map(routePattern)).toEqual(["/", "/docs/getting-started", "/product/forms", "/pricing", "/home", "/graph"]);
  });
});
