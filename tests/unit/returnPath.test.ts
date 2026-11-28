import { describe, expect, it } from "vitest";
import { safeReturn } from "@/app/(auth)/returnPath";

describe("returning after sign-in", () => {
  it("returns to same-site paths only", () => {
    expect(safeReturn("/f/abcdefghijklmnop1234")).toBe("/f/abcdefghijklmnop1234");
    expect(safeReturn("/omar/form/feedback?x=1")).toBe("/omar/form/feedback?x=1");
    expect(safeReturn(["/f/one", "/f/two"])).toBe("/f/one");
    for (const bad of [undefined, "", "https://evil.example/f/x", "//evil.example", "/\\evil.example", "javascript:alert(1)", `/${"x".repeat(600)}`]) expect(safeReturn(bad)).toBeNull();
  });
});
