import { performance } from "node:perf_hooks";
import { MemoryDb } from "@/lib/domain/memoryDb";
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

export interface YearCheckpoint {
  year: number;
  virtualDate: string;
  livePages: number;
  databaseRows: number;
  comments: number;
  versions: number;
  hotPageVersions: number;
  pageViewRows: number;
  snapshotKb: number;
  probes: {
    pageOpen: LatencySummary;
    docWrite: LatencySummary;
    search: LatencySummary;
    treeLoad: LatencySummary;
    dbQuery: LatencySummary;
    insights: LatencySummary;
  };
  oraclePassed: boolean;
}

export interface TwelveYearReport {
  seed: number;
  years: number;
  wallMs: number;
  passed: boolean;
  hotPageVersionCapHeld: boolean;
  backupChecksumBefore: string;
  backupChecksumAfter: string;
  backupChecksumMatch: boolean;
  restoreMs: number;
  checkpoints: YearCheckpoint[];
  finalOracle: OracleReport;
}

const PROBE_YEARS = new Set([0, 1, 3, 5, 10, 12]);

export async function runTwelveYearSimulation(seed = 2026, years = 12): Promise<TwelveYearReport> {
  const wallStart = performance.now();
  const rng = createRng(seed);
  const clock = new VirtualClock(Date.UTC(2026, 0, 1, 9, 0, 0));
  const db = new MemoryDb();
  const oracle = new MaxOracle();

  const mainOwner = `tenant_aged_${seed}`;
  const peerOwner = `tenant_peer_${seed}`;
  oracle.registerTenant(mainOwner);
  oracle.registerTenant(peerOwner);

  // Seed hot document, main database, and peer tenant page
  const hot = (
    await trackedOp<{ page: { _id: string } }>(
      db,
      "pages.create",
      { title: "Long-Lived Engineering Handbook", markdown: "Year 0 baseline handbook." },
      { ownerId: mainOwner, now: clock.now() },
    )
  ).page;
  oracle.recordPage({
    id: hot._id,
    ownerId: mainOwner,
    kind: "page",
    parentId: null,
    databaseId: null,
    title: "Long-Lived Engineering Handbook",
    trashed: false,
    deleted: false,
    expectedRevision: 1,
    lastAckSnippet: "Year 0 baseline handbook",
  });

  const mainDb = (
    await trackedOp<{ database: { _id: string } }>(
      db,
      "databases.create",
      { title: "12-Year Issue Ledger" },
      { ownerId: mainOwner, now: clock.now() },
    )
  ).database;
  oracle.recordPage({
    id: mainDb._id,
    ownerId: mainOwner,
    kind: "database",
    parentId: null,
    databaseId: null,
    title: "12-Year Issue Ledger",
    trashed: false,
    deleted: false,
    expectedRevision: 1,
    lastAckSnippet: null,
  });

  const peerPage = (
    await trackedOp<{ page: { _id: string } }>(
      db,
      "pages.create",
      { title: "Peer Tenant Private Spec", markdown: "Confidential peer data." },
      { ownerId: peerOwner, now: clock.now() },
    )
  ).page;
  oracle.recordPage({
    id: peerPage._id,
    ownerId: peerOwner,
    kind: "page",
    parentId: null,
    databaseId: null,
    title: "Peer Tenant Private Spec",
    trashed: false,
    deleted: false,
    expectedRevision: 1,
    lastAckSnippet: "Confidential peer data",
  });

  const checkpoints: YearCheckpoint[] = [];
  const rootPages: string[] = [hot._id];

  const runProbe = async (year: number): Promise<YearCheckpoint> => {
    const pageOpen = new LatencyTracker();
    const docWrite = new LatencyTracker();
    const search = new LatencyTracker();
    const treeLoad = new LatencyTracker();
    const dbQuery = new LatencyTracker();
    const insights = new LatencyTracker();

    for (let i = 0; i < 10; i++) {
      const targetId = rng.pick(rootPages);
      await trackedOp(db, "pages.get", { id: targetId }, { ownerId: mainOwner, now: clock.now() }, pageOpen);
      await trackedOp(db, "documents.get", { pageId: targetId }, { ownerId: mainOwner, now: clock.now() }, pageOpen);
      await trackedOp(db, "pages.tree", {}, { ownerId: mainOwner, now: clock.now() }, treeLoad);
      await trackedOp(db, "search.query", { query: `Year ${Math.max(0, year - 1)}`, limit: 20 }, { ownerId: mainOwner, now: clock.now() }, search);
      await trackedOp(db, "databases.query", { databaseId: mainDb._id, limit: 50 }, { ownerId: mainOwner, now: clock.now() }, dbQuery);
      await trackedOp(db, "pages.insights", { id: hot._id, days: 90 }, { ownerId: mainOwner, now: clock.now() }, insights);
    }

    // 5 durable writes on hot doc during probe
    for (let i = 0; i < 5; i++) {
      const doc = await trackedOp<{ revision: number }>(db, "documents.get", { pageId: hot._id }, { ownerId: mainOwner, now: clock.now() });
      const snippet = `probe-y${year}-w${i}`;
      const saved = await trackedOp<{ revision: number }>(
        db,
        "documents.save",
        { pageId: hot._id, blocks: [{ type: "paragraph", content: `Handbook ${snippet}` }], baseRevision: doc.revision },
        { ownerId: mainOwner, now: clock.now() },
        docWrite,
      );
      oracle.recordWrite(hot._id, saved.revision, snippet);
      clock.advanceMs(60_000);
    }

    const pages = await db.list("pages", mainOwner);
    const comments = await db.list("comments", mainOwner);
    const versions = await db.list("versions", mainOwner);
    const hotVersions = await db.list("versions", mainOwner, { field: "pageId", value: hot._id });
    const views = await db.list("pageViews", mainOwner);
    const snapshotKb = Math.round((Buffer.byteLength(db.snapshot()) / 1024) * 10) / 10;
    const check = await oracle.verify(db, clock.now());

    return {
      year,
      virtualDate: clock.isoDate(),
      livePages: pages.filter((p) => !p.archivedAt && !p.databaseId).length,
      databaseRows: pages.filter((p) => !p.archivedAt && !!p.databaseId).length,
      comments: comments.length,
      versions: versions.length,
      hotPageVersions: hotVersions.length,
      pageViewRows: views.length,
      snapshotKb,
      probes: {
        pageOpen: pageOpen.summarize(),
        docWrite: docWrite.summarize(),
        search: search.summarize(),
        treeLoad: treeLoad.summarize(),
        dbQuery: dbQuery.summarize(),
        insights: insights.summarize(),
      },
      oraclePassed: check.passed,
    };
  };

  // Year 0 fresh baseline probe
  checkpoints.push(await runProbe(0));

  for (let y = 1; y <= years; y++) {
    // Accumulate realistic annual corpus: 60 pages (with nesting), 120 DB rows, 15 versioned hot-doc edits (>100 over 12 yrs!), comments, views, churned shares & purged trash
    const yearParent = (
      await trackedOp<{ page: { _id: string } }>(
        db,
        "pages.create",
        { title: `Year ${y} Archive Hub`, markdown: `Annual archive hub for Year ${y}.` },
        { ownerId: mainOwner, now: clock.now() },
      )
    ).page;
    oracle.recordPage({
      id: yearParent._id,
      ownerId: mainOwner,
      kind: "page",
      parentId: null,
      databaseId: null,
      title: `Year ${y} Archive Hub`,
      trashed: false,
      deleted: false,
      expectedRevision: 1,
      lastAckSnippet: `Annual archive hub for Year ${y}`,
    });
    rootPages.push(yearParent._id);

    for (let i = 0; i < 45; i++) {
      clock.advanceDays(6);
      const parentId = i % 3 === 0 ? yearParent._id : null;
      const snippet = `aged-y${y}-p${i}`;
      const p = (
        await trackedOp<{ page: { _id: string } }>(
          db,
          "pages.create",
          { title: `Year ${y} Doc ${i}`, parentId, markdown: `Document ${snippet} with searchable engineering content.` },
          { ownerId: mainOwner, now: clock.now() },
        )
      ).page;
      oracle.recordPage({
        id: p._id,
        ownerId: mainOwner,
        kind: "page",
        parentId,
        databaseId: null,
        title: `Year ${y} Doc ${i}`,
        trashed: false,
        deleted: false,
        expectedRevision: 1,
        lastAckSnippet: snippet,
      });

      // Every 5th page gets archived & permanently deleted (lifecycle churn & cleanup check)
      if (i % 9 === 8) {
        await trackedOp(db, "pages.archive", { id: p._id }, { ownerId: mainOwner, now: clock.now() });
        oracle.recordTrash(p._id, true);
        await trackedOp(db, "pages.deletePermanently", { id: p._id, confirm: true }, { ownerId: mainOwner, now: clock.now() + 1000 });
        oracle.recordPermanentDelete(p._id);
      } else if (i % 4 === 0) {
        await trackedOp(db, "comments.add", { pageId: p._id, body: `Annual review note y${y}-${i}` }, { ownerId: mainOwner, now: clock.now() });
      }
    }

    // 100 database rows per year (1,200 rows by Year 12)
    for (let r = 0; r < 100; r++) {
      const rec = (
        await trackedOp<{ record: { _id: string } }>(
          db,
          "records.create",
          { databaseId: mainDb._id, title: `Y${y} Issue #${r}` },
          { ownerId: mainOwner, now: clock.now() },
        )
      ).record;
      oracle.recordPage({
        id: rec._id,
        ownerId: mainOwner,
        kind: "page",
        parentId: null,
        databaseId: mainDb._id,
        title: `Y${y} Issue #${r}`,
        trashed: false,
        deleted: false,
        expectedRevision: 1,
        lastAckSnippet: null,
      });
    }

    // 15 spaced edits (>10m apart) on the hot handbook per year -> 180+ total edits, proving 100-version cap!
    for (let e = 0; e < 15; e++) {
      clock.advanceMs(20 * 60_000);
      const doc = await trackedOp<{ revision: number }>(db, "documents.get", { pageId: hot._id }, { ownerId: mainOwner, now: clock.now() });
      const snippet = `hot-y${y}-e${e}`;
      const saved = await trackedOp<{ revision: number }>(
        db,
        "documents.save",
        { pageId: hot._id, blocks: [{ type: "paragraph", content: `Handbook revision ${snippet}` }], baseRevision: doc.revision },
        { ownerId: mainOwner, now: clock.now(), source: e % 3 === 0 ? "mcp" : "ui" },
      );
      oracle.recordWrite(hot._id, saved.revision, snippet);
      await trackedOp(db, "pages.touch", { id: hot._id }, { ownerId: mainOwner, now: clock.now(), source: "ui" });
    }

    // Employee churn: invite a departing contractor, then revoke them
    const contractor = `contractor_y${y}_${seed}`;
    const inv = await trackedOp<{ share: { _id: string } }>(
      db,
      "shares.invite",
      { pageId: yearParent._id, granteeId: contractor, email: `${contractor}@sim.local`, name: contractor, image: null, level: "edit" },
      { ownerId: mainOwner, now: clock.now() },
    );
    oracle.recordShare({ shareId: inv.share._id, ownerId: mainOwner, pageId: yearParent._id, granteeId: contractor, level: "edit", revoked: false });
    await trackedOp(db, "shares.remove", { id: inv.share._id }, { ownerId: mainOwner, now: clock.now() + 86_400_000 });
    oracle.revokeShare(inv.share._id);

    if (PROBE_YEARS.has(y) || y === years) {
      checkpoints.push(await runProbe(y));
    }
  }

  // Year 12 full backup & restore checksum rehearsal
  const before = await computeWorkspaceChecksum(db, [mainOwner, peerOwner]);
  const restoreStart = performance.now();
  const snapshot = db.snapshot();
  const restored = new MemoryDb();
  restored.restore(snapshot);
  const restoreMs = Math.round((performance.now() - restoreStart) * 100) / 100;
  const after = await computeWorkspaceChecksum(restored, [mainOwner, peerOwner]);

  const finalOracle = await oracle.verify(restored, clock.now());
  const hotVersionsFinal = (await restored.list("versions", mainOwner, { field: "pageId", value: hot._id })).length;
  const hotPageVersionCapHeld = hotVersionsFinal <= 100 && (years < 7 || hotVersionsFinal >= 90);

  return {
    seed,
    years,
    wallMs: Math.round(performance.now() - wallStart),
    passed: finalOracle.passed && hotPageVersionCapHeld && before.hash === after.hash,
    hotPageVersionCapHeld,
    backupChecksumBefore: before.hash,
    backupChecksumAfter: after.hash,
    backupChecksumMatch: before.hash === after.hash && before.pages === after.pages,
    restoreMs,
    checkpoints,
    finalOracle,
  };
}
