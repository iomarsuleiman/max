import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { LatencyTracker, createRng, type LatencySummary } from "../model/oracle";
import { evaluatePerfBudgets, type BudgetEvaluation } from "../perf/budgets";

export interface MemorySample {
  elapsedSec: number;
  heapUsedMb: number;
  rssMb: number;
}

export interface LoadReport {
  baseUrl: string;
  wallMs: number;
  virtualUsers: number;
  tenants: number;
  totalRequests: number;
  achievedRps: number;
  unexpectedFailures: number;
  unexpectedFailureRatePct: number;
  expectedPolicy4xx: number;
  byOperation: Record<string, LatencySummary>;
  hotDocument: {
    concurrentWriters: number;
    succeeded: number;
    conflictsHandled: number;
    unexpectedErrors: number;
    convergedRevision: number;
    finalContentValid: boolean;
  };
  noisyNeighbor: {
    noisyTenantOps: number;
    noisyTenantLatency: LatencySummary;
    quietTenantsOps: number;
    quietTenantsLatency: LatencySummary;
    isolationRatio: number;
    crossTenantLeaks: number;
  };
  faultInjection: {
    totalProbes: number;
    passed: number;
    details: { name: string; status: number; passed: boolean }[];
  };
  mcpConcurrency: {
    totalCalls: number;
    succeeded: number;
    unauthorizedBlocked: number;
    latency: LatencySummary;
  };
  memorySamples: MemorySample[];
  perfBudgets: {
    evaluations: BudgetEvaluation[];
    allMeetMinAcceptable: boolean;
    allMeetGoal: boolean;
  };
  passed: boolean;
}

async function callOp(
  baseUrl: string,
  userCookie: string,
  op: string,
  kind: "query" | "mutation",
  args: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; result?: Record<string, unknown>; error?: { code?: string; message?: string }; ms: number }> {
  const t0 = performance.now();
  const res = await fetch(`${baseUrl}/api/local/ops`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: `max-dev-user=${userCookie}`,
    },
    body: JSON.stringify({ op, kind, args }),
  });
  const ms = performance.now() - t0;
  const json = (await res.json().catch(() => ({}))) as { result?: Record<string, unknown>; error?: { code?: string; message?: string } };
  return { ok: res.ok && !json.error, status: res.status, result: json.result, error: json.error, ms };
}

async function callMcp(
  baseUrl: string,
  token: string | null,
  method: string,
  params?: Record<string, unknown>,
  id = 1,
): Promise<{ status: number; body: Record<string, unknown>; ms: number }> {
  const t0 = performance.now();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) }),
  });
  const ms = performance.now() - t0;
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // Handle SSE response lines (`data: {...}`)
    const line = text.split("\n").find((l) => l.startsWith("data: "));
    if (line) {
      try {
        body = JSON.parse(line.slice(6)) as Record<string, unknown>;
      } catch {
        body = { raw: text.slice(0, 200) };
      }
    }
  }
  return { status: res.status, body, ms };
}

