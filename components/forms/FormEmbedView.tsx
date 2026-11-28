"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ArrowUpRight, ClipboardList, Globe, Plus } from "@/components/icons";
import { ButterflyLoader } from "@/components/brand/Logo";
import { Button, Notice, Segmented, Select, cn } from "@/components/ui";
import { PageIcon } from "@/components/workspace/PageIcon";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { useOp } from "@/lib/client/data";
import { makeUploader, rememberResult, usePublicForm, type PublicForm } from "@/lib/client/forms";
import type { FormQuestion, FormSettings } from "@/lib/domain/forms";
import { FormRespond } from "./FormRespond";
import { FormResults } from "./FormResults";

interface EmbedState {
  form: {
    pageId: string;
    title: string;
    icon: string | null;
    description: string;
    questions: FormQuestion[];
    settings: FormSettings;
    status: "draft" | "published" | "closed";
    version: number;
    publicToken: string | null;
    customLink: string | null;
    responseCount: number;
    databaseId: string | null;
  };
  unpublishedChanges: boolean;
  problems: { message: string }[];
}

type Tab = "answer" | "responses";

/**
 * A form, quiz or exam inside a page. Readers answer it in place (exams open in their own full
 * screen, with the server's timer); people who can edit the page also see responses and open the
 * full editor. The form itself is still a page, so its sharing, history and database are unchanged.
 */
export function FormEmbedView({ formPageId, editable, onBind, forms, createForm, open }: {
  formPageId: string;
  editable: boolean;
  onBind: (formPageId: string) => void;
  /** Forms in this workspace that can be embedded. */
  forms: { id: string; title: string; icon: string | null }[];
  createForm: () => Promise<string | null>;
  open: (pageId: string) => void;
}) {
  if (!formPageId) return <EmbedPicker editable={editable} onBind={onBind} forms={forms} createForm={createForm} />;
  return <BoundEmbed formPageId={formPageId} editable={editable} open={open} />;
}

function EmbedPicker({ editable, onBind, forms, createForm }: { editable: boolean; onBind: (id: string) => void; forms: { id: string; title: string; icon: string | null }[]; createForm: () => Promise<string | null> }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="my-1 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3.5">
      <span className="inline-flex items-center gap-2 text-[14px] text-fg-2">
        <ClipboardList className="size-4 text-fg-3" aria-hidden />
        {editable ? "Embed a form, quiz or exam" : "No form chosen yet"}
      </span>
      {editable && (
        <div className="ms-auto flex flex-wrap items-center gap-2">
          {forms.length > 0 && (
            <Select
              label="Choose a form"
              size="sm"
              placeholder="Choose a form…"
              value=""
              onChange={(id) => onBind(id)}
              options={forms.map((f) => ({ value: f.id, label: f.title || "Untitled form", icon: <PageIcon icon={f.icon} kind="page" size={14} /> }))}
            />
          )}
          <Button
            size="sm"
            variant="primary"
            icon={<Plus className="size-3.5" />}
            pending={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const id = await createForm();
                if (id) onBind(id);
              } finally {
                setBusy(false);
              }
            }}
          >
            New form
          </Button>
        </div>
      )}
    </div>
  );
}

