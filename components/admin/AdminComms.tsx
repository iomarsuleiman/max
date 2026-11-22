"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Megaphone, Plus } from "@/components/icons";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { Button, Dialog, EmptyState, Field, Input, Segmented, Select, Skeleton, Textarea, cn } from "@/components/ui";
import { notifyError } from "@/components/workspace/context";
import { timeAgo } from "@/lib/client/format";
import { useAdminApi } from "@/lib/client/admin";
import { CATEGORY_LABEL, useCommsApi, useCommsRead, type Announcement, type Category } from "@/lib/client/communications";
import { AnnouncementCard, BannerBar, OfficialTag, PopupContent } from "@/components/updates/Updates";

type Status = "draft" | "testing" | "scheduled" | "published" | "paused" | "expired" | "withdrawn" | "archived";
interface Row {
  _id: string;
  title: string;
  summary: string;
  body: string;
  category: Category;
  severity: "info" | "important" | "critical";
  version: string | null;
  cta: { label: string; href: string } | null;
  ar: { title: string; summary: string; body: string; ctaLabel: string } | null;
  surfaces: { feed: boolean; inbox: boolean; banner: boolean; popup: boolean };
  popupMode: "once" | "until_ack";
  audience: { kind: "all" | "orgs" | "cohort" | "staff"; orgIds: string[]; orgRoles: string[]; emails: string[]; lang: "en" | "ar" | null };
  publishAt: number | null;
  expiresAt: number | null;
  status: Status;
  createdByName: string | null;
  approvedBy: string | null;
  publishedAt: number | null;
  revisions: { at: number; title: string; summary: string }[];
  createdAt: number;
  updatedAt: number;
  stats: { delivered: number; seen: number; dismissed: number; acknowledged: number; clicked: number };
}

const STATUS_TONE: Record<Status, string> = { draft: "bg-surface-2 text-fg-2", testing: "bg-warning-soft", scheduled: "bg-accent-soft text-accent-text", published: "bg-success-soft text-success", paused: "bg-surface-2 text-fg-2", expired: "bg-surface-2 text-fg-3", withdrawn: "bg-danger-soft text-danger", archived: "bg-surface-2 text-fg-3" };

