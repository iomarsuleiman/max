/**
 * Sample Max Connector: Task Sync Bot
 *
 * Calls Max's REST API (/api/v1/ops/<op>) using an installed app's bearer token
 * to list databases and create a new task row.
 *
 * Usage:
 *   MAX_BASE_URL="http://localhost:3000" MAX_APP_TOKEN="..." node examples/connectors/task-sync-bot/index.mjs "Ship release notes"
 */
const BASE = (process.env.MAX_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const TOKEN = process.env.MAX_APP_TOKEN ?? "";
const TITLE = process.argv.slice(2).join(" ").trim() || "Sample task from task-sync-bot";

if (!TOKEN) {
  console.error("Set MAX_APP_TOKEN to an access token from Settings → Apps.");
  process.exit(1);
}

async function callOp(op, args = {}) {
  const res = await fetch(`${BASE}/api/v1/ops/${encodeURIComponent(op)}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    throw new Error(`${op} failed (${res.status}): ${json.error?.message ?? res.statusText}`);
  }
  return json.result ?? json;
}

const { databases } = await callOp("databases.list", {});
if (!databases?.length) {
  console.log("No databases found in this workspace. Create one first.");
  process.exit(0);
}

const target = databases[0];
const { record } = await callOp("records.create", {
  databaseId: target._id,
  title: TITLE,
});

console.log(`Created row "${record.title}" (${record._id}) in database "${target.title}".`);
