import test from "node:test";
import assert from "node:assert/strict";
import { classifyChanges } from "./ci-changes.mjs";

test("docs, markdown, and experiments changes skip both lint and build_and_smoke", () => {
  assert.deepEqual(
    classifyChanges(["README.md", "LICENSE", "docs/RELEASE_NOTES.md", "experiments/max-v2-pr18/provider.test.mjs"]),
    { lint: false, build_and_smoke: false },
  );
});

test("unit test and script-only changes run lint but skip build_and_smoke", () => {
  assert.deepEqual(
    classifyChanges(["tests/unit/pages.test.ts", "knip.json", "scripts/local-backup.mjs"]),
    { lint: true, build_and_smoke: false },
  );
});

test("app, component, lib, convex, and e2e changes run both lint and build_and_smoke", () => {
  for (const file of [
    "app/home/page.tsx",
    "components/settings/SettingsDialog.tsx",
    "lib/domain/pages.ts",
    "convex/schema.ts",
    "tests/e2e/settings.spec.ts",
    "package.json",
    ".github/workflows/ci.yml",
  ]) {
    assert.deepEqual(classifyChanges([file]), { lint: true, build_and_smoke: true }, file);
  }
});

test("empty or missing file list fails open", () => {
  assert.deepEqual(classifyChanges([]), { lint: true, build_and_smoke: true });
  assert.deepEqual(classifyChanges(null), { lint: true, build_and_smoke: true });
});
