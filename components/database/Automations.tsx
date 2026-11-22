"use client";

import { useState } from "react";
import { Play, Plus, Trash2, Zap } from "@/components/icons";
import { toast } from "sonner";
import { Button, Dialog, IconButton, Input, Select, Switch, Textarea } from "@/components/ui";
import { useOp, useRead } from "@/lib/client/data";
import { timeAgo } from "@/lib/client/format";
import { useConnectionsRead, type Connection } from "@/lib/client/connections";
import { activeWorkspace } from "@/lib/client/workspace";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { useWorkspaces } from "@/components/workspace/Workspaces";
import type { AutomationAction, AutomationBranch, AutomationCondition, AutomationRule, PropertyDef } from "@/lib/domain/types";

type Trigger = AutomationRule["trigger"];

const describeTrigger = (t: Trigger, props: PropertyDef[]) =>
  t.type === "created"
    ? "When a row is created"
    : t.type === "button"
      ? `When “${t.label}” is pressed`
      : t.type === "schedule"
        ? `Every ${t.every}: create “${t.title}”`
        : t.type === "external_event"
          ? `When a ${t.provider.replace("_", " ")} item is ${t.event}`
          : `When ${props.find((p) => p.id === t.propertyId)?.name ?? "a property"} changes${t.to !== undefined && t.to !== null ? ` to ${optionName(props, t.propertyId, t.to)}` : ""}`;
const optionName = (props: PropertyDef[], propertyId: string, v: unknown) => props.find((p) => p.id === propertyId)?.options?.find((o) => o.id === v)?.name ?? (v === true ? "checked" : v === false ? "unchecked" : String(v));

