# Connected services (GitHub, Google, Plain, Slack, Teams)

Code: `lib/domain/connections/` (providers, sync engine, flows), `convex/connections.ts`, local twin in `lib/server/local.ts`, UI in `components/connections/`.

## Turning it on

| Setting (Convex env) | What for |
| --- | --- |
| `MAX_CONNECTIONS_KEY` | Required. 32 random bytes, base64 (`openssl rand -base64 32`). Credentials are sealed with AES-256-GCM. Changing it makes stored credentials unreadable (people reconnect). |
| `MAX_SITE_URL` | Max's address, for OAuth redirects (`<site>/api/connections/callback`) and links in posts and emails. |
| `MAX_GITHUB_CLIENT_ID` / `_SECRET` | "Connect with GitHub" (an OAuth app). Without it, people paste a fine-grained token. |
| `MAX_GOOGLE_CLIENT_ID` / `_SECRET` | Google Calendar, Drive and Gmail (each asks for its own scope). |
| `MAX_SLACK_CLIENT_ID` / `_SECRET` | "Connect with Slack" (incoming-webhook scope). Without it, people paste a webhook address. |
| `RESEND_API_KEY`, `MAX_EMAIL_FROM` | Optional transactional email (lib/domain/email.ts). |

Local mode keeps its key in `MAX_DATA_DIR/connections.key` (created on first use) unless `MAX_CONNECTIONS_KEY` is set.

## How it works

- **Connections** belong to a workspace or organization. In organizations they're a member's own or *shared* (admins manage them; they survive the person leaving and can be handed to another admin). Tokens never reach browsers; OAuth uses PKCE and a single-use, 10-minute state. Google tokens refresh automatically; an auth failure marks the connection "Reconnect needed" and tells its owner.
- **Syncs** link a provider object to a database (import, export, two-way). Each synced row has an external link with hashes of both sides at the last sync, so changes are detected per side; two-way conflicts follow the sync's rule (ask, keep Max, keep provider). Provider deletions never delete Max rows. Runs are leased (no overlap), paged, retried with backoff, and recorded (last 50 with changes or errors). The cron runs due syncs every 5 minutes; GitHub webhooks (`/api/connections/hooks/<syncId>`, signed with the sync's secret) run one immediately.
- **Writes** happen through `execute()` as the person who set up the sync (source `app`, content scopes only), so private pages, automations, webhooks and the audit log behave as usual.
- **Slack/Teams posts**: a title and a link for chosen events (never content, never private pages), plus the "Post to Slack or Teams" automation action.
- **Organization policy**: per service or app, allowed / needs approval / blocked; members request approval, admins (or a custom role with Manage apps) decide.
- **Health**: Admin → Connections shows which providers are set up, failing syncs and failed posts.