/** Admin → Communications: official Max announcements and release notes, from draft to delivery. */
export function AdminComms({ readOnly }: { readOnly: boolean }) {
  const q = useCommsRead<{ announcements: Row[] }>("staffList", {});
  const api = useCommsApi();
  const [editing, setEditing] = useState<Row | "new" | null>(null);
  const [publishing, setPublishing] = useState<Row | null>(null);
  const [now] = useState(() => Date.now());
  const act = (r: Row, action: "test" | "pause" | "withdraw" | "archive" | "draft", done: string) => api.call("staffAct", { id: r._id, action }).then(() => toast.success(done), notifyError);
  if (q.error) return <EmptyState icon={<Megaphone />} title="Communications aren't available to you" body={q.error.message} className="mt-12" />;
  if (!q.data) return <Skeleton className="mt-8 h-64" />;
  const list = q.data.announcements;
  return (
    <div className="mt-8 grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-[13px] text-fg-3">One announcement, shown where you choose: What&apos;s New, the inbox, a banner or a popup. Only Max staff can publish; organization admins announce to their own organization.</p>
        {!readOnly && <Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setEditing("new")}>New announcement</Button>}
      </div>
      {list.length === 0 ? (
        <EmptyState icon={<Megaphone />} title="No announcements yet" body="Write release notes and notices for Max's users. Test them on staff before publishing." />
      ) : (
        <ul className="grid gap-3" aria-label="Announcements">
          {list.map((r) => (
            <li key={r._id} className="settings-card grid gap-2 py-3 text-[13.5px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn("rounded-full px-2 py-0.5 text-[11.5px] font-medium capitalize", STATUS_TONE[r.status])}>{r.status}</span>
                <OfficialTag a={{ category: r.category, severity: r.severity, test: false }} />
                <b className="min-w-0 flex-1 truncate font-semibold">{r.title}</b>
                <span className="text-[12px] text-fg-3">{r.publishedAt ? `published ${timeAgo(r.publishedAt)}` : r.publishAt ? `scheduled ${new Date(r.publishAt).toLocaleString()}` : `updated ${timeAgo(r.updatedAt)}`}</span>
              </div>
              <p className="text-fg-2">{r.summary}</p>
              <p className="text-[12px] text-fg-3">
                {[r.surfaces.feed && "What's New", r.surfaces.inbox && "inbox", r.surfaces.banner && "banner", r.surfaces.popup && `popup (${r.popupMode === "until_ack" ? "until acknowledged" : "once"})`].filter(Boolean).join(", ")} · {audienceText(r.audience)}
                {r.ar ? " · English and Arabic" : ""}
                {" · "}
                {r.stats.delivered} in inboxes · {r.stats.seen} seen · {r.stats.dismissed} dismissed · {r.stats.acknowledged} acknowledged · {r.stats.clicked} clicked
              </p>
              {!readOnly && (
                <div className="flex flex-wrap gap-1.5">
                  {["draft", "testing", "paused", "scheduled", "published"].includes(r.status) && <Button size="xs" onClick={() => setEditing(r)}>Edit</Button>}
                  {(r.status === "draft" || r.status === "testing") && <Button size="xs" onClick={() => act(r, "test", "Sent to Max's staff only")}>Send test to staff</Button>}
                  {["draft", "testing", "paused"].includes(r.status) && <Button size="xs" variant="primary" onClick={() => setPublishing(r)}>{r.publishAt && r.publishAt > now ? "Schedule" : "Publish"}</Button>}
                  {(r.status === "published" || r.status === "scheduled") && <Button size="xs" variant="ghost" onClick={() => act(r, "pause", "Paused: hidden until you publish it again")}>Pause</Button>}
                  {(r.status === "published" || r.status === "paused") && <Button size="xs" variant="ghost" className="text-danger hover:bg-danger-soft" onClick={() => act(r, "withdraw", "Withdrawn everywhere, inboxes too")}>Withdraw</Button>}
                  {!["archived"].includes(r.status) && <Button size="xs" variant="ghost" onClick={() => act(r, "archive", "Archived")}>Archive</Button>}
                </div>
              )}
              {r.revisions.length > 0 && (
                <details className="text-[12px] text-fg-3">
                  <summary className="cursor-pointer">{r.revisions.length} earlier version{r.revisions.length === 1 ? "" : "s"}</summary>
                  <ul className="mt-1 grid gap-0.5">{r.revisions.map((v, i) => <li key={i}>{timeAgo(v.at)}: “{v.title}”: {v.summary}</li>)}</ul>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && <Editor row={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {publishing && <PublishDialog row={publishing} onClose={() => setPublishing(null)} />}
    </div>
  );
}

function audienceText(a: Row["audience"]) {
  const base = a.kind === "all" ? "everyone" : a.kind === "staff" ? "Max staff only" : a.kind === "cohort" ? `${a.emails.length} pilot people` : `${a.orgIds.length} organization${a.orgIds.length === 1 ? "" : "s"}${a.orgRoles.length ? ` (${a.orgRoles.join(", ")})` : ""}`;
  return a.lang ? `${base}, ${a.lang === "ar" ? "Arabic" : "English"} readers` : base;
}

const toLocal = (t: number | null) => (t ? new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "");
const fromLocal = (s: string) => (s ? new Date(s).getTime() : null);

function Editor({ row, onClose }: { row: Row | null; onClose: () => void }) {
  const api = useCommsApi();
  const admin = useAdminApi();
  const [lang, setLang] = useState<"en" | "ar">("en");
  const [f, setF] = useState({
    title: row?.title ?? "",
    summary: row?.summary ?? "",
    body: row?.body ?? "",
    category: row?.category ?? ("feature" as Category),
    severity: row?.severity ?? ("info" as Row["severity"]),
    version: row?.version ?? "",
    ctaLabel: row?.cta?.label ?? "",
    ctaHref: row?.cta?.href ?? "",
    arTitle: row?.ar?.title ?? "",
    arSummary: row?.ar?.summary ?? "",
    arBody: row?.ar?.body ?? "",
    arCta: row?.ar?.ctaLabel ?? "",
    surfaces: row?.surfaces ?? { feed: true, inbox: false, banner: false, popup: false },
    popupMode: row?.popupMode ?? ("once" as const),
    audience: row?.audience ?? { kind: "all" as const, orgIds: [], orgRoles: [], emails: [], lang: null },
    publishAt: toLocal(row?.publishAt ?? null),
    expiresAt: toLocal(row?.expiresAt ?? null),
  });
  const [preview, setPreview] = useState<"feed" | "banner" | "popup">("feed");
  const [openedAt] = useState(() => Date.now());
  const [previewLang, setPreviewLang] = useState<"en" | "ar">("en");
  const [narrow, setNarrow] = useState(false);
  const [dark, setDark] = useState(false);
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState<{ eligible: number; of: number } | null>(null);
  const [orgs, setOrgs] = useState<{ id: string; name: string }[]>([]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const audienceKey = JSON.stringify(f.audience);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => api.read<{ eligible: number; of: number }>("staffAudience", { audience: JSON.parse(audienceKey) }).then((r) => live && setSize(r), () => undefined), 300);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [api, audienceKey]);
  useEffect(() => {
    if (f.audience.kind !== "orgs" || orgs.length) return;
    admin.organizations({ limit: 100 }).then((r) => setOrgs(r.organizations.map((o) => ({ id: o.id, name: o.name }))), () => undefined);
  }, [f.audience.kind, orgs.length, admin]);
  const input = () => ({
    title: f.title,
    summary: f.summary,
    body: f.body,
    category: f.category,
    severity: f.severity,
    version: f.version || null,
    cta: f.ctaLabel && f.ctaHref ? { label: f.ctaLabel, href: f.ctaHref } : null,
    ar: f.arTitle || f.arSummary ? { title: f.arTitle, summary: f.arSummary, body: f.arBody, ctaLabel: f.arCta } : null,
    surfaces: f.surfaces,
    popupMode: f.popupMode,
    audience: f.audience,
    publishAt: fromLocal(f.publishAt),
    expiresAt: fromLocal(f.expiresAt),
  });
  const sample: Announcement = useMemo(() => {
    const i = input();
    return { id: "preview", title: i.title || "Title", summary: i.summary || "A one-line summary.", body: i.body, category: i.category, severity: i.severity, version: i.version, cta: i.cta, ar: i.ar ? { title: i.ar.title, summary: i.ar.summary, body: i.ar.body, ctaLabel: i.ar.ctaLabel } : null, surfaces: i.surfaces, popupMode: i.popupMode, test: false, at: openedAt, seen: false, dismissed: false, acknowledged: false };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f, openedAt]);
  const save = async () => {
    setBusy(true);
    try {
      await api.call("staffSave", { ...(row ? { id: row._id } : {}), input: input() });
      toast.success(row ? "Saved" : "Draft saved. Test it on staff, then publish.");
      onClose();
    } catch (e) {
      notifyError(e);
      setBusy(false);
    }
  };
  const surface = (k: keyof typeof f.surfaces, label: string) => (
    <label className="flex items-center gap-2 text-[13px]">
      <input type="checkbox" checked={f.surfaces[k]} onChange={(e) => set("surfaces", { ...f.surfaces, [k]: e.target.checked })} /> {label}
    </label>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={row ? "Edit announcement" : "New announcement"} size="xl" footer={<><span className="me-auto text-[12px] text-fg-3">{size ? `${size.eligible.toLocaleString()} of ${size.of.toLocaleString()} people would get it` : "Counting the audience…"}</span><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" pending={busy} onClick={save}>{row ? "Save" : "Save draft"}</Button></>}>
      <div className="grid gap-5 px-5 pb-4 lg:grid-cols-[1fr_380px]">
        <div className="grid content-start gap-3">
          <Segmented label="Language" size="sm" value={lang} onChange={setLang} options={[{ value: "en", label: "English" }, { value: "ar", label: "العربية" }]} />
          {lang === "en" ? (
            <>
              <Field label="Title" htmlFor="c-title"><Input id="c-title" value={f.title} maxLength={120} onChange={(e) => set("title", e.target.value)} /></Field>
              <Field label="Summary" htmlFor="c-sum" help="One line. Shown in the inbox, banner and lists."><Input id="c-sum" value={f.summary} maxLength={300} onChange={(e) => set("summary", e.target.value)} /></Field>
              <Field label="Details (optional)" htmlFor="c-body" help="Plain text. A blank line starts a paragraph; lines starting with “- ” become a list."><Textarea id="c-body" rows={5} value={f.body} maxLength={6000} onChange={(e) => set("body", e.target.value)} /></Field>
            </>
          ) : (
            <div dir="rtl" className="grid gap-3">
              <Field label="العنوان" htmlFor="c-ar-title"><Input id="c-ar-title" value={f.arTitle} maxLength={120} onChange={(e) => set("arTitle", e.target.value)} /></Field>
              <Field label="الملخص" htmlFor="c-ar-sum"><Input id="c-ar-sum" value={f.arSummary} maxLength={300} onChange={(e) => set("arSummary", e.target.value)} /></Field>
              <Field label="التفاصيل" htmlFor="c-ar-body"><Textarea id="c-ar-body" rows={5} value={f.arBody} maxLength={6000} onChange={(e) => set("arBody", e.target.value)} /></Field>
              <Field label="نص الزر" htmlFor="c-ar-cta"><Input id="c-ar-cta" value={f.arCta} maxLength={40} onChange={(e) => set("arCta", e.target.value)} /></Field>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <Select label="Category" variant="filled" value={f.category} onChange={(v) => set("category", v as Category)} options={(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))} />
            <Select label="Severity" variant="filled" value={f.severity} onChange={(v) => set("severity", v as Row["severity"])} options={[{ value: "info", label: "Info" }, { value: "important", label: "Important" }, { value: "critical", label: "Critical" }]} />
            <Field label="Version (optional)" htmlFor="c-ver"><Input id="c-ver" value={f.version} maxLength={40} placeholder="2026.11" onChange={(e) => set("version", e.target.value)} /></Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Button label (optional)" htmlFor="c-cta"><Input id="c-cta" value={f.ctaLabel} maxLength={40} placeholder="Try it" onChange={(e) => set("ctaLabel", e.target.value)} /></Field>
            <Field label="Button link" htmlFor="c-href" help="Inside Max only, like /work."><Input id="c-href" value={f.ctaHref} placeholder="/work" onChange={(e) => set("ctaHref", e.target.value)} /></Field>
          </div>
          <fieldset className="grid gap-1.5 rounded-lg p-3 shadow-[0_0_0_1px_var(--line)]">
            <legend className="px-1 text-[12px] font-medium text-fg-3">Where it shows</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {surface("feed", "What's New")}
              {surface("inbox", "Inbox")}
              {surface("banner", "Banner")}
              {surface("popup", "Popup")}
            </div>
            {f.surfaces.popup && <Select label="Popup" size="sm" variant="filled" value={f.popupMode} onChange={(v) => set("popupMode", v as "once" | "until_ack")} options={[{ value: "once", label: "Show once" }, { value: "until_ack", label: "Until they acknowledge it" }]} />}
            <p className="text-[12px] text-fg-3">Save popups for big changes. Popups wait while someone is typing.</p>
          </fieldset>
          <fieldset className="grid gap-2 rounded-lg p-3 shadow-[0_0_0_1px_var(--line)]">
            <legend className="px-1 text-[12px] font-medium text-fg-3">Who gets it</legend>
            <div className="flex flex-wrap gap-2">
              <Select label="Audience" size="sm" variant="filled" value={f.audience.kind} onChange={(v) => set("audience", { ...f.audience, kind: v as Row["audience"]["kind"] })} options={[{ value: "all", label: "Everyone" }, { value: "orgs", label: "Chosen organizations" }, { value: "cohort", label: "A pilot group (emails)" }, { value: "staff", label: "Max staff only" }]} />
              <Select label="Language" size="sm" variant="filled" value={f.audience.lang ?? "any"} onChange={(v) => set("audience", { ...f.audience, lang: v === "any" ? null : (v as "en" | "ar") })} options={[{ value: "any", label: "Any language" }, { value: "en", label: "English readers" }, { value: "ar", label: "Arabic readers" }]} />
            </div>
            {f.audience.kind === "orgs" && (
              <>
                <div className="max-h-32 overflow-y-auto rounded-md p-1 shadow-[0_0_0_1px_var(--line)]">
                  {orgs.map((o) => (
                    <label key={o.id} className="flex items-center gap-2 px-1.5 py-1 text-[13px]">
                      <input type="checkbox" checked={f.audience.orgIds.includes(o.id)} onChange={(e) => set("audience", { ...f.audience, orgIds: e.target.checked ? [...f.audience.orgIds, o.id] : f.audience.orgIds.filter((x) => x !== o.id) })} /> {o.name}
                    </label>
                  ))}
                  {!orgs.length && <p className="px-1.5 py-1 text-[12.5px] text-fg-3">No organizations yet.</p>}
                </div>
                <div className="flex flex-wrap gap-x-4 text-[13px]">
                  {(["owner", "admin", "member"] as const).map((r) => (
                    <label key={r} className="flex items-center gap-1.5"><input type="checkbox" checked={f.audience.orgRoles.includes(r)} onChange={(e) => set("audience", { ...f.audience, orgRoles: e.target.checked ? [...f.audience.orgRoles, r] : f.audience.orgRoles.filter((x) => x !== r) })} /> {r}s only</label>
                  ))}
                </div>
              </>
            )}
            {f.audience.kind === "cohort" && <Textarea rows={3} value={f.audience.emails.join("\n")} onChange={(e) => set("audience", { ...f.audience, emails: e.target.value.split(/[\s,]+/).filter(Boolean) })} placeholder="one email per line" aria-label="Pilot emails" />}
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Publish at (optional)" htmlFor="c-pub" help="Empty: when you press Publish."><Input id="c-pub" type="datetime-local" value={f.publishAt} onChange={(e) => set("publishAt", e.target.value)} /></Field>
            <Field label="Expires (optional)" htmlFor="c-exp"><Input id="c-exp" type="datetime-local" value={f.expiresAt} onChange={(e) => set("expiresAt", e.target.value)} /></Field>
          </div>
        </div>
        <aside className="grid content-start gap-2" aria-label="Preview">
          <div className="flex flex-wrap items-center gap-1.5">
            <Segmented label="Preview surface" size="sm" value={preview} onChange={setPreview} options={[{ value: "feed", label: "Feed" }, { value: "banner", label: "Banner" }, { value: "popup", label: "Popup" }]} />
            <Segmented label="Preview language" size="sm" value={previewLang} onChange={setPreviewLang} options={[{ value: "en", label: "EN" }, { value: "ar", label: "AR" }]} />
            <Segmented label="Preview size" size="sm" value={narrow ? "phone" : "desktop"} onChange={(v) => setNarrow(v === "phone")} options={[{ value: "desktop", label: "Desktop" }, { value: "phone", label: "Phone" }]} />
            <Segmented label="Preview theme" size="sm" value={dark ? "dark" : "light"} onChange={(v) => setDark(v === "dark")} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
          </div>
          <div className={cn("overflow-hidden rounded-xl bg-canvas text-fg shadow-[0_0_0_1px_var(--line)]", dark && "dark", narrow ? "mx-auto w-[300px]" : "w-full")}>
            {preview === "feed" ? (
              <ul className="p-3"><AnnouncementCard a={sample} lang={previewLang} /></ul>
            ) : preview === "banner" ? (
              <div><BannerBar a={sample} lang={previewLang} /><div className="h-24" /></div>
            ) : (
              <div className="bg-[var(--scrim)] p-3"><div className="rounded-xl bg-overlay pt-3 shadow-dialog"><PopupContent a={sample} lang={previewLang} /></div></div>
            )}
          </div>
          <p className="flex items-center gap-1.5 text-[12px] text-fg-3"><Doodle icon={Megaphone} color={DOODLE.orange} size={12} /> Exactly what people will see. Test on staff before publishing.</p>
        </aside>
      </div>
    </Dialog>
  );
}

/** Publishing: broad or critical announcements need the title typed back. */
function PublishDialog({ row, onClose }: { row: Row; onClose: () => void }) {
  const api = useCommsApi();
  const [now] = useState(() => Date.now());
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const broad = row.audience.kind === "all" || row.severity === "critical";
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.call<{ status: string }>("staffAct", { id: row._id, action: "publish", confirmTitle: typed });
      toast.success(r.status === "scheduled" ? "Scheduled" : "Published");
      onClose();
    } catch (e) {
      notifyError(e);
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={row.publishAt && row.publishAt > now ? "Schedule this announcement?" : "Publish this announcement?"} description={`“${row.title}” goes to ${audienceText(row.audience)}. It's labeled Official Max and can be withdrawn later.`} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" pending={busy} disabled={broad && typed.trim() !== row.title} onClick={go}>{row.publishAt && row.publishAt > now ? "Schedule" : "Publish"}</Button></>}>
      <div className="grid gap-2 px-5 pb-4">
        {broad && (
          <Field label={row.severity === "critical" ? "Critical notices need another staff member to publish them. Type the title to confirm" : "This goes to everyone. Type the title to confirm"} htmlFor="c-confirm">
            <Input id="c-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={row.title} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}
