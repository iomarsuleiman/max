import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { buildCoverageManifest } from "../tests/qualification/coverage/inventory";
import { runTwelveMonthSuite } from "../tests/qualification/simulation/twelveMonth";
import { runTwelveYearSimulation } from "../tests/qualification/simulation/twelveYear";
import { runLocalLoadTest, type LoadReport } from "../tests/qualification/load/runner";

type Mode = "inventory" | "smoke" | "sim" | "age" | "load" | "all";

function parseArgs(argv: string[]) {
  const mode = (argv[0] as Mode) || "all";
  const get = (flag: string, fallback: string) => {
    const idx = argv.indexOf(flag);
    return idx >= 0 && argv[idx + 1] ? argv[idx + 1]! : fallback;
  };
  return {
    mode,
    seed: Number(get("--seed", "42")),
    months: Number(get("--months", "12")),
    years: Number(get("--years", "12")),
    port: Number(get("--port", "3212")),
    vus: Number(get("--vus", "24")),
    dryRun: argv.includes("--dry-run"),
  };
}

function gitSha(): string {
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const runId = `qa-${new Date().toISOString().replace(/[:.]/g, "-")}-${args.mode}`;
  const outDir = path.join(process.cwd(), "artifacts", "qualification", runId);

  if (args.dryRun) {
    console.log(JSON.stringify({ dryRun: true, runId, commit: gitSha(), args, outDir }, null, 2));
    return;
  }

  const report: Record<string, unknown> = {
    runId,
    generatedAt: new Date().toISOString(),
    commit: gitSha(),
    environment: {
      mode: "local-isolated",
      node: process.version,
      platform: process.platform,
      liveProductionTouched: false,
    },
    args,
  };

  let allPassed = true;

  if (args.mode === "inventory" || args.mode === "smoke" || args.mode === "all") {
    const coverage = buildCoverageManifest();
    report.coverage = coverage;
    if (coverage.totals.unclassifiedOps > 0) allPassed = false;
    console.log(
      `[inventory] ${coverage.totals.ops} ops (${coverage.totals.mcpOps} MCP, ${coverage.totals.uiOnlyOps} UI-only), ${coverage.totals.routes} routes, ${coverage.totals.unclassifiedOps} unclassified`,
    );
  }

  if (args.mode === "smoke") {
    const sim = await runTwelveMonthSuite([args.seed], 3);
    report.twelveMonth = sim;
    if (!sim.passed) allPassed = false;
    console.log(`[smoke] 3-month seed ${args.seed}: ${sim.totalEventsAllSeeds} events, passed=${sim.passed}`);
  }

  if (args.mode === "sim" || args.mode === "all") {
    const seeds = args.mode === "all" ? [42, 1337, 2026] : [args.seed];
    const sim = await runTwelveMonthSuite(seeds, args.months);
    report.twelveMonth = sim;
    if (!sim.passed) allPassed = false;
    console.log(
      `[12-month] ${sim.seeds.length} seeds × ${args.months} months = ${sim.totalEventsAllSeeds} events, security=${sim.totalSecurityChecksPassed}/${sim.totalSecurityChecks}, passed=${sim.passed}`,
    );
  }

  if (args.mode === "age" || args.mode === "all") {
    const age = await runTwelveYearSimulation(args.seed, args.years);
    report.twelveYear = age;
    if (!age.passed) allPassed = false;
    const last = age.checkpoints.at(-1)!;
    console.log(
      `[12-year] ${args.years} years: ${last.livePages} pages, ${last.databaseRows} db rows, hotVersions=${last.hotPageVersions}/100, snapshot=${last.snapshotKb} KB, backupMatch=${age.backupChecksumMatch}, passed=${age.passed}`,
    );
  }

  if (args.mode === "load" || args.mode === "all") {
    const baseUrl = `http://localhost:${args.port}`;
    const load: LoadReport = await runLocalLoadTest({ baseUrl, seed: args.seed, virtualUsers: args.vus, opsPerUser: 16 });
    report.load = load;
    if (!load.passed) allPassed = false;
    console.log(
      `[load] ${load.totalRequests} reqs @ ${load.achievedRps} req/s, unexpectedErrors=${load.unexpectedFailures}, hotDoc=${load.hotDocument.succeeded} ok/${load.hotDocument.conflictsHandled} conflicts, faults=${load.faultInjection.passed}/${load.faultInjection.totalProbes}, minGate=${load.perfBudgets.allMeetMinAcceptable}, goalGate=${load.perfBudgets.allMeetGoal}, passed=${load.passed}`,
    );
    for (const ev of load.perfBudgets.evaluations) {
      const mark = ev.meetsGoal ? "GOAL ✓" : ev.meetsMinAcceptable ? "MIN ✓" : "MISS ✗";
      console.log(
        `  [${mark}] ${ev.operation.padEnd(26)} p50=${ev.measuredP50Ms}ms p95=${ev.measuredP95Ms}ms p99=${ev.measuredP99Ms}ms p99.9=${ev.measuredP999Ms}ms (min<=${ev.minAcceptableP95Ms}ms goal<=${ev.goalP95Ms}ms, ${ev.speedupVsBaseline}x vs baseline)`,
      );
    }
  }

  report.passed = allPassed;
  fs.mkdirSync(outDir, { recursive: true });
  const reportPath = path.join(outDir, "report.json");
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(`[report] written to ${reportPath}`);
  if (!allPassed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
