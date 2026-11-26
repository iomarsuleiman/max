"use client";

import { LogoMark } from "@/components/brand/Logo";
import { rememberLogoFlight } from "@/lib/client/logoMotion";
import { useWhatsNew } from "@/lib/client/communications";
import { pageHref, pageIdFromPath } from "@/lib/pageUrl";
import { Fragment, memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ChevronRight,
  Compose,
  Clock,
  Download,
  GripVertical,
  LayoutGrid,
  LayoutTemplate,
  LogOut,
  MoreHorizontal,
  PanelLeft,
  Plus,
  Settings,
  Star,
  Trash2,
  X,
  Waypoints,
  CheckSquare,
  Sparkles,
} from "@/components/icons";
import { toast } from "sonner";
import { IconButton, Kbd, Menu, Tooltip, MenuContent, MenuItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger, MenuLabel, Skeleton, cn } from "@/components/ui";
import { SharedList, useSharedPages } from "@/components/share/SharedSection";
import { NEW_TEAMSPACE_EVENT, TeamspacesList } from "@/components/share/Teamspaces";
import { withoutOrphans, withoutTeamspaces } from "@/lib/client/teamspaces";
import { useAdminApi } from "@/lib/client/admin";
import { BookOpen, Building2, ShieldCheck } from "@/components/icons";
import { DOODLE, Doodle } from "@/components/icons/Doodle";
import { useOp, useSharing, prefetchOp } from "@/lib/client/data";
import { pageTitle } from "@/lib/client/format";
import type { PageSummary, SettingsRow } from "@/lib/client/types";
import { CLOUD, SHARING_ENABLED } from "@/lib/config";
import { notifyError, useWorkspace } from "./context";
import { NewWorkspaceDialog, WorkspaceDock, WorkspaceIcon, useWorkspaceSwipe, useWorkspaces } from "./Workspaces";
import { PendingInvitations } from "@/components/org/Invitations";
import { NewOrganizationDialog } from "@/components/org/NewOrganizationDialog";
import { useMyOrgs } from "@/lib/client/organizations";
import { InboxButton } from "./Inbox";
import { switchWorkspace } from "@/lib/client/workspace";
import { PageIcon } from "./PageIcon";
import { PageMenu } from "./PageMenu";
import { PageTree } from "./PageTree";
import { useTemplateDropTarget } from "@/lib/client/templateDrag";

import { MobileWorkspacePicker, WORKSPACE_NAVIGATION_PREVIEW } from "./WorkspaceRail";

type SectionId = SettingsRow["sidebarSections"][number];
const SECTION_LABEL: Partial<Record<SectionId, string>> = { favorites: "Favorites", recents: "Recents", teamspaces: "Teamspaces", shared: "Shared", pages: "Private" };

