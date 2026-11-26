# Development templates

Two built-in gallery templates for personal and organization workspaces. Installation creates only empty native pages, databases, row templates and reviewer instructions. No accounts, connections, syncs, sites or schedules are created.

Software Development: select Settings → Connections → GitHub → Issues and pull requests → Import → existing Issues database. Use one repository per installed Issues database. Default mappings match the current provider. The Open issues view includes newly imported, untriaged issues; local Backlog is set during triage. Keep GitHub State separate from Max Status; GitHub imported metadata is not full issue body, PR review or check evidence. The optional external MCP reviewer fetches that evidence directly from authorized GitHub and updates local fields. No changes to the connector, OAuth scopes, endpoints, existing presets or sync directions.

Customer Feedback: manually add/import approved reports into Private Reports. This is a generic editable template, not a new public intake endpoint or a copy of Max platform-admin storage. Restrict the inbox through normal workspace permissions. Publish only the separate Public Feedback child after verifying scope; never publish the parent. Public summaries and attribution require human review. Reviewer setup instructions are inert, copyable guidance for an external assistant/scheduler, not a hosted agent.

Project/Cycle selectors are editable local labels; no automatic sprint rollups or cross-repository aggregation. PR state and checks are separate fields updated by the reviewer, never inferred. The existing platform Max Reports Review schedule is not changed by this PR. Community Template Marketplace is a separate future plan, not implemented here.
