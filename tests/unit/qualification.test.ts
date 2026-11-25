import { describe, expect, it } from "vitest";
import { buildCoverageManifest } from "../qualification/coverage/inventory";
import { runTwelveMonthSuite } from "../qualification/simulation/twelveMonth";
import { runTwelveYearSimulation } from "../qualification/simulation/twelveYear";

describe("Max local qualification suite", () => {
  it("classifies 100% of registered Max operations and routes with zero unclassified surfaces", () => {
    const manifest = buildCoverageManifest();
    expect(manifest.totals.ops).toBeGreaterThanOrEqual(150);
    expect(manifest.totals.routes).toBeGreaterThanOrEqual(30);
    expect(manifest.totals.unclassifiedOps).toBe(0);
    expect(manifest.unclassified).toEqual([]);
  });

  it("passes deterministic 3-month multi-tenant smoke simulation with zero oracle or security violations", async () => {
    const sim = await runTwelveMonthSuite([42], 3);
    expect(sim.passed).toBe(true);
    expect(sim.seeds[0]!.unexpectedErrors).toEqual([]);
    expect(sim.seeds[0]!.backupChecksumMatch).toBe(true);
    expect(sim.totalSecurityChecks).toBeGreaterThan(0);
    expect(sim.totalSecurityChecksPassed).toBe(sim.totalSecurityChecks);
  });

  it("passes 3-year accelerated data-aging lifecycle check with backup checksum parity", async () => {
    const age = await runTwelveYearSimulation(99, 3);
    expect(age.passed).toBe(true);
    expect(age.backupChecksumMatch).toBe(true);
    expect(age.finalOracle.passed).toBe(true);
  });
});
