<p align="center">
  <img src="assets/max-icon.svg" width="72" height="72" alt="Max">
</p>

<h1 align="center">Max</h1>

<p align="center">
  Open-source workspace for notes, databases, and MCP-connected assistants, by <a href="https://wareed.io">Wareed</a>.
</p>

<p align="center">
  <a href="https://max.wareed.io">App</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/MCP.md">MCP server</a> ·
  <a href="docs/RELEASE_NOTES.md">Release notes</a> ·
  <a href="LICENSE">MIT License</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/page-dark.webp">
    <img src="assets/readme/page-light.webp" alt="Max page editor and sidebar" width="900">
  </picture>
</p>

## Features

- **Block editor.** Built on BlockNote with slash commands, Markdown shortcuts, tables, code blocks, KaTeX math, Mermaid diagrams, multi-column layouts, `@` page/date mentions, embeds, inline/linked databases, and file uploads up to 50 MB.
- **Pages & history.** Arbitrarily nested pages, drag-and-drop sidebar tree, favorites, recents, restorable trash, automatic revision snapshots, block comments, and crash-safe local draft recovery with optimistic revision checks.
- **Databases.** Table, board, list, gallery, and calendar views with 16 property types (including relations, formulas, and rollups), filters, sorts, column calculations, row templates, and side/center peek.
- **Graph view.** Global and per-page link graphs with filters, force controls, and workspace growth replay.
- **Sharing & collaboration.** Per-page sharing by email (view, comment, edit), link sharing, public web publishing, and live co-editing with presence cursors.
- **Import & export.** Import from Notion Markdown & CSV exports or a connected Notion integration; export the workspace to Markdown (`.zip`) or JSON.
- **Localization & mobile.** Light/dark themes, RTL and mixed English/Arabic support, keyboard shortcuts (`⌘/`), mobile touch toolbar, and WCAG 2.2 AA checks in CI.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/database-dark.webp">
    <img src="assets/readme/database-light.webp" alt="Max database board view" width="900">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/graph-dark.webp">
    <img src="assets/readme/graph-light.webp" alt="Max graph view" width="900">
  </picture>
</p>

## MCP server

Max exposes a Streamable HTTP MCP server at `/mcp` with 204 tools generated from the same operation registry and permission checks as the web app. ChatGPT and Claude connect via OAuth; other clients authenticate with a personal access token from *Settings → Connections*:

```json
{
  "mcpServers": {
    "max": {
      "type": "http",
      "url": "https://max.wareed.io/mcp",
      "headers": { "Authorization": "Bearer max_..." }
    }
  }
}
```

Writes check `baseRevision` to prevent silent overwrites, destructive operations require `confirm: true`, and assistant actions are recorded in the activity log. See [docs/MCP.md](docs/MCP.md) for the full tool reference.

## Quick start

Run locally with zero external accounts or configuration:

```bash
git clone https://github.com/iomarsuleiman/max.git
cd max
pnpm install
pnpm dev
```

Open `http://localhost:3000`. Without Clerk and Convex environment variables, Max runs in local mode and stores data in `.max-data/`.

For a hosted deployment using [Clerk](https://clerk.com), [Convex](https://convex.dev), and [Vercel](https://vercel.com), follow [docs/SETUP.md](docs/SETUP.md).

### Scripts

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start Next.js dev server (local mode if cloud keys are unset) |
| `pnpm convex:dev` | Run the Convex dev backend |
| `pnpm build` / `pnpm start` | Build and run in production mode |
| `pnpm check` | Run ESLint, TypeScript (`app` + `convex`), Vitest, and backup tests |
| `pnpm e2e` | Run Playwright tests against a production build |
| `pnpm mcp:docs` | Regenerate the tool table in `docs/MCP.md` |
| `pnpm covers:fetch` | Download public-domain cover assets |

## Stack & layout

- **Frontend:** Next.js 16, React 19, TypeScript, Tailwind CSS
- **Editor:** BlockNote + Yjs
- **Backend & auth:** Convex (cloud) or local JSON store; Clerk for authentication
- **MCP:** `@modelcontextprotocol/sdk` over Streamable HTTP

```text
app/                 Next.js routes (workspace, auth, public pages, /mcp, local API)
components/editor/   BlockNote editor integration
components/          Workspace shell, pages, databases, graph, settings, UI primitives
convex/              Convex schema, adapter, and authenticated dispatcher
lib/domain/          Shared operation registry and domain logic (UI + MCP)
lib/server/          Local storage engine, MCP server, and server runner
lib/import/          Notion export parser
tests/               Unit, backup, and Playwright E2E tests
```

## Documentation

[Setup](docs/SETUP.md) · [Architecture](docs/ARCHITECTURE.md) · [MCP](docs/MCP.md) · [Design](docs/DESIGN.md) · [Performance](docs/PERFORMANCE.md) · [Roadmap](docs/ROADMAP.md) · [Notion import](docs/NOTION.md) · [Local backup](docs/LOCAL_BACKUP.md)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), [SECURITY.md](SECURITY.md), and [SUPPORT.md](SUPPORT.md).

## License

Code is licensed under the [MIT License](LICENSE). Third-party dependencies retain their own licenses. The Max and Wareed names and logos are not covered by the MIT license; see [assets/README.md](assets/README.md).
