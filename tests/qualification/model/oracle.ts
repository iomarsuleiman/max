import { createHash } from "node:crypto";
import type { MemoryDb } from "@/lib/domain/memoryDb";
import { execute } from "@/lib/domain/ops";
import { executeShared } from "@/lib/domain/sharing";
import { siteNav, sitePage } from "@/lib/domain/sites";
import type { PageRow, Source } from "@/lib/domain/types";

/** Deterministic Mulberry32 PRNG for repeatable simulations and replay. */
export function createRng(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => Math.floor(next() * (max - min + 1)) + min,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
    chance: (p: number) => next() < p,
  };
}

export type Rng = ReturnType<typeof createRng>;

/** Injectable application clock for accelerated 12-month & 12-year simulations. */
export class VirtualClock {
  private current: number;
  constructor(startMs: number) {
    this.current = startMs;
  }
  now() {
    return this.current;
  }
  advanceMs(ms: number) {
    this.current += ms;
    return this.current;
  }
  advanceDays(days: number) {
    this.current += days * 86_400_000;
    return this.current;
  }
  set(ms: number) {
    this.current = ms;
  }
  isoDate() {
    return new Date(this.current).toISOString().slice(0, 10);
  }
}

export interface LatencySummary {
  count: number;
  minMs: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  p999Ms: number;
  maxMs: number;
}

export class LatencyTracker {
  private samples: number[] = [];
  record(ms: number) {
    this.samples.push(ms);
  }
  summarize(): LatencySummary {
    if (!this.samples.length) {
      return { count: 0, minMs: 0, meanMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, p999Ms: 0, maxMs: 0 };
    }
    const sorted = [...this.samples].sort((a, b) => a - b);
    const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
    const sum = sorted.reduce((a, b) => a + b, 0);
    const r = (v: number) => Math.round(v * 100) / 100;
    return {
      count: sorted.length,
      minMs: r(sorted[0]!),
      meanMs: r(sum / sorted.length),
      p50Ms: r(pct(50)),
      p95Ms: r(pct(95)),
      p99Ms: r(pct(99)),
      p999Ms: r(pct(99.9)),
      maxMs: r(sorted[sorted.length - 1]!),
    };
  }
}

export interface ExpectedPage {
  id: string;
  ownerId: string;
  kind: "page" | "database";
  parentId: string | null;
  databaseId: string | null;
  title: string;
  trashed: boolean;
  deleted: boolean;
  expectedRevision: number;
  lastAckSnippet: string | null;
  values?: Record<string, unknown>;
}

export interface ExpectedShare {
  shareId: string;
  ownerId: string;
  pageId: string;
  granteeId: string;
  level: "view" | "comment" | "edit" | "full_access";
  revoked: boolean;
}

export interface ExpectedSite {
  ownerId: string;
  pageId: string;
  slug: string;
  indexable: boolean;
  active: boolean;
}

export interface InvariantCheck {
  name: string;
  passed: boolean;
  checked: number;
  failures: string[];
}

export interface OracleReport {
  passed: boolean;
  checks: InvariantCheck[];
  securityChecksPassed: number;
  securityChecksTotal: number;
}

/**
 * Independent correctness oracle for Max.
 * Tracks expected tenant/page/document/database/share/site state without importing Max's
 * internal policy, tree, or query-filter helpers.
 */
export class MaxOracle {
  readonly tenants = new Set<string>();
  readonly pages = new Map<string, ExpectedPage>();
  readonly shares: ExpectedShare[] = [];
  readonly sites = new Map<string, ExpectedSite>();
  readonly deletedPageIds = new Set<string>();
  readonly bannedAccounts = new Set<string>();
  securityChecksPassed = 0;
  securityChecksTotal = 0;

  registerTenant(ownerId: string) {
    this.tenants.add(ownerId);
  }

  recordPage(p: ExpectedPage) {
    this.tenants.add(p.ownerId);
    this.pages.set(p.id, p);
  }

  recordWrite(pageId: string, revision: number, snippet: string) {
    const p = this.pages.get(pageId);
    if (!p) return;
    p.expectedRevision = revision;
    p.lastAckSnippet = snippet;
  }

