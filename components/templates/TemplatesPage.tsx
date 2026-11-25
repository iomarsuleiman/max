"use client";

import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Check,
  ChevronDown,
  CornerDownRight,
  Download,
  FilePlus2,
  GripVertical,
  Home,
  LayoutTemplate,
  Pencil,
  Plus,
  Settings,
} from "@/components/icons";
import { toast } from "sonner";
import { Button, Dialog, EmptyState, Popover, Segmented, Select, Skeleton, cn } from "@/components/ui";
import { useOp } from "@/lib/client/data";
import { pageTitle } from "@/lib/client/format";
import {
  resolveDestinationPlacement,
  startTemplatePointerDrag,
  type TemplateDestination,
  type TemplateDragPayload,
  type TemplateDropTarget,
} from "@/lib/client/templateDrag";
import type { PageSummary } from "@/lib/client/types";
import { notifyError, useWorkspace } from "@/components/workspace/context";
import { Topbar } from "@/components/workspace/Topbar";
import { PageIcon } from "@/components/workspace/PageIcon";

interface GalleryItem {
  key: string;
  name: string;
  description: string;
  icon: string;
  category: string;
}

type PendingTemplate =
  | { kind: "gallery"; item: GalleryItem }
  | { kind: "user"; item: PageSummary };

const DESTINATIONS: { id: TemplateDestination; title: string; short: string }[] = [
  { id: "top_level", title: "Top-level in sidebar", short: "Top level" },
  { id: "subpage", title: "Subpage inside current page", short: "Subpage" },
  { id: "sibling", title: "Sibling alongside current page", short: "Sibling" },
];

