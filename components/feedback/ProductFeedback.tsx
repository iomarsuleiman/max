"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button, Dialog, Field, Input, Select, Switch, Textarea } from "@/components/ui";
import Link from "next/link";
import { VERSION } from "@/lib/config";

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

type FeedbackProps = { area: Area; crash: boolean; initialMessage?: string };

function ProductFeedbackDialog({ onClose, ...props }: FeedbackProps & { onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={v => { if (!v && !busy) onClose(); }} title="Send feedback" description="Report a problem or tell us what could be better.">
      <ProductFeedbackForm {...props} onClose={onClose} onBusyChange={setBusy} />
    </Dialog>
  );
}

/** Shared by the in-app dialog and the public Max recovery page. */
export function ProductFeedbackForm({ area: initialArea, crash, initialMessage, onClose, onBusyChange }: FeedbackProps & { onClose?: () => void; onBusyChange?: (busy: boolean) => void }) {
  const fieldId = useId();
  const [kind, setKind] = useState<Kind>(crash ? "Crash" : "Bug");
  const [area, setArea] = useState<Area>(initialArea);
  const [message, setMessage] = useState(initialMessage ?? (crash ? (initialArea === "Editor" ? "The editor stopped working." : "Max could not load this page.") : ""));
  const [credit,setCredit]=useState(false);
  const [alias,setAlias]=useState("");
  const creditEnabled=process.env.NEXT_PUBLIC_MAX_FEEDBACK_CREDIT_ENABLED==="1";
  const validAlias=/^[\p{L}\p{M}\p{N} _-]{1,40}$/u.test(alias.trim());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const attempt = useRef<{ payload: string; key: string } | null>(null);
  const sending = useRef(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending.current || message.trim().length < 6 || (creditEnabled&&credit&&!validAlias)) return;
    sending.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    try {
      const payload = { kind, area, message: message.trim(), version: VERSION,...(creditEnabled&&credit?{publicAlias:alias.trim()}: {}) };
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
      setError("We couldn’t send your report. Your text is still here. Try again when you’re connected.");
    } finally { sending.current = false; setBusy(false); onBusyChange?.(false); }
  };
  if (receipt) return <div className="grid gap-3" role="status">
    <p className="text-sm">Thanks for telling us. Your report was sent.</p>
    <p className="text-xs text-fg-3">Receipt: {receipt}</p>
    {onClose ? <div className="flex justify-end"><Button onClick={onClose}>Done</Button></div> : <Link className="text-sm underline underline-offset-2" href="/home">Go to my pages</Link>}
  </div>;

  return <form onSubmit={submit} className="grid min-w-0 gap-4">
    <Field label="Type" htmlFor={fieldId + "-type"}>
      <Select<Kind> id={fieldId + "-type"} label="Type" value={kind} disabled={busy} onChange={setKind} options={kinds.map(value => ({ value, label: value }))} />
    </Field>
    <Field label="Area" htmlFor={fieldId + "-area"}>
      <Select<Area> id={fieldId + "-area"} label="Area" value={area} disabled={busy} onChange={setArea} options={areas.map(value => ({ value, label: value }))} />
    </Field>
    <Field label="What happened or what would you change?" htmlFor={fieldId + "-message"}>
      <Textarea id={fieldId + "-message"} required minLength={6} maxLength={2000} rows={5} disabled={busy} value={message} onChange={e => setMessage(e.target.value)} placeholder="Tell us what you expected and what happened." className="resize-y" />
    </Field>
    {creditEnabled&&<div className="grid gap-2"><div className="flex items-center gap-2"><Switch label="Allow public credit" checked={credit} onCheckedChange={setCredit} disabled={busy}/><span className="text-sm">Allow Max to credit my chosen name publicly</span></div>{credit&&<Field label="Public name (not an email)" htmlFor={fieldId+"-alias"}><Input id={fieldId+"-alias"} value={alias} onChange={e=>setAlias(e.target.value)} maxLength={40} disabled={busy} required/></Field>}<p className="text-xs text-fg-3">Anonymous by default. Public credit is optional and can be withdrawn with your receipt.</p></div>}
    <p className="text-xs text-fg-3">Stored in our private feedback inbox in Chaos, with Max version {VERSION} and the selected area. No page contents, account details or error logs are attached automatically. Please don’t include confidential information. <Link href="/privacy" className="underline">Privacy</Link> · <Link href="/feedback-policy" className="underline">Feedback policy</Link></p>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      {onClose && <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>}
      <Button type="submit" variant="primary" pending={busy} disabled={busy || message.trim().length < 6 || (creditEnabled&&credit&&!validAlias)}>Send report</Button>
    </div>
  </form>;
}
