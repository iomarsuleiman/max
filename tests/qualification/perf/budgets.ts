import type { LatencySummary } from "../model/oracle";

export interface PerfBudget {
  operation: string;
  /** Baseline measured before Phase: Extreme Performance. */
  baselineP95Ms: number;
  /** Minimum acceptable p95 regression gate (fails CI/QA if exceeded). */
  minAcceptableP95Ms: number;
  /** Aggressive optimization goal p95. */
  goalP95Ms: number;
}

export const PERF_BUDGETS: readonly PerfBudget[] = [
  { operation: "Search (search.query)", baselineP95Ms: 67.1, minAcceptableP95Ms: 40, goalP95Ms: 20 },
  { operation: "Read (documents.get)", baselineP95Ms: 72.9, minAcceptableP95Ms: 40, goalP95Ms: 20 },
  { operation: "Database (create+query)", baselineP95Ms: 569.7, minAcceptableP95Ms: 100, goalP95Ms: 50 },
  { operation: "Write (documents.save)", baselineP95Ms: 574.8, minAcceptableP95Ms: 150, goalP95Ms: 75 },
  { operation: "MCP (/mcp tools/call)", baselineP95Ms: 577.4, minAcceptableP95Ms: 150, goalP95Ms: 75 },
  { operation: "Insights (touch+insights)", baselineP95Ms: 585.5, minAcceptableP95Ms: 200, goalP95Ms: 100 },
];

export interface BudgetEvaluation {
  operation: string;
  baselineP95Ms: number;
  measuredP50Ms: number;
  measuredP95Ms: number;
  measuredP99Ms: number;
  measuredP999Ms: number;
  minAcceptableP95Ms: number;
  goalP95Ms: number;
  speedupVsBaseline: number;
  meetsMinAcceptable: boolean;
  meetsGoal: boolean;
}

export function evaluatePerfBudgets(byOperation: Record<string, LatencySummary>): {
  evaluations: BudgetEvaluation[];
  allMeetMinAcceptable: boolean;
  allMeetGoal: boolean;
} {
  const evaluations: BudgetEvaluation[] = PERF_BUDGETS.map((b) => {
    const m = byOperation[b.operation] ?? { count: 0, minMs: 0, meanMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, p999Ms: 0, maxMs: 0 };
    return {
      operation: b.operation,
      baselineP95Ms: b.baselineP95Ms,
      measuredP50Ms: m.p50Ms,
      measuredP95Ms: m.p95Ms,
      measuredP99Ms: m.p99Ms,
      measuredP999Ms: m.p999Ms,
      minAcceptableP95Ms: b.minAcceptableP95Ms,
      goalP95Ms: b.goalP95Ms,
      speedupVsBaseline: m.p95Ms > 0 ? Math.round((b.baselineP95Ms / m.p95Ms) * 10) / 10 : 0,
      meetsMinAcceptable: m.p95Ms <= b.minAcceptableP95Ms,
      meetsGoal: m.p95Ms <= b.goalP95Ms,
    };
  });
  return {
    evaluations,
    allMeetMinAcceptable: evaluations.every((e) => e.meetsMinAcceptable),
    allMeetGoal: evaluations.every((e) => e.meetsGoal),
  };
}