export const Sidebar = memo(function Sidebar({ mobile, open = true }: { mobile?: boolean; open?: boolean }) {
  const ws = useWorkspace();
  const router = useRouter();
  const settings = ws.settings;
  const [width, setWidth] = useState(settings?.sidebarWidth ?? 248);
  useEffect(() => {
    if (settings?.sidebarWidth) setWidth(settings.sidebarWidth);
  }, [settings?.sidebarWidth]);

  const sharedPages = useSharedPages();
  const sharedWithMe = useSharing<{ teamspace?: boolean }[]>("withMe", {});
  const sidebarRef = useRef<HTMLElement>(null);
  const swipe = useWorkspaceSwipe(sidebarRef);
  // In an organization, pages belong to everyone in it, and favorites are pinned for everyone.
  const inOrg = useWorkspaces().current?.kind === "organization";
  const hasTeamspaces = (ws.tree ?? []).some((p) => p.teamspace && !p.parentId) || (sharedWithMe.data ?? []).some((p) => p.teamspace);
  const showTeamspaces = inOrg || hasTeamspaces;
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const [creatingOrganization, setCreatingOrganization] = useState(false);
  const mine = useMyOrgs();
  const canCreateOrganization = mine.data?.enabled === true && mine.data.canCreate === true;
  const hidden = new Set(settings?.hiddenSections ?? []);
  const searchShortcut = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl+K";
  // Turned-off sections, sharing sections when sharing is off, Teamspaces for personal users without any, and Shared while nothing is shared.
  const sections = (settings?.sidebarSections ?? ["favorites", "recents", "teamspaces", "shared", "pages"]).filter(
    (s) =>
      s in SECTION_LABEL &&
      !hidden.has(s) &&
      (s !== "recents" || settings?.showRecents !== false) &&
      (SHARING_ENABLED || (s !== "teamspaces" && s !== "shared")) &&
      (s !== "teamspaces" || showTeamspaces) &&
      (s !== "shared" || sharedPages.length > 0),
  );
  const collapsed = new Set(settings?.collapsedSections ?? []);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const [order, setOrder] = useState<SectionId[] | null>(null);
  const shown = order ?? sections;

  const onSectionsDragEnd = async ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id || !settings) return;
    const all = settings.sidebarSections;
    const next = arrayMove(all, all.indexOf(active.id as SectionId), all.indexOf(over.id as SectionId));
    setOrder(next.filter((s) => sections.includes(s)));
    await ws.updateSettings({ sidebarSections: next });
    setOrder(null);
    toast.success("Sidebar order saved", { duration: 1500, action: { label: "Reset", onClick: () => ws.call("settings.reset", { scope: "sidebar" }) } });
  };

  const moveSection = (id: SectionId, delta: -1 | 1) => {
    if (!settings) return;
    const all = [...settings.sidebarSections];
    const i = all.indexOf(id);
    const j = i + delta;
    if (j < 0 || j >= all.length) return;
    void ws.updateSettings({ sidebarSections: arrayMove(all, i, j) });
  };

  const toggleSection = (id: SectionId) => {
    const next = collapsed.has(id) ? [...collapsed].filter((s) => s !== id) : [...collapsed, id];
    void ws.updateSettings({ collapsedSections: next as SectionId[] });
  };

  const body = (
    <aside
      ref={sidebarRef}
      data-sidebar
      {...swipe}
      aria-label="Sidebar"
      className={cn("group/sidebar relative flex h-full shrink-0 flex-col text-fg-2", mobile && "max-space w-[min(86vw,320px)]")}
      style={mobile ? undefined : { width }}
    >
      <SidebarHeader mobile={mobile} />
      {WORKSPACE_NAVIGATION_PREVIEW && <MobileWorkspacePicker />}
      <div className="px-3 pb-2 pt-1">
        <button
          type="button"
          onClick={() => ws.setSearchOpen(true)}
          aria-keyshortcuts={searchShortcut === "⌘K" ? "Meta+K" : "Control+K"}
          aria-haspopup="dialog"
          className="flex h-9 w-full items-center gap-2 rounded-xl border border-line bg-overlay/30 px-3 text-fg-3 transition-colors hover:bg-hover hover:text-fg"
        >
          <span className="flex-1 truncate text-start text-[13px]">Search</span>
          <span aria-hidden className="touch:hidden"><Kbd>{searchShortcut}</Kbd></span>
        </button>
      </div>
      <nav className="grid gap-px ps-4 pe-2 pb-2" aria-label="Main">
        {inOrg && <NavButton icon={<Doodle icon={CheckSquare} color={DOODLE.mint} size={14} />} label="My work" onClick={() => router.push("/work")} />}
        <WhatsNewButton />
        <NavButton icon={<Doodle icon={Waypoints} color={DOODLE.violet} size={14} />} label="Graph view" shortcut="⌘⇧G" onClick={() => router.push("/graph")} />
      </nav>
      <div className="scroll-none min-h-0 flex-1 overflow-y-auto overflow-x-hidden ps-4 pe-2 pb-4">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onSectionsDragEnd}>
          <SortableContext items={shown} strategy={verticalListSortingStrategy}>
            {shown.map((id, i) => (
              <Fragment key={id}>
              <SidebarSection
                key={id}
                id={id}
                label={id === "pages" && inOrg ? "Pages" : id === "favorites" && inOrg ? "Pinned" : (SECTION_LABEL[id] ?? id)}
                collapsed={collapsed.has(id)}
                onToggle={() => toggleSection(id)}
                onMove={(d) => moveSection(id, d)}
                canMoveUp={i > 0}
                canMoveDown={i < shown.length - 1}
                action={
                  id === "pages" ? (
                    <IconButton label="New page" size="xs" onClick={() => ws.createPage()}>
                      <Plus className="size-3.5" />
                    </IconButton>
                  ) : id === "teamspaces" && inOrg ? (
                    <IconButton label="New teamspace" size="xs" onClick={() => window.dispatchEvent(new Event(NEW_TEAMSPACE_EVENT))}>
                      <Plus className="size-3.5" />
                    </IconButton>
                  ) : null
                }
              >
                {id === "favorites" && <FavoritesList />}
                {id === "recents" && <RecentsList />}
                {id === "teamspaces" && <TeamspacesList />}
                {id === "shared" && <SharedList />}
                {id === "pages" && <PagesSection />}
              </SidebarSection>
              </Fragment>
            ))}
          </SortableContext>
        </DndContext>
      </div>
      {/* The foot: your workspaces (Arc-style, ⌃1–9) and Notion's menu for everything else. */}
      <PendingInvitations />
      <div className="sidebar-foot ps-3 pe-2">
        <WorkspaceDock onCreate={() => setCreatingWorkspace(true)} onCreateOrganization={canCreateOrganization ? () => setCreatingOrganization(true) : undefined} />
        <MoreMenu canCreateOrganization={canCreateOrganization} onCreateOrganization={() => setCreatingOrganization(true)} />
        {creatingWorkspace && <NewWorkspaceDialog open={creatingWorkspace} onOpenChange={setCreatingWorkspace} />}
        {creatingOrganization && canCreateOrganization && <NewOrganizationDialog open={creatingOrganization} onOpenChange={setCreatingOrganization} />}
      </div>
    </aside>
  );
  if (mobile) return body;

  return (
    <div
      className="workspace-sidebar relative hidden shrink-0 md:block"
      style={{ width: open ? width : 0 }}
      data-open={open}
      aria-hidden={!open}
      inert={!open}
    >
      <div className="flex h-full justify-end overflow-clip">{body}</div>
      {open && (
        <ResizeHandle width={width} setWidth={setWidth} onCommit={(w) => ws.updateSettings({ sidebarWidth: w })} onClose={() => ws.setSidebarOpen(false)} />
      )}
    </div>
  );
});

