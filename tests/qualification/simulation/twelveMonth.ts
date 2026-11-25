import { performance } from "node:perf_hooks";
import { MemoryDb } from "@/lib/domain/memoryDb";
import { executeShared } from "@/lib/domain/sharing";
import {
  LatencyTracker,
  MaxOracle,
  VirtualClock,
  computeWorkspaceChecksum,
  createRng,
  trackedOp,
  type LatencySummary,
  type OracleReport,
} from "../model/oracle";

export interface MonthCheckpoint {
  month: number;
  virtualDate: string;
  cumulativeEvents: number;
  livePages: number;
  databaseRows: number;
  comments: number;
  versions: number;
  pageViews: number;
  readLatency: LatencySummary;
  writeLatency: LatencySummary;
  oraclePassed: boolean;
  failedInvariants: string[];
}

export interface TwelveMonthSeedResult {
  seed: number;
  months: number;
  wallMs: number;
  totalEvents: number;
  tenants: number;
  unexpectedErrors: string[];
  expectedPolicyDenials: number;
  idempotentReplays: number;
  conflictsHandled: number;
  backupChecksumMatch: boolean;
  checkpoints: MonthCheckpoint[];
  finalOracle: OracleReport;
}

export interface TwelveMonthReport {
  seeds: TwelveMonthSeedResult[];
  passed: boolean;
  totalEventsAllSeeds: number;
  totalSecurityChecksPassed: number;
  totalSecurityChecks: number;
}

const START_MS = Date.UTC(2027, 2, 1, 8, 0, 0); // Spans 2027–2028 including leap day 2028-02-29 & Cairo/UTC DST

