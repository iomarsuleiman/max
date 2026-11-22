# Building a Max Connector Locally

This guide walks through creating, running, and testing your own Max integration (OAuth app + webhooks + REST API) on your local machine.

## 1. Run Max in Local Mode

Start Max locally without needing Convex or Clerk credentials:

```bash
pnpm install
pnpm dev
```

Max runs at `http://localhost:3000`. Open **Settings → Apps → Developer** to register a new app.

## 2. Register an App

1. Click **New app** and give it a name, description, and redirect URI (e.g. `http://localhost:4001/callback`).
2. Pick the scopes your integration needs (for example `read_content`, `write_content`).
3. If your app receives webhooks, set the **Webhook URL** (e.g. `http://localhost:4002/webhook`) and select the events (`page.created`, `record.created`, `record.updated`, `comment.created`, `approval.requested`, `approval.decided`).
4. Copy your **Client ID**, **Client Secret** (or enable **Public client (PKCE)** for CLI/desktop apps), and **Webhook Signing Secret**.

## 3. Download the Generated TypeScript SDK

Max generates a typed client SDK and OpenAPI 3.1 schema directly from its server:

- OpenAPI spec: `GET http://localhost:3000/api/v1/openapi.json`
- TypeScript SDK: `GET http://localhost:3000/api/v1/sdk.ts`
- Interactive reference: `http://localhost:3000/docs/api-reference`

## 4. Verify Webhooks Locally

Every webhook request includes `X-Max-Signature: sha256=<hex>` computed with HMAC-SHA256 over the raw request body using your app's `signingSecret`. Always compare signatures with `crypto.timingSafeEqual`.

Run the included sample webhook logger:

```bash
MAX_WEBHOOK_SECRET="your-signing-secret" node examples/connectors/webhook-logger/index.mjs
```

Then click **Send test event** in **Settings → Apps → Developer → Webhooks** to see a signed payload arrive.

## 5. Call the Max REST API

Every operation is exposed at `POST /api/v1/ops/<operation>` with `Authorization: Bearer <access_token>`:

```bash
curl -X POST http://localhost:3000/api/v1/ops/pages.tree \
  -H "Authorization: Bearer $MAX_APP_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'
```

See `examples/connectors/task-sync-bot/index.mjs` for a complete bot that lists databases and creates a task row.

## 6. Rate Limits & Organization Quotas

- Per-installation limit: **300 requests / minute**
- Organization-wide limit: configurable in **Organization → Apps → Organization API limits** (default **1,000 requests / minute**, plus optional daily quota)
- Respect HTTP `429` responses and `retryAfterSeconds` in the error details.