function BoundEmbed({ formPageId, editable, open }: { formPageId: string; editable: boolean; open: (pageId: string) => void }) {
  const ws = useWorkspace();
  const q = useOp<EmbedState>("forms.get", { pageId: formPageId });
  const [tab, setTab] = useState<Tab>("answer");
  const [publishing, setPublishing] = useState(false);

  if (q.error) {
    return (
      <div className="my-1">
        <Notice tone="warning" title="This form can't be shown">{q.error.code === "NOT_FOUND" ? "It was deleted or you no longer have access to it." : q.error.message}</Notice>
      </div>
    );
  }
  if (!q.data) {
    return (
      <div className="my-1 flex items-center gap-2.5 rounded-xl border border-line bg-surface px-4 py-5 text-[13.5px] text-fg-3">
        <ButterflyLoader className="size-4" decorative />
        <span>Loading form…</span>
      </div>
    );
  }

  const f = q.data.form;
  const kind = f.settings.exam?.enabled ? "Exam" : f.settings.quiz?.enabled ? "Quiz" : "Form";
  const status = f.status === "published" ? { dot: "bg-success", label: "Accepting responses" } : f.status === "closed" ? { dot: "bg-fg-3", label: "Closed" } : { dot: "bg-warning", label: "Draft" };
  const publish = async () => {
    setPublishing(true);
    try {
      await ws.call("forms.publish", { pageId: formPageId });
      toast.success(`${kind} published.`);
    } catch (err) {
      notifyError(err, "Couldn't publish.");
    } finally {
      setPublishing(false);
    }
  };

  return (
    <section className="my-1 overflow-hidden rounded-xl border border-line bg-surface" aria-label={f.title || "Form"}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2.5">
        <button type="button" className="flex min-w-0 items-center gap-2 rounded-md text-start hover:text-fg-2" onClick={() => open(formPageId)}>
          <PageIcon icon={f.icon} kind="page" size={18} />
          <span className="truncate text-[15px] font-semibold tracking-tight">{f.title || "Untitled form"}</span>
        </button>
        <span className="inline-flex items-center gap-1.5 text-[12px] text-fg-3">
          <span className={cn("size-1.5 rounded-full", status.dot)} aria-hidden />
          {kind} · {status.label}
        </span>
        <div className="ms-auto flex items-center gap-1.5">
          {editable && (
            <Segmented
              label="Form block view"
              size="sm"
              value={tab}
              onChange={setTab}
              options={[{ value: "answer", label: "Form" }, { value: "responses", label: `${kind === "Exam" ? "Results" : "Responses"}${f.responseCount ? ` · ${f.responseCount}` : ""}` }]}
            />
          )}
          {editable && (
            <Button size="sm" variant="ghost" icon={<ArrowUpRight className="size-3.5" />} onClick={() => open(formPageId)}>
              Edit
            </Button>
          )}
        </div>
      </header>
      <div className="px-4 py-5 sm:px-6">
        {tab === "responses" && editable ? (
          <FormResults pageId={formPageId} databaseId={f.databaseId} readOnly={!editable} quiz={!!f.settings.quiz?.enabled} />
        ) : f.status !== "published" || !f.publicToken ? (
          <div className="grid gap-4">
            {editable ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-surface-2/60 px-4 py-3 text-[13.5px]">
                <span className="text-fg-2">{f.status === "closed" ? "This form is closed. Readers see that it isn't accepting responses." : "Readers can answer once you publish. This is a preview."}</span>
                <Button size="sm" variant="primary" icon={<Globe className="size-3.5" />} pending={publishing} disabled={q.data.problems.length > 0} title={q.data.problems[0]?.message} onClick={() => void publish()}>
                  {f.status === "closed" ? "Reopen" : "Publish"}
                </Button>
              </div>
            ) : (
              <p className="text-[14px] text-fg-2">{f.status === "closed" ? "This form isn't accepting responses." : "This form isn't published yet."}</p>
            )}
            {editable && f.settings.exam?.enabled ? (
              <ExamCard title={f.title} minutes={f.settings.exam.durationMinutes} count={f.questions.filter((x) => x.type !== "section" && x.type !== "info").length} href={null} />
            ) : (
              editable && <FormRespond embedded definition={{ title: f.title, icon: f.icon, description: f.description, version: f.version, questions: f.questions, settings: f.settings }} />
            )}
          </div>
        ) : (
          <LiveEmbed token={f.publicToken} href={f.customLink ?? `/f/${f.publicToken}`} />
        )}
      </div>
    </section>
  );
}

/** The published form, answered in place. Exams open at their own address, where the timer runs. */
function LiveEmbed({ token, href }: { token: string; href: string }) {
  const { data, error, submit, mutate, reload } = usePublicForm(token);
  if (error) return <p className="text-[14px] text-fg-2">{error.message}</p>;
  if (!data) {
    return (
      <div className="flex items-center gap-2.5 text-[13.5px] text-fg-3">
        <ButterflyLoader className="size-4" decorative /> Loading…
      </div>
    );
  }
  if (data.form.exam) {
    const count = data.form.questions.filter((x) => x.type !== "section" && x.type !== "info").length;
    return <ExamCard title={data.form.title} minutes={data.form.exam.durationMinutes} count={count} href={href} note={unavailable(data)} />;
  }
  const blocked = unavailable(data);
  if (blocked) return <p className="text-[14px] text-fg-2">{blocked}</p>;
  return (
    <FormRespond
      embedded
      key={data.form.version}
      definition={data.form}
      token={token}
      onSubmit={async (input) => {
        const out = await submit({ ...input, token });
        if (out.resultKey) rememberResult(token, out.resultKey);
        return out;
      }}
      onReload={reload}
      makeUploader={(holder) => makeUploader(mutate, token, data.form.version, holder)}
    />
  );
}

function unavailable(data: PublicForm): string | null {
  if (data.needsSignIn) return "Sign in to Max to answer this.";
  if (data.alreadyResponded) return data.form.quiz ? "You've used all your attempts." : "You've already responded. Thanks!";
  if (!data.accepting || !data.eligible) return data.reason ?? "This form isn't accepting responses.";
  return null;
}

function ExamCard({ title, minutes, count, href, note }: { title: string; minutes: number | null; count: number; href: string | null; note?: string | null }) {
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl border border-line bg-canvas px-5 py-4">
      <div className="grid gap-0.5">
        <p className="text-[15px] font-semibold">{title || "Exam"}</p>
        <p className="text-[13px] text-fg-3">
          {minutes ? `${minutes} minutes` : "No time limit"} · {count} {count === 1 ? "question" : "questions"} · Opens full screen with a timer
        </p>
        {note && <p className="pt-1 text-[13px] text-fg-2">{note}</p>}
      </div>
      {href && !note && (
        <Button size="sm" variant="primary" className="ms-auto" icon={<ArrowUpRight className="size-3.5" />} onClick={() => window.open(href, "_blank", "noopener")}>
          Start exam
        </Button>
      )}
    </div>
  );
}
