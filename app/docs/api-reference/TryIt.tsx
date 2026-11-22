"use client";

import { useState } from "react";

/**
 * Sends one request to the API from this page with a token you paste. The token stays in this
 * tab's memory only. Use a test workspace: calls are real.
 */
export function TryIt({ operations }: { operations: string[] }) {
  const [token, setToken] = useState("");
  const [op, setOp] = useState(operations.includes("pages.tree") ? "pages.tree" : operations[0]);
  const [args, setArgs] = useState("{}");
  const [out, setOut] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const parsed = JSON.parse(args || "{}");
      const res = await fetch("/api/v1/ops", { method: "POST", headers: { Authorization: `Bearer ${token.trim()}`, "Content-Type": "application/json" }, body: JSON.stringify({ op, args: parsed }) });
      setOut(`HTTP ${res.status}\n${JSON.stringify(await res.json(), null, 2)}`);
    } catch (e) {
      setOut(e instanceof SyntaxError ? "The arguments aren't valid JSON." : String(e));
    } finally {
      setBusy(false);
    }
  };
  const field = "bg-surface w-full rounded-md px-2.5 py-1.5 font-mono text-[12.5px] shadow-[0_0_0_1px_var(--line)] outline-none focus:shadow-[0_0_0_1.5px_var(--accent)]";
  return (
    <section aria-label="Try it" className="bg-surface-2 mt-6 grid gap-2 rounded-xl p-4">
      <h2 className="text-[15px] font-semibold">Try it</h2>
      <input className={field} type="password" autoComplete="off" placeholder="App token (maxi_…)" aria-label="App token" value={token} onChange={(e) => setToken(e.target.value)} />
      <select className={field} aria-label="Operation" value={op} onChange={(e) => setOp(e.target.value)}>
        {operations.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
      <textarea className={field} rows={4} aria-label="Arguments (JSON)" value={args} onChange={(e) => setArgs(e.target.value)} spellCheck={false} />
      <div className="flex items-center gap-3">
        <button type="button" disabled={!/^maxi_[a-f0-9]{48}$/.test(token.trim()) || busy} onClick={send} className="bg-accent text-accent-fg rounded-md px-3 py-1.5 text-[13px] font-medium disabled:opacity-50">
          {busy ? "Sending…" : "Send"}
        </button>
        <span className="text-fg-3 text-[12px]">Calls are real. Use a test workspace.</span>
      </div>
      {out && <pre dir="ltr" className="bg-surface max-h-80 overflow-auto rounded-md p-2.5 font-mono text-[12px]">{out}</pre>}
    </section>
  );
}
