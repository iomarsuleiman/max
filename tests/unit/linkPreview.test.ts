import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/link-preview/route";
import { isPublicAddress } from "@/lib/server/egress";

it("rejects non-public IP ranges and accepts public IPv4 and IPv6", () => {
  for (const address of ["127.0.0.1", "10.0.0.1", "100.64.0.1", "169.254.169.254", "224.0.0.1", "::1", "::ffff:8.8.8.8", "fc00::1", "fe80::1", "ff02::1"]) {
    expect(isPublicAddress(address), address).toBe(false);
  }
  expect(isPublicAddress("8.8.8.8")).toBe(true);
  expect(isPublicAddress("2606:4700::1111")).toBe(true);
});

it("rejects unsafe preview destinations and limits requests per local caller", async () => {
  vi.stubEnv("MAX_LOCAL_MULTIUSER", "true");
  try {
    const get = (url: string) => GET(new Request(`http://localhost/api/link-preview?url=${encodeURIComponent(url)}`, { headers: { Cookie: "max-dev-user=egress_test" } }));
    expect((await get("https://127.0.0.1")).status).toBe(400);
    expect((await get("https://localhost")).status).toBe(400);
    expect((await get("http://example.com")).status).toBe(400);
    for (let i = 0; i < 27; i++) expect((await get("https://[::1]")).status).toBe(400);
    expect((await get("https://127.0.0.1")).status).toBe(429);
  } finally {
    vi.unstubAllEnvs();
  }
});
