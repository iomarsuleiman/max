import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3210);
const skipBuild = process.env.E2E_SKIP_BUILD === "1";
const cleanData = `node -e "require('node:fs').rmSync('.e2e-data',{recursive:true,force:true})"`;

const SMOKE_DESKTOP = /(?:accessibility|editor-baseline|journeys|recovery|settings|sites)\.spec\.ts$/;
const SMOKE_MOBILE = /(?:^|[\\/])(?:mobile|settings-mobile)\.spec\.ts$/;
const MOBILE_ALL = /(?:mobile|editor-baseline)\.spec\.ts$/;
const PERF_ONLY = /perf-budgets\.spec\.ts$/;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "on-first-retry" },
  projects: [
    { name: "smoke-desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } }, testMatch: SMOKE_DESKTOP },
    { name: "smoke-mobile", use: { ...devices["Pixel 7"] }, testMatch: SMOKE_MOBILE },
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } }, testIgnore: [/mobile\.spec\.ts$/, PERF_ONLY] },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: MOBILE_ALL },
    { name: "mobile-webkit", use: { ...devices["iPhone 13"], browserName: "webkit" }, testMatch: MOBILE_ALL },
    { name: "perf", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } }, testMatch: PERF_ONLY },
  ],
  webServer: {
    command: skipBuild ? `${cleanData} && pnpm start --port ${PORT}` : `${cleanData} && pnpm build && pnpm start --port ${PORT}`,
    port: PORT,
    timeout: 300_000,
    reuseExistingServer: !process.env.CI,
    env: { MAX_SKIP_ONBOARDING: "true", MAX_LOCAL_MODE: "true", MAX_DATA_DIR: ".e2e-data", MAX_LOCAL_MULTIUSER: "true", NEXT_PUBLIC_MAX_LOCAL_MULTIUSER: "true", NEXT_PUBLIC_CONVEX_URL: "", NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "" },
  },
});
