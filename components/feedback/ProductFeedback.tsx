"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Dialog, Select } from "@/components/ui";
import { VERSION } from "@/lib/config";

const FORM_URL = "https://chaos.fail/f/y4h9v9c43d";
const ENDPOINT = "https://chaos.fail/api/max-feedback";
const kinds = ["Bug", "Feature request", "Feedback", "Crash"] as const;
const areas = ["Settings", "Editor", "Pages", "Database", "Workspace", "Account", "Recovery", "Other"] as const;
type Kind = typeof kinds[number];
type Area = typeof areas[number];

/** Report text is deliberately reviewed by the user. Never transmit stacks, URLs, page contents, or IDs. */
export function ProductFeedbackButton({ area = "Other", crash = false, label = "Report" }: { area?: Area; crash?: boolean; label?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button size="sm" onClick={() => setOpen(true)}>{label}</Button>
    {open && <ProductFeedbackDialog area={area} crash={crash} onClose={() => setOpen(false)} />}
  </>;
}

/** Global entry for unexpected operation failures. The event carries no error details. */
export function ProductFeedbackHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener("max:product-feedback", show);
    return () => window.removeEventListener("max:product-feedback", show);
  }, []);
  return open ? <ProductFeedbackDialog area="Other" crash={false} initialMessage="An action in Max failed." onClose={() => setOpen(false)} /> : null;
}

function ProductFeedbackDialog({ area: initialArea, crash, initialMessage, onClose }: { area: Area; crash: boolean; initialMessage?: string; onClose: () => void }) {
  const [kind, setKind] = useState<Kind>(crash ? "Crash" : "Bug");
  const [area, setArea] = useState<Area>(initialArea);
  const [message, setMessage] = useState(initialMessage ?? (crash ? (initialArea === "Editor" ? "The editor stopped working." : "Max could not load this page.") : ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const attempt = useRef<{ payload: string; key: string } | null>(null);
  const sending = useRef(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending.current || message.trim().length < 6) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const payload = { kind, area, message: message.trim(), version: VERSION };
      const serialized = JSON.stringify(payload);
      if (attempt.current?.payload !== serialized) attempt.current = { payload: serialized, key: crypto.randomUUID() };
      const res = await fetch(ENDPOINT, {
        method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, submissionKey: attempt.current.key }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json();
      if (!res.ok || data.ok !== true || typeof data.receipt !== "string") throw new Error("Report not accepted");
      setReceipt(data.receipt);
    } catch {
      setError("We couldn't send the report. Try again, or open the feedback form below.");
    } finally { sending.current = false; setBusy(false); }
  };
  return <Dialog open onOpenChange={v => { if (!v && !busy) onClose(); }} title="Send feedback" description="Help us make Max better. Your report goes to our private feedback inbox in Chaos.">
    {receipt ? <div className="grid gap-3 px-5 pb-5 pt-2" role="status">
      <p className="text-[14px]">Thanks for telling us. Your report was sent.</p>
      <p className="text-[12px] text-fg-3">Receipt: {receipt}</p>
      <div className="flex justify-end"><Button onClick={onClose}>Done</Button></div>
    </div> : <form onSubmit={submit} className="grid min-w-0 gap-3 px-5 pb-5 pt-2">
      <Select label="Type" value={kind} onChange={v => setKind(v as Kind)} options={kinds.map(value => ({ value, label: value }))} />
      <Select label="Area" value={area} onChange={v => setArea(v as Area)} options={areas.map(value => ({ value, label: value }))} />
      <label className="grid gap-1.5 text-[13px]">
        What happened or what would you change?
        <textarea required minLength={6} maxLength={2000} rows={5} disabled={busy} value={message} onChange={e => setMessage(e.target.value)} placeholder="Tell us what you expected and what happened." className="min-w-0 resize-y rounded-md bg-surface px-3 py-2 text-[14px] shadow-[inset_0_0_0_1px_var(--line)] outline-none focus:shadow-[inset_0_0_0_1.5px_var(--accent)]" />
      </label>
      <p className="text-[12px] text-fg-3">Includes Max version {VERSION} and the selected area. No page contents, account details or error logs are attached automatically. Please don't include confidential information.</p>
      {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a className="text-[12px] text-fg-3 underline underline-offset-2" href={FORM_URL} target="_blank" rel="noreferrer">Open feedback form</a>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" pending={busy} disabled={busy || message.trim().length < 6}>Send report</Button>
        </div>
      </div>
    </form>}
  </Dialog>;
}
