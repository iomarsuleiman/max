"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button, Dialog, Field, Input, Kbd, Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui";
import { Building2, Plus } from "@/components/icons";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { LogoMark } from "@/components/brand/Logo";
import dynamic from "next/dynamic";

// The icon picker (and its emoji list) loads only when the New workspace dialog opens.
const IconPicker = dynamic(() => import("@/components/page/IconPicker").then((m) => m.IconPicker), { ssr: false });
import { PageIcon } from "./PageIcon";
import { prefetchOp, RequestScope, useOp, useRequestScope } from "@/lib/client/data";
import { activeWorkspace, rememberedPage, switchWorkspace, targetPathForWorkspace } from "@/lib/client/workspace";
import { notifyError, useWorkspace } from "./context";

export interface WorkspaceItem {
  id: string | null;
  name: string;
  icon: string | null;
  /** Personal workspaces are yours alone; organizations are shared with their members. */
  kind?: "personal" | "organization";
  role?: "owner" | "admin" | "member" | "guest";
}

/** Your personal workspaces and organizations, and the one open in this browser. */
export function useWorkspaces() {
  const q = useOp<{ current: string | null; workspaces: WorkspaceItem[] }>("workspaces.list", {});
  // The workspace this browser remembered was deleted (maybe on another device): go back to the main one.
  const missing = (q.error as { details?: { workspace?: string } } | null)?.details?.workspace === "missing";
  useEffect(() => {
    if (!missing) return;
    // Removed from an organization (or the workspace was deleted elsewhere): say so, then go home.
    if (/^org_/.test(activeWorkspace() ?? "")) toast.message("You no longer have access to that organization.", { description: "You're back in your own workspace." });
    switchWorkspace(null);
  }, [missing]);
  const list = q.data?.workspaces ?? [];
  const current = list.find((w) => w.id === (q.data?.current ?? null)) ?? null;
  return { list, current, loading: !q.data };
}

/** A workspace's icon: its emoji or image, else Max's butterfly for the main one, else its initial. */
export function WorkspaceIcon({ workspace, size = 22 }: { workspace: WorkspaceItem | null; size?: number }) {
  const scope = useRequestScope();
  if (workspace?.icon) {
    const image = <PageIcon icon={workspace.icon} size={size} />;
    // An organization logo is an asset in that organization, not in the currently open workspace.
    if (scope && workspace.kind === "organization" && workspace.icon.startsWith("max-asset://")) {
      return <RequestScope value={{ accountId: scope.accountId, workspaceId: workspace.id }}>{image}</RequestScope>;
    }
    return image;
  }
  if (!workspace || workspace.id === null) return <LogoMark className="shrink-0" style={{ width: size, height: size }} />;
  return (
    <span className={workspace.kind === "organization" ? "workspace-initial workspace-initial--org" : "workspace-initial"} style={{ width: size, height: size, fontSize: size * 0.55 }} aria-hidden>
      {Array.from(workspace.name.trim())[0]?.toUpperCase() ?? "W"}
    </span>
  );
}

const QUICK_ICONS = ["🏠", "💼", "🚀", "🎓", "🎨", "📚", "💡", "🌱", "🎵", "✈️", "🏋️", "🧪"];