/** The Automations button in a database's toolbar: list, switch on and off, edit, delete. */
export function AutomationsButton({ databaseId, properties }: { databaseId: string; properties: PropertyDef[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton label="Automations" onClick={() => setOpen(true)}>
        <Zap className="size-4" />
      </IconButton>
      {open && <AutomationsDialog databaseId={databaseId} properties={properties} onClose={() => setOpen(false)} />}
    </>
  );
}

function AutomationsDialog({ databaseId, properties, onClose }: { databaseId: string; properties: PropertyDef[]; onClose: () => void }) {
  const ws = useWorkspace();
  const inOrg = useWorkspaces().current?.kind === "organization";
  const q = useOp<{ automations: AutomationRule[] }>("automations.list", { databaseId });
  const [editing, setEditing] = useState<AutomationRule | "new" | null>(null);
  const list = q.data?.automations ?? [];
  const availableTemplates = templates(properties, inOrg);
  const save = (automation: Partial<AutomationRule>) => ws.call("automations.save", { databaseId, automation }).catch((e) => notifyError(e));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Automations" description="When something happens to a row, do something: set properties, stamp a date, assign, or notify people. Rules run instantly with the change and never trigger each other." size="lg">
      <div className="grid gap-3 px-5 pb-5 pt-2">
        {editing ? (
          <RuleEditor rule={editing === "new" ? null : editing} databaseId={databaseId} properties={properties} onCancel={() => setEditing(null)} onSave={async (r) => (await save(r), setEditing(null))} />
        ) : (
          <>
            {list.length === 0 ? (
              <p className="rounded-lg bg-surface-2 px-3 py-6 text-center text-[13px] text-fg-3">
                {inOrg
                  ? "No automations yet. When Status changes to Done, you can set Completed to now and notify the assignees."
                  : "No automations yet. When Status changes to Done, you can set Completed to now."}
              </p>
            ) : (
              <ul className="settings-card divide-y divide-line py-1" aria-label="Automations">
                {list.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 py-2.5 text-[13px]">
                    <Switch checked={r.enabled} label={`${r.name} on`} onCheckedChange={(enabled) => save({ ...r, enabled })} />
                    <button type="button" className="min-w-0 flex-1 text-start" onClick={() => setEditing(r)}>
                      <span className="block truncate font-medium">{r.name}</span>
                      <span className="block truncate text-[12px] text-fg-3">
                        {describeTrigger(r.trigger, properties)} · {r.actions.length} action{r.actions.length === 1 ? "" : "s"}
                        {r.runs ? ` · ran ${r.runs}×, last ${timeAgo(r.lastRunAt ?? 0)}` : " · hasn't run yet"}
                      </span>
                    </button>
                    <IconButton label={`Delete ${r.name}`} size="sm" onClick={() => ws.call("automations.delete", { databaseId, automationId: r.id }).catch((e) => notifyError(e))}>
                      <Trash2 className="size-4" />
                    </IconButton>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Select label="Start from a template" size="sm" variant="filled" value="" placeholder="Start from a template…" onChange={(k) => { const t = availableTemplates.find((x) => x.key === k); if (t) setEditing(t.rule as AutomationRule); }} options={availableTemplates.map((t) => ({ value: t.key, label: t.label }))} />
              <Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setEditing("new")}>New automation</Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

/**
 * Ready-made workflows, filled in with this database's own properties (those it doesn't have are
 * left out): finishing, intake, review reminders and onboarding.
 */
function templates(properties: PropertyDef[], inOrg: boolean) {
  const status = properties.find((p) => p.type === "status" || (p.type === "select" && /status|stage/i.test(p.name)));
  const done = status?.options?.find((o) => /^(done|complete|completed)$/i.test(o.name));
  const date = properties.find((p) => p.type === "date");
  const person = properties.find((p) => p.type === "person");
  const out: { key: string; label: string; rule: Partial<AutomationRule> }[] = [];
  if (status && done) out.push({ key: "done", label: "When it's done, stamp the date and tell whoever asked", rule: { name: "Done → stamp and tell", enabled: true, trigger: { type: "changed", propertyId: status.id, to: done.id }, actions: [...(date ? [{ type: "set_now" as const, propertyId: date.id }] : []), { type: "notify", to: "creator", message: "It's done." }] } });
  if (inOrg && person) out.push({ key: "intake", label: "Intake: a new request goes to whoever created it, and the team is told", rule: { name: "New request", enabled: true, trigger: { type: "created" }, conditions: [{ propertyId: person.id, operator: "is_empty" }], actions: [{ type: "assign_actor", propertyId: person.id }], elseActions: [{ type: "notify", to: "assignees", message: "A new request for you." }] } });
  if (date && person) out.push({ key: "overdue", label: "Button: chase overdue work", rule: { name: "Chase if overdue", enabled: true, trigger: { type: "button", label: "Chase" }, conditions: [{ propertyId: date.id, operator: "before_today" }], actions: [{ type: "notify", to: "assignees", message: "This is overdue. Can you update it?" }] } });
  out.push({ key: "review", label: "Monthly document review reminder", rule: { name: "Monthly review", enabled: true, trigger: { type: "schedule", every: "month", title: "Monthly review", day: 1, hour: 9, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }, actions: [{ type: "notify", to: "creator", message: "Time to review this month's documents." }] } });
  out.push({ key: "weekly", label: "Weekly project check-in (every Monday)", rule: { name: "Weekly check-in", enabled: true, trigger: { type: "schedule", every: "week", title: "Weekly check-in", day: 1, hour: 9, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }, actions: [{ type: "notify", to: "creator", message: "Weekly check-in: update your projects." }] } });
  if (inOrg && person) out.push({ key: "onboarding", label: "Onboarding: tell the new person's buddy", rule: { name: "New joiner", enabled: true, trigger: { type: "created" }, actions: [{ type: "notify", to: "assignees", message: "Someone new is joining. Say hello!" }] } });
  return out;
}

const SETTABLE = new Set(["text", "number", "select", "status", "multi_select", "checkbox", "date", "url", "email", "phone", "person"]);

function RuleEditor({ rule, databaseId, properties, onCancel, onSave }: { rule: AutomationRule | Partial<AutomationRule> | null; databaseId: string; properties: PropertyDef[]; onCancel: () => void; onSave: (r: Partial<AutomationRule>) => Promise<unknown> }) {
  const [name, setName] = useState(rule?.name ?? "");
  const [trigger, setTrigger] = useState<Trigger>(rule?.trigger ?? { type: "created" });
  const [actions, setActions] = useState<AutomationAction[]>(rule?.actions ?? [{ type: "notify", to: "assignees", message: "" }]);
  const [branches, setBranches] = useState<AutomationBranch[]>(rule?.branches ?? []);
  const [elseActions, setElseActions] = useState<AutomationAction[]>(rule?.elseActions ?? []);
  const [conditions, setConditions] = useState<AutomationCondition[]>(rule?.conditions ?? []);
  const [mode, setMode] = useState<"all" | "any">(rule?.conditionMode ?? "all");
  const [preview, setPreview] = useState<{ matching: number; total: number; nextRunAt: number | null; rows: { recordId: string; title: string; branch: string; actions: string[] }[] } | null>(null);
  const read = useRead();
  const allConns = (useConnectionsRead<{ connections: Connection[] }>("list", { ws: activeWorkspace() }).data?.connections ?? []).filter((c) => c.status === "connected");
  const channels = allConns.filter((c) => c.provider === "slack" || c.provider === "teams");
  const actionConns = allConns.filter((c) => c.provider === "github" || c.provider === "google_calendar" || c.provider === "plain");
  const [busy, setBusy] = useState(false);
  const watchable = properties.filter((p) => p.type !== "title" && SETTABLE.has(p.type));
  const prop = (id: string) => properties.find((p) => p.id === id);
  const invalid = (list: AutomationAction[]) =>
    list.some((a) => (a.type === "notify" ? !a.message.trim() : a.type === "post" ? !a.message.trim() || !a.connectionId : a.type === "provider_action" ? !a.connectionId : !a.propertyId));
  const invalidBranches = branches.some((b) => !b.conditions.length || !b.actions.length || invalid(b.actions));
  const draft = () => ({ trigger, conditions, conditionMode: mode, actions, branches: branches.length ? branches : undefined, elseActions });
  return (
    <div className="grid gap-3 text-[13px]">
      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Done → notify" aria-label="Automation name" maxLength={80} />
      <fieldset className="grid gap-1.5 rounded-lg p-3 shadow-[0_0_0_1px_var(--line)]">
        <legend className="px-1 text-[12px] font-medium text-fg-3">When</legend>
        <Select
          label="Trigger"
          size="sm"
          variant="filled"
          value={trigger.type}
          onChange={(t) =>
            setTrigger(
              t === "created"
                ? { type: "created" }
                : t === "button"
                  ? { type: "button", label: "Run" }
                  : t === "schedule"
                    ? { type: "schedule", every: "week", title: "Weekly review" }
                    : t === "external_event"
                      ? { type: "external_event", provider: "github", event: "created" }
                      : { type: "changed", propertyId: watchable[0]?.id ?? "" },
            )
          }
          options={[
            { value: "created", label: "A row is created" },
            { value: "changed", label: "A property changes" },
            { value: "external_event", label: "An outside event arrives (GitHub, Calendar, Plain…)" },
            { value: "button", label: "A button is pressed" },
            { value: "schedule", label: "On a schedule (recurring task)" },
          ]}
        />
        {trigger.type === "external_event" && (
          <div className="flex flex-wrap gap-2">
            <Select
              label="Service"
              size="sm"
              variant="filled"
              value={trigger.provider}
              onChange={(v) => setTrigger({ ...trigger, provider: v })}
              options={[
                { value: "github", label: "GitHub" },
                { value: "google_calendar", label: "Google Calendar" },
                { value: "google_drive", label: "Google Drive" },
                { value: "gmail", label: "Gmail" },
                { value: "plain", label: "Plain" },
              ]}
            />
            <Select
              label="Event"
              size="sm"
              variant="filled"
              value={trigger.event}
              onChange={(v) => setTrigger({ ...trigger, event: v as "created" | "updated" | "deleted" })}
              options={[
                { value: "created", label: "New item arrived" },
                { value: "updated", label: "Item updated" },
                { value: "deleted", label: "Item removed externally" },
              ]}
            />
          </div>
        )}
        {trigger.type === "changed" && (
          <div className="flex flex-wrap gap-2">
            <Select label="Property" size="sm" variant="filled" value={trigger.propertyId} onChange={(id) => setTrigger({ type: "changed", propertyId: id })} options={watchable.map((p) => ({ value: p.id, label: p.name }))} />
            {prop(trigger.propertyId)?.options?.length ? (
              <Select label="To" size="sm" variant="filled" value={String(trigger.to ?? "")} onChange={(v) => setTrigger({ ...trigger, to: v || undefined })} options={[{ value: "", label: "to anything" }, ...prop(trigger.propertyId)!.options!.map((o) => ({ value: o.id, label: `to ${o.name}` }))]} />
            ) : prop(trigger.propertyId)?.type === "checkbox" ? (
              <Select label="To" size="sm" variant="filled" value={trigger.to === undefined ? "" : String(trigger.to)} onChange={(v) => setTrigger({ ...trigger, to: v === "" ? undefined : v === "true" })} options={[{ value: "", label: "either way" }, { value: "true", label: "to checked" }, { value: "false", label: "to unchecked" }]} />
            ) : null}
          </div>
        )}
        {trigger.type === "button" && <Input value={trigger.label} onChange={(e) => setTrigger({ type: "button", label: e.target.value })} aria-label="Button label" maxLength={40} />}
        {trigger.type === "schedule" && (
          <div className="flex flex-wrap items-center gap-2">
            <Select label="How often" size="sm" variant="filled" value={trigger.every} onChange={(v) => setTrigger({ ...trigger, every: v as "day" | "week" | "month" })} options={[{ value: "day", label: "Every day" }, { value: "week", label: "Every week" }, { value: "month", label: "Every month" }]} />
            <Input className="h-8 max-w-56" value={trigger.title} onChange={(e) => setTrigger({ ...trigger, title: e.target.value })} aria-label="New row title" placeholder="Title of the new row" maxLength={200} />
            {trigger.every === "week" && <Select label="Day" size="sm" variant="filled" value={String(trigger.day ?? 1)} onChange={(v) => setTrigger({ ...trigger, day: Number(v) })} options={["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((d, i) => ({ value: String(i), label: `on ${d}` }))} />}
            {trigger.every === "month" && <Select label="Day" size="sm" variant="filled" value={String(trigger.day ?? 1)} onChange={(v) => setTrigger({ ...trigger, day: Number(v) })} options={[...Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: `on the ${i + 1}${["st", "nd", "rd"][((i + 1) % 100 >= 11 && (i + 1) % 100 <= 13) ? 3 : ((i + 1) % 10) - 1] ?? "th"}` })), { value: "-1", label: "on the last day" }]} />}
            <Select label="Time" size="sm" variant="filled" value={String(trigger.hour ?? 9)} onChange={(v) => setTrigger({ ...trigger, hour: Number(v), tz: trigger.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone })} options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `at ${String(h).padStart(2, "0")}:00` }))} />
            <span className="text-[12px] text-fg-3">{trigger.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone} · creates this row, then runs the actions below</span>
          </div>
        )}
      </fieldset>
      <fieldset className="grid gap-2 rounded-lg p-3 shadow-[0_0_0_1px_var(--line)]">
        <legend className="px-1 text-[12px] font-medium text-fg-3">Only if (optional)</legend>
        {conditions.map((c, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <Select label="Property" size="sm" variant="filled" value={c.propertyId} onChange={(id) => setConditions((l) => l.map((x, j) => (j === i ? { ...x, propertyId: id, value: null } : x)))} options={[{ value: "title", label: "Name" }, ...watchable.map((p) => ({ value: p.id, label: p.name }))]} />
            <Select label="Test" size="sm" variant="filled" value={c.operator} onChange={(v) => setConditions((l) => l.map((x, j) => (j === i ? { ...x, operator: v as AutomationCondition["operator"] } : x)))} options={[{ value: "is", label: "is" }, { value: "is_not", label: "is not" }, { value: "contains", label: "contains" }, { value: "is_empty", label: "is empty" }, { value: "is_not_empty", label: "is not empty" }, ...(prop(c.propertyId)?.type === "date" ? [{ value: "before_today", label: "is before today" }, { value: "after_today", label: "is after today" }] : [])]} />
            {!["is_empty", "is_not_empty", "before_today", "after_today"].includes(c.operator) &&
              (prop(c.propertyId)?.options?.length ? (
                <Select label="Value" size="sm" variant="filled" value={String(c.value ?? "")} onChange={(v) => setConditions((l) => l.map((x, j) => (j === i ? { ...x, value: v } : x)))} options={prop(c.propertyId)!.options!.map((o) => ({ value: o.id, label: o.name }))} />
              ) : prop(c.propertyId)?.type === "checkbox" ? (
                <Select label="Value" size="sm" variant="filled" value={String(c.value === true || c.value === "true")} onChange={(v) => setConditions((l) => l.map((x, j) => (j === i ? { ...x, value: v === "true" } : x)))} options={[{ value: "true", label: "checked" }, { value: "false", label: "unchecked" }]} />
              ) : (
                <Input className="h-8 max-w-40" value={String(c.value ?? "")} onChange={(e) => setConditions((l) => l.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} aria-label="Value" />
              ))}
            <IconButton label="Remove condition" size="sm" onClick={() => setConditions((l) => l.filter((_, j) => j !== i))}><Trash2 className="size-3.5" /></IconButton>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          {conditions.length < 10 && <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setConditions((l) => [...l, { propertyId: watchable[0]?.id ?? "title", operator: "is", value: null }])}>Add condition</Button>}
          {conditions.length > 1 && <Select label="Match" size="sm" variant="filled" value={mode} onChange={(v) => setMode(v as "all" | "any")} options={[{ value: "all", label: "All must match" }, { value: "any", label: "Any can match" }]} />}
        </div>
      </fieldset>
      <ActionList title="Then" actions={actions} setActions={setActions} properties={properties} channels={channels} actionConns={actionConns} />
      {branches.map((b, bi) => (
        <div key={bi} className="grid gap-2 rounded-lg p-3 shadow-[0_0_0_1px_var(--line)]">
          <div className="flex items-center gap-2">
            <Input
              className="h-7 max-w-48 text-[12.5px] font-medium"
              value={b.name ?? `Branch ${bi + 2}`}
              onChange={(e) => setBranches((xs) => xs.map((x, j) => (j === bi ? { ...x, name: e.target.value } : x)))}
              aria-label={`Branch ${bi + 2} name`}
            />
            <span className="text-[12px] text-fg-3">Else if</span>
            <IconButton label="Remove branch" size="sm" className="ms-auto" onClick={() => setBranches((xs) => xs.filter((_, j) => j !== bi))}>
              <Trash2 className="size-3.5" />
            </IconButton>
          </div>
          {b.conditions.map((c, ci) => (
            <div key={ci} className="flex flex-wrap items-center gap-2">
              <Select label="Property" size="sm" variant="filled" value={c.propertyId} onChange={(id) => setBranches((xs) => xs.map((x, j) => (j === bi ? { ...x, conditions: x.conditions.map((y, k) => (k === ci ? { ...y, propertyId: id, value: null } : y)) } : x)))} options={[{ value: "title", label: "Name" }, ...watchable.map((p) => ({ value: p.id, label: p.name }))]} />
              <Select label="Test" size="sm" variant="filled" value={c.operator} onChange={(v) => setBranches((xs) => xs.map((x, j) => (j === bi ? { ...x, conditions: x.conditions.map((y, k) => (k === ci ? { ...y, operator: v as AutomationCondition["operator"] } : y)) } : x)))} options={[{ value: "is", label: "is" }, { value: "is_not", label: "is not" }, { value: "contains", label: "contains" }, { value: "is_empty", label: "is empty" }, { value: "is_not_empty", label: "is not empty" }]} />
              {!["is_empty", "is_not_empty", "before_today", "after_today"].includes(c.operator) && (
                prop(c.propertyId)?.options?.length ? (
                  <Select label="Value" size="sm" variant="filled" value={String(c.value ?? "")} onChange={(v) => setBranches((xs) => xs.map((x, j) => (j === bi ? { ...x, conditions: x.conditions.map((y, k) => (k === ci ? { ...y, value: v } : y)) } : x)))} options={prop(c.propertyId)!.options!.map((o) => ({ value: o.id, label: o.name }))} />
                ) : (
                  <Input className="h-8 max-w-40" value={String(c.value ?? "")} onChange={(e) => setBranches((xs) => xs.map((x, j) => (j === bi ? { ...x, conditions: x.conditions.map((y, k) => (k === ci ? { ...y, value: e.target.value } : y)) } : x)))} aria-label="Value" />
                )
              )}
              {b.conditions.length > 1 && (
                <IconButton label="Remove condition" size="sm" onClick={() => setBranches((xs) => xs.map((x, j) => (j === bi ? { ...x, conditions: x.conditions.filter((_, k) => k !== ci) } : x)))}><Trash2 className="size-3.5" /></IconButton>
              )}
            </div>
          ))}
          <ActionList
            title="Then"
            actions={b.actions}
            setActions={(f) => setBranches((xs) => xs.map((x, j) => (j === bi ? { ...x, actions: f(x.actions) } : x)))}
            properties={properties}
            channels={channels}
            actionConns={actionConns}
          />
        </div>
      ))}
      {conditions.length > 0 && branches.length < 5 && (
        <div>
          <Button
            size="sm"
            variant="ghost"
            icon={<Plus className="size-3.5" />}
            onClick={() => setBranches((xs) => [...xs, { name: `Branch ${xs.length + 2}`, conditions: [{ propertyId: watchable[0]?.id ?? "title", operator: "is", value: null }], conditionMode: "all", actions: [{ type: "notify", to: "assignees", message: "" }] }])}
          >
            Add branch (else if)
          </Button>
        </div>
      )}
      {(conditions.length > 0 || elseActions.length > 0) && <ActionList title="Otherwise" actions={elseActions} setActions={setElseActions} properties={properties} channels={channels} actionConns={actionConns} optional />}
      {preview && (
        <div className="rounded-lg bg-surface-2 p-3 text-[12.5px]" aria-label="Preview">
          <p className="mb-1 font-medium">{preview.matching} of {preview.total} rows match now{preview.nextRunAt ? ` · next run ${new Date(preview.nextRunAt).toLocaleString()}` : ""}</p>
          <ul className="grid gap-1">
            {preview.rows.slice(0, 6).map((r) => (
              <li key={r.recordId}><span className="font-medium">{r.title}</span> <span className="text-fg-3">({r.branch}) → {r.actions.length ? r.actions.join("; ") : "nothing"}</span></li>
            ))}
          </ul>
        </div>
      )}
      {rule?.history?.length ? (
        <details className="text-[12.5px]">
          <summary className="cursor-pointer text-fg-2">Recent runs</summary>
          <ul className="mt-1 grid gap-0.5 text-fg-3">{rule.history.map((h, i) => <li key={i}>{timeAgo(h.at)} · {h.title}{h.branch !== "then" ? ` (${h.branch})` : ""}</li>)}</ul>
        </details>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" className="me-auto" disabled={!actions.length || invalid(actions) || invalid(elseActions) || invalidBranches} onClick={() => read<NonNullable<typeof preview>>("automations.preview", { databaseId, automation: draft() }).then(setPreview, notifyError)}>Preview</Button>
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button
          variant="primary"
          pending={busy}
          disabled={!name.trim() || !actions.length || invalid(actions) || invalid(elseActions) || invalidBranches}
          onClick={async () => {
            setBusy(true);
            await onSave({ ...(rule ? { id: rule.id } : {}), name: name.trim(), enabled: rule?.enabled ?? true, ...draft() });
            setBusy(false);
          }}
        >
          Save automation
        </Button>
      </div>
    </div>
  );
}


type Channel = Connection;

/** One list of actions (Then, Branch, or Otherwise). */
function ActionList({ title, actions, setActions, properties, channels, actionConns, optional }: { title: string; actions: AutomationAction[]; setActions: (f: (l: AutomationAction[]) => AutomationAction[]) => void; properties: PropertyDef[]; channels: Channel[]; actionConns: Channel[]; optional?: boolean }) {
  const settable = properties.filter((p) => SETTABLE.has(p.type));
  const prop = (id: string) => properties.find((p) => p.id === id);
  const setAction = (i: number, a: AutomationAction) => setActions((list) => list.map((x, j) => (j === i ? a : x)));
  return (
    <fieldset className="grid gap-2 rounded-lg p-3 shadow-[0_0_0_1px_var(--line)]">
      <legend className="px-1 text-[12px] font-medium text-fg-3">{title}</legend>
      {optional && !actions.length && <p className="text-[12px] text-fg-3">Nothing when the conditions don&apos;t match. Add actions to branch.</p>}
        {actions.map((a, i) => (
          <div key={i} className="grid gap-1.5 rounded-md bg-surface-2 p-2">
            <div className="flex items-center gap-2">
              <Select
                label="Action"
                size="sm"
                variant="filled"
                value={a.type}
                onChange={(t) =>
                  setAction(
                    i,
                    t === "post"
                      ? { type: "post", connectionId: channels[0]?.id ?? "", message: "" }
                      : t === "provider_action"
                        ? {
                            type: "provider_action",
                            connectionId: actionConns[0]?.id ?? "",
                            action: actionConns[0]?.provider === "google_calendar" ? "calendar_create_event" : actionConns[0]?.provider === "plain" ? "plain_mark_done" : "github_create_issue",
                            config: {},
                          }
                        : t === "notify"
                          ? { type: "notify", to: "assignees", message: "" }
                          : t === "set"
                            ? { type: "set", propertyId: settable[0]?.id ?? "", value: null }
                            : { type: t as "set_now" | "assign_actor", propertyId: properties.find((p) => p.type === (t === "set_now" ? "date" : "person"))?.id ?? "" },
                  )
                }
                options={[
                  { value: "set", label: "Set a property" },
                  { value: "set_now", label: "Stamp a date with now" },
                  { value: "assign_actor", label: "Assign the person acting" },
                  { value: "notify", label: "Notify people" },
                  ...(channels.length || a.type === "post" ? [{ value: "post", label: "Post to Slack or Teams" }] : []),
                  ...(actionConns.length || a.type === "provider_action" ? [{ value: "provider_action", label: "Run action in connected service" }] : []),
                ]}
              />
              <IconButton label="Remove action" size="sm" className="ms-auto" onClick={() => setActions((list) => list.filter((_, j) => j !== i))}>
                <Trash2 className="size-3.5" />
              </IconButton>
            </div>
            {a.type === "provider_action" && (
              <div className="grid gap-2">
                <div className="flex flex-wrap gap-2">
                  <Select
                    label="Connection"
                    size="sm"
                    variant="filled"
                    value={a.connectionId}
                    onChange={(v) => {
                      const conn = actionConns.find((c) => c.id === v);
                      const act = conn?.provider === "google_calendar" ? "calendar_create_event" : conn?.provider === "plain" ? "plain_mark_done" : "github_create_issue";
                      setAction(i, { ...a, connectionId: v, action: act });
                    }}
                    options={actionConns.map((c) => ({ value: c.id, label: `${c.provider.replace("_", " ")} · ${c.account}` }))}
                  />
                  <Select
                    label="Service action"
                    size="sm"
                    variant="filled"
                    value={a.action}
                    onChange={(v) => setAction(i, { ...a, action: v as typeof a.action })}
                    options={[
                      { value: "github_create_issue", label: "Create a GitHub issue" },
                      { value: "calendar_create_event", label: "Add a Google Calendar event" },
                      { value: "plain_mark_done", label: "Mark Plain thread done" },
                    ]}
                  />
                </div>
                {a.action === "github_create_issue" && (
                  <Input className="h-8" value={a.config?.repo ?? ""} onChange={(e) => setAction(i, { ...a, config: { ...(a.config ?? {}), repo: e.target.value } })} placeholder="Repository (owner/name)" aria-label="GitHub repository" />
                )}
                {a.action === "calendar_create_event" && (
                  <Input className="h-8" value={a.config?.calendarId ?? "primary"} onChange={(e) => setAction(i, { ...a, config: { ...(a.config ?? {}), calendarId: e.target.value } })} placeholder="Calendar ID (primary)" aria-label="Calendar ID" />
                )}
              </div>
            )}
            {a.type === "set" && (
              <div className="flex flex-wrap gap-2">
                <Select label="Property" size="sm" variant="filled" value={a.propertyId} onChange={(id) => setAction(i, { ...a, propertyId: id, value: null })} options={settable.map((p) => ({ value: p.id, label: p.name }))} />
                {prop(a.propertyId)?.options?.length ? (
                  <Select label="Value" size="sm" variant="filled" value={String(a.value ?? "")} onChange={(v) => setAction(i, { ...a, value: v })} options={prop(a.propertyId)!.options!.map((o) => ({ value: o.id, label: o.name }))} />
                ) : prop(a.propertyId)?.type === "checkbox" ? (
                  <Select label="Value" size="sm" variant="filled" value={String(a.value === true)} onChange={(v) => setAction(i, { ...a, value: v === "true" })} options={[{ value: "true", label: "Checked" }, { value: "false", label: "Unchecked" }]} />
                ) : (
                  <Input className="h-8 max-w-48" value={String(a.value ?? "")} onChange={(e) => setAction(i, { ...a, value: e.target.value })} aria-label="Value" />
                )}
              </div>
            )}
            {(a.type === "set_now" || a.type === "assign_actor") && (
              <Select label="Property" size="sm" variant="filled" value={a.propertyId} onChange={(id) => setAction(i, { ...a, propertyId: id })} options={properties.filter((p) => p.type === (a.type === "set_now" ? "date" : "person")).map((p) => ({ value: p.id, label: p.name }))} />
            )}
            {a.type === "post" && (
              <>
                <Select label="Channel" size="sm" variant="filled" value={a.connectionId} onChange={(v) => setAction(i, { ...a, connectionId: v })} options={channels.map((c) => ({ value: c.id, label: `${c.provider === "slack" ? "Slack" : "Teams"} · ${c.account}` }))} />
                <Textarea rows={2} value={a.message} maxLength={500} onChange={(e) => setAction(i, { ...a, message: e.target.value })} placeholder="Message (the row's title and a link are added)" aria-label="Message" />
              </>
            )}
            {a.type === "notify" && (
              <>
                <Select label="Who" size="sm" variant="filled" value={Array.isArray(a.to) ? "assignees" : a.to} onChange={(v) => setAction(i, { ...a, to: v as "assignees" | "creator" })} options={[{ value: "assignees", label: "Everyone assigned (Person properties)" }, { value: "creator", label: "Whoever created the row" }]} />
                <Textarea rows={2} value={a.message} maxLength={500} onChange={(e) => setAction(i, { ...a, message: e.target.value })} placeholder="Message" aria-label="Message" />
              </>
            )}
          </div>
        ))}
      {actions.length < 10 && (
        <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setActions((l) => [...l, { type: "notify", to: "assignees", message: "" }])}>
          Add action
        </Button>
      )}
    </fieldset>
  );
}

/** Button automations, shown on a row's page. */
export function RowButtons({ recordId, databaseId }: { recordId: string; databaseId: string }) {
  const ws = useWorkspace();
  const q = useOp<{ automations: AutomationRule[] }>("automations.list", { databaseId });
  const buttons = (q.data?.automations ?? []).filter((r) => r.enabled && r.trigger.type === "button");
  const [busy, setBusy] = useState<string | null>(null);
  if (!buttons.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {buttons.map((b) => (
        <Button
          key={b.id}
          size="sm"
          icon={<Play className="size-3.5" />}
          pending={busy === b.id}
          onClick={async () => {
            setBusy(b.id);
            try {
              await ws.call("automations.press", { recordId, automationId: b.id });
              toast.success(`${b.trigger.type === "button" ? b.trigger.label : b.name} done`);
            } catch (err) {
              notifyError(err);
            } finally {
              setBusy(null);
            }
          }}
        >
          {b.trigger.type === "button" ? b.trigger.label : b.name}
        </Button>
      ))}
    </div>
  );
}
