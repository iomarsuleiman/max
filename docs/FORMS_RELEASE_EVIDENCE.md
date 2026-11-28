# Forms, quizzes, exams and analytics — release evidence

What was measured before shipping forms, quizzes, exams and charts, how to repeat it, and what is
still unverified. Numbers come from one run on the machine below; rerun the commands before relying
on them elsewhere.

## Environment

- Linux container, 4 vCPU (Intel Xeon @ 2.10 GHz), 15 GB RAM
- Node 22.23.5, pnpm 10.28.0, Chromium from Playwright
- Local mode only (`MAX_LOCAL_MODE=true`, file-backed database). No staging Convex, Clerk or R2
  deployment was available, so nothing below was measured against the cloud backend.

## Correctness, abuse and scale (unit)

```bash
npx vitest run tests/unit/forms.test.ts tests/unit/quizExam.test.ts tests/unit/formUploads.test.ts tests/unit/formsOrg.test.ts tests/unit/examLoad.test.ts tests/unit/formsAbuse.test.ts tests/unit/formsScale.test.ts tests/unit/formRoutes.test.ts
```

42 tests, all passing. Highlights:

| Check | Result |
| --- | --- |
| 10,000 exam attempts finished at the same moment | 2.97 s, each finished exactly once, one response row each |
| 1,000-question form | publish 62 ms, submit + score 37 ms, summary 9 ms |
| Chart over 100,000 rows (5 at once) | 393 ms per chart, exact totals |
| Spam burst (100 submissions in 10 s) | 30 accepted, 70 refused with `LIMIT`; replay returns the same response |
| Answer keys, explanations, unreleased scores | absent from every respondent payload |
| Forged/borrowed attempt ids, client-sent scores and deadlines, late answers | refused or ignored; the server's deadline and score stand |
| Another account against every `forms.*` and `analytics.query` op | typed error on each |
| Revoked share link charting a database | refused after revocation |
| Fuzz: 40 rounds of hostile input to every forms/analytics op (>500 calls) | only typed domain errors, never `INTERNAL`; other workspaces unchanged; no prototype pollution |
| Export then import of a workspace with forms | definitions, answer keys included (it is the owner's own file), come back as unpublished drafts |

## Browser

```bash
pnpm exec playwright test tests/e2e/forms.spec.ts tests/e2e/forms-mobile.spec.ts --trace off
```

Desktop Chromium and the Pixel mobile project pass: builder, publish, Classic and Focus answering,
quiz results, timed exam with reload, monitor, results and charts, axe accessibility scan. WebKit
is not installed here and was not run.

## Respondent page performance

Production build, mobile Lighthouse 12.8.2 (simulated throttling), three runs each:

```bash
MAX_LOCAL_MODE=true NEXT_PUBLIC_CONVEX_URL= NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY= pnpm build
MAX_LOCAL_MODE=true MAX_DATA_DIR=<scratch dir> pnpm start -p 3300
npx lighthouse@12.8.2 http://localhost:3300/f/<token> --chrome-flags="--headless --no-sandbox"
```

| `/f/<token>` | Performance | LCP | CLS | TBT | Accessibility | Best practices |
| --- | --- | --- | --- | --- | --- | --- |
| Before (client-rendered) | 46–69 | ~5.0 s | up to 1.0 | 370–470 ms | 100 | 100 |
| After (server-rendered questions) | 83–87 | 3.7–4.1 s | 0 | 160–250 ms | 100 | 100 |

In an unthrottled browser the first question is the LCP element at about 120 ms with no hydration
warnings. SEO scores 63 because form links are deliberately `noindex`.

## Respondent endpoint latency

`autocannon@8.0.0`, 50 connections, 15 s, same production server:

| Endpoint | Requests/s | p50 | p90 | p99 | Errors |
| --- | --- | --- | --- | --- | --- |
| `POST /api/local/forms` (load form) | 968 | 45 ms | 72 ms | 90 ms | 0 |
| `GET /f/<token>` (full HTML) | 208 | 235 ms | 272 ms | 339 ms | 0 |

Submissions are rate-limited to 30 a minute per form, so their throughput is covered by the
10,000-finish simulation above rather than an HTTP flood.

## Marketing pages

The landing's "Good questions. Better answers." section (a sample form that never leaves the page)
and `/product/{forms,quizzes,exams,analytics}`. Every claim was checked against the code;
`lib/marketing/products.ts` holds the copy.

```bash
pnpm exec playwright test tests/e2e/marketing-forms.spec.ts --trace off
```

6 tests pass: the sample form adds a row and updates its chart, Focus layout and question list,
canonical URLs, JSON-LD, related links, 404 for unknown products, sitemap entries, and axe on every
page. No horizontal scroll at phone width (Pixel 7), checked in light, dark and right-to-left.

Mobile Lighthouse 12.8.2, local-mode production build (no Clerk scripts):

| Page | Performance | LCP | CLS | TBT | Accessibility | SEO |
| --- | --- | --- | --- | --- | --- | --- |
| `/welcome` (landing content) | 89 | 2.9 s | 0 | 280 ms | 100 | 100 |
| `/product/forms` | 95 | 2.7 s | 0 | 110 ms | 96 → fixed* | 100 |
| `/product/exams` | 96 | 2.6 s | 0 | 80 ms | 96 → fixed* | 100 |

\* The footer links were too close together once wrapped (`target-size`); they now have taller hit
areas. The cloud landing at `/` also loads Clerk and was not measured here.

## Static security gates

- `pnpm audit --prod`: no known vulnerabilities.
- Semgrep with the offline rules in `scripts/security/semgrep-rules.yml` (the registry is not
  reachable from this environment): no findings in the forms code. Thirteen warnings elsewhere were
  reviewed and are benign (JSON-LD through `serializeJsonLd`, KaTeX output, static SVG strings, a
  same-origin redirect).

## Not verified

- Cloud backend (Convex, Clerk, R2): no staging deployment; the Convex functions typecheck and share
  the domain code the tests exercise, but they were not load-tested.
- OWASP ZAP: no container runtime here.
- Secret scanning (gitleaks): not run.
- Semgrep registry rulesets: unreachable; only the offline rules ran.
- WebKit/Safari: not installed.
- The cloud landing at `/` with Clerk: not measured (no keys here).
- Workspace pages (the editor, `/p/…`) score 44 on mobile with ~1.3 MB transferred. That predates this
  work and is outside it.
