<p align="center">
  <img src="assets/max-icon.svg" width="88" height="88" alt="Max">
</p>

<h1 align="center">Max</h1>

<p align="center"><b>Your notes, pages and databases. Private by default.</b><br>
A calm personal workspace with a block editor, personal databases and templates,<br>
and a built-in MCP server so ChatGPT, Claude and other assistants can work in it when you allow it.</p>

<p align="center">
  <a href="https://max.chaos.fail"><b>Open Max</b></a> ·
  <a href="#run-it-yourself">Run it yourself</a> ·
  <a href="docs/MCP.md">Connect an assistant</a> ·
  <a href="docs/RELEASE_NOTES.md">Release notes</a>
</p>

<p align="center">
  <a href="https://github.com/iomarsuleiman/max/actions/workflows/ci.yml"><img src="https://github.com/iomarsuleiman/max/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License: AGPL-3.0"></a>
  <a href="docs/MCP.md"><img src="https://img.shields.io/badge/MCP%20tools-204-7c3aed" alt="204 MCP tools"></a>
  <img src="https://img.shields.io/badge/Next.js-16-black" alt="Next.js 16">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/page-dark.webp">
    <img src="assets/readme/page-light.webp" alt="A Max page with a nebula cover, a tip callout, a to-do list and a timeline table, with the page tree in the sidebar." width="900">
  </picture>
</p>

Max is for the notes you keep for yourself: plans, journals, reading lists, projects. Pages nest
as deep as you need, databases live inside pages, and every change is kept in page history.
Nothing is shared until you share it, and assistants only see your workspace through tools you
connect and can revoke.

| Built-in MCP tools | Database views | Gallery templates | Accounts needed to try it locally |
| --- | --- | --- | --- |
| 204 | 5 | 22 | 0 |

## Features

### Write

- **The Chaos block editor.** Headings, to-dos, toggles, callouts, quotes, tables, code with
  highlighting, math (KaTeX), Mermaid diagrams, images, YouTube with watch ranges, bookmarks, a
  table of contents, `@` page and date mentions, multi-column layouts, inline and linked databases,
  embeds (Figma, Loom, Vimeo, Maps, CodePen and more) and file, audio and video uploads up to 50 MB.
  `/` opens the command menu, Markdown shortcuts work as you type, and paste from Word, Google Docs
  and Notion comes in clean.
- **Pages inside pages.** A sidebar tree you reorder and nest by dragging or with ⌥⇧ + arrows,
  favorites, recents, a restorable trash, "Move to…", and readable addresses
  (`/p/video-pipeline-<id>`) that follow renames. Max opens where you left off.
- **Saving you can trust.** Status that tells the truth (Saving, Saved, Offline, Not saved,
  Changed elsewhere), drafts kept on the device until the server confirms them, recovery after a
  crash, and revision checks so nothing silently overwrites a newer edit.
- **History and comments.** Snapshots every 10 minutes and before every assistant edit, with
  preview and one-click restore. Private comments on a page or a single block.

### Organize

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/database-dark.webp">
    <img src="assets/readme/database-light.webp" alt="A Tasks database on a board grouped by status, with priority tags on each card." width="900">
  </picture>
</p>

- **Personal databases.** Table, board, list, gallery and calendar views. Text, number, select,
  multi-select, status, checkbox, date, URL, email, phone, relation, formula, rollup, and created
  and edited time. Filters, sorts, search, column calculations, drag to reorder rows and to move
  cards between columns and calendar days, and row templates.
- **Templates.** A gallery of 22 (projects and tasks, software development, video projects,
  meeting notes, reading list, content calendar, journal, weekly planner, wiki, forms, dashboards
  and more), plus your own page and row templates with `{{today}}` placeholders.
- **Peek and shortcuts.** Open rows in a side or center peek, step through them with ⌥↑ and ⌥↓,
  and use a keyboard shortcut for every action (⌘/ lists them).

### See how it connects

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/graph-dark.webp">
    <img src="assets/readme/graph-light.webp" alt="Graph view: every page as a dot, with lines for links between them." width="900">
  </picture>
</p>

- **Graph view.** An Obsidian-style graph of every page and how they link, a local graph per page,
  an animated replay of your workspace growing, hover previews, filters, tunable forces, and a
  keyboard-friendly list.

### Share when you want to

- **Sharing, like Notion.** Share a page by email to edit, comment or view (sub-pages included),
  open it to anyone signed in with the link, or publish it to the web. Shared pages are edited
  live, with everyone's named cursors and faces of who else is there.