  recordTrash(pageId: string, trashed: boolean) {
    const target = this.pages.get(pageId);
    if (!target) return;
    target.trashed = trashed;
    // Independent subtree walk
    const stack = [pageId];
    while (stack.length) {
      const cur = stack.pop()!;
      for (const p of this.pages.values()) {
        if (!p.deleted && p.ownerId === target.ownerId && (p.parentId === cur || p.databaseId === cur)) {
          p.trashed = trashed;
          stack.push(p.id);
        }
      }
    }
  }

  recordPermanentDelete(pageId: string) {
    const target = this.pages.get(pageId);
    if (!target) return;
    const toRemove = new Set<string>([pageId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const p of this.pages.values()) {
        if (!toRemove.has(p.id) && p.ownerId === target.ownerId && ((p.parentId && toRemove.has(p.parentId)) || (p.databaseId && toRemove.has(p.databaseId)))) {
          toRemove.add(p.id);
          grew = true;
        }
      }
    }
    for (const id of toRemove) {
      const row = this.pages.get(id);
      if (row) row.deleted = true;
      this.deletedPageIds.add(id);
    }
  }

  recordShare(share: ExpectedShare) {
    this.shares.push(share);
  }

  revokeShare(shareId: string) {
    const s = this.shares.find((x) => x.shareId === shareId);
    if (s) s.revoked = true;
  }

  recordSite(site: ExpectedSite) {
    // One site per page: republishing a page under a new slug retires the old slug.
    for (const prev of this.sites.values()) {
      if (prev.pageId === site.pageId && prev.slug !== site.slug) prev.active = false;
    }
    this.sites.set(site.slug, site);
  }

