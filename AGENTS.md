## Engineering guardrails

Apply these rules across every feature, refactor, and bug fix so past audit failures do not recur.

### Security & authorization
- **Outbound fetches & SSRF:** Never trust caller-supplied URLs with only an initial hostname string check or automatic redirects. Enforce public-only destinations at connection time on every redirect hop (link previews, webhooks, MCP/provider fetches), require auth where appropriate, and rate-limit public endpoints.
- **Storage & asset ownership:** Never register, read, or delete a storage blob from an unverified caller-supplied storage ID. Bind upload completion to a single-use, owner-scoped server record and check canonical ownership + live references before deleting blobs.
- **Membership & revocation first:** Never let a creator/owner shortcut bypass active organization or workspace membership checks. Apply one consistent transfer/disconnect policy across every offboarding path (admin removal, suspension, voluntary leave).
- **Truthful security controls:** Never ship UI switches or persisted policy fields (e.g. MFA/SSO enforcement) whose server-side enforcement is unimplemented. Keep controls disabled or unexposed until verified session claims are enforced at every entry point.
- **Target-scoped & visibility-filtered queries:** Authorize elevated mutations against the resolved target resource (not an independently supplied scope parameter). Filter related/rollup/search/graph data by viewer visibility *before* computing rollups, filters, sorts, or aggregates.
- **OAuth callback binding:** Bind OAuth state/PKCE completion to the initiating browser session and authenticated account, and recheck org/workspace authority before storing credentials.

### Persistence, concurrency & client state
- **Atomic commits & initialization:** Share one in-flight initialization promise (never set `loaded = true` before awaiting I/O). Never let a failed write poison a persistence queue or leave in-memory state ahead of disk. Defer external/file deletions until after transaction commit with retryable cleanup.
- **Multi-tab & workspace-scoped drafts:** Scope client recovery drafts by account, workspace, page, and editor session; clear only the acknowledged draft version; surface storage quota/blocked errors instead of claiming edits are safe. Pin delayed/unmount saves to the workspace captured at mount.
- **Cursor pagination:** Never grow `limit` past backend validation caps or refetch prefixes for "Load more". Append with `nextCursor` + a bounded page size, preserve loaded items on fetch failure, and reset pagination when filters/views/search change.
- **Shared invariants & visible failures:** Route template/duplicate/bulk creation through the same quota, parent, depth, and hook invariants as normal creation. Never swallow background automation or scheduler errors silently—record structured failure diagnostics.

### Performance & scaling
- **Avoid full-partition scans in hot paths:** Do not `.collect()` all workspace pages/documents on page open, search, 1-hop graph, or paginated database queries. Maintain indexed reference/text projections, compile formulas once per query, batch bulk quota/rank reads once per batch, and cap graph edges to returned nodes.
- **Keep ephemeral state off durable paths:** Do not persist cursor/presence updates through full-store snapshots or broadcast global query invalidations for presence moves. Scope invalidations to affected resources and origin.
- **Lean reactive subscriptions & bundles:** Keep high-churn fields (like document `updatedAt`) out of always-mounted navigation queries. Split high-churn UI/modal state from data contexts, virtualize large trees/lists, defer heavy editor/template chunks until needed, and serve sized image variants for thumbnails/cards.

### Code hygiene & testing
- **No dead code, duplicates, or milestone noise:** Delete unused exports/prototypes/dependencies instead of leaving them behind. Consolidate repeated auth guards, secret checks, and hooks. Keep `experiments/` excluded from root typecheck/lint. Never leave stale phase/PR milestone comments (`PR32`, `Phase 00`) in production code—document current invariants instead.
- **Test real boundaries & contracts:** Test HTTP routes directly (auth/Basic/Bearer parsing, status codes, webhook signatures, SSRF/redirect blocking, upload/download headers), not only internal domain helpers. Run behavioral parity tests against both local and cloud adapters. Avoid `sleep`/fixed timers, template-order assumptions, and mega-tests that couple unrelated subsystems.