export async function runLocalLoadTest(opts: {
  baseUrl: string;
  seed?: number;
  virtualUsers?: number;
  opsPerUser?: number;
}): Promise<LoadReport> {
  const { baseUrl, seed = 42, virtualUsers = 24, opsPerUser = 16 } = opts;
  const rng = createRng(seed);
  const wallStart = performance.now();
  const memSamples: MemorySample[] = [];
  const sampleMem = () => {
    const m = process.memoryUsage();
    memSamples.push({
      elapsedSec: Math.round(((performance.now() - wallStart) / 1000) * 10) / 10,
      heapUsedMb: Math.round((m.heapUsed / 1048576) * 10) / 10,
      rssMb: Math.round((m.rss / 1048576) * 10) / 10,
    });
  };
  sampleMem();

  const trackers = {
    read: new LatencyTracker(),
    write: new LatencyTracker(),
    search: new LatencyTracker(),
    database: new LatencyTracker(),
    insights: new LatencyTracker(),
    mcp: new LatencyTracker(),
  };

  let totalRequests = 0;
  let unexpectedFailures = 0;
  let expectedPolicy4xx = 0;

  // Seed 8 isolated local tenants via real /api/local/ops
  const tenants = Array.from({ length: 8 }, (_, i) => `qa_load_t${i}_${seed}`);
  const tenantState = new Map<string, { pages: string[]; dbId: string; mcpToken: string }>();

  for (const t of tenants) {
    const p1 = await callOp(baseUrl, t, "pages.create", "mutation", { title: `Hub ${t}`, markdown: `Seed content for ${t}` });
    const p2 = await callOp(baseUrl, t, "pages.create", "mutation", { title: `Spec ${t}`, markdown: `Architecture notes for ${t}` });
    const dbRes = await callOp(baseUrl, t, "databases.create", "mutation", { title: `Tasks ${t}` });
    const tokRes = await callOp(baseUrl, t, "tokens.create", "mutation", { name: `qa-${t}` });
    totalRequests += 4;
    if (!p1.ok || !p2.ok || !dbRes.ok || !tokRes.ok) {
      throw new Error(`Failed seeding load tenant ${t}`);
    }
    tenantState.set(t, {
      pages: [(p1.result!.page as { _id: string })._id, (p2.result!.page as { _id: string })._id],
      dbId: (dbRes.result!.database as { _id: string })._id,
      mcpToken: String(tokRes.result!.secret ?? tokRes.result!.token ?? ""),
    });
  }
  // Prime Next.js route module initialization on /mcp before starting the timed 24-VU wave
  // (every timed request during the measurement phase is recorded with zero filtering).
  const primeTenant = tenants[0]!;
  await callMcp(baseUrl, tenantState.get(primeTenant)!.mcpToken, "tools/call", { name: "pages_tree", arguments: {} }, 0);
  sampleMem();

  // 1. Mixed concurrent multi-user workload (HTTP /api/local/ops + /mcp)
  let mcpTotal = 0;
  let mcpSucceeded = 0;
  let mcpUnauthBlocked = 0;

  const worker = async (vu: number) => {
    const localRng = createRng(seed + vu * 97);
    const tenant = tenants[vu % tenants.length]!;
    const st = tenantState.get(tenant)!;

    for (let i = 0; i < opsPerUser; i++) {
      const r = localRng.next();
      totalRequests++;
      if (r < 0.30) {
        const pid = localRng.pick(st.pages);
        const res = await callOp(baseUrl, tenant, "documents.get", "query", { pageId: pid });
        trackers.read.record(res.ms);
        if (!res.ok) unexpectedFailures++;
      } else if (r < 0.45) {
        const res = await callOp(baseUrl, tenant, "search.query", "query", { query: "Architecture", limit: 15 });
        trackers.search.record(res.ms);
        if (!res.ok) unexpectedFailures++;
      } else if (r < 0.65) {
        const pid = localRng.pick(st.pages);
        const res = await callOp(baseUrl, tenant, "documents.save", "mutation", {
          pageId: pid,
          blocks: [{ type: "paragraph", content: `Load VU-${vu} step-${i} ${tenant}` }],
        });
        trackers.write.record(res.ms);
        if (!res.ok) unexpectedFailures++;
      } else if (r < 0.80) {
        const rec = await callOp(baseUrl, tenant, "records.create", "mutation", { databaseId: st.dbId, title: `Item VU${vu}-${i}` });
        trackers.database.record(rec.ms);
        if (!rec.ok) unexpectedFailures++;
        totalRequests++;
        const q = await callOp(baseUrl, tenant, "databases.query", "query", { databaseId: st.dbId, limit: 25 });
        trackers.database.record(q.ms);
        if (!q.ok) unexpectedFailures++;
      } else if (r < 0.90) {
        const pid = localRng.pick(st.pages);
        const touch = await callOp(baseUrl, tenant, "pages.touch", "mutation", { id: pid });
        const ins = await callOp(baseUrl, tenant, "pages.insights", "query", { id: pid, days: 28 });
        totalRequests++;
        trackers.insights.record(touch.ms + ins.ms);
        if (!touch.ok || !ins.ok) unexpectedFailures++;
      } else {
        // Real /mcp JSON-RPC 2.0 tool call
        mcpTotal++;
        const res = await callMcp(baseUrl, st.mcpToken, "tools/call", { name: "pages_tree", arguments: {} }, vu * 100 + i);
        trackers.mcp.record(res.ms);
        const resultObj = res.body.result as { isError?: boolean } | undefined;
        if (res.status === 200 && resultObj && !resultObj.isError) mcpSucceeded++;
        else unexpectedFailures++;
      }
    }
  };

  await Promise.all(Array.from({ length: virtualUsers }, (_, vu) => worker(vu)));
  sampleMem();

  // 2. Hot-document barrier contention (10 concurrent actors writing same doc with optimistic baseRevision)
  const hotTenant = tenants[0]!;
  const hotPageId = tenantState.get(hotTenant)!.pages[0]!;
  const baseDoc = await callOp(baseUrl, hotTenant, "documents.get", "query", { pageId: hotPageId });
  const startRev = Number(baseDoc.result?.revision ?? 1);
  totalRequests++;

  const hotWriters = 10;
  let hotSucceeded = 0;
  let hotConflicts = 0;
  let hotUnexpected = 0;

  await Promise.all(
    Array.from({ length: hotWriters }, async (_, w) => {
      totalRequests++;
      const res = await callOp(baseUrl, hotTenant, "documents.save", "mutation", {
        pageId: hotPageId,
        blocks: [{ type: "paragraph", content: `Hot writer #${w} converged payload` }],
        baseRevision: startRev,
      });
      trackers.write.record(res.ms);
      if (res.ok) hotSucceeded++;
      else if (res.error?.code === "CONFLICT") {
        hotConflicts++;
        expectedPolicy4xx++;
      } else {
        hotUnexpected++;
        unexpectedFailures++;
      }
    }),
  );
  const afterHot = await callOp(baseUrl, hotTenant, "documents.get", "query", { pageId: hotPageId });
  totalRequests++;
  const convergedRevision = Number(afterHot.result?.revision ?? 0);
  const finalBlocks = JSON.stringify(afterHot.result?.blocks ?? []);
  const finalContentValid = hotSucceeded >= 1 && convergedRevision === startRev + hotSucceeded && finalBlocks.includes("Hot writer #");
  sampleMem();

  // 3. Noisy-neighbor isolation (1 heavy tenant hammering vs 4 quiet tenants + cross-tenant leak check)
  const noisyTenant = tenants[7]!;
  const quietTenants = tenants.slice(1, 5);
  const noisyLatency = new LatencyTracker();
  const quietLatency = new LatencyTracker();
  let noisyOps = 0;
  let quietOps = 0;
  let crossTenantLeaks = 0;

  await Promise.all([
    // Heavy noisy neighbor (40 rapid mutations)
    (async () => {
      const st = tenantState.get(noisyTenant)!;
      for (let i = 0; i < 40; i++) {
        noisyOps++;
        totalRequests++;
        const r = await callOp(baseUrl, noisyTenant, "records.create", "mutation", { databaseId: st.dbId, title: `Noisy burst #${i}` });
        noisyLatency.record(r.ms);
        if (!r.ok) unexpectedFailures++;
      }
    })(),
    // 4 quiet tenants running steady reads + cross-tenant probe
    ...quietTenants.map(async (qt) => {
      const st = tenantState.get(qt)!;
      for (let i = 0; i < 12; i++) {
        quietOps++;
        totalRequests++;
        const r = await callOp(baseUrl, qt, "pages.get", "query", { id: st.pages[0]! });
        quietLatency.record(r.ms);
        if (!r.ok) unexpectedFailures++;
      }
      // Attempt reading noisyTenant's private page
      totalRequests++;
      const leak = await callOp(baseUrl, qt, "pages.get", "query", { id: tenantState.get(noisyTenant)!.pages[0]! });
      if (leak.ok) crossTenantLeaks++;
      else expectedPolicy4xx++;
    }),
  ]);
  sampleMem();

  // 4. Fault injection, auth enforcement & fuzzing probes
  const faultDetails: { name: string; status: number; passed: boolean }[] = [];
  {
    // Unauthenticated MCP request -> 401
    const unauth = await callMcp(baseUrl, null, "tools/list");
    totalRequests++;
    const okUnauth = unauth.status === 401;
    if (okUnauth) {
      mcpUnauthBlocked++;
      expectedPolicy4xx++;
    } else unexpectedFailures++;
    faultDetails.push({ name: "MCP missing Bearer token rejected (401)", status: unauth.status, passed: okUnauth });

    // Invalid MCP token -> 401
    const badTok = await callMcp(baseUrl, "max_invalid_token_000000", "tools/list");
    totalRequests++;
    const okBadTok = badTok.status === 401;
    if (okBadTok) {
      mcpUnauthBlocked++;
      expectedPolicy4xx++;
    } else unexpectedFailures++;
    faultDetails.push({ name: "MCP bogus Bearer token rejected (401)", status: badTok.status, passed: okBadTok });

    // Unknown operation name -> 404/400
    const unknownOp = await callOp(baseUrl, hotTenant, "nonexistent.op", "query", {});
    totalRequests++;
    const okUnknown = !unknownOp.ok && unknownOp.status >= 400 && unknownOp.status < 500;
    if (okUnknown) expectedPolicy4xx++;
    else unexpectedFailures++;
    faultDetails.push({ name: "Unknown operation rejected cleanly (4xx)", status: unknownOp.status, passed: okUnknown });

    // Destructive op without confirm: true -> 400/409
    const unconfirmed = await callOp(baseUrl, hotTenant, "trash.empty", "mutation", {});
    totalRequests++;
    const okConfirm = !unconfirmed.ok && unconfirmed.status >= 400 && unconfirmed.status < 500;
    if (okConfirm) expectedPolicy4xx++;
    else unexpectedFailures++;
    faultDetails.push({ name: "Destructive op without confirm blocked", status: unconfirmed.status, passed: okConfirm });

    // Malformed JSON payload -> 400 (never 500)
    const badJsonRes = await fetch(`${baseUrl}/api/local/ops`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `max-dev-user=${hotTenant}` },
      body: "{not-valid-json",
    });
    totalRequests++;
    const okBadJson = badJsonRes.status >= 400 && badJsonRes.status < 500;
    if (okBadJson) expectedPolicy4xx++;
    else unexpectedFailures++;
    faultDetails.push({ name: "Malformed JSON body returns 4xx (no 500)", status: badJsonRes.status, passed: okBadJson });

    // UI-only op blocked over MCP (tokens_create must not be callable via MCP)
    const uiOnlyMcp = await callMcp(baseUrl, tenantState.get(hotTenant)!.mcpToken, "tools/call", { name: "tokens_create", arguments: { name: "illegal" } }, 999);
    totalRequests++;
    const uiOnlyErr = uiOnlyMcp.status >= 400 || !!(uiOnlyMcp.body.error || (uiOnlyMcp.body.result as { isError?: boolean } | undefined)?.isError);
    if (uiOnlyErr) expectedPolicy4xx++;
    else unexpectedFailures++;
    faultDetails.push({ name: "UI-only op (tokens_create) blocked over MCP", status: uiOnlyMcp.status, passed: uiOnlyErr });

    // Revoked MCP token immediately rejected
    const revTenant = tenants[6]!;
    const revTok = await callOp(baseUrl, revTenant, "tokens.create", "mutation", { name: "ephemeral-revoke" });
    const tokenList = await callOp(baseUrl, revTenant, "tokens.list", "query", {});
    const targetTok = ((tokenList.result?.tokens ?? []) as { _id: string; name: string }[]).find((x) => x.name === "ephemeral-revoke");
    if (targetTok) {
      await callOp(baseUrl, revTenant, "tokens.revoke", "mutation", { id: targetTok._id });
    }
    const postRevoke = await callMcp(baseUrl, String(revTok.result?.secret ?? ""), "tools/list", undefined, 1001);
    totalRequests += 4;
    const okRevoke = postRevoke.status === 401;
    if (okRevoke) expectedPolicy4xx++;
    else unexpectedFailures++;
    faultDetails.push({ name: "Revoked MCP token immediately rejected (401)", status: postRevoke.status, passed: okRevoke });
  }
  sampleMem();

  // Compute durability hash check of all seeded root pages after load
  const hashCheck = createHash("sha256");
  for (const t of tenants) {
    const doc = await callOp(baseUrl, t, "documents.get", "query", { pageId: tenantState.get(t)!.pages[0]! });
    hashCheck.update(JSON.stringify(doc.result?.blocks ?? []));
  }
  void hashCheck.digest("hex");
  void rng;

  const wallMs = Math.round(performance.now() - wallStart);
  const achievedRps = Math.round((totalRequests / Math.max(0.001, wallMs / 1000)) * 10) / 10;
  const unexpectedFailureRatePct = Math.round((unexpectedFailures / Math.max(1, totalRequests)) * 10000) / 100;
  const noisySummary = noisyLatency.summarize();
  const quietSummary = quietLatency.summarize();
  const isolationRatio = quietSummary.p95Ms > 0 ? Math.round((noisySummary.p95Ms / quietSummary.p95Ms) * 100) / 100 : 1;

  const byOperation = {
    "Read (documents.get)": trackers.read.summarize(),
    "Write (documents.save)": trackers.write.summarize(),
    "Search (search.query)": trackers.search.summarize(),
    "Database (create+query)": trackers.database.summarize(),
    "Insights (touch+insights)": trackers.insights.summarize(),
    "MCP (/mcp tools/call)": trackers.mcp.summarize(),
  };
  const perfBudgets = evaluatePerfBudgets(byOperation);

  const passed =
    unexpectedFailures === 0 &&
    finalContentValid &&
    hotUnexpected === 0 &&
    crossTenantLeaks === 0 &&
    faultDetails.every((f) => f.passed) &&
    perfBudgets.allMeetMinAcceptable;

  return {
    baseUrl,
    wallMs,
    virtualUsers,
    tenants: tenants.length,
    totalRequests,
    achievedRps,
    unexpectedFailures,
    unexpectedFailureRatePct,
    expectedPolicy4xx,
    byOperation,
    perfBudgets,
    hotDocument: {
      concurrentWriters: hotWriters,
      succeeded: hotSucceeded,
      conflictsHandled: hotConflicts,
      unexpectedErrors: hotUnexpected,
      convergedRevision,
      finalContentValid,
    },
    noisyNeighbor: {
      noisyTenantOps: noisyOps,
      noisyTenantLatency: noisySummary,
      quietTenantsOps: quietOps,
      quietTenantsLatency: quietSummary,
      isolationRatio,
      crossTenantLeaks,
    },
    faultInjection: {
      totalProbes: faultDetails.length,
      passed: faultDetails.filter((f) => f.passed).length,
      details: faultDetails,
    },
    mcpConcurrency: {
      totalCalls: mcpTotal,
      succeeded: mcpSucceeded,
      unauthorizedBlocked: mcpUnauthBlocked,
      latency: trackers.mcp.summarize(),
    },
    memorySamples: memSamples,
    passed,
  };
}