const MIN_WIDTH = 200;
const MAX_WIDTH = 480;

/**
 * Notion-style sidebar edge: hovering shows a highlighted line and a hint, dragging resizes,
 * a plain click closes the sidebar. Arrow keys resize (Shift for bigger steps), Enter closes.
 */
function ResizeHandle({ width, setWidth, onCommit, onClose }: { width: number; setWidth: (w: number) => void; onCommit: (w: number) => void; onClose: () => void }) {
  const start = useRef<{ x: number; w: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [hint, setHint] = useState<number | null>(null); // pointer y for the hint
  const clamp = (w: number) => Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(w)));
  const end = (commit: boolean) => {
    const s = start.current;
    start.current = null;
    setDragging(false);
    document.body.style.removeProperty("cursor");
    document.body.style.removeProperty("user-select");
    if (!s) return;
    if (s.moved && commit) onCommit(width);
    else if (!s.moved && commit) onClose();
  };
  return (
    <div
      role="separator"
      data-resize=""
      data-resizing={dragging || undefined}
      aria-orientation="vertical"
      aria-label="Resize sidebar. Drag or use the left and right arrow keys; Enter closes the sidebar."
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={MAX_WIDTH}
      aria-valuenow={width}
      tabIndex={0}
      className="group/resize absolute -end-[6px] top-0 z-30 h-full w-3 cursor-col-resize touch-none outline-none max-md:hidden"
      onPointerEnter={(e) => setHint(e.clientY)}
      onPointerLeave={() => setHint(null)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: width, moved: false };
        setDragging(true);
        setHint(null);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s) {
          setHint(e.clientY);
          return;
        }
        const dx = (e.clientX - s.x) * (document.documentElement.dir === "rtl" ? -1 : 1);
        if (Math.abs(dx) > 2) s.moved = true;
        if (s.moved) setWidth(clamp(s.w + dx));
      }}
      onPointerUp={() => end(true)}
      onPointerCancel={() => end(false)}
      onLostPointerCapture={() => end(false)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          const dir = (e.key === "ArrowRight" ? 1 : -1) * (document.documentElement.dir === "rtl" ? -1 : 1);
          const w = clamp(width + dir * (e.shiftKey ? 64 : 16));
          setWidth(w);
          onCommit(w);
        } else if (e.key === "Enter") {
          e.preventDefault();
          onClose();
        }
      }}
    >
      {/* The line: faint on hover, strong while dragging or focused. */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-y-0 start-[5px] w-0.5 bg-transparent transition-colors delay-100 duration-150 group-hover/resize:bg-[color-mix(in_oklch,var(--fg)_22%,transparent)] group-focus-visible/resize:bg-accent",
          dragging && "!bg-accent !delay-0",
        )}
      />
      {hint !== null && !dragging && (
        <span
          aria-hidden
          className="pointer-events-none fixed z-50 ms-3 grid -translate-y-1/2 gap-0.5 whitespace-nowrap rounded-md bg-fg px-2 py-1 text-[11.5px] leading-tight text-canvas shadow-pop [animation:max-fade_150ms_ease_300ms_both]"
          style={{ top: hint, insetInlineStart: width + 4 }}
        >
          <span>
            <b className="font-semibold">Drag</b> to resize
          </span>
          <span>
            <b className="font-semibold">Click</b> to close
          </span>
        </span>
      )}
    </div>
  );
}

