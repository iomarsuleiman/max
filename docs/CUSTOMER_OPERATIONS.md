# Customer operations (pre-launch increment)

Set `MAX_CUSTOMER_OPERATIONS_OWNER` in Convex to the verified platform admin's account subject. Never set this from a client. The new Admin → Customer insights tab uses a cursor-paginated allowlisted projection of account settings, with no private content, email, or raw telemetry. No cross-account query is exposed through MCP. No data is copied automatically into editable pages.

Prepare workspace pages creates two independent roots in the configured owner's main Personal workspace, using native database templates. It does not publish. Publish empty board is a separate explicit owner action. The board uses the existing Sites feature and `/feedback-board`, distinct from `/feedback`. Review the entire public tree before publication, and add only reviewed summaries after publication. All attribution remains anonymous until explicit consent and withdrawal are implemented.

Private report intake is an owner-only dedicated Convex table with idempotent source keys; manual normalized JSON import is supported. Reviewed public summaries update native public issue rows and append dated status transitions. Public credit is always anonymous. Release status requires owner-supplied private verification evidence and a version; the system does not independently verify deployment yet.

Not completed in this increment: historical automatic backfill, protected native private account mirror, consent/revocation, incremental background sync, deletion/retention reconciliation, and verified event telemetry. These require a protected storage and scoped integration boundary; do not put raw reports or account identities in ordinary shareable pages. Do not grant the scheduled agent platform-admin credentials. Keep the existing review-only daily task; no automatic merging or publishing. Test the actual production pipeline and signed-out publication before launch.

## Signed webhook setup (after approval and deployment)

Create an owner-managed Chaos webhook for only the Max product feedback form and `response.completed`, with Include answers enabled. Set its signing secret as `MAX_CHAOS_FEEDBACK_WEBHOOK_SECRET` in the Max Convex deployment. Destination: Max deployment's Convex HTTP action origin followed by `/chaos-feedback`. The receiver checks HMAC, timestamp, body size, form ID, field IDs and deduplicates on response ID. It returns no private content. The existing Chaos retry mechanism handles transient errors. Do not expose secrets in the scheduled task. Backfill older reports manually; no webhook subscription or production secrets have been configured by this PR.

## Review follow-up

Publish the empty board before reviewing individual public issues. The managed update path rejects modified database schemas or database automations. The first timeline entry records the actual report receipt date; later entries record reviewed transitions. Optional Area and App version from hosted Chaos submissions normalize to Other and Unknown. Public attribution is still anonymous, and release evidence remains a manual owner attestation, not an automated production check.
