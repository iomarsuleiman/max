# Max MCP 2.0 — Client Interoperability, Feature Flags & Rollback Guide

**Release:** `max-mcp-2.0` · **Endpoint:** `https://max.chaos.fail/mcp`  
**Protocol Support:** `2026-07-28` (stateless default) + legacy adapters (`2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`).

## 1. Protocol & Extension Capability Matrix

Max negotiates protocol versions via `MCP-Protocol-Version` (HTTP header) and `initialize.params.protocolVersion`. Clients that do not advertise `2026-07-28` extensions automatically receive legacy fallback tools and structured text responses without breaking regressions.

| Client / Runtime | Negotiated Version | Stateless Requests | Skills (`skills/*` / fallback) | Tasks (`tasks/*` / fallback) | Elicitation / Bound Confirmations | MCP Apps (`_meta.ui`) | File Transfers |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Reference MCP 2.0 Client** (`mcp2.test.ts`, automated CI) | `2026-07-28` | Verified | Verified (`skills/list`, `skills/read`, `max://skill/*`) | Verified (`tasks/*` + `params.task`) | Verified (`confirmations_prepare` + single-use `confirmationToken`) | Verified (`_meta.ui` + `max://app/*`) | Verified (`assets_upload` SHA-256 + `assets_get`) |
| **SDK In-Memory Legacy Client** (`mcp.test.ts`, automated CI) | `2025-11-25` / `2025-03-26` | Verified | Verified (`skills_list`, `skills_get` tools) | Verified (`tasks_list`, `tasks_get`, `tasks_cancel` tools) | Verified (`confirm: true` + fail-closed `CONFIRMATION_REQUIRED`) | Structured text + Max URL fallback | Verified (`assets_upload` + `assets_get`) |
| **Claude / Claude Code** | `2026-07-28` / `2025-11-25` | Ready (verify post-deploy) | Beta Skills + tool fallback | Tasks + tool fallback | Elicitation + `confirmations_prepare` | Text + Max link fallback until host enables Apps | Safe `assets_upload` flow until client native uploads ship |
| **ChatGPT / Codex** | `2025-11-25` / `2025-03-26` | Ready (verify post-deploy) | Fallback tools (`skills_list`, `skills_get`) | Fallback tools (`tasks_list`, `tasks_get`) | Fail-closed `confirm: true` / `confirmations_prepare` | Structured text + Max URL fallback | Safe `assets_upload` flow |
| **Gemini CLI** | `2025-11-25` / `2025-03-26` | Ready (verify post-deploy) | Fallback tools (`skills_list`, `skills_get`) | Fallback tools (`tasks_list`, `tasks_get`) | Fail-closed `confirm: true` / `confirmations_prepare` | Structured text + Max URL fallback | Safe `assets_upload` flow |

> **Honesty rule:** Entries marked *verify post-deploy* reflect protocol capabilities supported by Max's server today and tested against our automated reference & legacy SDK clients; live third-party client runs are checked once staged to a non-free-tier preview or production deploy.

## 2. Independent Feature Flags

Each `2026-07-28` extension can be toggled independently via environment variables without redeploying code:

| Flag | Default | Disabling effect |
| --- | --- | --- |
| `MAX_MCP_TASKS_ENABLED` | `true` | Omits `io.modelcontextprotocol/tasks` from `initialize`; legacy `tasks_*` tools remain queryable for existing records. |
| `MAX_MCP_SKILLS_ENABLED` | `true` | Omits `io.modelcontextprotocol/skills` from `initialize`; fallback `skills_list`/`skills_get` tools remain available. |
| `MAX_MCP_APPS_ENABLED` | `true` | Omits `io.modelcontextprotocol/apps` and stops attaching `_meta.ui` descriptors; responses return pure structured JSON + text. |
| `MAX_MCP_ELICITATION_ENABLED` | `true` | Omits `io.modelcontextprotocol/elicitation`; destructive ops still fail closed without `confirm: true`. |

## 3. Telemetry & Security Headers

Every `/mcp` response includes:
- `MCP-Protocol-Version`: negotiated protocol date
- `X-Request-Id`: echoed or generated correlation ID
- `X-Max-MCP-Release`: `max-mcp-2.0`
- `Vary`: `MCP-Protocol-Version, Authorization`
- `ETag` + `Cache-Control: private, max-age=60` on `tools/list` and `skills/list`

Spoofed `Mcp-Method` or `Mcp-Name` routing headers that do not match the JSON-RPC body are rejected fail-closed with HTTP `400` and JSON-RPC `-32600`.

## 4. Staged Rollout & Rollback Procedure

1. **Pre-deploy gate:** Run `pnpm mcp:docs`, `pnpm typecheck`, `pnpm exec vitest run --pool=threads`, `pnpm test:backup`, and `pnpm qa:all --port 3212`. CI fails if any registered MCP tool is missing from `docs/mcp-migration-matrix.json`.
2. **Staged rollout:** Enable all 4 extension flags in staging/internal accounts first, verify client discovery payloads and error rates via `X-Request-Id` logs, then roll out broadly.
3. **Instant rollback (no code revert needed):** Set any offending `MAX_MCP_*_ENABLED=false` in Vercel environment variables to immediately fall back to legacy stateless JSON-RPC without affecting domain data, Convex schema, or existing `max_*` tokens.