function SidebarHeader({ mobile }: { mobile?: boolean }) {
  const ws = useWorkspace();
  const logoRef = useRef<SVGSVGElement>(null);
  return (
    <div className="flex items-center justify-between gap-1 ps-4 pe-2 pb-1 pt-2">
      <Tooltip label="Max home">
        <Link
          href="/welcome"
          aria-label="Max home"
          className="grid size-8 place-items-center rounded-md text-fg hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          onNavigate={() => {
            if (logoRef.current) rememberLogoFlight(logoRef.current.getBoundingClientRect());
          }}
        >
          <LogoMark ref={logoRef} data-workspace-flight-target className="size-5" />
        </Link>
      </Tooltip>
      <div className="flex shrink-0 items-center gap-0.5">
        <InboxButton compact />
        <IconButton label="New note" shortcut="⌘⌥N" size="md" onClick={() => ws.createPage()}>
          <Compose className="size-[18px]" />
        </IconButton>
        <IconButton label="Close sidebar" shortcut={mobile ? undefined : "⌘\\"} size="md" onClick={() => mobile ? ws.setMobileNavOpen(false) : ws.setSidebarOpen(false)}>
          <PanelLeft className="size-[18px] flip-rtl" />
        </IconButton>
      </div>
    </div>
  );
}

export function Avatar({ name, url, size = 28 }: { name: string; url: string | null; size?: number }) {
  if (url) {
    return <img src={url} alt="" width={size} height={size} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />;
  }
  const initials = name.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase() || "M";
  return (
    <span className="grid shrink-0 place-items-center rounded-full bg-surface-2 text-xs font-semibold text-fg-2" style={{ width: size, height: size }} aria-hidden>
      {initials}
    </span>
  );
}

/** Shown only to Max's admins (MAX_ADMIN_EMAILS). Checked lazily when the More menu opens. */
function useIsAdmin(enabled: boolean) {
  const api = useAdminApi();
  const [admin, setAdmin] = useState(false);
  const checked = useRef(false);
  useEffect(() => {
    if (!enabled || checked.current) return;
    checked.current = true;
    let live = true;
    api.check().then(
      (r) => live && setAdmin(r.admin),
      () => {
        checked.current = false;
      },
    );
    return () => {
      live = false;
    };
  }, [api, enabled]);
  return admin;
}

