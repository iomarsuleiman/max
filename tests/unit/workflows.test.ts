import { describe, expect, it } from "vitest";
import { setup } from "./harness";
import { nextRun } from "@/lib/domain/ops/automations";

describe("workflows", () => {
  it("schedules on calendar days in a time zone, branches on conditions, and previews without changing anything", async () => {
    // The 31st of each month at 9:00 in New York: short months use their last day.
    const after = Date.UTC(2026, 1, 1, 12); // 1 Feb 2026
    const at = nextRun({ type: "schedule", every: "month", title: "Close books", day: 31, hour: 9, tz: "America/New_York" }, after);
    expect(new Date(at).toISOString()).toBe("2026-02-28T14:00:00.000Z");
    // Mondays at 08:00 in Dubai.
    expect(new Date(nextRun({ type: "schedule", every: "week", title: "Plan", day: 1, hour: 8, tz: "Asia/Dubai" }, Date.UTC(2026, 10, 21))).toISOString()).toBe("2026-11-23T04:00:00.000Z");

    const h = setup();
    const ann = h.as("ann");
    const { database } = await ann("databases.create", { title: "Requests" });
    const { properties } = await ann("databases.get", { databaseId: database._id });
    const status = properties.find((p: { name: string }) => p.name === "Status");
    const tags = properties.find((p: { name: string }) => p.name === "Tags");
    const done = status.options.find((o: { name: string }) => o.name === "Done").id;
    await ann("records.create", { databaseId: database._id, title: "Laptop", values: { Status: "Done" } });
    await ann("records.create", { databaseId: database._id, title: "Desk" });
    const automation = { trigger: { type: "changed", propertyId: status.id }, conditions: [{ propertyId: status.id, operator: "is", value: done }], actions: [{ type: "set", propertyId: tags.id, value: ["Closed"] }], elseActions: [{ type: "set", propertyId: tags.id, value: ["Open"] }] };
    const preview = await ann("automations.preview", { databaseId: database._id, automation });
    expect(preview.matching).toBe(1);
    expect(preview.rows.find((r: { title: string }) => r.title === "Desk").branch).toBe("else");
    const before = await ann("databases.query", { databaseId: database._id });
    expect(before.records.every((r: { values: Record<string, string[] | undefined> }) => !r.values[tags.id]?.length)).toBe(true);

    // Saved, it takes the else branch for a row that isn't done, and remembers the run.
    await ann("automations.save", { databaseId: database._id, automation: { name: "Tag by status", ...automation } });
    const { record } = await ann("records.create", { databaseId: database._id, title: "Chair" });
    const inProgress = status.options.find((o: { name: string }) => o.name === "In progress").id;
    await ann("records.update", { id: record._id, values: { Status: inProgress } });
    const rule = (await ann("automations.list", { databaseId: database._id })).automations[0];
    expect(rule.history[0]).toMatchObject({ title: "Chair", branch: "else" });
  });
});
