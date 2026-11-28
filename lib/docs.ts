/**
 * Max's public guides (/docs). Plain data, rendered by app/docs: each guide is a list of sections
 * with paragraphs, numbered steps, bullet lists or code. Keep them true to what Max does today.
 */
export type Block = { p: string } | { steps: string[] } | { list: string[] } | { code: string };
export interface Guide {
  slug: string;
  title: string;
  summary: string;
  group: "Start" | "Work together" | "Organizations" | "Publish and connect" | "Admin and security";
  sections: { h: string; id?: string; body: Block[] }[];
}

export const GUIDES: Guide[] = [
  {
    slug: "getting-started",
    title: "Getting started",
    summary: "Pages, sub-pages, the editor, databases and finding anything again.",
    group: "Start",
    sections: [
      { h: "Pages and the editor", body: [{ p: "Everything in Max is a page. Pages nest inside pages, and each one has a rich editor: type / for blocks (headings, to-dos, tables, callouts, code, math, diagrams and more), @ to link another page, and drag the ⋮⋮ handle to move blocks." }, { list: ["Your changes save as you type and are kept on this device if you go offline.", "Every page keeps a version history you can restore from (page menu → Page history).", "Trashed pages can be restored until the trash is emptied."] }] },
      { h: "Databases", body: [{ p: "A database is a page of rows with properties: text, numbers, selects, status, dates, checkboxes, people, relations, formulas and rollups. Show it as a table, board, list, gallery or calendar, with filters, sorts and saved views. Each row is a page of its own." }] },
      { h: "Find anything", body: [{ steps: ["Press ⌘K (Ctrl+K) to search titles and content.", "Type an action instead, like “New page”, “Open graph view” or “Go to Acme”, to run it.", "Open the graph view from the sidebar to see how pages link to each other."] }] },
      { h: "Workspaces", body: [{ p: "Keep separate areas of your life apart with personal workspaces, and work with others in organizations. Switch from the workspace menu at the top of the sidebar, the icons at its foot, ⌃1–9 (Alt+1–9 on Windows), or Shift + scroll over the sidebar." }] },
    ],
  },
  {
    slug: "forms-and-quizzes",
    title: "Forms, quizzes and exams",
    summary: "Collect answers in a database, grade quizzes on the server and run timed exams.",
    group: "Start",
    sections: [
      { h: "Make a form", body: [{ steps: ["Open Templates and pick a form (feedback, bug reports, registration, applications, polls and more), type /form in any page, or choose “Create form from this database” in a database's ⋯ menu.", "Add questions: short and long answers, choices, dropdowns, true/false, numbers, scales, ratings, dates, times, email, phone, links, grids and file uploads. Use sections to split long forms.", "Choose Classic (every question on one page) or Focus (one at a time), who can answer, and when it opens and closes.", "Publish and share the link. Later edits go live when you publish again; each response keeps the version it answered."] }] },
      { h: "Responses", body: [{ p: "Each response becomes a row in the form's database, with a column per question. Sort, filter, add views, export, or chart it with a /chart block. Respondents' drafts are kept on their device until they submit, and a link accepts at most 30 submissions a minute." }, { p: "A connected assistant can open the files people upload (photos, PDFs, Word documents, spreadsheets) with forms_readFile and see them directly, with the same access you have. It reads only the forms you can open, and only files that are part of a submitted response." }] },
      { h: "Quizzes", body: [{ list: ["Turn on Quiz in the form's settings, then add answer keys, points and explanations. Keys stay on the server and never reach the respondent's browser.", "Choice, true/false, number, scale and short answers are scored automatically. Long answers (and any question you mark for review) wait under Needs review for a person to grade.", "Release scores immediately, on a date, or by hand, and choose whether people see correct answers and explanations.", "Fix a key later and regrade every response; each change is kept in the grade history."] }] },
      { h: "Exams", body: [{ list: ["Turn on Exam for a quiz to add a time limit, an opening window, a grace period, a cooldown between attempts and the number of attempts.", "Choose who can take it: anyone signed in, members of the organization, or an approved list.", "The deadline is kept by the server. Answers autosave, survive a reload or a lost connection, and are submitted automatically when time is up.", "Open the monitor to see who is in progress, give extra time or end an attempt. Hidden tabs and leaving full screen are noted for you to review; Max never records the screen, camera or microphone."] }] },
      { h: "In organizations", body: [{ p: "Forms work the same in an organization's workspaces. Members with edit access build and grade; an exam limited to members only admits people who are currently in the organization." }] },
    ],
  },
  {
    slug: "organizations",
    title: "Organizations",
    summary: "Shared workspaces for a company or team, with members, roles, teams and invitations.",
    group: "Organizations",
    sections: [
      { h: "Custom roles", body: [{ p: "Organization → Roles. Give members extra powers without making them admins: invite people, manage teams, publish, export, see insights or the audit log, announce, manage apps, approve. Start from Manager, Editor, Reviewer, Finance or Support, or make your own. Assign one from Members → ⋯ → Role and profile." }] },
      { h: "Directory and reporting lines", body: [{ p: "Organization → Directory lists everyone by department, with job titles, who they report to, how many people report to them, and their teams. People edit their own title and department; admins set roles and managers." }] },
      { h: "Who has access, and access reviews", body: [{ p: "On any organization page, Share → Who has access lists every member with their level and why (their role, a private page's list or team, or open to everyone), plus guests. Organization → Access gathers everything that grants access (private pages and who's on them, people outside the organization, admins and custom roles, apps and connected services). Set a schedule and admins get a reminder when a review is due; Mark reviewed records it in the activity log." }] },
      { h: "Bring your own pages in", body: [{ p: "On a page in your own workspace, ⋯ → Move to an organization. Move it (or keep yours and copy it) with everything inside: sub-pages, database rows, files, comments and history, with their links intact. Max shows first what changes: shares and sites are removed (the organization's rules apply), and relations to pages left behind are counted." }] },
      { h: "Starter templates", body: [{ p: "Organization → Teamspaces → Start from a template: a company wiki, department homes, onboarding (checklist and tracker), projects and tasks, meeting notes, and SOPs and policies (procedure, policy, project brief and incident note templates)." }] },
      { h: "Limits", body: [{ p: "Max's admins can set an organization's member, page and storage limits. When one is reached, Max says so where it happens (inviting, creating a page, uploading)." }] },
      { h: "Create an organization", body: [{ p: "Organizations are switched on per account by Max's admins. Until then New organization doesn't appear; you can still join organizations you're invited to." }, { steps: ["Open the workspace menu at the top of the sidebar and choose New organization.", "Name it. You become its owner, and it starts with an open General teamspace.", "Invite people from Organization → Members."] }, { p: "Your personal workspaces stay private. Nothing moves into an organization unless you put it there, and you can belong to several organizations at once." }] },
      { h: "Roles", body: [{ list: ["Owner: everything, including transferring ownership and deleting the organization. There's exactly one.", "Admin: manages members, invitations, teams, teamspaces and policies; sees the audit log and insights.", "Member: reads and edits the organization's pages and databases (except private pages they aren't on).", "Guest: doesn't see the organization at all, only the pages someone shares with them."] }] },
      { h: "Invitations", body: [{ p: "Invite by email from Members → Invite people. An invitation is tied to that address: only someone signed in to Max with that verified email sees it (in their sidebar) and can accept, within 14 days. Admins can resend or revoke invitations and see their history." }, { p: "Owners can also let everyone with a verified email at the company's own domain join without an invitation (Organization → Policies → Join with a work email)." }] },
      { h: "Teams", body: [{ p: "Group people into teams or departments (Design, Operations…) in Organization → Teams. Teams can be given access to private pages and teamspaces together." }] },
      { h: "Leaving, removal and ownership", body: [{ list: ["Removing or suspending someone takes effect on their very next action, including pages they have open. When you remove someone, choose who takes over the tasks assigned to them.", "Members can leave any time; the owner transfers ownership first.", "Transferring ownership or deleting the organization asks for the owner's security phrase (see Security)."] }] },
    ],
  },
  {
    slug: "teamspaces",
    title: "Teamspaces and private pages",
    summary: "Areas of an organization for each team, open, closed or private, and who can see each page.",
    group: "Organizations",
    sections: [
      { h: "Teamspaces", body: [{ p: "A teamspace is an area of the organization, such as Engineering, Marketing or Handbook, with its own pages and members. Create one with the + next to Teamspaces in the sidebar, or from Organization → Teamspaces." }, { list: ["Open: everyone in the organization can open it.", "Closed: everyone sees it exists and can ask to join; only its members open it.", "Private: only its members know it exists."] }] },
      { h: "Limit who sees a page", body: [{ steps: ["Open the page's Share menu. The top section shows who in the organization can see it.", "Choose Change, then Open, Closed or Private, and pick the people and teams who can open it.", "For a private page, optionally let everyone else view or comment instead of hiding it."] }, { p: "The limit covers everything inside the page. Owners and admins always keep access. Hidden pages don't appear anywhere for others: not in the sidebar, search, graph, links, files or connected apps." }] },
      { h: "Asking to join", body: [{ p: "Closed teamspaces are listed in the sidebar with Ask to join. The people on the list and the organization's admins get the request in their inbox." }] },
    ],
  },
  {
    slug: "collaboration",
    title: "Editing together",
    summary: "Live co-editing, presence, comments, threads, mentions and reactions.",
    group: "Work together",
    sections: [
      { h: "Live editing", body: [{ p: "Organization pages and shared pages are edited live: everyone types in the same document, sees each other's named cursors, and sees who has the page open at the top. Nothing is lost when two people type at once." }] },
      { h: "Comments", body: [{ list: ["Comment on a page, or on one block from its ⋮⋮ menu.", "Reply to start a thread; resolve it when it's done (it stays in history).", "Type @ to mention someone. They're notified in their inbox.", "React with an emoji to acknowledge without a reply."] }] },
      { h: "Synced pages", body: [{ p: "Type /synced page to show another page's content inside this one. It's always up to date: edit it once at the source and every place it's synced shows the change. Only people who can open the source see its content." }] },
      { h: "Announcements", body: [{ p: "Organization admins can announce a page (Review → Announce to the organization) to everyone or to chosen teams. It lands in their inbox; people who can't open the page aren't told." }] },
      { h: "Activity", body: [{ p: "Organization → Insights shows recent changes: who created or edited which page, and new comments." }] },
    ],
  },
  {
    slug: "reviews",
    title: "Reviews and suggested edits",
    summary: "Ask for approval, or propose changes that someone accepts.",
    group: "Work together",
    sections: [
      { h: "Request a review", body: [{ steps: ["Open Review in the page's top bar and choose Request a review.", "Pick the reviewers and add a message. They're notified.", "Every reviewer must approve. The page shows the request until it's decided."] }, { p: "You can't approve your own request. Every decision, approval or requested change, is kept in the review's history and never rewritten." }] },
      { h: "Suggest edits", body: [{ steps: ["Choose Review → Suggest edits. You edit a copy of the page in the full editor; the page itself doesn't change.", "Send it with a note. The person who last edited the page reviews it, unless you choose reviewers.", "The reviewer compares the changes line by line and accepts or declines. Accepting saves it as a new version, so it can be undone from history."] }] },
      { h: "Steps, roles and due dates", body: [{ p: "In an organization a review can have several steps in order, for example your manager, then any Reviewer. Each step is chosen people, your manager, the admins, or anyone with a custom role that has the Approve power, and needs everyone or any one. Add a due date: reviewers are reminded when it's late, and after two more days the admins are told. A reviewer can hand their review to someone else." }] },
    ],
  },
  {
    slug: "inbox",
    title: "Inbox and notifications",
    summary: "Mentions, replies, assignments, reviews, access requests and due dates in one place.",
    group: "Work together",
    sections: [
      { h: "What arrives", body: [{ list: ["Mentions and replies to comments you're part of.", "Tasks assigned to you through a Person property.", "Review requests, decisions and suggested edits.", "Requests to join private pages you manage.", "Changes to your role in an organization.", "Messages from database automations.", "Forms: answers waiting for your review, released quiz results, exam reminders and the end of an exam attempt (never emailed).", "Due soon: tasks assigned to you that are overdue or due within two days."] }] },
      { h: "Managing it", body: [{ p: "Open Inbox at the top of the sidebar. Mark one or all as read, filter to unread, and turn kinds of notifications off with the settings button. Notifications from an organization you've left disappear." }] },
      { h: "Email", body: [{ p: "When Max's operator has set up email, invitations and the notifications that need you (reviews, access requests, membership changes, connected apps, announcements) also arrive by email, with a link back. Turn email off per kind in the inbox's settings." }, { code: "npx convex env set RESEND_API_KEY re_…\nnpx convex env set MAX_EMAIL_FROM \"Max <hello@your-domain.com>\"" }] },
      { h: "Filters, keys and quiet", body: [{ list: ["Filter the inbox by Mentions, Assigned, Updates or Max updates.", "Keyboard: j and k (or the arrow keys) move, Enter opens, e marks as read. Hovering never marks anything read.", "Mute a page from its ⋯ menu to stop comment and change notifications from it (reviews and access requests still come).", "Quiet hours hold emails until they end and keep Max's popups from interrupting. A daily digest sends one email at 08:00 instead of one per notification."] }] },
      { h: "What's new in Max", body: [{ p: "Official updates from Max's team (new features, improvements, fixes, and notices) are in What's New, from the sidebar while there's something unread, or ⌘K → What's new. Some also appear in the inbox under Max updates, as a slim banner, or once as a popup for big changes. They're always labeled Official Max; organization admins can't send them. Dismissing one only hides it for you. Max updates itself, so there's nothing to install." }] },
    ],
  },
  {
    slug: "tasks-and-automations",
    title: "Tasks and automations",
    summary: "Assign work to people and let databases update themselves, without AI.",
    group: "Work together",
    sections: [
      { h: "Assign people", body: [{ p: "Add a Person property to a database to assign rows to members of the organization (or yourself in a personal workspace). Assigned people are notified. Filter a view by person to get a “My tasks” view." }] },
      { h: "Forms", body: [{ p: "Open the clipboard button in a database's toolbar to get its form: one field per property, and each submission adds a row. Share the link with your organization so anyone can file requests, bugs or ideas into the database." }] },
      { h: "Recurring tasks", body: [{ p: "An automation with a schedule creates a row every day, week or month (for example “Weekly review”), then runs its actions, such as assigning someone or setting a due date." }] },
      { h: "Automations", body: [{ steps: ["Open the ⚡ button in a database's toolbar and choose New automation.", "Pick when: a row is created, a property changes (optionally to a value), a button is pressed, or a schedule.", "Pick what: set a property, stamp a date with now, assign the person acting, or notify assignees or the row's creator."] }, { p: "Automations run instantly with the change that triggers them, and never trigger each other, so they can't loop. Each shows how often it ran. Button automations appear on each row's page." }] },
      { h: "My work", body: [{ p: "My work in the sidebar gathers, from every workspace and organization you're in: rows assigned to you (overdue, this week, later), reviews waiting for you, announcements, and a Coming up list of due dates, milestones and wiki review dates for the next six weeks. Each opens in its own workspace." }] },
      { h: "Projects and task features", body: [{ p: "In a database's toolbar, the checklist button → Task features adds what a task tracker needs (assignee, due date, done, subtasks, Blocked by dependencies, milestones), skipping anything already there. A row then shows its subtasks with progress, what blocks it, and what it blocks; loops are refused. Project overview shows each project's status, due date and progress from its related tasks." }, { list: ["Timeline view: bars from a start date to an end date, like a Gantt chart. Milestones are diamonds, blocked rows are amber, done rows fade.", "Workload view: each person's open rows, overdue and due this week, to balance work.", "Select rows in a table to edit them together: reassign, reschedule or change status in one go."] }] },
      { h: "Conditions, otherwise, and preview", body: [{ p: "An automation can run only when a row matches conditions (is, is not, contains, is empty, before or after today; all or any), and do something else otherwise. Preview runs it against your rows without changing anything and shows what each would get. Each automation keeps its recent runs." }] },
      { h: "Schedules on calendar days", body: [{ p: "Recurring automations can run every day at an hour, on a weekday each week, or on a day of the month (the last day too; short months use their last day), in your time zone. Start from a template: finish work, intake, chase overdue work, a monthly review reminder, a weekly check-in, onboarding." }] },
    ],
  },
  {
    slug: "wiki",
    title: "Wiki verification and insights",
    summary: "Keep company knowledge trustworthy and see how the organization uses Max.",
    group: "Organizations",
    sections: [
      { h: "Verify pages", body: [{ p: "From a page's ⋯ menu, choose Verify page. It shows who vouches for it and until when (90 days). Once verification expires, the page says so, and it appears in Organization → Insights → Wiki pages to review." }] },
      { h: "Insights", body: [{ p: "Admins see eight weeks of activity (pages created and edited, comments, active people), open tasks per person, reviews waiting for a decision, and the most active contributors. Counts only: never page contents." }] },
    ],
  },
  {
    slug: "sharing",
    title: "Sharing and guests",
    summary: "Share pages with anyone by email or link, at the level you choose.",
    group: "Publish and connect",
    sections: [
      { h: "Share with people", body: [{ steps: ["Open Share on any page.", "Invite people by email with Full access, Can edit, Can comment or Can view. Sub-pages are shared too.", "Change or remove anyone's access from the same list."] }, { p: "People you share with find the page under Shared in their sidebar. In an organization, the organization's policy decides whether pages may be shared outside it." }] },
      { h: "Links", body: [{ list: ["“Anyone in Max with the link” lets signed-in people open it at the level you choose.", "Links can expire after a day, a week or a month.", "Turning a link off stops it working immediately."] }] },
    ],
  },
  {
    slug: "publishing",
    title: "Publishing",
    summary: "Put a page on the web, or publish a whole website from your pages.",
    group: "Publish and connect",
    sections: [
      { h: "Publish a page", body: [{ steps: ["Open Share → Publish.", "Publish to the web: anyone with the link can read it, no account needed.", "Unpublish any time; the link stops working."] }] },
      { h: "Publish a website", body: [{ p: "Publish a page and everything inside it as a website at its own address, with navigation, search and an optional custom name. Visitors can report problems; nothing private is shown." }] },
      { h: "In organizations", body: [{ p: "Admins decide whether pages may be published to the web and whether websites are allowed (Organization → Policies). Both are off by default." }] },
    ],
  },
  {
    slug: "connectors",
    title: "Connectors and the marketplace",
    summary: "Connect apps to Max with exactly the permissions you approve.",
    group: "Publish and connect",
    sections: [
      { h: "Connect an app", body: [{ steps: ["Open Settings → Connections → Marketplace.", "Choose an app. Max shows exactly what it may do (read or edit pages, read or write comments, see people) and where.", "Pick the workspace or organization, untick anything you don't want, and choose Connect."] }, { p: "Apps never see an organization's private pages they aren't added to, and can never share or publish, manage accounts, or delete anything permanently. Disconnect an app from Settings → Connections at any time; it loses access immediately." }] },
      { h: "Built in", body: [{ list: ["Notion: import pages, databases, colors and images (Settings → Connections).", "AI assistants: Claude, ChatGPT and other MCP clients (see Connect an assistant).", "Your own app: build one with the API below."] }] },
      { h: "Reviewed listings", body: [{ p: "Every app in the marketplace is reviewed by Max's team before it's listed. A listed app that asks for more permissions goes back into review, and an app that misbehaves can be suspended everywhere at once." }] },
    ],
  },
  {
    slug: "connected-apps",
    title: "GitHub, Google, Plain, Slack and Teams",
    summary: "Sync issues, events, files and support threads with Max databases, and post updates to a channel.",
    group: "Publish and connect",
    sections: [
      { h: "How connections work", body: [{ p: "Settings → Connections → Connect a service. Each connection is one account at the provider, in one workspace or organization. Max shows what it will read, what it may write, and what it never touches before you connect." }, { list: ["Credentials are encrypted and only ever used by Max's server. They're never shown in the browser.", "In an organization, an admin can make a connection shared: any admin manages it, members can use it in syncs, and it stays when the person who connected it leaves. Admins can hand it to another admin.", "Pause, resume, reconnect or disconnect from the connection's ⋯ menu. Disconnecting erases the credentials at once and stops its syncs. Rows already in Max stay unless you choose to move them to the trash."] }] },
      { h: "Syncs", body: [{ p: "A sync links something at the provider (a repository's issues, a calendar, a Drive folder, a Gmail search, your Plain threads) to a Max database. Choose New sync on a connection." }, { steps: ["Fill in what to sync (for example owner/repo) and choose Preview to see the first rows.", "Choose the direction: Into Max (import), From Max (export), or Both ways.", "Pick the fields, whether to make a new database or use an existing one, and how often to sync (every 5 minutes to once a day).", "Choose Start syncing. Rows appear in a moment; large sources come in over the first few runs."] }, { list: ["Every row remembers its source, so nothing is duplicated, and changes on either side are noticed.", "Deleting something at the provider never deletes the Max row. It's marked as removed there and kept.", "Both ways: when the same row changed on both sides, Max asks you which to keep (or follows the rule you chose: keep Max's, or keep the provider's). Review waiting changes from the sync's History.", "Sync now runs it straight away. Each sync keeps a history of its runs and any errors, with the reason. Failures retry with a growing delay, and a connection that needs signing in again tells you in your inbox."] }] },
      { h: "GitHub", id: "github", body: [{ p: "Issues and pull requests in the repositories you choose: title, state, labels, assignees, number and link. Both ways and From Max can change titles, open/closed state and labels, and create issues for new rows. Never code, commits, comments or anything outside those repositories." }, { list: ["Connect with GitHub (when Max's server has a GitHub app set up), or paste a fine-grained personal access token with Issues: read and write.", "For instant updates, add the webhook address and secret shown in the sync's History to the repository (Settings → Webhooks, JSON, Issues and Pull requests)."] }] },
      { h: "Google Calendar", id: "google-calendar", body: [{ p: "Events in the calendar you choose (primary, or a calendar ID): title, start, end, location, status and link. Both ways and From Max can change titles, times and locations and add events for new rows (a row needs a start date)." }] },
      { h: "Google Drive", id: "google-drive", body: [{ p: "File names, types, owners, modified times and links in one folder. Read-only: Max never sees file contents and never changes Drive." }] },
      { h: "Gmail", id: "gmail", body: [{ p: "The emails matching a search you choose (is:starred by default) become rows with the subject, sender, date and a link. Max reads metadata only (never bodies or attachments) and never sends or changes email." }] },
      { h: "Plain", id: "plain", body: [{ p: "Support threads with their status, priority, customer name and link. Both ways lets you mark a thread done (or to do) from Max. Connect with a Plain API key with thread:read and thread:edit." }] },
      { h: "Slack and Microsoft Teams", id: "slack", body: [{ p: "Post a short line and a link to one channel when something happens: new pages or rows, changed rows, comments, review requests and decisions. Choose which from the connection's What to post…, everywhere or for one database. Private organization pages are never posted. Automations can also post a message of their own." }, { list: ["Slack: Connect with Slack, or paste an incoming webhook address (https://hooks.slack.com/…).", "Teams: in the channel, add the Workflows template “Post to a channel when a webhook request is received” and paste its address."] }] },
      { h: "In an organization", id: "teams", body: [{ p: "Admins decide which services members may connect (Organization → Apps): open to all, approval needed for some, or blocked. When approval is needed, members ask from the service's page and admins get a notification to approve or deny. Admins see every connection in the organization, who made it, and when it was last used." }] },
      { h: "For Max's operators", body: [{ p: "Set MAX_CONNECTIONS_KEY (32 random bytes, base64: openssl rand -base64 32) in Convex to store credentials encrypted. To offer Connect with …, register an OAuth app at each provider with the redirect address https://<your Max>/api/connections/callback and set MAX_GITHUB_CLIENT_ID / _SECRET, MAX_GOOGLE_CLIENT_ID / _SECRET (Calendar, Drive and Gmail each ask for their own permission) and MAX_SLACK_CLIENT_ID / _SECRET, plus MAX_SITE_URL. Without them, the paste-a-key options still work." }, { code: "npx convex env set MAX_CONNECTIONS_KEY \"$(openssl rand -base64 32)\"\nnpx convex env set MAX_SITE_URL https://max.example.com\nnpx convex env set MAX_GITHUB_CLIENT_ID …\nnpx convex env set MAX_GITHUB_CLIENT_SECRET …" }] },
    ],
  },
  {
    slug: "api",
    title: "Build an app (API, OAuth, webhooks)",
    summary: "Max's REST API, sign-in with OAuth, and signed webhooks for developers.",
    group: "Publish and connect",
    sections: [
      { h: "Tokens, refresh and PKCE", body: [{ p: "OAuth access tokens last an hour. The token response also has a refresh_token: POST it to /api/v1/oauth/token with grant_type=refresh_token for new tokens (each refresh token works once, so store the new one). Apps that can't keep a secret (phone, desktop or browser apps) tick Public app and use PKCE: send code_challenge and code_challenge_method=S256 on the connect link, then code_verifier (and no client_secret) when exchanging the code. Private apps' copied tokens don't expire." }, { code: "# refresh\ncurl -X POST https://max.chaos.fail/api/v1/oauth/token \\\n  -d grant_type=refresh_token -d client_id=$CLIENT_ID -d client_secret=$CLIENT_SECRET -d refresh_token=$REFRESH" }] },
      { h: "Permissions and pages", body: [{ list: ["Permissions: read or write pages and databases, database rows, comments and files, and see people's names. Older apps with page permissions keep access to rows and files.", "People can limit an app to the pages they pick (and everything inside them), and change its permissions later without reconnecting. When your app asks for more, existing connections keep what they granted until someone approves the rest.", "Each connection can make 300 calls a minute; past that, calls get HTTP 429 with a retry time."] }] },
      { h: "Developer dashboard", body: [{ p: "Settings → Connections → Build an app → Dashboard shows connections, active use, API calls and every webhook delivery with its status, attempts and last error. Replay any delivery, or send a signed test.ping to check your endpoint. Max checks the signature for you in the SDK (Max.verifyWebhook)." }] },
      { h: "OpenAPI, SDK and reference", body: [{ list: ["Every operation, with its permission and arguments: /docs/api-reference (with a Try it box).", "OpenAPI 3.1: /api/v1/openapi.json. Each operation is also POST /api/v1/ops/<op> with the arguments as the body.", "TypeScript SDK with no dependencies: /api/v1/sdk.ts (calls, OAuth with PKCE, refresh, webhook verification)."] }, { code: "import { Max } from \"./max\";\nconst max = new Max({ token: process.env.MAX_TOKEN! });\nconst { pages } = await max.call(\"pages.tree\");" }] },
      { h: "1. Register your app", body: [{ p: "In Settings → Connections → Build an app, choose New app: its name, what it does, the permissions it needs, OAuth redirect addresses and, optionally, a webhook address and events. Save the client secret and webhook signing secret: they're shown once." }] },
      { h: "2. Get a token", body: [{ p: "Private apps: open Connect on your app and copy the token. Public apps use the OAuth code flow:" }, { steps: ["Send people to https://max.chaos.fail/apps/<client_id>?redirect_uri=<registered address>&state=<random>.", "After they approve, Max redirects to your address with ?code=…&state=….", "Your server exchanges the code (valid 10 minutes, once) for the token."] }, { code: "curl -X POST https://max.chaos.fail/api/v1/oauth/token \\\n  -d grant_type=authorization_code -d client_id=… -d client_secret=… -d code=… -d redirect_uri=…\n# → { \"access_token\": \"maxi_…\", \"token_type\": \"bearer\", \"workspace\": …, \"scopes\": [...] }" }] },
      { h: "3. Call the API", body: [{ p: "One endpoint runs every operation Max's own interface and assistants use, limited to the permissions granted:" }, { code: "curl https://max.chaos.fail/api/v1/ops \\\n  -H \"Authorization: Bearer maxi_…\" -H \"Content-Type: application/json\" \\\n  -d '{\"op\":\"pages.create\",\"args\":{\"title\":\"Hello from my app\"}}'" }, { p: "GET /api/v1/ops lists every operation with its description and the permission it needs. Errors come back as { error: { code, message } } with a matching HTTP status. Up to 300 requests a minute per token." }] },
      { h: "4. Webhooks", body: [{ p: "Max POSTs JSON for the events you chose (page.created, page.updated, page.content_updated, page.deleted, record.created, record.updated, comment.created). Payloads carry ids and the event name, never content: fetch what you need with the API. Failed deliveries are retried after 1, 5 and 30 minutes and 2 hours." }, { p: "Verify each delivery: the Max-Signature header is t=<unix time>,v1=<hex>, an HMAC-SHA256 of \"<t>.<raw body>\" with your signing secret. Reject old timestamps." }] },
      { h: "Publish to the marketplace", body: [{ p: "Choose Submit on your app. Max's team reviews it; you'll see the decision and any notes in Build an app." }] },
    ],
  },
  {
    slug: "security",
    title: "Security and administration",
    summary: "Owner security phrase, policies, retention, audit logs and how Max protects your data.",
    group: "Admin and security",
    sections: [
      { h: "The owner's security phrase", body: [{ p: "Max accounts sign in with Google and other providers, so there's no password to ask for again. Instead, an organization's owner sets a security phrase (Organization → General → Security phrase). It's asked before ownership is transferred or the organization is deleted. Only a scrambled copy is stored, and five wrong tries lock it for 15 minutes." }] },
      { h: "Policies", body: [{ list: ["Who may invite members, and whether pages may be shared outside, published to the web, or published as websites.", "Trash retention: trashed pages are deleted for good after 7 to 365 days, checked daily.", "History retention: older versions are removed after a set time, always keeping each page's latest.", "Join with a work email: people with a verified email at your company's domain can join as members.", "Single sign-on (SAML/OIDC, e.g. Okta, Microsoft Entra, Google Workspace) is set up in Max's sign-in provider."] }] },
      { h: "Audit log", body: [{ p: "Admins see every change to membership, roles, invitations, teams, policies, private pages, apps and ownership in Organization → Activity." }] },
      { h: "How your data is protected", body: [{ list: ["Every request is checked on the server against your membership and role; nothing trusts the browser.", "Organizations, personal workspaces and accounts are separated by the same ownership checks on every read and write.", "Max's own administrators see accounts, organizations and counts, never the contents of your pages.", "Max has no built-in AI. Assistants and apps only get what you connect them to."] }] },
    ],
  },
  {
    slug: "workspaces-and-shortcuts",
    title: "Workspaces and shortcuts",
    summary: "Move between spaces quickly: keyboard, gestures, split view and peeks.",
    group: "Start",
    sections: [
      { h: "Switching", body: [{ list: ["⌃1–⌃9 on a Mac (Alt+1–9 elsewhere) opens your first nine workspaces and organizations.", "Shift + scroll over the sidebar moves one workspace at a time.", "Swipe sideways over the sidebar on a trackpad or phone.", "⌘K → “Go to …” jumps to any workspace."] }, { p: "Max remembers where you were in each workspace and takes you back there." }] },
      { h: "Peek and split view", body: [{ p: "Open a database row or linked page in a side peek or center peek. From a peek, choose Open in split view to keep it beside the page you're working on; the page makes room for it." }] },
    ],
  },
];

export const GROUPS: Guide["group"][] = ["Start", "Work together", "Organizations", "Publish and connect", "Admin and security"];