/** Notion's ⊞ menu: the places you visit now and then, out of the sidebar until you want them. */
function MoreMenu({ canCreateOrganization, onCreateOrganization }: { canCreateOrganization: boolean; onCreateOrganization: () => void }) {
  const ws = useWorkspace();
  const router = useRouter();
  const name = ws.settings?.displayName || ws.identity.name;
  const spaces = useWorkspaces();
  const myOrgs = spaces.list.filter((w) => w.kind === "organization");
  const [open, setOpen] = useState(false);
  const admin = useIsAdmin(open);
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <Tooltip label="More">
        <MenuTrigger asChild>
          <button type="button" aria-label="More" className="sidebar-foot-button">
            <LayoutGrid className="size-4" />
          </button>
        </MenuTrigger>
      </Tooltip>
      <MenuContent side="top" align="end" sideOffset={8} className="w-64 max-w-[calc(100vw-16px)]">
        <div className="flex items-center gap-2.5 px-2 py-2">
          <Avatar name={name} url={ws.identity.imageUrl} />
          <div className="min-w-0">
            <p className="truncate text-[13.5px] font-medium text-fg">{name === "You" ? "Private workspace" : name}</p>
            <p className="truncate text-xs text-fg-3">{ws.identity.email ?? (CLOUD ? "" : "Private workspace on this device")}</p>
          </div>
        </div>
        <MenuSeparator />
        {(canCreateOrganization || myOrgs.length > 0) && (
          <MenuItem icon={<Doodle icon={Building2} color={DOODLE.sage} size={14} />} onSelect={() => { ws.setMobileNavOpen(false); router.push("/org"); }}>
            Organizations
          </MenuItem>
        )}
        {canCreateOrganization && (
          <MenuItem icon={<Doodle icon={Plus} color={DOODLE.sage} size={14} />} onSelect={onCreateOrganization}>New organization</MenuItem>
        )}
        {myOrgs.length > 0 && (
          <>
            <MenuLabel>Your organizations</MenuLabel>
            {myOrgs.map((w) => {
              const here = w.id === (spaces.current?.id ?? null);
              return (
                <MenuItem key={w.id} icon={<WorkspaceIcon workspace={w} size={16} />} hint={here ? "✓" : undefined} onSelect={() => { ws.setMobileNavOpen(false); if (!here) switchWorkspace(w.id); }}>
                  {w.name}
                </MenuItem>
              );
            })}
            {spaces.current?.kind === "organization" && (
              <MenuItem icon={<Doodle icon={Building2} color={DOODLE.sage} size={14} />} onSelect={() => { ws.setMobileNavOpen(false); router.push("/org"); }}>
                Members & settings
              </MenuItem>
            )}
          </>
        )}
        {(canCreateOrganization || myOrgs.length > 0) && <MenuSeparator />}
        <MenuItem icon={<Doodle icon={Settings} color={DOODLE.gray} size={14} />} onSelect={() => ws.openSettings("account")} shortcut="⌘,">
          Settings
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Doodle icon={LayoutTemplate} color={DOODLE.pink} size={14} />} shortcut="⌘⇧T" onSelect={() => router.push(ws.activePageId ? `/templates?from=${ws.activePageId}` : "/templates")}>
          Templates
        </MenuItem>
        <MenuItem icon={<Doodle icon={Download} color={DOODLE.teal} size={14} />} shortcut="⌘⇧I" onSelect={() => (ws.setImportAsTemplates(false), ws.setImportOpen(true))}>
          Import
        </MenuItem>
        {admin && (
          <MenuItem icon={<Doodle icon={ShieldCheck} color={DOODLE.violet} size={14} />} onSelect={() => router.push("/admin")}>
            Admin
          </MenuItem>
        )}
        <MenuItem icon={<Doodle icon={BookOpen} color={DOODLE.blue} size={14} />} onSelect={() => window.open("/docs", "_blank", "noopener")}>
          Guides and help
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Doodle icon={Trash2} color={DOODLE.red} size={14} />} onSelect={() => router.push("/trash")}>
          Trash
        </MenuItem>
        {ws.identity.signOut && (
          <>
            <MenuSeparator />
            <MenuItem icon={<LogOut />} onSelect={() => ws.identity.signOut?.()}>
              Sign out
            </MenuItem>
          </>
        )}
      </MenuContent>
    </Menu>
  );
}

function NavButton({ icon, label, shortcut, onClick }: { icon: ReactNode; label: string; shortcut?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex h-7 items-center gap-2 rounded-md px-2 text-[13.5px] hover:bg-hover hover:text-fg [&>svg]:size-4 [&>svg]:text-fg-3 [&>svg]:[stroke-width:1.75]">
      {icon}
      <span>{label}</span>
      {shortcut && <Kbd className="ms-auto max-md:hidden touch:hidden">{shortcut}</Kbd>}
    </button>
  );
}

