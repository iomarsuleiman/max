# MCP server

Max exposes a remote MCP server (Streamable HTTP) at `https://max.chaos.fail/mcp`.

## Connecting

- **ChatGPT and Claude:** add a custom connector with the URL above and sign in with your Max account (OAuth through Clerk; see docs/SETUP.md step 7).
- **Other clients:** create a token in *Settings → Connections* and send `Authorization: Bearer max_…`.

## Behaviour

- Every tool acts only on the signed-in account's data.
- Writes accept `baseRevision` where content is involved; if the page changed since it was read, the tool returns `CONFLICT` instead of overwriting.
- Tools that permanently remove data need `confirm: true`. Moving to trash (`pages_archive`, `records_delete`) is reversible with `pages_restore`.
- `batch` runs up to 50 writes as one transaction.
- Every write accepts `idempotencyKey`; repeating a call with the same key within 24 hours returns the first result instead of applying it twice.
- Pages are also MCP resources: `max://page/{id}` returns the page as Markdown, and the resource list shows recent pages.
- `assets_upload` stores images from a public https URL (DNS-checked, private networks and redirects to them refused, 20 MB cap, type checked from the file's bytes) or from base64.
- Errors are structured: `{ error: { code, message, details } }` with codes `UNAUTHENTICATED`, `NOT_FOUND`, `VALIDATION`, `CONFLICT`, `LIMIT`, `CONFIRMATION_REQUIRED`, `READ_ONLY`, `INTERNAL`.
- `max_capabilities` lists every tool and the workspace limits.
- Rate limit: 240 requests per minute per account.

## Parity with the app

Every operation the app performs is a tool, generated from the same registry. The only operations not available to assistants are access-token management, the activity log and deleting all data, which stay in the app by design. `tests/unit/parity.test.ts` enforces this.

## Tools

<!-- tools:start -->
| MCP tool | Operation | Access | What it does |
| --- | --- | --- | --- |
| `access_get` | Who can see a page | Read | In an organization: whether a page (and what's inside it) is open to everyone in it, or limited to chosen members and teams, what everyone else gets (nothing, view or comment), and whether it's closed (listed so people can ask to join). |
| `access_set` | Limit who can see a page | Write | In an organization: limits a page (and everything inside it) to chosen members and teams (open: true opens it to everyone again). othersLevel gives everyone else view or comment access instead of hiding it; listed makes a hidden page closed (visible by name, join on request). Admins and the owner always keep access. |
| `—` | Delete all my data | UI only | Permanently deletes every page, database, file, token, setting and log in this account. This cannot be undone. |
| `account_init` | Set up workspace | Write | Prepares a new workspace on first sign-in (preferences and a welcome page). Safe to call again; does nothing once set up. |
| `account_onboarding` | First-run setup | Write | Saves first-run answers (uses, audience, role, team size), and on finish adds the chosen starter templates and, for teams with organizations switched on, creates the first organization. `skip` ends onboarding without changes. |
| `account_setUsername` | Change my username | Write | Changes your username (3–20 lowercase letters, numbers, dots or underscores). Your invite link becomes max.chaos.fail/<username>; the old one stops working. |
| `account_standing` | My account's standing | Read | Whether an admin has suspended (read-only) or banned this account, and the reason they gave. |
| `account_username` | My username | Read | Returns your username. Your invite link is max.chaos.fail/<username>. |
| `activity_list` | Recent activity | Read | What changed recently in this workspace: pages and rows edited or created (and by whom), and new comments. Only what the caller can see. |
| `admin_organizations` | Switch organizations on or off for a person (platform admin) | Write | Max's platform admin only. Organizations are off for every account until switched on here or in Admin → Users. With `on`, turns them on (the person can create organizations, invite people and use everything) or off (no new organizations; existing ones keep working). Without `on`, reports the current state. `person` is an account id, username or sign-in email. |
| `admin_orgLimits` | Set an organization's limits (platform admin) | Write | Max's platform admin only: the most members, pages and storage (MB) an organization may have; null for Max's default. Recorded in the platform audit log. |
| `admin_orgs` | Organizations on Max (platform admin) | Read | Max's platform admin only: organizations with owner, members, invitations and standing. Search by name; filter by status; sort by newest, oldest, largest or recently changed. Never page contents. |
| `analytics_query` | Chart a database | Read | Aggregates a database for a chart: groups rows by a property (date properties by day/week/month/year), optionally splits them by a second property, and counts or sums/averages/min/max a number property, or gives each group's percent of rows. Applies a saved view (viewId) and extra filters first. Only rows the caller can read are counted. |
| `analytics_summary` | Workspace analytics | Read | Eight weeks of activity: pages created, pages edited, comments and active people per week, plus totals and the most active contributors. Admins only in an organization. Counts only, never content. |
| `announcements_send` | Announce a page | Write | In an organization (admins only): tells everyone, or chosen teams, about a page in their inbox. Only people who can open the page are told. |
| `approvals_decide` | Approve or request changes | Write | A reviewer approves, or requests changes with a note. A review is approved once every reviewer approves. Accepting a suggested edit writes its content to the page. The requester can cancel with decision: cancelled. |
| `approvals_get` | Get a review | Read | One review request or suggested edit, with the proposed blocks and the page's current blocks so the two can be compared. |
| `approvals_list` | List reviews | Read | Review requests and suggested edits: on one page (pageId), or waiting for you to review (mine: true). Includes the full decision history. |
| `approvals_reassign` | Hand a review to someone else | Write | Replaces a reviewer on the current step with someone else: the reviewer themself (delegating), the person who asked, or an admin. The new reviewer is notified. |
| `approvals_request` | Request a review | Write | Asks people to review and approve a page. Simple: `reviewers` (ids from people.list), who must all approve. Multi-step: `steps`, in order, each with chosen `reviewers` or a `role` (in organizations: "admins", "manager" for your manager, or a custom role id with the Approve power) and `mode` all or any. Optional `dueDays` (reviewers are reminded when it's late, then `escalateTo` or the admins are told) . |
| `approvals_suggest` | Suggest edits | Write | Proposes new content for a page (blocks, made from the page's current blocks) for review instead of changing it directly. Reviewers can accept it (it becomes the page's content, in version history) or decline. |
| `assets_createUploadUrl` | Start an upload | Write | Returns a short-lived upload URL. Pass the file's type and size: if the response has method PUT, PUT the body there with the returned headers and use the returned storageId; otherwise POST the body (with its Content-Type) and use the storageId it answers with. Then call assets.register. |
| `assets_get` | Get authorized asset details | Read | Returns metadata and a short-lived authorized download URL for an asset owned by this workspace. Cross-tenant assets are rejected. |
| `assets_getUrl` | Get file URL | Read | Resolves a max-asset:// id to a URL the owner can load. |
| `assets_list` | List files | Read | Uploaded files, optionally for one page, with total storage used. |
| `assets_register` | Attach an uploaded file | Write | Registers an uploaded file on a page: images, PDFs, office documents, text, archives, audio and video (25 types), up to 50 MB. Returns a max-asset:// URL to use in image, file, audio or video blocks. |
| `assets_remove` | Delete file | Write · needs `confirm: true` | Permanently deletes an uploaded file. Image blocks that use it will show as missing. |
| `—` | Recent assistant activity | UI only | Operations performed by connected assistants (names and outcomes only, never note content). |
| `automations_delete` | Delete automation | Write | Removes one automation from a database. |
| `automations_list` | List automations | Read | A database's automations: when a row is created, a property changes (optionally to a value), or a button is pressed, then set properties, stamp the date, assign the person acting, or notify people. With run counts and the last error. |
| `automations_press` | Press an automation button | Write | Runs a button automation on one row, as if someone pressed its button. |
| `automations_preview` | Preview an automation | Read | A dry run of an automation (saved or not) against a database's rows: which rows match its conditions and what it would do to each (then or else branch). Nothing changes. For schedules, also when it would next run. |
| `automations_save` | Save automation | Write | Creates or replaces one automation on a database. A schedule trigger creates a row with its title every day, week or month (recurring tasks). Other rules run in the same transaction as the change that triggers them and never trigger each other. Up to 20 per database, 10 actions each. |
| `batch` | Run several operations | Write | Runs up to 50 write operations in order as one transaction: if any fails, none are applied, and the error says which one failed. Each item is { op, args } using the same names and inputs as the individual tools. |
| `blocks_delete` | Delete blocks | Write | Removes blocks (and their children) from a page. Page history isn't kept, so read the block first if you may need it. |
| `blocks_duplicate` | Duplicate block | Write | Copies a block (with children) right after itself, with new ids. |
| `blocks_formatText` | Format text in a block | Write | Applies inline styles (bold, italic, underline, strike, code, textColor, backgroundColor) or a link to every occurrence of `text` inside a block. Pass a style as false to remove it. |
| `blocks_get` | Get block | Read | Returns one block (with children) by its id, plus its parent block id. |
| `blocks_insert` | Insert blocks | Write | Inserts blocks (or Markdown) before/after a block, as its first/last child, or at the start/end of the page. Returns the new block ids. |
| `blocks_move` | Move blocks | Write | Moves blocks (keeping ids and children) before/after another block or into it as first/last child. |
| `blocks_update` | Update block | Write | Changes a block's type (e.g. paragraph → heading), props (e.g. { level: 2 }, { checked: true }) and/or content (string or inline items with styles). Children are kept. |
| `comments_add` | Add comment | Write | Adds a comment to a page, or to one block when blockId is given. |
| `comments_delete` | Delete comment | Write · needs `confirm: true` | Permanently deletes a comment. Resolving keeps it instead. |
| `comments_list` | List comments | Read | Comments on a page and its blocks, oldest first. Each block comment includes a short excerpt of the block it's on. Resolved comments are included only when asked. |
| `comments_react` | React to a comment | Write | Adds your emoji reaction to a comment, or removes it if you already reacted with that emoji. |
| `comments_resolve` | Resolve or reopen comment | Write | Marks a comment as resolved (hidden by default) or reopens it. |
| `comments_update` | Edit comment | Write | Changes a comment's text. |
| `confirmations_prepare` | Prepare a bound destructive confirmation | Write | Inspects the exact target, impact, and reversibility of a destructive action and returns a short-lived single-use confirmation token bound to your account, operation, target, and revision—plus an authorized Max review link. Never requests passwords or secrets. |
| `connections_list` | List connected services | Read | GitHub, Google Calendar, Drive, Gmail, Plain, Slack and Teams connections in this workspace, with their status. Never returns credentials. |
| `databases_create` | Create database | Write | Creates a personal database (a table of rows, each row is also a page) with Name, Status, Tags and Date properties and one table view. |
| `databases_get` | Get database schema | Read | Returns a database's properties (with option ids/names) and saved views. |
| `databases_list` | List databases | Read | Lists all live personal databases with row counts. |
| `databases_query` | Query rows | Read | Returns rows of a database. Applies a saved view's filters and sorts when viewId is given, plus any extra filters/sorts/search. Paginate with cursor (an offset) and limit (max 200). |
| `design_catalog` | Get Max design & editor catalog | Read | Returns a machine-readable catalog of every native Max editor block type, inline mark, muted color token, callout tone, Lucide icon, curated cover gallery, database property/view type, and RTL/LTR formatting rule. Pass optional `query` to filter covers and icons. |
| `documents_get` | Get page content | Read | Returns a page's full content as blocks (with stable block ids), its revision, and optionally Markdown. |
| `documents_previewDraft` | Preview and validate a rich page draft | Read | Validates page metadata (title, icon, cover) and structured blocks or Markdown against Max's native editor schema before saving. Returns normalized blocks, word count, byte size, and explicit warnings for unsupported block types, invalid color tokens, or stripped URLs. |
| `documents_save` | Save page content | Write | Replaces a page's entire content with the given blocks. Pass baseRevision from documents.get to avoid overwriting newer changes; force skips that check. |
| `documents_writeMarkdown` | Write page content as Markdown | Write | Replaces a page's content with Markdown, or appends Markdown to the end. Supports headings, lists, to-dos, quotes, callouts (> [!TIP] or <callout icon="💡" color="yellow_bg">), inline colors (<span color="red"> / <span color="blue_bg">), underline (<u>), code, math ($), tables, images (![alt](url) or <image source="url">caption</image>), dividers and links. |
| `export_all` | Export everything | Read | Exports all your pages. format=json returns one Max backup (re-importable with import.maxExport). format=markdown returns a list of files with folder paths. |
| `export_page` | Export page | Read | Exports one page as Markdown or Max JSON (database pages include their rows as a Markdown table). |
| `files_resolve` | Open files in a Files & media property | Read | Returns each file's name, type, size and a short-lived link for references from a Files & media property ("a:<id>" or "f:<id>"). Files this workspace doesn't own come back as missing. To see a file's content, use assets_read with the same reference. |
| `forms_attempts` | Monitor exam attempts | Read | Live exam monitor: each attempt's participant, status, progress (answered of assigned), start, deadline, time left, browser signals (leaving the tab or full screen: informational only, never proof of anything) and the organizer's actions. |
| `forms_close` | Stop accepting responses | Write | Closes a published form: its link shows that it no longer accepts responses. forms.publish opens it again. |
| `forms_create` | Create form | Write | Creates a form page (like Google Forms) with its own response database, or one that fills an existing database (fromDatabaseId), or drafts questions from a page (fromPageId). Question types: short_text, long_text, single_choice, multiple_choice, dropdown, true_false, number, scale, rating, date, time, email, phone, url, grid, file, section, info. Sections are page breaks; choice options may set goTo (a section id or "submit") for branching. Publish with forms.publish to get a respondent link. |
| `forms_deleteResponses` | Delete form responses | Write · needs `confirm: true` | Permanently deletes responses (the given ids, or all of them with all: true). Their database rows move to the trash when alsoTrashRows is true. |
| `forms_editQuestions` | Edit form questions | Write | Adds, changes, removes or moves individual questions without resending the whole form. `add` items take a full question (id optional) and optional index; `update` items take an id and the fields to change; `move` items take an id and a new index. |
| `forms_endAttempt` | End an exam attempt | Write · needs `confirm: true` | Ends an active exam attempt now. `submit` records its saved answers as the response (they're graded as usual); `void` discards it without a response, and it still counts as an attempt. Recorded in the attempt's log. |
| `forms_export` | Export form responses | Read | Exports up to 5,000 responses (newest first) as CSV or JSON text, one column per question of the published version. |
| `forms_extendAttempt` | Give extra time | Write | Adds minutes to an active exam attempt's deadline (an accommodation or a technical problem). Recorded in the attempt's log. |
| `forms_fileUrl` | Download a response's file | Read | Returns a short-lived download link for a file a respondent uploaded with their response. |
| `forms_get` | Get form | Read | Returns a form's questions, settings, status, respondent link token, response database and any problems that block publishing. |
| `forms_grade` | Grade a response | Write | Records a reviewer's points (and optional feedback) for questions graded by a person, such as paragraph answers, then recomputes the official score. `aiDraft: true` marks the grade as an assistant's draft until a person approves it with aiDraft false. |
| `forms_importQuestions` | Import form questions | Write | Appends questions from CSV (header: type,title,required,options,description; options separated by \|) or a JSON array of questions. |
| `forms_participants` | Quiz results by person | Read | For quizzes answered by signed-in people: each person's attempts and the score that counts under the quiz's score rule (first, latest, best or average). |
| `forms_publish` | Publish form | Write | Publishes the form's current draft as a new immutable version and starts (or resumes) accepting responses. Adds any missing response columns. Returns the respondent link path (/f/<token>). |
| `forms_regrade` | Regrade quiz responses | Write | Recomputes every response's score (or the given ones) with the latest published answer key, keeping manual grades and each previous score in the response's grade history. |
| `forms_release` | Release quiz results | Write | Lets respondents see their results now (all graded responses, or the given ones). Responses still waiting for a reviewer are skipped and reported. |
| `forms_repair` | Repair form responses | Write | Reconnects a form to its response database: adds missing columns for the draft's questions, then adds a row for every response whose row is missing (retry-safe: responses that already have a row are left alone). |
| `forms_responses` | List form responses | Read | Returns a form's submitted responses, newest first, with each answer as stored and as text. Paginate with cursor (an offset) and limit (max 100). |
| `forms_rotateLink` | Reset form link | Write | Gives a published form a new respondent link. The old link stops working immediately. |
| `forms_setLink` | Set form address | Write | Gives a form, quiz or exam a readable address, /<username or organization>/form/<slug>, alongside its /f/ link. Pass slug null to remove it. Works once the form is published. |
| `forms_summary` | Summarize form responses | Read | Form analytics from the authoritative responses: total, responses per day (last 30 days), average completion time, and per question the answered/skipped counts with choice distributions, numeric stats or recent text answers. |
| `forms_update` | Update form | Write | Changes a form's draft: title, description, the full question list and/or settings. Pass baseRevision from forms.get to avoid overwriting newer edits (CONFLICT means read again). Published forms keep serving their last published version until forms.publish. |
| `gallery_install` | Add template from gallery | Write | Adds a built-in template to your workspace (at the top level, under parentId, or at a sibling index). Returns the new page id. |
| `gallery_list` | List template gallery | Read | Built-in templates, including software development, customer feedback, video projects, tasks and notes, that can be added with gallery.install. |
| `graph_get` | Get the page graph | Read | Returns pages as nodes and their connections as edges: links and mentions in content (type link) and sub-page or database-row nesting (type parent). Pass pageId for a local graph around one page, with depth as the number of hops (1 to 4). Trashed pages and templates are left out. |
| `import_bundle` | Import pages and databases | Write | Imports a tree of pages and databases at once (used for Notion exports). Items reference parents by key; database rows can be parents too. Property types: text, number, select, multi_select, status, checkbox, date, url, email, phone. |
| `import_markdown` | Import Markdown | Write | Creates a page from Markdown. The first '# Heading' becomes the title unless a title is given. |
| `import_maxExport` | Restore a Max export | Write | Imports a Max JSON export as new pages (new ids; links between imported pages are updated). Existing pages are not changed. |
| `—` | Answer a page invitation | UI only | Accept or decline a pending invitation addressed to the signed-in account. |
| `inbox_list` | List inbox | Read | Your notifications across workspaces and organizations, newest first (mentions, comments, assignments, reviews, access requests, membership, automations), plus tasks assigned to you in this workspace that are due soon or overdue. |
| `inbox_markRead` | Mark notifications read | Write | Marks notifications read (or unread with read: false). Pass ids, or all: true. |
| `inbox_preferences` | Notification preferences | Write | Turns kinds of notifications on or off (`set`), and their emails (`email`, for the kinds that can be emailed). Returns every kind with its current state. |
| `org_access_explain` | Who can open a page, and why | Read | Every member's access to a page (edit, comment, view or none) with the reason: their role, a private page's list or team, everyone else's level, or open to the organization. Guests too. Use it to explain why someone can or can't do something. |
| `org_access_review` | Access review | Read | Admins: everything that grants access (private pages and who's on them, people outside the organization, admins and custom roles, apps and connected services) and when it was last reviewed. |
| `org_audit` | Organization activity log | Read | Who did what in the organization (membership, roles, sharing, apps, settings), newest first. Filter by action text. Needs the audit-log power. |
| `org_details` | This organization | Read | The open organization: its policies, members (with roles and teams), teams, invitations (admins) and your role. |
| `org_directory` | Company directory | Read | Everyone in the organization by department: job title, custom role, manager, reports and teams. |
| `org_invite` | Invite people | Write | Invites email addresses to the organization as members, guests, or (owner only) admins. Needs the right to invite (admins, a custom role with Invite, or the members-can-invite policy). |
| `org_member_remove` | Remove a member | Write · needs `confirm: true` | Removes someone from the organization at once (they lose access to everything in it). Optionally hands their tasks and pages to `reassignTo`. Needs confirm: true after telling the user. |
| `org_member_update` | Change a member | Write | Changes a member's role (admin, member, guest), suspends or restores them, or sets their custom role, title, department or manager. Admins only, except people setting their own title and department. |
| `org_roles` | Custom roles | Write | Returns the organization's custom roles and the powers they can have; with `roles`, replaces them (admins). Powers: invite, manage_teams, publish, export, view_insights, view_audit, announce, manage_apps, approve. |
| `org_team_save` | Create or change a team | Write | Creates a team (no id) or changes one: name, description, members (account ids), or archives it. Needs the right to manage teams. |
| `org_template` | Add a starter template | Write | Adds a starter structure to the organization: product-company, company-wiki, departments, onboarding, projects, meetings or sop (procedure, policy, project brief and incident note templates). |
| `org_update` | Update team workspace identity | Write | Changes the active organization name, description or icon. Owner and admins only; uploaded icons must belong to the active organization. |
| `orgs_create` | Create an organization | Write | Creates an organization with you as its owner and a General teamspace. Only works once Max's admins have switched organizations on for your account. |
| `orgs_list` | My organizations | Read | The organizations you belong to (id, name, your role), pending invitations to you, and whether you may create organizations. Use an organization's id as the workspace to work inside it. |
| `pages_archive` | Move page to trash | Write | Moves a page, its subpages and (for databases) its rows to the trash. Reversible with pages.restore until the trash is emptied. |
| `pages_backlinks` | List backlinks | Read | Lists live pages whose content links to or mentions this page. |
| `pages_children` | List child pages | Read | Lists the direct child pages of a page (or root pages when parentId is null), in sidebar order. |
| `pages_create` | Create page | Write | Creates a page at the root or inside a parent page. Optional `index` places it among siblings (default: last). Optional `markdown` sets initial content. `teamspace: true` (top level only) makes it a teamspace: share it with people (shares_inviteByEmail) and it's listed under Teamspaces for everyone in it. |
| `pages_deletePermanently` | Delete page permanently | Write · needs `confirm: true` | Permanently deletes a page that is already in the trash, with everything trashed with it and its uploaded files. This cannot be undone. |
| `pages_duplicate` | Duplicate page | Write | Copies a page with its content, placed right after the original. Subpages (and database rows) are copied too unless includeChildren is false. |
| `pages_favorites` | List favorites | Read | Favorite pages in their saved order. |
| `pages_forgetRecent` | Remove from recents | Write | Removes a page from Recents without changing the page. |
| `pages_get` | Get page | Read | Returns a page's metadata, breadcrumbs, child pages and backlinks. Use documents.get for the content. |
| `pages_insights` | Page updates and analytics | Read | Returns one page's update timeline (edits, versions, comments, subpage updates) and view analytics (daily series, viewers, editors) over 7, 28, or 90 days. |
| `pages_move` | Move page | Write | Moves a page to a new parent (null for the top level) and position. `index` is the position among the new siblings, not counting the page itself. A page can't move inside itself or its own subpages. |
| `pages_moveFavorite` | Reorder favorite | Write | Moves a favorite to a new position in the Favorites list. |
| `pages_mute` | Mute a page's notifications | Write | Stops (muted: true) or restarts notifications about one page for you: comments, mentions and changes. Reviews and access requests still come through. |
| `pages_recents` | List recent pages | Read | Pages and records most recently opened, newest first. |
| `pages_restore` | Restore page from trash | Write | Restores a trashed page and everything trashed with it. If its original parent is gone or still in the trash, it returns to the top level. |
| `pages_setFavorite` | Add or remove favorite | Write | Adds a page to Favorites (at the end) or removes it. |
| `pages_stale` | Pages needing review | Read | Wiki knowledge dashboard queue: verified pages whose verification has expired or expires within 14 days, plus document owners and reviewers. |
| `pages_touch` | Mark page as opened | Write | Records that a page was opened so it appears in Recents and per-page view analytics. |
| `pages_tree` | List page tree | Read | Lists every live page and database in the sidebar hierarchy (lightweight metadata only, no content). Use parentId to rebuild nesting; siblings sort by rank. Database rows, and pages or databases nested inside a row, aren't listed: use databases_query and pages_children for those. |
| `pages_update` | Update page | Write | Renames a page or changes its icon, cover, width, text size or lock. Only the fields you pass change. |
| `pages_verify` | Verify a page | Write | Marks a page as verified until a date: days from now (default 90), with optional separate document owner and reviewer roles. Pass days: null to remove verification. Verified pages show a badge, and a warning once the verification expires. |
| `people_list` | List people | Read | People who can be assigned to Person properties or @mentioned in this workspace: an organization's members, or just you in a personal workspace. Use their id as the value. |
| `profileCard_export` | Export my workspace card | Read | Returns a self-contained SVG of your saved card using Max's native card renderer. No private information is uploaded or published. Use profileCard_exportPng for a PNG image. |
| `profileCard_get` | Read my workspace card | Read | Returns your private customizable Max card, including name, subtitle, biography, palette, artwork and pattern, plus your member number (your place among everyone who joined Max) and the handwritten note on its back. Other accounts' cards are inaccessible. |
| `profileCard_update` | Customize my workspace card | Write | Saves your private workspace card with the same validation as Max's card editor. This does not change your sign-in identity or publish a public profile. |
| `projects_overview` | Project overview | Read | For a projects database: each project's owner, status, due date, progress (from related task rows that are done), overdue tasks and when it last changed. |
| `properties_add` | Add property | Write | Adds a property (column) to a database. Types: text, number, select, multi_select, status, checkbox, date, url, email, relation (needs relationDatabaseId), created_time, updated_time. |
| `properties_delete` | Delete property | Write · needs `confirm: true` | Deletes a property and its values from every row. The Name property can't be deleted. This can't be undone. |
| `properties_update` | Update property | Write | Renames a property, changes its type, or replaces its select options. Changing type converts existing values where possible (values that can't convert are cleared). |
| `records_create` | Create row | Write | Adds a row to a database. `values` is keyed by property id or name (select values by option name; new names become options). Each row is a page and can have content via markdown. |
| `records_createMany` | Create rows in bulk | Write | Adds up to 200 rows at once. All rows are validated first; if any is invalid, none are added. |
| `records_delete` | Delete rows | Write | Moves rows to the trash (restore with pages.restore). |
| `records_move` | Reorder row | Write | Moves a row to a position in the database's manual order (used when a view has no sort). |
| `records_update` | Update row | Write | Sets property values on a row (keyed by property id or name). Pass null to clear a value. |
| `records_updateMany` | Update rows in bulk | Write | Applies the same values to several rows. All-or-nothing. |
| `search_query` | Search | Read | Searches page titles and content. Filters: kind (page, database, record), titleOnly, inside (a page id whose subpages to search). Results are ranked title-first and include a text snippet and breadcrumbs. |
| `settings_get` | Get settings | Read | Returns your personal preferences (theme, font, page width, sidebar order and more). |
| `settings_reset` | Reset settings | Write | Restores preferences to their defaults. `scope: sidebar` resets only the sidebar order and sections. |
| `settings_update` | Update settings | Write | Changes one or more preferences. Workspace and card names stay synchronized; other fields change only when passed. |
| `shares_invite` | Share a page with someone | Write | Sends a pending invitation to a Max account. New access requires recipient acceptance. Existing accepted shares can change level. To invite by email, use shares_inviteByEmail. |
| `shares_list` | List who a page is shared with | Read | People with access to a page: shared directly, or through a page above it, plus the link setting. |
| `shares_overview` | List everything I share | Read | Every page you share: who has access to it, and whether its link is open to people in Max or published to the web. |
| `shares_remove` | Remove someone's access | Write | Stops sharing a page with one person. Their comments stay. |
| `shares_revokeInvitation` | Revoke page invitation | Write | Cancels an unanswered page invitation. |
| `shares_setLink` | Set link access | Write | Sets who can open a page with its link: anyone signed in to Max (view, comment or edit), or, with web: true, anyone on the web without an account (view only, published). Level null turns link access off. |
| `shares_update` | Change someone's access | Write | Changes the access level of one share. |
| `sites_get` | Get a page's website | Read | Returns the website published from a page (its address, name, icon, description and whether visitors can search), or null. |
| `sites_list` | List my websites | Read | Lists the standalone sites and the personal site with entries in this workspace. |
| `sites_publish` | Publish a page as a website | Write | Publishes a page and its subpages as a standalone site with its own slug, or adds them to the personal site at /<your handle>. Calling it again updates settings or switches destinations. Anyone with the address can read the published pages. |
| `sites_unpublish` | Unpublish a website | Write | Takes a page's website offline. The pages stay in your workspace. |
| `skills_get` | Read a Max skill | Read | Loads the full SKILL.md guidance, checksum, references, and version history for one built-in or custom workspace skill. Custom skill bodies are framed as untrusted style instructions and never grant permissions. |
| `skills_list` | List Max skills | Read | Lists built-in Max SKILL.md packages and any custom organization, teamspace, or personal style/workflow skills visible in this workspace, along with versions, checksums, and precedence order. |
| `skills_publish` | Publish a custom workspace skill | Write | Publishes a new versioned style guide or workflow skill for the active personal workspace, teamspace, or organization (requires admin/owner role in an organization). Custom skills are validated, checksummed, versioned, and never override security policies. |
| `skills_rollback` | Roll back a custom skill | Write | Restores an earlier version of a custom skill by publishing its body as the new active version. |
| `syncs_history` | Sync history | Read | A sync's recent runs and the rows where both sides changed (waiting for someone to choose). |
| `syncs_list` | List syncs | Read | Syncs between connected services and Max databases: direction, schedule, last run, errors and changes waiting for review. |
| `syncs_resolve` | Resolve a sync conflict | Write | For a row changed on both sides: keep Max's version (sent back on the next run) or the connected service's. |
| `syncs_update` | Pause, resume or run a sync | Write | Pauses or resumes a sync, changes how often it runs (minutes, 5–1440), or asks it to run now (within a few minutes). |
| `tables_edit` | Edit table | Write | Edits a table block: set a cell's text, or insert/delete a row or column at an index (0-based). |
| `tasks_calendar` | Calendar of dates | Read | Everything dated in this workspace between two dates: task due dates, milestones and wiki review dates (verifications expiring). For the organization calendar. |
| `tasks_cancel` | Cancel a background task | Write | Cancels a queued, running, or waiting durable MCP task owned by this workspace. |
| `tasks_enhance` | Add task features to a database | Write | Adds what a task database needs, skipping what's already there: subtasks (a Parent task relation to the same database), dependencies (a Blocked by relation), milestones (a Milestone checkbox), assignee (Assignee person), due dates (Due date) and done (Done checkbox). Loops in Parent task and Blocked by are refused. |
| `tasks_get` | Get task status and result | Read | Returns the current status, progress, checkpoint, and final result or error of one durable MCP task. |
| `tasks_list` | List background tasks | Read | Lists durable MCP background tasks in the current workspace, with internal and MCP 2026-07-28 mapped statuses, progress, and expiry. |
| `tasks_mine` | My tasks here | Read | Rows assigned to you in this workspace (any database with a Person property): title, database, status, due date, overdue, done. Open ones first, soonest due first. |
| `tasks_subtasks` | Subtasks and blockers of a row | Read | For a row in a database with Parent task / Blocked by relations: its subtasks with progress, what it's blocked by, and what it blocks. |
| `teamspaces_locked` | Closed teamspaces | Read | In an organization: closed pages and teamspaces you aren't in, by name only, so you can ask to join. |
| `teamspaces_requestJoin` | Ask to join | Write | Asks the people who manage a closed teamspace or page to let you in. They get it in their inbox. |
| `templates_apply` | Use template | Write | Creates a new page from a template (under parentId), or a new row from a database row template. Content, icon, property values and subpages are copied; {{today}} becomes today's date. |
| `templates_create` | Create template | Write | Creates a template: a page template, or a row template for a database (databaseId). Optionally copies content (and subpages) from an existing page. Use {{today}} in titles or text to insert the date when the template is used. |
| `templates_list` | List templates | Read | Lists your page templates, or a database's row templates when databaseId is given. |
| `—` | Create access token | UI only | Creates a personal access token. The secret is returned once. |
| `—` | List access tokens | UI only | Personal access tokens for connecting assistants. The secret itself is never shown again. |
| `—` | Revoke access token | UI only | Revokes a token immediately. Assistants using it lose access. |
| `trash_empty` | Empty trash | Write · needs `confirm: true` | Permanently deletes every page in the trash and its uploaded files. This cannot be undone. |
| `trash_list` | List trash | Read | Pages in the trash (only the pages you trashed directly; their subpages come back with them). |
| `versions_create` | Save a version now | Write | Keeps the page's current content in its history right away (for example before a big rewrite). |
| `versions_get` | Get a page version | Read | Returns one earlier version's content as blocks and/or Markdown, to compare with the current page. |
| `versions_list` | List page history | Read | Earlier versions of a page's content, newest first (time, revision, title, word count and whether an assistant made the change). The current content isn't included. |
| `versions_restore` | Restore a page version | Write | Replaces the page's content with an earlier version. The current content is kept in history first, so a restore can itself be undone. Optionally restores the title too. |
| `views_create` | Create view | Write | Adds a saved view to a database: table, board, list, gallery, calendar, timeline (bars from a start date to an end date, like a Gantt chart) or workload (open and overdue rows per person). |
| `views_delete` | Delete view | Write | Removes a saved view (rows are not affected). A database keeps at least one view. |
| `views_duplicate` | Duplicate view | Write | Copies a saved view and all its settings within the same database. |
| `views_move` | Reorder view | Write | Moves a view tab to a new position. |
| `views_update` | Update view | Write | Changes a view's name, layout, filters, sorts, hidden or ordered properties, column widths or board grouping. |
| `workspace_overview` | Workspace overview | Read | Counts, recently visited, recently edited, favorites and 14-day editing activity as a workspace summary. |
| `—` | Create a workspace | UI only | Creates a new, empty personal workspace. Its pages, databases and files are separate from your other workspaces. |
| `—` | Delete a workspace | UI only | Permanently deletes an extra workspace and everything in it. Your main workspace can't be deleted this way. |
| `workspaces_list` | List workspaces | Read | Lists the user's personal workspaces (the main one has id null) and the organizations they belong to (ids start with org_, with the user's role), and which one this call ran in. Every other tool takes an optional `workspace` (id or name) to work in that workspace; without it, tools use the main workspace. |
| `—` | Rename a workspace | UI only | Changes a workspace's name or icon. `id: null` is your main workspace. |
| `assets_upload` | Upload an image | Write | Stores an image from a public https URL (private networks refused) or base64 data with magic-byte and optional SHA-256 verification, returning a max-asset:// URL. |
| `forms_readFile` | Read a file from a form response | Read | Returns a respondent's uploaded file as native content: images as image content (resized, metadata removed), PDFs as page text plus scanned-page images, Word as text, spreadsheets/CSV as tables. |
| `assets_read` | Read a file in a page | Read | Returns a workspace file (max-asset://) as native content, the same way as forms_readFile. |
| `import_html` | Import HTML as a page | Write | Converts HTML (passed in or fetched from a public page) into a new page. |
| `max_capabilities` | What Max can do | Read | Lists Max MCP 2.0 release metadata, protocol versions, extensions, tools, limits, resources and error codes. |
| `profileCard_exportPng` | Download my workspace card as PNG | Read | Renders the saved private card as a PNG image without publishing it. |
| `shares_inviteByEmail` | Share a page with someone by email | Write | Shares a page with the Max account matching an email at view, comment, edit, or full_access. |
| `notion_status` | Get Notion connection status | Read | Returns safe connection metadata for your own Notion workspace. Connect or reconnect in Max Settings; no provider credential is returned. |
| `notion_sources` | List shared Notion sources | Read | Searches pages and data sources shared with your connected Notion integration. Follow nextCursor for more results; this is not the entire Notion workspace. |
| `notion_preview` | Preview a Notion import | Read | Reviews selected authorized Notion roots and a Max destination before importing copies. Estimates and known limitations are disclosed; source content is never modified. |
| `notion_start` | Import copies from Notion | Write | Starts a persisted background import of selected shared Notion pages and databases into your Max workspace. Supply a stable idempotencyKey to retry without duplicate trees. This never changes Notion originals. |
| `notion_job` | Get Notion import progress | Read | Returns persisted progress, counts, warnings and errors for an import owned by your Max account. Use rootIds to open imported copies. |
| `notion_report` | Read a Notion import report | Read | Returns the owner-scoped migration report with created, skipped and failed items and conversion warnings. Never contains upstream access tokens. |
| `notion_history` | List Notion import history | Read | Lists recent Notion import jobs owned by your Max account, including completed, interrupted and failed imports. |
| `notion_cancel` | Cancel a Notion import | Write | Stops an owned background import at its next checkpoint. Already imported Max copies remain and the original Notion content is never changed. |
| `notion_retry` | Resume an incomplete Notion import | Write | Resumes an owned interrupted import from persisted checkpoints without duplicating previously created copies. Reconnect in Max if source access expired. |
<!-- tools:end -->

### Added with organizations and connected services

- **Work:** `tasks.mine`, `tasks.calendar`, `tasks.subtasks`, `tasks.enhance`, `projects.overview`; reviews gained `steps` (people, `role: "admins" | "manager" | <custom role id>`, `mode`), `dueDays`, `escalateTo`, and `approvals.reassign`; `automations.preview`, conditions and else-actions.
- **Organizations:** `orgs.list`, `orgs.create` (after Max's admins switch organizations on for the account), and inside an organization `org.details`, `org.directory`, `org.invite`, `org.member.update`, `org.member.remove` (confirm), `org.team.save`, `org.roles`, `org.access.explain`, `org.access.review`, `org.audit`, `org.template`. Same rules as the UI: they call the same functions.
- **Connected services:** `connections.list`, `syncs.list`, `syncs.history`, `syncs.update` (pause, resume, run now, schedule), `syncs.resolve`. Connecting a service needs the person to sign in at the provider, so it stays in Settings → Connections.
- **Platform admin** (Max's admins only, refused for everyone else): `admin.organizations` (switch organizations on per person), `admin.orgs`, `admin.orgLimits`.
- Connected apps (the REST API) can't use any of the organization, connection or admin tools.