export function TemplatesPage() {
  const ws = useWorkspace();
  const router = useRouter();
  const searchParams = useSearchParams();
  const gallery = useOp<{ templates: GalleryItem[] }>("gallery.list", {});
  const mine = useOp<{ templates: PageSummary[] }>("templates.list", {});
  const [category, setCategory] = useState("All");
  const [busy, setBusy] = useState<string | null>(null);
  const [pickedDestination, setPickedDestination] = useState<TemplateDestination | null>(null);
  const [pickedContextId, setPickedContextId] = useState<string | null>(null);
  const [rememberChoice, setRememberChoice] = useState(false);
  const [askTarget, setAskTarget] = useState<PendingTemplate | null>(null);

  const pages = useMemo(() => ws.tree ?? [], [ws.tree]);
  const savedPreference = ws.settings?.templateDestination;
  const fromParam = searchParams.get("from");

  const currentPage = useMemo<PageSummary | null>(() => {
    const candidate =
      (pickedContextId && ws.byId.get(pickedContextId)) ||
      (fromParam && ws.byId.get(fromParam)) ||
      (ws.lastPageId && ws.byId.get(ws.lastPageId)) ||
      null;
    return candidate ?? null;
  }, [pickedContextId, fromParam, ws.byId, ws.lastPageId]);

  const canSubpage = !!currentPage && currentPage.kind !== "database";
  const canSibling = !!currentPage;

  // Active destination respects user's saved default (falling back to top-level when no page context exists).
  const activeDestination: TemplateDestination = useMemo(() => {
    const desired: TemplateDestination =
      pickedDestination ??
      (savedPreference && savedPreference !== "ask" ? savedPreference : fromParam && currentPage ? "subpage" : "top_level");
    if (desired === "subpage" && !canSubpage) return "top_level";
    if (desired === "sibling" && !canSibling) return "top_level";
    return desired;
  }, [pickedDestination, savedPreference, fromParam, currentPage, canSubpage, canSibling]);

  const categories = ["All", ...new Set((gallery.data?.templates ?? []).map((t) => t.category))];

  const persistDestination = async (dest: TemplateDestination) => {
    await ws.updateSettings({ templateDestination: dest });
  };

  const applyTemplate = async (
    target: PendingTemplate,
    placement: { parentId: string | null; index?: number; label: string },
    rememberAs?: TemplateDestination,
  ) => {
    const busyKey = target.kind === "gallery" ? target.item.key : target.item._id;
    const displayName = target.kind === "gallery" ? target.item.name : pageTitle(target.item.title);
    setBusy(busyKey);
    try {
      const { id } =
        target.kind === "gallery"
          ? await ws.call<{ id: string }>("gallery.install", {
              key: target.item.key,
              parentId: placement.parentId,
              ...(placement.index !== undefined ? { index: placement.index } : {}),
            })
          : await ws.call<{ id: string }>("templates.apply", {
              templateId: target.item._id,
              parentId: placement.parentId,
              ...(placement.index !== undefined ? { index: placement.index } : {}),
            });
      if (placement.parentId) ws.setExpanded(placement.parentId, true);
      if (rememberAs) void persistDestination(rememberAs);
      toast.success(`Added “${displayName}” ${placement.label}`);
      router.push(`/p/${id}`);
    } catch (err) {
      notifyError(err, "Couldn't add the template.");
    } finally {
      setBusy(null);
    }
  };

  const insertWithDestination = (target: PendingTemplate, destination: TemplateDestination, remember = false) => {
    const placement = resolveDestinationPlacement(destination, currentPage, pages);
    void applyTemplate(target, placement, remember ? destination : undefined);
  };

  const handlePrimaryClick = (target: PendingTemplate) => {
    if (savedPreference === "ask") {
      setAskTarget(target);
      return;
    }
    insertWithDestination(target, activeDestination, rememberChoice);
  };

  const handleSidebarDrop = (target: PendingTemplate, drop: TemplateDropTarget) => {
    void applyTemplate(target, {
      parentId: drop.parentId,
      index: drop.index,
      label: drop.label.toLowerCase(),
    });
  };

  const startDrag = (target: PendingTemplate, event: React.PointerEvent) => {
    if ((event.target as HTMLElement).closest("button, a, input, [role='menuitem']")) return;
    const payload: TemplateDragPayload =
      target.kind === "gallery"
        ? { kind: "gallery", key: target.item.key, title: target.item.name, icon: target.item.icon }
        : { kind: "user", id: target.item._id, title: pageTitle(target.item.title), icon: target.item.icon };
    startTemplatePointerDrag(payload, pages, event, (drop) => handleSidebarDrop(target, drop));
  };

  const pageOptions = useMemo(
    () =>
      pages.slice(0, 80).map((p) => ({
        value: p._id,
        label: pageTitle(p.title),
        icon: <PageIcon icon={p.icon} kind={p.kind} size={14} />,
      })),
    [pages],
  );

  const destinationMeta = (id: TemplateDestination) => {
    if (id === "subpage") {
      return {
        disabled: !canSubpage,
        icon: <CornerDownRight className="size-3.5 shrink-0 flip-rtl" />,
        detail: currentPage
          ? currentPage.kind === "database"
            ? `Databases hold rows, not subpages`
            : `Inside “${pageTitle(currentPage.title)}”`
          : "Open or pick a page first",
      };
    }
    if (id === "sibling") {
      const parentTitle = currentPage?.parentId ? pageTitle(ws.byId.get(currentPage.parentId)?.title) : "Sidebar root";
      return {
        disabled: !canSibling,
        icon: <FilePlus2 className="size-3.5 shrink-0" />,
        detail: currentPage ? `Next to “${pageTitle(currentPage.title)}” (${parentTitle})` : "Open or pick a page first",
      };
    }
    return {
      disabled: false,
      icon: <Home className="size-3.5 shrink-0" />,
      detail: "At the top level of your sidebar",
    };
  };

  return (
    <>
      <Topbar crumbs={[{ href: "/templates", title: "Templates" }]} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[960px] px-4 pb-20 pt-10 sm:px-10">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-[28px] font-semibold tracking-tight">Templates</h1>
              <p className="mt-1 text-[14px] text-fg-2">
                Start from a ready-made setup, choose where it lands, or drag any template straight into your sidebar.
              </p>
            </div>
          </div>

          {/* Polished destination selection bar */}
          <section
            aria-label="Insert destination"
            className="mt-6 rounded-xl bg-surface p-3.5 shadow-[0_0_0_1px_var(--line)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12.5px] font-medium text-fg-2">Insert destination</span>
                {savedPreference === "ask" && (
                  <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-text">
                    Asking every time
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {pageOptions.length > 0 && (
                  <div className="flex items-center gap-1.5 text-[12px] text-fg-3">
                    <span>Current page:</span>
                    <Select
                      label="Reference page"
                      size="sm"
                      variant="filled"
                      className="max-w-44"
                      value={currentPage?._id ?? ""}
                      placeholder="Select a page…"
                      onChange={setPickedContextId}
                      options={pageOptions}
                    />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => ws.openSettings("preferences")}
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] text-fg-3 transition-colors hover:bg-hover hover:text-fg"
                >
                  <Settings className="size-3.5" />
                  Settings
                </button>
              </div>
            </div>

            <div role="radiogroup" aria-label="Where to insert templates" className="grid gap-2 sm:grid-cols-3">
              {DESTINATIONS.map((dest) => {
                const meta = destinationMeta(dest.id);
                const selected = savedPreference !== "ask" && activeDestination === dest.id;
                return (
                  <button
                    key={dest.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={meta.disabled}
                    onClick={() => {
                      setPickedDestination(dest.id);
                      if (rememberChoice) void persistDestination(dest.id);
                    }}
                    className={cn(
                      "flex items-start gap-2.5 rounded-lg bg-overlay px-3 py-2.5 text-start transition-all shadow-[0_0_0_1px_var(--line)] hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45",
                      selected && "bg-accent-soft/60 shadow-[0_0_0_1.5px_var(--accent)]",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-0.5 grid size-6 shrink-0 place-items-center rounded-md bg-surface-2 text-fg-2",
                        selected && "bg-accent text-accent-fg",
                      )}
                    >
                      {meta.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
                        <span className="truncate">{dest.short}</span>
                        {selected && <Check className="ms-auto size-3.5 shrink-0 text-accent-text" />}
                      </span>
                      <span className="mt-0.5 block truncate text-[11.5px] text-fg-3">{meta.detail}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 pt-1 text-[12px] text-fg-3">
              <label className="inline-flex cursor-pointer items-center gap-2 select-none hover:text-fg-2">
                <input
                  type="checkbox"
                  checked={rememberChoice || (!!savedPreference && savedPreference !== "ask" && savedPreference === activeDestination)}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setRememberChoice(checked);
                    if (checked) {
                      void persistDestination(activeDestination).then(() =>
                        toast.success("Default template destination saved", { duration: 1500 }),
                      );
                    }
                  }}
                  className="size-3.5 rounded accent-[var(--accent)]"
                />
                <span>Remember my selection</span>
              </label>
              <span className="max-md:hidden">Tip: drag any card by its grip onto the sidebar to place it anywhere.</span>
            </div>
          </section>

          <section className="mt-8" aria-label="Your templates">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="me-auto text-[13px] font-medium text-fg-3">Your templates</h2>
              <Button size="sm" variant="ghost" icon={<Download className="size-3.5" />} onClick={() => (ws.setImportAsTemplates(true), ws.setImportOpen(true))}>
                Import from Notion
              </Button>
              <Button
                size="sm"
                icon={<Plus className="size-3.5" />}
                onClick={async () => {
                  try {
                    const { template } = await ws.call<{ template: { _id: string } }>("templates.create", { title: "New template" });
                    router.push(`/p/${template._id}`);
                  } catch (err) {
                    notifyError(err);
                  }
                }}
              >
                New template
              </Button>
            </div>
            {!mine.data ? (
              <Skeleton className="h-16" />
            ) : mine.data.templates.length ? (
              <ul className="grid gap-2 sm:grid-cols-2">
                {mine.data.templates.map((t) => {
                  const target: PendingTemplate = { kind: "user", item: t };
                  return (
                    <li
                      key={t._id}
                      onPointerDown={(e) => startDrag(target, e)}
                      className="group flex cursor-grab items-center gap-2.5 rounded-lg bg-overlay p-3 shadow-[0_0_0_1px_var(--line)] transition-shadow hover:shadow-[0_0_0_1px_var(--line-strong)] active:cursor-grabbing"
                    >
                      <GripVertical className="size-4 shrink-0 text-fg-3 opacity-45 transition-opacity group-hover:opacity-100 max-md:hidden" aria-hidden />
                      <PageIcon icon={t.icon} kind={t.kind} size={20} />
                      <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{pageTitle(t.title)}</span>
                      <Button size="xs" variant="ghost" icon={<Pencil className="size-3" />} onClick={() => router.push(`/p/${t._id}`)}>
                        Edit
                      </Button>
                      <SplitInsertButton
                        label="Use"
                        size="xs"
                        templateName={pageTitle(t.title)}
                        pending={busy === t._id}
                        destinationMeta={destinationMeta}
                        activeDestination={activeDestination}
                        onPrimary={() => handlePrimaryClick(target)}
                        onPick={(dest, remember) => insertWithDestination(target, dest, remember)}
                        onOpenSettings={() => ws.openSettings("preferences")}
                      />
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState icon={<LayoutTemplate className="size-5" />} title="No templates of your own yet" body="Open any page, then choose ⋯ → Save as template. Database row templates live in each database's New ▾ menu." className="py-6" />
            )}
          </section>

          <section className="mt-10" aria-label="Template gallery">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[13px] font-medium text-fg-3">Gallery</h2>
              <Segmented label="Category" size="sm" value={category} onChange={setCategory} options={categories.map((c) => ({ value: c, label: c }))} />
            </div>
            {!gallery.data ? (
              <Skeleton className="h-40" />
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {gallery.data.templates
                  .filter((t) => category === "All" || t.category === category)
                  .map((t) => {
                    const target: PendingTemplate = { kind: "gallery", item: t };
                    return (
                      <li
                        key={t.key}
                        onPointerDown={(e) => startDrag(target, e)}
                        className="group flex cursor-grab flex-col rounded-xl bg-overlay p-4 shadow-[0_0_0_1px_var(--line)] transition-shadow hover:shadow-[0_0_0_1px_var(--line-strong)] active:cursor-grabbing"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[28px] leading-none">{t.icon}</span>
                          <span className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-fg-3 opacity-0 transition-opacity group-hover:opacity-100 max-md:hidden">
                            <GripVertical className="size-3.5" aria-hidden /> Drag
                          </span>
                        </div>
                        <h3 className="mt-3 text-[15px] font-semibold">{t.name}</h3>
                        <p className="mt-1 flex-1 text-[13px] leading-relaxed text-fg-2">{t.description}</p>
                        <div className="mt-4 flex items-center justify-between gap-2">
                          <span className="text-[12px] text-fg-3">{t.category}</span>
                          <SplitInsertButton
                            label="Add to my pages"
                            size="sm"
                            templateName={t.name}
                            pending={busy === t.key}
                            destinationMeta={destinationMeta}
                            activeDestination={activeDestination}
                            onPrimary={() => handlePrimaryClick(target)}
                            onPick={(dest, remember) => insertWithDestination(target, dest, remember)}
                            onOpenSettings={() => ws.openSettings("preferences")}
                          />
                        </div>
                      </li>
                    );
                  })}
              </ul>
            )}
          </section>
        </div>
      </div>

      {askTarget && (
        <AskDestinationDialog
          target={askTarget}
          currentPage={currentPage}
          pageOptions={pageOptions}
          onChangeContext={setPickedContextId}
          destinationMeta={destinationMeta}
          onClose={() => setAskTarget(null)}
          onConfirm={(dest, remember) => {
            const pending = askTarget;
            setAskTarget(null);
            insertWithDestination(pending, dest, remember);
          }}
          onOpenSettings={() => {
            setAskTarget(null);
            ws.openSettings("preferences");
          }}
        />
      )}
    </>
  );
}

function SplitInsertButton({
  label,
  size,
  templateName,
  pending,
  destinationMeta,
  activeDestination,
  onPrimary,
  onPick,
  onOpenSettings,
}: {
  label: string;
  size: "xs" | "sm";
  templateName: string;
  pending: boolean;
  destinationMeta: (id: TemplateDestination) => { disabled: boolean; icon: React.ReactNode; detail: string };
  activeDestination: TemplateDestination;
  onPrimary: () => void;
  onPick: (dest: TemplateDestination, remember: boolean) => void;
  onOpenSettings: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [remember, setRemember] = useState(false);

  return (
    <div className="inline-flex items-stretch">
      <Button
        size={size}
        variant="primary"
        pending={pending}
        className="rounded-e-none"
        onClick={onPrimary}
      >
        {label}
      </Button>
      <Popover
        open={open}
        onOpenChange={setOpen}
        align="end"
        className="w-72 p-1.5"
        trigger={
          <button
            type="button"
            disabled={pending}
            aria-label={`Choose where to insert ${templateName}`}
            title="Choose destination"
            className={cn(
              "inline-flex items-center justify-center rounded-e-md border-s border-accent-fg/20 bg-accent text-accent-fg transition-colors hover:bg-accent-hover disabled:opacity-50",
              size === "xs" ? "w-6" : "w-7",
            )}
          >
            <ChevronDown className="size-3.5" />
          </button>
        }
      >
        <p className="truncate px-2 pb-1.5 pt-1 text-[11.5px] font-medium text-fg-3">Insert “{templateName}” as…</p>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
          {DESTINATIONS.map((dest) => {
            const meta = destinationMeta(dest.id);
            const isCurrent = activeDestination === dest.id;
            return (
              <button
                key={dest.id}
                type="button"
                disabled={meta.disabled}
                onClick={() => {
                  setOpen(false);
                  onPick(dest.id, remember);
                }}
                className="flex w-full min-w-0 items-start gap-2.5 overflow-hidden rounded-md px-2 py-2 text-start transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded bg-surface-2 text-fg-2">
                  {meta.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
                    {dest.title}
                    {isCurrent && <Check className="ms-auto size-3.5 shrink-0 text-accent-text" />}
                  </span>
                  <span className="block truncate text-[11.5px] text-fg-3">{meta.detail}</span>
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-1.5 flex items-center justify-between border-t border-line px-2 pb-1 pt-2 text-[12px] text-fg-3">
          <label className="inline-flex cursor-pointer items-center gap-1.5 select-none hover:text-fg-2">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="size-3.5 rounded accent-[var(--accent)]"
            />
            <span>Remember my selection</span>
          </label>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onOpenSettings();
            }}
            className="text-fg-3 hover:text-fg"
          >
            Settings
          </button>
        </div>
      </Popover>
    </div>
  );
}

function AskDestinationDialog({
  target,
  currentPage,
  pageOptions,
  onChangeContext,
  destinationMeta,
  onClose,
  onConfirm,
  onOpenSettings,
}: {
  target: PendingTemplate;
  currentPage: PageSummary | null;
  pageOptions: { value: string; label: string; icon: React.ReactNode }[];
  onChangeContext: (id: string) => void;
  destinationMeta: (id: TemplateDestination) => { disabled: boolean; icon: React.ReactNode; detail: string };
  onClose: () => void;
  onConfirm: (dest: TemplateDestination, remember: boolean) => void;
  onOpenSettings: () => void;
}) {
  const [selected, setSelected] = useState<TemplateDestination>(
    currentPage && currentPage.kind !== "database" ? "subpage" : currentPage ? "sibling" : "top_level",
  );
  const [remember, setRemember] = useState(false);
  const name = target.kind === "gallery" ? target.item.name : pageTitle(target.item.title);

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Where should “${name}” go?`}
      description="Choose where this new page will be placed in your workspace."
      size="sm"
    >
      <div className="grid gap-3">
        {pageOptions.length > 0 && (
          <div className="flex items-center justify-between gap-2 text-[12.5px] text-fg-2">
            <span>Reference page</span>
            <Select
              label="Reference page"
              size="sm"
              variant="filled"
              className="max-w-48"
              value={currentPage?._id ?? ""}
              placeholder="Select a page…"
              onChange={onChangeContext}
              options={pageOptions}
            />
          </div>
        )}
        <div role="radiogroup" aria-label="Template destination" className="grid gap-2">
          {DESTINATIONS.map((dest) => {
            const meta = destinationMeta(dest.id);
            const active = selected === dest.id && !meta.disabled;
            return (
              <button
                key={dest.id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={meta.disabled}
                onClick={() => setSelected(dest.id)}
                className={cn(
                  "flex items-start gap-3 rounded-lg bg-surface p-3 text-start shadow-[0_0_0_1px_var(--line)] transition-all hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45",
                  active && "bg-accent-soft/60 shadow-[0_0_0_1.5px_var(--accent)]",
                )}
              >
                <span className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-surface-2 text-fg-2", active && "bg-accent text-accent-fg")}>
                  {meta.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] font-medium text-fg">{dest.title}</span>
                  <span className="mt-0.5 block text-[12px] text-fg-3">{meta.detail}</span>
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center justify-between gap-2 pt-1 text-[12.5px] text-fg-2">
          <label className="inline-flex cursor-pointer items-center gap-2 select-none">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="size-3.5 rounded accent-[var(--accent)]"
            />
            <span>Remember my selection</span>
          </label>
          <button type="button" onClick={onOpenSettings} className="text-[12px] text-fg-3 hover:text-fg">
            Settings
          </button>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => onConfirm(destinationMeta(selected).disabled ? "top_level" : selected, remember)}
          >
            Insert page
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