function SidebarSection({
  id,
  label,
  collapsed,
  onToggle,
  onMove,
  canMoveUp,
  canMoveDown,
  action,
  children,
}: {
  id: SectionId;
  label: string;
  collapsed: boolean;
  onToggle: () => void;
  onMove: (d: -1 | 1) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <section ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className={cn("relative mt-3 first:mt-1", isDragging && "z-20 rounded-md bg-surface opacity-90 shadow-pop")} aria-label={label}>
      <div className="group/section relative flex h-7 items-center gap-0.5 rounded-md ps-1 pe-1 hover:bg-hover">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Reorder ${label} section`}
          title="Drag to reorder sections · Alt+Shift+↑/↓"
          onKeyDown={(e) => {
            if (e.altKey && e.shiftKey && e.key === "ArrowUp" && canMoveUp) onMove(-1);
            else if (e.altKey && e.shiftKey && e.key === "ArrowDown" && canMoveDown) onMove(1);
            else listeners?.onKeyDown?.(e);
          }}
          className="absolute -start-3 grid h-5 w-3 cursor-grab place-items-center text-fg-3 opacity-0 transition-opacity focus-visible:opacity-100 active:cursor-grabbing group-hover/section:opacity-100 max-md:hidden touch:opacity-100"
        >
          <GripVertical className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          title={collapsed ? `Show ${label}` : `Hide ${label}`}
          className="flex flex-1 items-center gap-1 self-stretch text-start text-xs font-medium text-fg-3 hover:text-fg-2"
        >
          <ChevronRight className={cn("size-3.5 shrink-0 transition-transform duration-150 flip-rtl", !collapsed && "rotate-90")} />
          {label}
          {collapsed && <span className="sr-only">(collapsed)</span>}
        </button>
        <div className="flex items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover/section:opacity-100 max-md:opacity-100 touch:opacity-100">{action}</div>
      </div>
      {!collapsed && <div className="mt-px">{children}</div>}
    </section>
  );
}

function PagesSection() {
  const ws = useWorkspace();
  const templateDrop = useTemplateDropTarget();
  const rootTarget = templateDrop?.mode === "root";
  if (ws.treeError) {
    return (
      <p className="px-2 py-1 text-xs leading-snug text-danger">
        Couldn&apos;t load your pages. {ws.treeError.message}
      </p>
    );
  }
  if (!ws.tree) {
    return (
      <div className="grid gap-2 px-2 py-1.5" role="status" aria-label="Loading pages">
        <Skeleton className="h-3.5 w-3/4" />
        <Skeleton className="h-3.5 w-1/2" />
        <Skeleton className="h-3.5 w-2/3" />
      </div>
    );
  }
  // Teamspaces (and everything in them) are listed in their own section.
  const pages = withoutTeamspaces(withoutOrphans(ws.tree));
  return (
    <div
      data-template-drop-root=""
      className={cn(
        "rounded-md transition-[background-color,box-shadow] duration-150",
        rootTarget && "bg-accent-soft/40 shadow-[inset_0_0_0_1.5px_var(--accent)]",
      )}
    >
      <PageTree
        pages={pages}
        emptyHint={
          <button type="button" onClick={() => ws.createPage()} className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-[13px] text-fg-3 hover:bg-hover hover:text-fg-2">
            <Plus className="size-3.5" /> Add your first page
          </button>
        }
      />
      {rootTarget && (
        <div className="px-2 py-1 text-[11.5px] font-medium text-accent-text">
          Drop to add at top level
        </div>
      )}
    </div>
  );
}

function SimpleRow({ page, trailing }: { page: PageSummary; trailing?: ReactNode }) {
  const pathname = usePathname();
  const active = pageIdFromPath(pathname) === page._id;
  return (
    <div className={cn("group/row flex h-7 min-w-0 max-w-full items-center gap-1 rounded-md pe-1 ps-2 text-[13.5px] hover:bg-hover", active ? "bg-hover font-medium text-fg" : "text-fg-2")}>
      <Link
        href={pageHref(page._id, page.title)}
        prefetch={true}
        className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch"
        onMouseEnter={() => {
          prefetchOp("pages.get", { id: page._id });
          if (page.kind === "page") prefetchOp("documents.get", { pageId: page._id });
        }}
      >
        <PageIcon icon={page.icon} kind={page.kind} />
        <span className="min-w-0 flex-1 truncate" title={pageTitle(page.title)} data-shortcut-title>{pageTitle(page.title)}</span>
      </Link>
      {trailing && <span className="flex shrink-0 items-center">{trailing}</span>}
    </div>
  );
}

function FavoritesList() {
  const ws = useWorkspace();
  const favs = useOp<{ pages: PageSummary[] }>("pages.favorites", {});
  const [local, setLocal] = useState<PageSummary[] | null>(null);
  const list = local ?? favs.data?.pages ?? [];
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const onDragEnd = async ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = list.findIndex((p) => p._id === active.id);
    const to = list.findIndex((p) => p._id === over.id);
    setLocal(arrayMove(list, from, to));
    try {
      await ws.call("pages.moveFavorite", { id: String(active.id), index: to });
    } catch (err) {
      notifyError(err, "Couldn't reorder favorites.");
    } finally {
      setLocal(null);
    }
  };
  const keyMove = async (id: string, delta: -1 | 1) => {
    const i = list.findIndex((p) => p._id === id);
    const j = i + delta;
    if (j < 0 || j >= list.length) return;
    setLocal(arrayMove(list, i, j));
    try {
      await ws.call("pages.moveFavorite", { id, index: j });
    } finally {
      setLocal(null);
    }
  };
  if (favs.isLoading) return <div className="flex h-10 items-center px-2"><Skeleton className="h-3.5 w-2/3" /></div>;
  if (!list.length) return <p className="px-2 py-1 text-xs leading-snug text-fg-3">Star a page from its ⋯ menu to keep it here.</p>;
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={list.map((p) => p._id)} strategy={verticalListSortingStrategy}>
        <ul className="grid min-w-0">
          {list.map((p) => (
            <SortableFavorite key={p._id} page={p} onKeyMove={keyMove} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function SortableFavorite({ page, onKeyMove }: { page: PageSummary; onKeyMove: (id: string, d: -1 | 1) => void }) {
  const ws = useWorkspace();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: page._id });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("relative min-w-0", isDragging && "z-10 opacity-80")}
      onKeyDown={(e) => {
        if (e.altKey && e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
          e.preventDefault();
          onKeyMove(page._id, e.key === "ArrowUp" ? -1 : 1);
        }
      }}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        tabIndex={-1}
        aria-label={`Drag to reorder ${pageTitle(page.title)}`}
        className="peer absolute -start-3 top-1/2 z-10 grid h-5 w-3 -translate-y-1/2 cursor-grab place-items-center text-fg-3 opacity-0 hover:opacity-100 focus-visible:opacity-100 max-md:hidden [li:hover>&]:opacity-100 touch:opacity-100"
      >
        <GripVertical className="size-3.5" />
      </button>
      <SimpleRow
        page={page}
        trailing={
          <PageMenu
            page={page}
            trigger={
              <IconButton label="Page actions" size="xs" className="opacity-0 group-hover/row:opacity-100 data-[state=open]:opacity-100 max-md:opacity-100 touch:opacity-100">
                <MoreHorizontal className="size-3.5" />
              </IconButton>
            }
          />
        }
      />
      <span className="sr-only">{ws.byId.get(page._id) ? "" : "Database row"}</span>
    </li>
  );
}

function RecentsList() {
  const recents = useOp<{ pages: PageSummary[] }>("pages.recents", { limit: 6 });
  const ws = useWorkspace();
  if (recents.isLoading) return <div className="flex h-7 items-center px-2"><Skeleton className="h-3.5 w-1/2" /></div>;
  const list = recents.data?.pages ?? [];
  if (!list.length) return <p className="min-h-7 px-2 py-1 text-xs text-fg-3">Pages you open show up here.</p>;
  return (
    <ul className="grid min-w-0">
      {list.map((p) => (
        <li key={p._id} className="min-w-0">
          <SimpleRow
            page={p}
            trailing={
              <IconButton
                label="Remove from recents"
                size="xs"
                className="opacity-0 group-hover/row:opacity-100 max-md:opacity-100 touch:opacity-100"
                onClick={() => ws.call("pages.forgetRecent", { id: p._id }).catch((e) => notifyError(e))}
              >
                <X className="size-3" />
              </IconButton>
            }
          />
        </li>
      ))}
    </ul>
  );
}

export { Star, Clock };
/** "What's new", with a small count, only while there are Max updates you haven't seen. */
function WhatsNewButton() {
  const router = useRouter();
  const unread = useWhatsNew().data?.unread ?? 0;
  if (!unread) return null;
  return (
    <button type="button" onClick={() => router.push("/whats-new")} className="flex h-7 items-center gap-2 rounded-md px-2 text-[13.5px] hover:bg-hover hover:text-fg [&>svg]:size-4 [&>svg]:text-fg-3 [&>svg]:[stroke-width:1.75]">
      <Doodle icon={Sparkles} color={DOODLE.violet} size={14} />
      <span>What&apos;s new</span>
      <span className="ms-auto grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent px-1 text-[11px] font-semibold text-accent-fg">{unread}</span>
    </button>
  );
}