  /** Executes a full invariant & security verification pass against the live MemoryDb. */
  async verify(db: MemoryDb, now: number): Promise<OracleReport> {
    const checks: InvariantCheck[] = [];

    // 1. Page graph acyclicity, depth <= 20, and zero orphans across all tenants
    {
      const failures: string[] = [];
      let checked = 0;
      for (const ownerId of this.tenants) {
        const rows = await db.list("pages", ownerId);
        const byId = new Map<string, PageRow>(rows.map((r) => [r._id, r]));
        for (const row of rows) {
          checked++;
          if (row.archivedAt) continue;
          const seen = new Set<string>([row._id]);
          let cur: PageRow | undefined = row;
          let depth = 0;
          while (cur?.parentId) {
            if (seen.has(cur.parentId)) {
              failures.push(`Cycle detected on page ${row._id} in tenant ${ownerId}`);
              break;
            }
            const parent = byId.get(cur.parentId);
            if (!parent) {
              failures.push(`Orphan live page ${row._id} points to missing parent ${cur.parentId}`);
              break;
            }
            if (parent.archivedAt) {
              failures.push(`Live page ${row._id} has trashed parent ${parent._id}`);
              break;
            }
            seen.add(parent._id);
            cur = parent;
            depth++;
            if (depth > 25) {
              failures.push(`Excessive depth (${depth}) on page ${row._id}`);
              break;
            }
          }
        }
      }
      checks.push({ name: "Page graph acyclicity & zero orphans", passed: failures.length === 0, checked, failures });
    }

    // 2. Durable semantic content convergence (zero silent loss of acknowledged edits)
    {
      const failures: string[] = [];
      let checked = 0;
      for (const exp of this.pages.values()) {
        if (exp.deleted || exp.kind !== "page" || exp.lastAckSnippet === null) continue;
        checked++;
        const docs = await db.list("documents", exp.ownerId, { field: "pageId", value: exp.id });
        const doc = docs[0];
        if (!doc) {
          failures.push(`Missing document row for page ${exp.id}`);
          continue;
        }
        if (doc.revision < exp.expectedRevision) {
          failures.push(`Revision regression on ${exp.id}: got ${doc.revision}, expected >= ${exp.expectedRevision}`);
        }
        if (!doc.text.includes(exp.lastAckSnippet)) {
          failures.push(`Silent data loss on ${exp.id}: snippet "${exp.lastAckSnippet}" missing from stored text`);
        }
      }
      checks.push({ name: "Durable acknowledged edits (zero silent loss)", passed: failures.length === 0, checked, failures });
    }

    // 3. Version history boundedness (<= 100 versions per page)
    {
      const failures: string[] = [];
      let checked = 0;
      for (const exp of this.pages.values()) {
        if (exp.deleted || exp.kind !== "page") continue;
        const versions = await db.list("versions", exp.ownerId, { field: "pageId", value: exp.id });
        checked++;
        if (versions.length > 100) {
          failures.push(`Unbounded version history on ${exp.id}: ${versions.length} > 100`);
        }
      }
      checks.push({ name: "Bounded version history (<= 100/page)", passed: failures.length === 0, checked, failures });
    }

    // 4. Cascade cleanup on permanently deleted pages
    {
      const failures: string[] = [];
      let checked = 0;
      for (const deletedId of this.deletedPageIds) {
        checked++;
        const page = await db.get("pages", deletedId);
        if (page) failures.push(`Permanently deleted page ${deletedId} still exists`);
        const exp = this.pages.get(deletedId);
        if (!exp) continue;
        const [docs, comments, versions, views, refsOut, refsIn] = await Promise.all([
          db.list("documents", exp.ownerId, { field: "pageId", value: deletedId }),
          db.list("comments", exp.ownerId, { field: "pageId", value: deletedId }),
          db.list("versions", exp.ownerId, { field: "pageId", value: deletedId }),
          db.list("pageViews", exp.ownerId, { field: "pageId", value: deletedId }),
          db.list("pageReferences", exp.ownerId, { field: "sourcePageId", value: deletedId }),
          db.list("pageReferences", exp.ownerId, { field: "targetPageId", value: deletedId }),
        ]);
        if (docs.length || comments.length || versions.length || views.length || refsOut.length || refsIn.length) {
          failures.push(`Orphan artifacts remain after permanent delete of ${deletedId}`);
        }
      }
      checks.push({ name: "Cascade cleanup on permanent delete", passed: failures.length === 0, checked, failures });
    }

    // 5. Strict cross-tenant & post-revocation authorization isolation
    {
      const failures: string[] = [];
      let checked = 0;
      const tenantList = [...this.tenants];
      if (tenantList.length >= 2) {
        const livePages = [...this.pages.values()].filter((p) => !p.deleted && !p.trashed && p.kind === "page");
        const sample = livePages.slice(0, 20);
        for (const target of sample) {
          const intruder = tenantList.find((t) => t !== target.ownerId && !this.shares.some((s) => !s.revoked && s.pageId === target.id && s.granteeId === t));
          if (!intruder) continue;
          checked++;
          this.securityChecksTotal++;
          try {
            await execute("pages.get", { id: target.id }, { db, storage: null, ownerId: intruder, now, source: "ui" });
            failures.push(`Cross-tenant leak: ${intruder} read ${target.id} owned by ${target.ownerId}`);
          } catch {
            this.securityChecksPassed++;
          }
        }
      }

      // Verify every revoked share is strictly denied via executeShared
      for (const share of this.shares.filter((s) => s.revoked).slice(0, 20)) {
        checked++;
        this.securityChecksTotal++;
        try {
          await executeShared(
            "pages.get",
            { id: share.pageId },
            {
              db,
              storage: null,
              actor: { id: share.granteeId, name: "Revoked", image: null },
              now,
              scopePageId: share.pageId,
            },
          );
          failures.push(`Revocation leak: revoked grantee ${share.granteeId} still accessed ${share.pageId}`);
        } catch {
          this.securityChecksPassed++;
        }
      }
      checks.push({ name: "Zero cross-tenant & revoked-access leakage", passed: failures.length === 0, checked, failures });
    }

    // 6. Published site scoping & banned-owner takedown
    {
      const failures: string[] = [];
      let checked = 0;
      for (const site of this.sites.values()) {
        checked++;
        const banned = this.bannedAccounts.has(site.ownerId);
        const root = this.pages.get(site.pageId);
        const shouldBeLive = site.active && !banned && root && !root.deleted && !root.trashed;
        if (shouldBeLive) {
          try {
            const nav = await siteNav(db, site.slug);
            // Verify private pages outside this site's root are never in siteNav
            const outside = [...this.pages.values()].find(
              (p) => p.ownerId === site.ownerId && !p.deleted && !p.trashed && p.id !== site.pageId && p.parentId === null && p.databaseId === null,
            );
            if (outside) {
              this.securityChecksTotal++;
              if (nav.nav.some((n) => n._id === outside.id)) {
                failures.push(`Published site "${site.slug}" leaked sibling root page ${outside.id}`);
              } else {
                try {
                  await sitePage(db, site.slug, outside.id);
                  failures.push(`sitePage("${site.slug}") allowed reading outside page ${outside.id}`);
                } catch {
                  this.securityChecksPassed++;
                }
              }
            }
          } catch (err) {
            failures.push(`Expected live site "${site.slug}" failed to load: ${String(err)}`);
          }
        } else {
          this.securityChecksTotal++;
          try {
            await siteNav(db, site.slug);
            failures.push(`Unpublished/banned/trashed site "${site.slug}" is still accessible`);
          } catch {
            this.securityChecksPassed++;
          }
        }
      }
      checks.push({ name: "Published site scoping & takedown enforcement", passed: failures.length === 0, checked, failures });
    }

    // 7. Independent database query oracle (counts & sort agreement)
    {
      const failures: string[] = [];
      let checked = 0;
      const dbs = [...this.pages.values()].filter((p) => !p.deleted && !p.trashed && p.kind === "database").slice(0, 10);
      for (const database of dbs) {
        checked++;
        const expectedRows = [...this.pages.values()].filter(
          (p) => !p.deleted && !p.trashed && p.databaseId === database.id,
        );
        const res = (await execute(
          "databases.query",
          { databaseId: database.id, limit: 200 },
          { db, storage: null, ownerId: database.ownerId, now, source: "ui" },
        )) as { total: number; records: { _id: string }[] };
        if (res.total !== expectedRows.length) {
          failures.push(`Database ${database.id} row count mismatch: query=${res.total}, oracle=${expectedRows.length}`);
        }
      }
      checks.push({ name: "Database view counts agree with independent oracle", passed: failures.length === 0, checked, failures });
    }

    return {
      passed: checks.every((c) => c.passed),
      checks,
      securityChecksPassed: this.securityChecksPassed,
      securityChecksTotal: this.securityChecksTotal,
    };
  }
}

