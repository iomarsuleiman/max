import { cronJobs, makeFunctionReference } from "convex/server";

const crons = cronJobs();

// Organizations' trash and history retention, and recurring automations, once an hour.
crons.hourly("retention and recurring tasks", { minuteUTC: 17 }, makeFunctionReference<"mutation">("retention:sweep"));
// Webhooks that failed are retried on their own schedule; this catches any that were left behind.
crons.hourly("webhook catch-up", { minuteUTC: 41 }, makeFunctionReference<"action">("integrations:deliver"));

// Provider syncs that are due, and Slack/Teams posts (lib/domain/connections).
crons.interval("connection syncs", { minutes: 5 }, makeFunctionReference<"action">("connections:tick"));

// Transactional email (only sends when RESEND_API_KEY and MAX_EMAIL_FROM are set).
crons.interval("email", { minutes: 5 }, makeFunctionReference<"action">("email:send"));

// Official Max announcements: scheduled ones go live, expired ones end, inbox copies are delivered.
crons.interval("announcements", { minutes: 5 }, makeFunctionReference<"mutation">("communications:deliver"));

// Customer projections and scoped Chaos reconciliation; no GitHub or AI credentials.
crons.daily("customer operations sync", { hourUTC: 5, minuteUTC: 15 }, makeFunctionReference<"mutation">("customerSync:start"));
export default crons;
