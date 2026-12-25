# Performance budgets

Targets from the plan. They are launch gates once measured on the deployed app; measure on real devices before claiming them.

| Metric | Target | How it's measured |
| --- | --- | --- |
| LCP | p75 ≤ 2.5 s | Web Vitals sent to `/api/vitals` (structured logs) |
| INP | p75 ≤ 200 ms | Web Vitals |
| CLS | p75 ≤ 0.1 | Web Vitals |
| Route to editor usable | p95 ≤ 1.0 s warm | Playwright trace |
| Sidebar expand/collapse | p95 ≤ 100 ms | Interaction trace |
| Editor input latency | p95 ≤ 50 ms | Typing trace on a mid-range laptop |
| Search | p95 ≤ 500 ms after the 180 ms debounce | Staging load test |
| Data per page open | ≤ 20 KB, never the sidebar tree | `tests/e2e/perf-budgets.spec.ts` |
| Autosave | 650 ms debounce; "Saved" only on acknowledgement | `tests/e2e/journeys.spec.ts` |

## What's already in place

- The sidebar subscribes to lightweight page metadata only (`navSummary`); page bodies load per page. It carries no timestamps, so opening a page or saving a document never changes it and never resends it.
- Links to pages (`PageLink`) fetch nothing for being on screen. Resting the pointer on one, pressing it or focusing it warms the route, the page's details and its content, so the click waits for no round trip. Touch screens give no such notice, so there the sidebar's links are warmed when they appear.
- Local mode: a tab ignores the live event for its own edit (it has already refreshed itself), and background checks that change nothing aren't broadcast.
- A sidebar tree of more than 80 rows draws only the rows in view (`lib/client/rowWindow.ts`). Rows being dragged, renamed or focused stay drawn wherever they are.
- Landing on a page asks for it alongside the sidebar and preferences instead of after them, and starts the editor's code once it's known to be needed.
- The editor (BlockNote, KaTeX, Mermaid, Shiki) is code-split and loaded when a page opens; Mermaid loads only for diagrams near the viewport, and rendered diagrams are cached on the device.
- The icon and cover pickers (the emoji list, every Lucide icon, the artwork gallery) load when you point at or focus their buttons (`components/page/pickers.tsx`). First-run onboarding, the activity drawer, database row properties and rarely used dialogs load when they're first shown.
- Validation schemas (Zod) stay on the server: `formSchemas.ts` and `profileCardSchema.ts` are apart from the constants and logic the browser runs. `tests/unit/clientBundle.test.ts` fails if they, or the pickers' data, are pulled back into what loads up front.
- Database rows are paginated (100 at a time, "Load more").
- Fonts use `display: swap`; images lazy-load.

## Known costs to watch

- Search scans the account's documents in one query. That's fine for thousands of pages; beyond that, move to a Convex search index.
- `databases.query` evaluates formulas and rollups on read; very large databases with many rollups should be profiled.