export async function runTwelveMonthSeed(seed: number, months = 12): Promise<TwelveMonthSeedResult> {
  const wallStart = performance.now();
  const rng = createRng(seed);
  const clock = new VirtualClock(START_MS);
  const db = new MemoryDb();
  const oracle = new MaxOracle();
  const readTracker = new LatencyTracker();
  const writeTracker = new LatencyTracker();

  const unexpectedErrors: string[] = [];
  let expectedPolicyDenials = 0;
  let idempotentReplays = 0;
  let conflictsHandled = 0;
  let totalEvents = 0;

  // Multi-tenant skewed population: 8 personal accounts + 4 org-style teamspaces (hot + cold)
  const tenants = Array.from({ length: 12 }, (_, i) => (i < 8 ? `user-sim-${seed}-${i}` : `team-sim-${seed}-${i}`));
  const hotTenant = tenants[8]!;
  const collaborators = tenants.slice(0, 4);

  const livePageIds = (ownerId: string) =>
    [...oracle.pages.values()].filter((p) => p.ownerId === ownerId && !p.deleted && !p.trashed && p.kind === "page" && !p.databaseId);
  const liveDbIds = (ownerId: string) =>
    [...oracle.pages.values()].filter((p) => p.ownerId === ownerId && !p.deleted && !p.trashed && p.kind === "database");

  // Month 1 bootstrap: onboarding settings + initial pages + 1 database per active tenant
  for (const t of tenants) {
    oracle.registerTenant(t);
    await trackedOp(db, "settings.update", { displayName: `Member ${t}`, theme: rng.pick(["light", "dark", "system"]), templateDestination: rng.pick(["top_level", "subpage", "sibling", "ask"]) }, { ownerId: t, now: clock.now() }, writeTracker);
    totalEvents++;
    const { page } = await trackedOp<{ page: { _id: string } }>(
      db,
      "pages.create",
      { title: `Workspace Home ${t}`, markdown: `Welcome to ${t} (seed ${seed}).` },
      { ownerId: t, now: clock.now() },
      writeTracker,
    );
    oracle.recordPage({
      id: page._id,
      ownerId: t,
      kind: "page",
      parentId: null,
      databaseId: null,
      title: `Workspace Home ${t}`,
      trashed: false,
      deleted: false,
      expectedRevision: 1,
      lastAckSnippet: `Welcome to ${t}`,
    });
    totalEvents++;

    const { database } = await trackedOp<{ database: { _id: string } }>(
      db,
      "databases.create",
      { title: `Tracker ${t}` },
      { ownerId: t, now: clock.now() },
      writeTracker,
    );
    oracle.recordPage({
      id: database._id,
      ownerId: t,
      kind: "database",
      parentId: null,
      databaseId: null,
      title: `Tracker ${t}`,
      trashed: false,
      deleted: false,
      expectedRevision: 1,
      lastAckSnippet: null,
    });
    totalEvents++;
  }

  const checkpoints: MonthCheckpoint[] = [];
  const checkpointMonths = new Set([1, 3, 6, 12]);
  if (months < 12) checkpointMonths.add(months);

  for (let m = 1; m <= months; m++) {
    // 30-day month (Feb 2028 tests leap day 29 automatically via UTC calendar advance)
    const daysInMonth = m === 12 ? 35 : 30;
    const opsPerMonth = m >= 7 && m <= 9 ? 110 : 75; // Months 7-9: growth spike

    for (let step = 0; step < opsPerMonth; step++) {
      // Advance virtual clock across workdays, weekends & DST transitions
      clock.advanceMs(Math.floor((daysInMonth * 86_400_000) / opsPerMonth));
      // Skewed tenant selection: 35% traffic hits the hot/noisy tenant
      const ownerId = rng.chance(0.35) ? hotTenant : rng.pick(tenants);
      const source = rng.chance(0.15) ? ("mcp" as const) : ("ui" as const);
      const pages = livePageIds(ownerId);
      const dbs = liveDbIds(ownerId);
      const roll = rng.next();

      try {
        if (roll < 0.22 || !pages.length) {
          // Create page (root or nested subpage, keeping depth safe)
          const parent = pages.length && rng.chance(0.55) ? rng.pick(pages) : null;
          const title = `M${m} Note ${step} (${clock.isoDate()})`;
          const snippet = `m${m}-s${step}-seed${seed}`;
          const res = await trackedOp<{ page: { _id: string } }>(
            db,
            "pages.create",
            { title, parentId: parent?.id ?? null, markdown: `Body ${snippet}` },
            { ownerId, now: clock.now(), source },
            writeTracker,
          );
          oracle.recordPage({
            id: res.page._id,
            ownerId,
            kind: "page",
            parentId: parent?.id ?? null,
            databaseId: null,
            title,
            trashed: false,
            deleted: false,
            expectedRevision: 1,
            lastAckSnippet: snippet,
          });
          totalEvents++;
        } else if (roll < 0.48) {
          // Edit document + verify optimistic concurrency & idempotency
          const target = rng.pick(pages);
          const snippet = `rev-m${m}-${step}-${rng.int(100, 999)}`;
          const doc = await trackedOp<{ revision: number }>(db, "documents.get", { pageId: target.id }, { ownerId, now: clock.now(), source }, readTracker);
          totalEvents++;

          // Occasionally inject a stale baseRevision conflict
          if (rng.chance(0.12)) {
            try {
              await trackedOp(
                db,
                "documents.save",
                { pageId: target.id, blocks: [{ type: "paragraph", content: "stale" }], baseRevision: Math.max(0, doc.revision - 1) - 1 },
                { ownerId, now: clock.now(), source },
                writeTracker,
              );
            } catch {
              conflictsHandled++;
              expectedPolicyDenials++;
            }
          }

          const idempotencyKey = rng.chance(0.2) ? `idem-${seed}-${m}-${step}` : undefined;
          const saved = await trackedOp<{ revision: number }>(
            db,
            "documents.save",
            {
              pageId: target.id,
              blocks: [{ type: "paragraph", content: `Updated ${snippet} at ${clock.isoDate()}` }],
              baseRevision: doc.revision,
              ...(idempotencyKey ? { idempotencyKey } : {}),
            },
            { ownerId, now: clock.now(), source },
            writeTracker,
          );
          oracle.recordWrite(target.id, saved.revision, snippet);
          totalEvents++;

          // Verify idempotency replay does not double-bump revision
          if (idempotencyKey) {
            const replay = await trackedOp<{ revision: number; idempotentReplay?: boolean }>(
              db,
              "documents.save",
              {
                pageId: target.id,
                blocks: [{ type: "paragraph", content: `Updated ${snippet} at ${clock.isoDate()}` }],
                baseRevision: doc.revision,
                idempotencyKey,
              },
              { ownerId, now: clock.now() + 500, source },
              writeTracker,
            );
            if (replay.idempotentReplay && replay.revision === saved.revision) idempotentReplays++;
            else unexpectedErrors.push(`Idempotency replay failed on ${idempotencyKey}`);
            totalEvents++;
          }
        } else if (roll < 0.65 && dbs.length) {
          // Database record creation + query
          const database = rng.pick(dbs);
          const title = `Task M${m}-${step}`;
          const rec = await trackedOp<{ record: { _id: string } }>(
            db,
            "records.create",
            { databaseId: database.id, title },
            { ownerId, now: clock.now(), source },
            writeTracker,
          );
          oracle.recordPage({
            id: rec.record._id,
            ownerId,
            kind: "page",
            parentId: null,
            databaseId: database.id,
            title,
            trashed: false,
            deleted: false,
            expectedRevision: 1,
            lastAckSnippet: null,
          });
          totalEvents++;
          await trackedOp(db, "databases.query", { databaseId: database.id, limit: 50 }, { ownerId, now: clock.now(), source }, readTracker);
          totalEvents++;
        } else if (roll < 0.78) {
          // Read / search / views / insights / comments
          const target = rng.pick(pages);
          await trackedOp(db, "pages.touch", { id: target.id }, { ownerId, now: clock.now(), source: "ui" }, writeTracker);
          await trackedOp(db, "pages.insights", { id: target.id, days: 28 }, { ownerId, now: clock.now() }, readTracker);
          await trackedOp(db, "search.query", { query: `M${m}`, limit: 15 }, { ownerId, now: clock.now() }, readTracker);
          totalEvents += 3;
          if (rng.chance(0.5)) {
            const c = await trackedOp<{ comment: { _id: string } }>(
              db,
              "comments.add",
              { pageId: target.id, body: `Review note m${m}-${step}` },
              { ownerId, now: clock.now(), source },
              writeTracker,
            );
            await trackedOp(db, "comments.react", { id: c.comment._id, emoji: "👍" }, { ownerId, now: clock.now() }, writeTracker);
            totalEvents += 2;
          }
        } else if (roll < 0.88 && m >= 4) {
          // Sharing, guest collaboration & published sites (Months 4+)
          const target = rng.pick(pages);
          const guest = rng.pick(collaborators.filter((c) => c !== ownerId));
          if (guest && rng.chance(0.5)) {
            const existing = oracle.shares.find((s) => !s.revoked && s.pageId === target.id && s.granteeId === guest);
            if (!existing) {
              const invited = await trackedOp<{ share: { _id: string } }>(
                db,
                "shares.invite",
                { pageId: target.id, granteeId: guest, email: `${guest}@sim.local`, name: guest, image: null, level: "comment" },
                { ownerId, now: clock.now() },
                writeTracker,
              );
              oracle.recordShare({ shareId: invited.share._id, ownerId, pageId: target.id, granteeId: guest, level: "comment", revoked: false });
              totalEvents++;
              // Guest adds a comment via real executeShared path
              await executeShared(
                "comments.add",
                { pageId: target.id, body: `Guest feedback from ${guest}` },
                { db, storage: null, actor: { id: guest, name: guest, image: null }, now: clock.now(), scopePageId: target.id },
              );
              totalEvents++;
              // Guest attempting edit MUST be denied
              try {
                await executeShared(
                  "documents.save",
                  { pageId: target.id, blocks: [{ type: "paragraph", content: "unauthorized" }] },
                  { db, storage: null, actor: { id: guest, name: guest, image: null }, now: clock.now(), scopePageId: target.id },
                );
                unexpectedErrors.push(`Privilege escalation: comment-only guest ${guest} wrote to ${target.id}`);
              } catch {
                expectedPolicyDenials++;
              }
            } else if (m >= 10) {
              // Offboarding / revocation in Months 10-12
              await trackedOp(db, "shares.remove", { id: existing.shareId }, { ownerId, now: clock.now() }, writeTracker);
              oracle.revokeShare(existing.shareId);
              totalEvents++;
            }
          } else {
            const slug = `site-${seed}-${m}-${step}`.slice(0, 36);
            await trackedOp(
              db,
              "sites.publish",
              { pageId: target.id, slug, name: target.title, description: "Simulated published site", search: true, indexable: step % 2 === 0 },
              { ownerId, now: clock.now() },
              writeTracker,
            );
            oracle.recordSite({ ownerId, pageId: target.id, slug, indexable: step % 2 === 0, active: true });
            totalEvents++;
          }
        } else {
          // Lifecycle: gallery template install, trash/restore, or permanent delete (Months 10-12)
          if (m >= 10 && pages.length > 3 && rng.chance(0.5)) {
            const victim = rng.pick(pages.slice(1));
            await trackedOp(db, "pages.archive", { id: victim.id }, { ownerId, now: clock.now() }, writeTracker);
            oracle.recordTrash(victim.id, true);
            totalEvents++;
            if (rng.chance(0.5)) {
              await trackedOp(db, "pages.restore", { id: victim.id }, { ownerId, now: clock.now() + 1000 }, writeTracker);
              oracle.recordTrash(victim.id, false);
              totalEvents++;
            } else {
              await trackedOp(db, "pages.deletePermanently", { id: victim.id, confirm: true }, { ownerId, now: clock.now() + 2000 }, writeTracker);
              oracle.recordPermanentDelete(victim.id);
              totalEvents++;
            }
          } else {
            const parent = pages.length ? rng.pick(pages) : null;
            const inst = await trackedOp<{ id: string }>(
              db,
              "gallery.install",
              { key: "meeting-notes", parentId: parent?.id ?? null },
              { ownerId, now: clock.now() },
              writeTracker,
            );
            // Sync installed subtree into oracle
            const allRows = await db.list("pages", ownerId);
            for (const row of allRows) {
              if (!oracle.pages.has(row._id)) {
                oracle.recordPage({
                  id: row._id,
                  ownerId,
                  kind: row.kind,
                  parentId: row.parentId,
                  databaseId: row.databaseId,
                  title: row.title,
                  trashed: !!row.archivedAt,
                  deleted: false,
                  expectedRevision: 1,
                  lastAckSnippet: null,
                });
              }
            }
            void inst;
            totalEvents++;
          }
        }
      } catch (err) {
        unexpectedErrors.push(`M${m} step ${step} (${ownerId}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (checkpointMonths.has(m)) {
      const check = await oracle.verify(db, clock.now());
      let livePages = 0;
      let databaseRows = 0;
      let comments = 0;
      let versions = 0;
      let pageViews = 0;
      for (const t of tenants) {
        const ps = await db.list("pages", t);
        livePages += ps.filter((p) => !p.archivedAt && !p.databaseId).length;
        databaseRows += ps.filter((p) => !p.archivedAt && !!p.databaseId).length;
        comments += (await db.list("comments", t)).length;
        versions += (await db.list("versions", t)).length;
        pageViews += (await db.list("pageViews", t)).length;
      }
      checkpoints.push({
        month: m,
        virtualDate: clock.isoDate(),
        cumulativeEvents: totalEvents,
        livePages,
        databaseRows,
        comments,
        versions,
        pageViews,
        readLatency: readTracker.summarize(),
        writeLatency: writeTracker.summarize(),
        oraclePassed: check.passed,
        failedInvariants: check.checks.filter((c) => !c.passed).map((c) => `${c.name}: ${c.failures[0]}`),
      });
    }
  }

  // Month 12 full snapshot backup & restore checksum verification
  const beforeHash = await computeWorkspaceChecksum(db, tenants);
  const restored = new MemoryDb();
  restored.restore(db.snapshot());
  const afterHash = await computeWorkspaceChecksum(restored, tenants);
  const backupChecksumMatch = beforeHash.hash === afterHash.hash && beforeHash.pages === afterHash.pages;
  const finalOracle = await oracle.verify(restored, clock.now());

  return {
    seed,
    months,
    wallMs: Math.round(performance.now() - wallStart),
    totalEvents,
    tenants: tenants.length,
    unexpectedErrors,
    expectedPolicyDenials,
    idempotentReplays,
    conflictsHandled,
    backupChecksumMatch,
    checkpoints,
    finalOracle,
  };
}

export async function runTwelveMonthSuite(seeds = [42, 1337, 2026], months = 12): Promise<TwelveMonthReport> {
  const results: TwelveMonthSeedResult[] = [];
  for (const seed of seeds) {
    results.push(await runTwelveMonthSeed(seed, months));
  }
  return {
    seeds: results,
    passed: results.every((r) => r.unexpectedErrors.length === 0 && r.backupChecksumMatch && r.finalOracle.passed),
    totalEventsAllSeeds: results.reduce((s, r) => s + r.totalEvents, 0),
    totalSecurityChecksPassed: results.reduce((s, r) => s + r.finalOracle.securityChecksPassed, 0),
    totalSecurityChecks: results.reduce((s, r) => s + r.finalOracle.securityChecksTotal, 0),
  };
}
