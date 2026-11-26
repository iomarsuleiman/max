# Customer operations

Owner-only admin APIs require verified platform-admin identity and MAX_CUSTOMER_OPERATIONS_OWNER. The native databases in the configured owner's main Personal workspace contain pseudonymous per-account rows and report workflow metadata; the owner-only admin view contains the account names, original reports and consent. No emails, raw messages or source account IDs enter native rows. Account rows are linked from the admin view. The managed root and rows cannot be directly shared, published, moved or duplicated. Do not copy private information into native notes; exports and manually copied data are outside these guards.

## Deployment order
1. Review and merge companion Chaos PR #435 first. Deploy Chaos.
2. Add one optional text question to the existing Max feedback form, exact label **Public credit (optional)**, description: "If you enter a name here, you consent to Max publishing that alias on reviewed feedback. Leave blank to stay anonymous. You can withdraw with your receipt." Publish the form; keep the existing four field IDs unchanged.
3. Configure a dedicated 32+ random character MAX_FEEDBACK_SYNC_KEY in Chaos and Max Convex, MAX_CHAOS_FEEDBACK_SYNC_URL in Max pointing to the Chaos Convex HTTPS origin + /api/max-feedback-sync. Configure MAX_CUSTOMER_OPERATIONS_OWNER. Optionally configure the Chaos signed response.completed webhook with answers, and MAX_CHAOS_FEEDBACK_WEBHOOK_SECRET in Max, destination Max Convex /chaos-feedback. Never give these keys to an assistant.
4. Deploy Max. Only after the form question is published, set NEXT_PUBLIC_MAX_FEEDBACK_CREDIT_ENABLED=1 and redeploy the web frontend.
5. Admin → Customer insights → Prepare workspace pages; review the empty public root; explicitly publish it. Sync now starts paginated reconciliation; the daily Convex cron also starts it. Check last success. Keep native schemas intact.
6. Verify a historical and a new report, duplicate delivery, opt-in and withdrawal, source deletion and retention, account deletion, published site as signed-out visitor, and error recovery before enabling launch.

## Sync and retention
Daily account scans paginate settings, update one native row per account by protected mapping, and delete stale mappings only when the source account is absent. Report reconciliation is limited to the single Chaos form, with bounded pages, checkpoints and run IDs; complete scan required before cleanup, two consecutive misses before source-deletion erasure. Raw reports remain private. Closed or released copies are erased after 180 days on successful reconciliation. Native report rows expose opaque response reference and workflow metadata only. The owner may edit private PR/status fields; sync updates Public status separately. Anonymous reviewed summaries may remain. Source deletion or credit withdrawal removes the public credit; external copies are outside Max's control. The original Chaos report must be deleted through the authorized Chaos owner workflow separately. Tombstones retain only the reference/metadata needed to prevent resurrection; review legal retention requirements before production.

## Scheduled review
Existing Max Reports Review uses the owner-private Chaos form and GitHub. If the native mirror exists, match Source reference to the opaque response ID and update private status/PR URL only; never write raw reports or account details to native pages. If unavailable, report blocker and continue the existing read/review flow. Never merge, deploy, publish, or mark Released without the owner's separate approval and verified production evidence. No platform-admin or sync secret in the task.

## Legal
/privacy, /terms and /feedback-policy describe the implemented behavior. Verify the operator's legal name, jurisdiction-specific requirements, support mailbox, retention policy and acceptance mechanism with counsel before launch. No new production configuration, data, form or site was changed by this PR. CI and E2E remain unverified.
