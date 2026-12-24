import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import colors from "@/lib/client/cover-colors.json";
import { ALL_COVERS } from "@/lib/client/coverGallery";
import { coverColor } from "@/lib/client/covers";
import manifest from "@/lib/client/cover-manifest.json";

const root = path.resolve(import.meta.dirname, "../..");
const resolve = (from: string, spec: string) => {
  const base = spec.startsWith("@/") ? path.join(root, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((f) => /\.(tsx?|json)$/.test(f) && existsSync(f)) ?? null;
};

/** Everything a module pulls in with static imports: what the browser downloads before it can run. */
function eager(entry: string) {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue = [path.join(root, entry)];
  while (queue.length) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    if (file.endsWith(".json")) continue;
    for (const m of readFileSync(file, "utf8").matchAll(/^(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/gm)) {
      const next = resolve(file, m[1]);
      if (next) queue.push(next);
      else if (!m[1].startsWith(".") && !m[1].startsWith("@/")) packages.add(m[1]);
    }
  }
  return { files: [...files].map((f) => path.relative(root, f)), packages };
}

describe("what the browser loads up front", () => {
  it.each(["components/workspace/Shell.tsx", "components/page/PageView.tsx", "components/forms/FormRespond.tsx"])("%s leaves server-only and rarely used code out", (entry) => {
    const { files, packages } = eager(entry);
    expect(packages).not.toContain("zod");
    expect(packages).not.toContain("lucide-react/dynamic");
    expect(packages).not.toContain("qrcode-generator");
    expect(files).not.toContain("lib/client/cover-manifest.json");
    expect(files).not.toContain("lib/client/emoji-data.json");
    expect(files).not.toContain("components/page/IconPicker.tsx");
    expect(files).not.toContain("components/onboarding/Onboarding.tsx");
  });

  it("keeps the error screen, which every route carries, free of the component library", () => {
    const { files } = eager("components/feedback/RuntimeRecovery.tsx");
    expect(files.filter((f) => f.startsWith("components/ui/"))).toEqual([]);
  });
});

describe("cover colors", () => {
  it("match the artwork gallery", () => {
    const all = manifest.collections.flatMap((c) => c.items);
    expect(ALL_COVERS).toHaveLength(all.length);
    expect(Object.keys(colors)).toHaveLength(all.length);
    for (const item of all) expect(coverColor(item.value)).toBe(item.color);
  });
});