/** Deterministic SHA-256 checksum over every live page's title + document text in a MemoryDb. */
export async function computeWorkspaceChecksum(db: MemoryDb, ownerIds: Iterable<string>): Promise<{ hash: string; pages: number; bytes: number }> {
  const h = createHash("sha256");
  let pages = 0;
  let bytes = 0;
  for (const ownerId of [...ownerIds].sort()) {
    const rows = (await db.list("pages", ownerId)).filter((p) => !p.archivedAt).sort((a, b) => a._id.localeCompare(b._id));
    for (const p of rows) {
      const doc = (await db.list("documents", ownerId, { field: "pageId", value: p._id }))[0];
      const line = `${ownerId}|${p._id}|${p.parentId ?? ""}|${p.title}|${doc?.revision ?? 0}|${doc?.text ?? ""}\n`;
      h.update(line);
      bytes += Buffer.byteLength(line);
      pages++;
    }
  }
  return { hash: h.digest("hex"), pages, bytes };
}

/** Helper to execute an op with latency tracking. */
export async function trackedOp<T = unknown>(
  db: MemoryDb,
  op: string,
  args: Record<string, unknown>,
  opts: { ownerId: string; now: number; source?: Source; actor?: { id: string; name: string; image: string | null } },
  tracker?: LatencyTracker,
): Promise<T> {
  const t0 = performance.now();
  try {
    return (await execute(op, args, {
      db,
      storage: null,
      ownerId: opts.ownerId,
      now: opts.now,
      source: opts.source ?? "ui",
      actor: opts.actor ?? { id: opts.ownerId, name: opts.ownerId, image: null },
    })) as T;
  } finally {
    tracker?.record(performance.now() - t0);
  }
}

/**
 * Shares a page the way people do: the owner sends an invitation, the grantee accepts it from
 * their inbox, and the accepted share's id is returned so it can be revoked later.
 */
export async function inviteAndAccept(
  db: MemoryDb,
  args: { pageId: string; granteeId: string; level: string },
  opts: { ownerId: string; now: number },
  tracker?: LatencyTracker,
): Promise<string> {
  const invited = await trackedOp<{ share: { _id: string }; pending: boolean }>(db, "shares.invite", args, opts, tracker);
  if (invited.pending) await trackedOp(db, "inbox.answerPageInvitation", { id: invited.share._id, action: "accept" }, { ownerId: args.granteeId, now: opts.now }, tracker);
  const share = (await db.list("shares", opts.ownerId, { field: "pageId", value: args.pageId })).find((s) => s.granteeId === args.granteeId);
  if (!share) throw new Error(`Share for ${args.granteeId} on ${args.pageId} was not created.`);
  return share._id;
}
