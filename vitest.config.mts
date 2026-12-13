import { defineConfig } from "vitest/config";
import path from "node:path";

const include = process.env.VITEST_SCALE === "1"
  ? ["tests/scale/**/*.test.ts"]
  : ["tests/unit/**/*.test.ts"];

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname),
      "server-only": path.resolve(import.meta.dirname, "tests/unit/server-only-stub.ts"),
    },
  },
  test: { include, environment: "node" },
});