/** Name and icon for a new personal workspace; opens it once made. */
export function NewWorkspaceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const ws = useWorkspace();
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { workspace, pageId } = await ws.call<{ workspace: { id: string }; pageId?: string }>("workspaces.create", { name: name.trim(), icon });
      toast.success(`Opening ${name.trim()}`, { duration: 1500 });
      // Straight into its first, empty page.
      switchWorkspace(workspace.id, pageId ? `/p/${pageId}` : "/home");
    } catch (err) {
      notifyError(err, "Couldn't create the workspace.");
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New personal workspace" description="A separate, private space with its own pages, databases, sidebar and colors.">
      <form onSubmit={submit} className="grid gap-4 px-5 pb-5 pt-2">
        <div className="flex items-end gap-3">
          <IconPicker
            pageId={null}
            side="bottom"
            onPick={setIcon}
            onRemove={() => setIcon(null)}
            trigger={
              <button type="button" aria-label="Choose an icon" className="grid size-10 shrink-0 place-items-center rounded-lg bg-surface-2 shadow-[inset_0_0_0_1px_var(--line)] hover:bg-hover">
                <WorkspaceIcon workspace={{ id: "new", name: name || "W", icon }} size={22} />
              </button>
            }
          />
          <div className="min-w-0 flex-1">
            <Field label="Name" htmlFor="workspace-name">
              <Input id="workspace-name" autoFocus value={name} maxLength={60} required placeholder="Side project" onChange={(e) => setName(e.target.value)} />
            </Field>
          </div>
        </div>
        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Quick icons">
          {QUICK_ICONS.map((e) => (
            <button key={e} type="button" role="radio" aria-checked={icon === e} aria-label={e} onClick={() => setIcon(icon === e ? null : e)} className={`grid size-8 place-items-center rounded-lg text-[18px] hover:bg-hover ${icon === e ? "bg-hover shadow-[inset_0_0_0_1.5px_var(--fg)]" : ""}`}>
              {e}
            </button>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" pending={busy} disabled={!name.trim()}>
            Create workspace
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const SPACE_TIP_KEY = "max:spaceTipSeen";
const tipListeners = new Set<() => void>();
function subscribeTip(l: () => void) {
  tipListeners.add(l);
  return () => tipListeners.delete(l);
}
function readTipSeen() {
  try {
    return localStorage.getItem(SPACE_TIP_KEY) === "1";
  } catch {
    return true;
  }
}

/**
 * Arc/Manteq-style workspace switching at the foot of the sidebar: one icon per workspace
 * (the open one highlighted), a + to make another, a one-time Shift+scroll tip, and
 * Shift+scroll over the sidebar (or touch swipe on mobile) to glide between workspaces.
 */
export function WorkspaceDock({ onCreate, onCreateOrganization }: { onCreate: () => void; onCreateOrganization?: () => void }) {
  const spaces = useWorkspaces();
  const router = useRouter();
  const here = spaces.list.findIndex((w) => w.id === (spaces.current?.id ?? null));
  const tipSeen = useSyncExternalStore(subscribeTip, readTipSeen, () => true);
  const showTip = spaces.list.length > 1 && !tipSeen;

  const warmWorkspace = useCallback(
    (id: string | null) => {
      const target = targetPathForWorkspace(id);
      router.prefetch(target);
      prefetchOp("pages.tree", {}, id);
      prefetchOp("settings.get", {}, id);
      const pageId = rememberedPage(id);
      if (pageId) {
        prefetchOp("pages.get", { id: pageId }, id);
        prefetchOp("documents.get", { pageId }, id);
      }
    },
    [router],
  );

  // Prewarm adjacent workspaces on hover/focus (avoids speculative idle Convex query bursts).

  const dismissTip = () => {
    try {
      localStorage.setItem(SPACE_TIP_KEY, "1");
    } catch {
      // ignore storage errors
    }
    tipListeners.forEach((l) => l());
  };
  if (spaces.list.length < 1) return null;
  return (
    <div className="relative min-w-0 flex-1">
      {showTip && (
        <div className="absolute bottom-full start-0 z-30 mb-2 w-56 rounded-xl bg-overlay p-3 text-[12px] text-fg shadow-pop [box-shadow:0_0_0_1px_var(--line),var(--shadow-pop)] max-md:hidden">
          <p className="leading-relaxed text-fg-2">
            Hold <Kbd>Shift</Kbd> and scroll over the sidebar to glide between workspaces.
          </p>
          <button type="button" onClick={dismissTip} className="mt-1.5 text-[12px] font-medium text-accent hover:underline">
            Got it
          </button>
        </div>
      )}
      <div className="workspace-dock">
        <div role="tablist" aria-label="Workspaces" className="flex items-center gap-1">
        {spaces.list.map((w, i) => (
          <button
            key={w.id ?? "main"}
            type="button"
            role="tab"
            aria-selected={i === here}
            aria-label={w.kind === "organization" ? `${w.name}, organization` : w.name}
            aria-keyshortcuts={i < 9 ? (isMac() ? `Control+${i + 1}` : `Alt+${i + 1}`) : undefined}
            title={`${w.name}${w.kind === "organization" ? " · Organization" : ""}${i < 9 ? `  ${workspaceKey(i + 1)}` : ""} · Shift+scroll to switch`}
            className="workspace-dock-item"
            onMouseEnter={() => i !== here && warmWorkspace(w.id)}
            onFocus={() => i !== here && warmWorkspace(w.id)}
            onClick={(e) => {
              e.currentTarget.blur();
              if (i !== here) switchWorkspace(w.id, undefined, i > here ? 1 : -1);
            }}
          >
            <WorkspaceIcon workspace={w} size={13} />
          </button>
        ))}
        </div>
        {onCreateOrganization ? (
          <Menu>
            <MenuTrigger asChild>
              <button type="button" className="workspace-dock-item workspace-dock-add" aria-label="Add workspace" title="Add workspace">
                <span aria-hidden>+</span>
              </button>
            </MenuTrigger>
            <MenuContent side="top" align="start">
              <MenuItem icon={<Plus />} onSelect={onCreate}>New personal workspace</MenuItem>
              <MenuItem icon={<Doodle icon={Building2} color={DOODLE.sage} size={14} />} onSelect={onCreateOrganization}>New team workspace</MenuItem>
            </MenuContent>
          </Menu>
        ) : (
          <button type="button" className="workspace-dock-item workspace-dock-add" aria-label="New workspace" title="New workspace" onClick={onCreate}>
            <span aria-hidden>+</span>
          </button>
        )}
      </div>
    </div>
  );
}

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** How the workspace shortcut reads on this computer: ⌃1 on a Mac, Alt+1 elsewhere. */
export const workspaceKey = (n: number) => (isMac() ? `⌃${n}` : `Alt+${n}`);

/**
 * Workspace shortcuts (Arc/Manteq-style):
 * - ⌃1–9 / Alt+1–9 (and 0 for last) jumps straight to a workspace
 * - ⌘⌥↑↓ / Ctrl+Alt+↑↓ steps to the previous / next workspace
 * Works with the sidebar closed too.
 */
export function useWorkspaceShortcuts() {
  const spaces = useWorkspaces();
  const live = useRef(spaces);
  useEffect(() => {
    live.current = spaces;
  });
  useEffect(() => {
    const mac = isMac();
    const onKey = (e: KeyboardEvent) => {
      if (e.shiftKey || e.repeat) return;
      const { list, current } = live.current;
      // ⌘⌥↑↓ / Ctrl+Alt+↑↓ steps between workspaces (Manteq-style).
      if ((e.metaKey || e.ctrlKey) && e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        if (list.length < 2) return;
        e.preventDefault();
        const here = Math.max(0, list.findIndex((w) => w.id === (current?.id ?? null)));
        const dir: 1 | -1 = e.key === "ArrowDown" ? 1 : -1;
        const next = list[(here + dir + list.length) % list.length];
        if (next) switchWorkspace(next.id, undefined, dir);
        return;
      }
      if (e.metaKey) return;
      const modifier = mac ? e.ctrlKey && !e.altKey : e.altKey && !e.ctrlKey;
      const digit = /^Digit(\d)$/.exec(e.code)?.[1];
      if (!modifier || digit === undefined) return;
      const target = digit === "0" ? list[list.length - 1] : list[Number(digit) - 1];
      if (!target) return;
      e.preventDefault();
      switchWorkspace(target.id, undefined, list.indexOf(target) > list.findIndex((w) => w.id === (current?.id ?? null)) ? 1 : -1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

// The sidebar remounts on a workspace switch. Keep the wheel lock for the rest of the gesture.
let wheelLockedUntil = 0;

/**
 * Manteq-style Shift + scroll (non-passive wheel listener with preventDefault, line-mode delta
 * normalization, 450ms cooldown, and wrap-around) + mobile touch swipe across the sidebar.
 */
export function useWorkspaceSwipe(ref?: RefObject<HTMLElement | null>) {
  const spaces = useWorkspaces();
  const list = spaces.list;
  const here = list.findIndex((w) => w.id === (spaces.current?.id ?? null));
  const stepRef = useRef((direction: 1 | -1) => {
    if (list.length < 2) return;
    const idx = here < 0 ? 0 : here;
    const next = list[(idx + direction + list.length) % list.length];
    if (next) switchWorkspace(next.id, undefined, direction);
  });
  useEffect(() => {
    stepRef.current = (direction: 1 | -1) => {
      if (list.length < 2) return;
      const idx = here < 0 ? 0 : here;
      const next = list[(idx + direction + list.length) % list.length];
      if (next) switchWorkspace(next.id, undefined, direction);
    };
  }, [list, here]);

  const acc = useRef(0);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touch = useRef({ x: 0, y: 0 }).current;

  useEffect(() => {
    const el = ref?.current;
    if (!el || list.length < 2) return;

    const THRESHOLD = 50;
    const COOLDOWN_MS = 450;

    function onWheel(e: WheelEvent) {
      if (!e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true'], [role='menu'], [role='dialog'], [data-dragging]")) return;
      if (window.getSelection()?.type === "Range") return;

      // With Shift held, many browsers report vertical wheel as deltaX.
      const raw = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      const delta = e.deltaMode === 1 ? raw * 16 : raw;

      e.preventDefault();
      const now = performance.now();
      if (now < wheelLockedUntil) return;

      acc.current += delta;
      if (resetTimer.current) clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => (acc.current = 0), 200);

      if (Math.abs(acc.current) >= THRESHOLD) {
        const direction = acc.current > 0 ? 1 : -1;
        acc.current = 0;
        wheelLockedUntil = now + COOLDOWN_MS;
        stepRef.current(direction);
      }
    }

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      if (resetTimer.current) clearTimeout(resetTimer.current);
    };
  }, [ref, list.length]);

  return {
    onTouchStart(e: React.TouchEvent) {
      touch.x = e.touches[0].clientX;
      touch.y = e.touches[0].clientY;
    },
    onTouchEnd(e: React.TouchEvent) {
      const t = e.changedTouches[0];
      const dx = t.clientX - touch.x;
      if (list.length > 1 && Math.abs(dx) > 80 && Math.abs(t.clientY - touch.y) < 40) stepRef.current(dx < 0 ? 1 : -1);
    },
  };
}