- **Import and export.** Bring in Notion "Markdown & CSV" exports (nesting, databases with
  inferred column types, rows, links and images) or copy straight from a connected Notion
  integration. Export everything as Markdown (.zip) or JSON at any time.

### Work with your assistant

Max has a remote MCP server at `/mcp` with **204 tools** that mirror every action in the app,
through the same service layer and permission checks. ChatGPT and Claude connect with OAuth;
other clients use a personal access token from *Settings → Connections*.

```json
{
  "mcpServers": {
    "max": {
      "type": "http",
      "url": "https://max.chaos.fail/mcp",
      "headers": { "Authorization": "Bearer max_…" }
    }
  }
}
```

Destructive tools need confirmation, writes check revisions so they never overwrite a newer
edit, and everything an assistant does shows in the activity log. See [docs/MCP.md](docs/MCP.md)
for the full tool list.

### Made to be used every day

<img align="right" src="assets/readme/mobile-light.webp" width="220" alt="Max on a phone: the same page with its cover, callout and to-do list.">

- **Light and dark** themes, tuned separately.
- **On your phone:** a keyboard-aware touch toolbar, larger touch targets and a mobile drawer.
- **Your own look:** emoji, Lucide icons in ten colors or your own image as icons; covers from
  The Met, NASA and the James Webb telescope, or your own, which you drag to reposition; fonts,
  density and full-width pages.
- **For everyone:** RTL and mixed English and Arabic text, and WCAG 2.2 AA checks in CI.
- **A little play:** a membership card you can restyle and export as PNG, a draggable butterfly,
  and an optional offline Paper hop game.

<br clear="right">

## Run it yourself

Max runs on your machine with no accounts at all:

```bash
git clone https://github.com/iomarsuleiman/max.git
cd max
pnpm install
pnpm dev
```

Open http://localhost:3000. Without Clerk and Convex keys, Max runs as one private workspace
stored in `.max-data/`. Local mode is for development and self-hosting.

For the hosted setup, Max uses [Clerk](https://clerk.com) for accounts and
[Convex](https://convex.dev) for data, deployed on [Vercel](https://vercel.com). The full
checklist is in [docs/SETUP.md](docs/SETUP.md).

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run the app (local mode unless cloud keys are set) |
| `pnpm convex:dev` | Run the Convex backend against your dev deployment |
| `pnpm build` / `pnpm start` | Production build and server |
| `pnpm lint` · `pnpm typecheck` · `pnpm test` | Checks (ESLint, TypeScript for app and Convex, Vitest) |
| `pnpm e2e` | Playwright journeys (desktop and mobile) against a production build |
| `pnpm mcp:docs` | Regenerate the MCP tool table in docs/MCP.md |
| `pnpm covers:fetch` | Download public-domain cover images (The Met, NASA, James Webb) |

## How it's built

| Part | Built with |
| --- | --- |
| App | Next.js 16, React 19, TypeScript |
| Editor | The Chaos block editor, built on BlockNote |
| Data | Convex in the cloud, JSON files in local mode |
| Accounts | Clerk |
| Assistants | MCP over Streamable HTTP, generated from the same operation registry as the app |

```
app/                 Routes: workspace, auth, public pages, /mcp, local API
components/editor    The Chaos block editor adapted for Max
components/…         Workspace shell and sidebar, page view, databases, settings, import, graph, UI kit
convex/              Schema, database adapter and the authenticated dispatcher
lib/domain/          Every operation (pages, documents, blocks, databases, templates, import/export, settings, tokens)
lib/server/          Local store, MCP server and server-side runner
lib/import/          Notion export parser
tests/unit · e2e     Vitest domain tests and Playwright journeys
```

## Documentation

[Setup](docs/SETUP.md) · [Architecture](docs/ARCHITECTURE.md) · [MCP](docs/MCP.md) ·
[Design](docs/DESIGN.md) · [Performance](docs/PERFORMANCE.md) · [Roadmap](docs/ROADMAP.md) ·
[Notion import](docs/NOTION.md) · [Local backup](docs/LOCAL_BACKUP.md)

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first, and
[SECURITY.md](SECURITY.md) to report a vulnerability privately. Everyone taking part follows the
[Code of Conduct](CODE_OF_CONDUCT.md). For help, see [SUPPORT.md](SUPPORT.md).

## License

[AGPL-3.0-or-later](LICENSE). The editor is adapted from the Chaos project (same license).
Third-party libraries keep their own licenses; the multi-column editor package
(`@blocknote/xl-multi-column`) is GPL-3.0, which is compatible with AGPL-3.0. The Max logo is not
covered by the code license; see [assets/README.md](assets/README.md).
