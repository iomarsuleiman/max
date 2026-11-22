# Sample Max Connectors

Two minimal, zero-dependency Node.js (>= 20) sample integrations you can run locally against Max.

## 1. `webhook-logger`

Receives Max webhook deliveries, verifies the `X-Max-Signature` HMAC-SHA256 header, and prints the event payload.

```bash
MAX_WEBHOOK_SECRET="your-signing-secret" PORT=4002 node examples/connectors/webhook-logger/index.mjs
```

## 2. `task-sync-bot`

Authenticates with a Max app bearer token, finds a database, and creates a new task row via `POST /api/v1/ops/records.create`.

```bash
MAX_BASE_URL="http://localhost:3000" MAX_APP_TOKEN="your-access-token" node examples/connectors/task-sync-bot/index.mjs "Follow up with design"
```

See [docs/BUILDING_CONNECTORS.md](../../docs/BUILDING_CONNECTORS.md) for the full walkthrough.
