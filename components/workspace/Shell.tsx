"use client";

import { TrashDialog } from "./TrashDialog";
import { Onboarding } from "@/components/onboarding/Onboarding";
import { UpdateBanner, UpdatePopup } from "@/components/updates/Updates";import { OfflineNotice } from "@/components/feedback/OfflineSupport";

import { Suspense, ViewTransition, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Dialog as D } from "radix-ui";
import { useConvexAuth } from "convex/react";
import { useClerk, useReverification, useUser } from "@clerk/nextjs";
import { isReverificationCancelledError } from "@clerk/nextjs/errors";
import { CLOUD, SHARING_ENABLED } from "@/lib/config";
import { isWorkspacePreviewRoute } from "@/lib/domain/workspaceNavigationState";
import { ButterflyLoader } from "@/components/brand/Logo";
import { cancelLogoReturn, consumeLogoReturn, flyLogoHome } from "@/lib/client/logoMotion";
import { cardPalette } from "@/lib/domain/cardPalettes";
import { setDatePrefs } from "@/lib/client/datePrefs";
import { applySpace, clearSpace } from "@/lib/client/space";
import { BannedScreen, SuspendedBanner, useStanding } from "@/components/admin/Standing";
import { activeWorkspace, arrived, onWorkspaceChange, pendingPlace, rememberPlace, setWorkspaceNavigator } from "@/lib/client/workspace";
import { setSoundsEnabled } from "@/lib/client/sfx";
import { RequestScope } from "@/lib/client/data";
import { Button } from "@/components/ui";
import { WorkspaceProvider, useSidebarOpen, useWorkspace, type Identity } from "./context";
import { FileDrop } from "@/components/import/FileDrop";
import { useWorkspaceShortcuts } from "./Workspaces";
import { Sidebar } from "./Sidebar";
import { WorkspaceRail, WorkspacePreviewSidebar, WORKSPACE_NAVIGATION_PREVIEW } from "./WorkspaceRail";
import dynamic from "next/dynamic";

// Heavy dialogs load on first use and stay mounted afterwards, so closing still animates.
// Loaded when first needed, not on first paint.
const SearchDialog = dynamic(() => import("./SearchDialog").then((m) => m.SearchDialog), { ssr: false });
const SpacePanel = dynamic(() => import("@/components/settings/SpacePanel").then((m) => m.SpacePanel), { ssr: false });
const WebMcp = dynamic(() => import("./WebMcp").then((m) => m.WebMcp), { ssr: false });
const PlatformNoticeHost = dynamic(() => import("./PlatformNoticeHost").then((m) => m.PlatformNoticeHost), { ssr: false });
import { ProductFeedbackHost } from "@/components/feedback/ProductFeedback";

const SettingsDialog = dynamic(() => import("@/components/settings/SettingsDialog").then((m) => m.SettingsDialog), { ssr: false });
const MoveDialog = dynamic(() => import("./MoveDialog").then((m) => m.MoveDialog), { ssr: false });
const ImportDialog = dynamic(() => import("@/components/import/ImportDialog").then((m) => m.ImportDialog), { ssr: false });
const PeekHost = dynamic(() => import("./Peek").then((m) => m.PeekHost), { ssr: false });

function useEverTrue(flag: boolean) {
  const [ever, setEver] = useState(flag);
  useEffect(() => {
    if (flag) setEver(true);
  }, [flag]);
  return ever || flag;
}

function Splash({ message = "Opening your workspace…" }: { message?: string }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-canvas" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-4 text-fg-3">
        <ButterflyLoader className="size-10 text-fg-2" decorative />
        <p className="text-[13px]">{message}</p>
      </div>
    </div>
  );
}

const LOCAL_IDENTITY: Identity = { name: "You", email: null, imageUrl: null, signOut: null, deleteAccount: null, manageAccount: null };

const AUTH_LOOP_KEY = "max:auth-redirect-attempts";
const AUTH_LOOP_WINDOW_MS = 15_000;
const AUTH_LOOP_MAX = 3;
const CLERK_TRANSIENT_PARAMS = ["__clerk_handshake", "__clerk_db_jwt", "__clerk_synced", "__clerk_status", "__clerk_ticket", "redirect_url"];

function cleanReturnPath(): string {
  try {
    const url = new URL(window.location.href);
    for (const p of CLERK_TRANSIENT_PARAMS) url.searchParams.delete(p);
    const search = url.searchParams.toString();
    return `${url.pathname}${search ? `?${search}` : ""}${url.hash}`;
  } catch {
    return "/home";
  }
}

function recordAuthRedirectAttempt(): boolean {
  try {
    const now = Date.now();
    const raw = sessionStorage.getItem(AUTH_LOOP_KEY);
    const recent = (raw ? (JSON.parse(raw) as number[]) : []).filter((t) => typeof t === "number" && now - t < AUTH_LOOP_WINDOW_MS);
    recent.push(now);
    sessionStorage.setItem(AUTH_LOOP_KEY, JSON.stringify(recent));
    return recent.length >= AUTH_LOOP_MAX;
  } catch {
    return false;
  }
}

function clearAuthRedirectAttempts() {
  try {
    sessionStorage.removeItem(AUTH_LOOP_KEY);
  } catch {
    // ignore storage errors
  }
}

function CloudGate({ children }: { children: (identity: Identity, accountId: string) => ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { user, isLoaded, isSignedIn } = useUser();
  const clerk = useClerk();
  const verifyForDelete = useReverification(async () => {
    const res = await fetch("/api/account/reverify", { method: "POST" });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; clerk_error?: unknown; error?: { message?: string } };
    if (body && typeof body === "object" && "clerk_error" in body) return body;
    if (!res.ok) throw new Error(body.error?.message || "Couldn't verify your session.");
    return body;
  });
  const deleteClerkUser = useReverification(() => user?.delete());
  const [signingOut, setSigningOut] = useState(false);
  const [redirectLoop, setRedirectLoop] = useState(false);
  const doSignOut = (redirectUrl = "/?signed_out=1") => {
    clearAuthRedirectAttempts();
    setSigningOut(true);
    return clerk.signOut({ redirectUrl });
  };
  useEffect(() => {
    if (isLoaded && isSignedIn && isAuthenticated) clearAuthRedirectAttempts();
  }, [isLoaded, isSignedIn, isAuthenticated]);
  useEffect(() => {
    // Come back here after signing in (a shared link, for one).
    if (signingOut || !isLoaded || isSignedIn || redirectLoop) return;
    if (recordAuthRedirectAttempt()) {
      setRedirectLoop(true);
      return;
    }
    const target = `/sign-in?redirect_url=${encodeURIComponent(cleanReturnPath())}`;
    // Full navigation ensures Clerk re-initializes cleanly across route groups without soft-nav loops.
    window.location.replace(target);
  }, [signingOut, isLoaded, isSignedIn, redirectLoop]);
  useEffect(() => {
    if (signingOut || redirectLoop || (isLoaded && !isLoading && (!isSignedIn || !isAuthenticated))) cancelLogoReturn();
  }, [signingOut, redirectLoop, isLoaded, isLoading, isSignedIn, isAuthenticated]);
  if (signingOut) return <Splash message="Signing out…" />;
  if (redirectLoop) {
    return (
      <div className="grid min-h-dvh place-items-center bg-canvas px-4">
        <div className="max-w-sm text-center">
          <h1 className="text-[15px] font-semibold">Your sign-in session got out of sync</h1>
          <p className="mt-2 text-[13px] text-fg-2">We stopped a sign-in redirect loop so the page wouldn&apos;t keep reloading. Reset your session below to sign back in cleanly.</p>
          <div className="mt-4 flex justify-center gap-2">
            <Button onClick={() => void doSignOut("/sign-in")}>Reset &amp; sign in</Button>
            <Button
              variant="ghost"
              onClick={() => {
                clearAuthRedirectAttempts();
                location.reload();
              }}
            >
              Reload
            </Button>
          </div>
        </div>
      </div>
    );
  }
  if (!isLoaded || isLoading) return <Splash />;
  if (!isSignedIn) return <Splash message="Taking you to sign in…" />;
  if (!isAuthenticated) {
    return (
      <div className="grid min-h-dvh place-items-center bg-canvas px-4">
        <div className="max-w-sm text-center">
          <h1 className="text-[15px] font-semibold">We couldn&apos;t confirm your session</h1>
          <p className="mt-2 text-[13px] text-fg-2">You&apos;re signed in, but Max&apos;s data service didn&apos;t accept the session. Reload the page; if this keeps happening, sign out and back in.</p>
          <div className="mt-4 flex justify-center gap-2">
            <Button onClick={() => location.reload()}>Reload</Button>
            <Button variant="ghost" onClick={() => void doSignOut()}>
              Sign out
            </Button>
          </div>
        </div>
      </div>
    );
  }
  const identity: Identity = {
    name: user.fullName || user.firstName || user.username || user.primaryEmailAddress?.emailAddress?.split("@")[0] || "You",
    email: user.primaryEmailAddress?.emailAddress ?? null,
    imageUrl: user.hasImage ? user.imageUrl : null,
    signOut: () => doSignOut(),
    deleteAccount: async (beforeDelete) => {
      try {
        await verifyForDelete();
      } catch (err) {
        if (isReverificationCancelledError(err)) return;
        throw err;
      }
      await beforeDelete?.();
      try {
        await deleteClerkUser();
      } catch (err) {
        if (isReverificationCancelledError(err)) return;
        throw err;
      }
      clearAuthRedirectAttempts();
      setSigningOut(true);
      await clerk.signOut({ redirectUrl: "/?signed_out=1" });
    },
    manageAccount: () => clerk.openUserProfile(),
  };
  return <>{children(identity, user.id)}</>;
}

const noop = () => () => {};
/** The workspace is per-device and per-account, so it renders only in the browser. */
function useMounted() {
  return useSyncExternalStore(noop, () => true, () => false);
}

export function WorkspaceShell({ children }: { children: ReactNode }) {
  const mounted = useMounted();
  if (!mounted) return <Splash />;
  return <WorkspaceRoot>{children}</WorkspaceRoot>;
}

function WorkspaceRoot({ children: page }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [{ workspaceId, pending }, setSelection] = useState(() => ({ workspaceId: activeWorkspace(), pending: pendingPlace() }));
  useLayoutEffect(() => {
    const syncSelection = () => setSelection({ workspaceId: activeWorkspace(), pending: pendingPlace() });
    setWorkspaceNavigator((path) => router.push(path));
    const unsubscribe = onWorkspaceChange(syncSelection);
    syncSelection();
    return () => {
      unsubscribe();
      setWorkspaceNavigator(null);
    };
  }, [router]);
  // The new workspace's page has arrived; until then the old one isn't rendered in it.
  useEffect(() => arrived(pathname), [pathname]);
  // Pages record their own location once their scoped data loads.
  useEffect(() => {
    if (!pending && (pathname === "/graph" || pathname === "/templates")) rememberPlace(pathname, workspaceId);
  }, [pathname, pending, workspaceId]);
  const children = pending && pending !== pathname ? null : page;
  const isPreview = WORKSPACE_NAVIGATION_PREVIEW && isWorkspacePreviewRoute(pathname);
  const inner = (identity: Identity, accountId: string) => (
    <Suspense fallback={<Splash />}>
      {isPreview ? (
        <WorkspacePreviewFrame>{children}</WorkspacePreviewFrame>
      ) : (
        // Keyed by workspace: switching remounts the app for the new one, instantly.
        <WorkspaceRequestScope accountId={accountId} workspaceId={workspaceId}>
          <WorkspaceProvider identity={identity}>
            <Frame>{children}</Frame>
          </WorkspaceProvider>
        </WorkspaceRequestScope>
      )}
    </Suspense>
  );
  const localAccount = !CLOUD && SHARING_ENABLED && typeof document !== "undefined"
    ? /(?:^|;\s*)max-dev-user=([a-z0-9_]{1,40})(?:;|$)/.exec(document.cookie)?.[1]
    : undefined;
  return CLOUD ? <CloudGate>{inner}</CloudGate> : inner(LOCAL_IDENTITY, localAccount ?? "local");
}

const workspaceMotion = { "space-fwd": "space-fwd", "space-back": "space-back", default: "none" };

function WorkspaceRequestScope({ accountId, workspaceId, children }: { accountId: string; workspaceId: string | null; children: ReactNode }) {
  const scope = useMemo(() => ({ accountId, workspaceId }), [accountId, workspaceId]);
  return (
    <ViewTransition key={JSON.stringify([accountId, workspaceId])} enter={workspaceMotion} exit={workspaceMotion} default="none">
      <RequestScope value={scope}>{children}</RequestScope>
    </ViewTransition>
  );
}

/** Preview paths cannot mount personal data providers, editors or search. */
function WorkspacePreviewFrame({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  return (
    <div className="max-workspace-frame flex h-dvh overflow-hidden bg-canvas">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[90] focus:rounded-md focus:bg-overlay focus:px-3 focus:py-2">
        Skip to content
      </a>
      <WorkspaceRail />
      <div className="hidden md:flex"><WorkspacePreviewSidebar /></div>
      <D.Root open={mobileOpen} onOpenChange={setMobileOpen}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-[55] max-motion-scrim bg-[var(--scrim)] md:hidden" />
          <D.Content className="fixed inset-y-0 start-0 z-[56] flex w-[min(86vw,320px)] max-motion-slide-start shadow-dialog outline-none md:hidden" aria-describedby={undefined}>
            <D.Title className="sr-only">Workspace navigation</D.Title>
            <WorkspacePreviewSidebar />
            <D.Close className="absolute end-2 top-2 grid size-11 place-items-center rounded-md text-xs text-fg-2 hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent" aria-label="Close workspace navigation">
              Close
            </D.Close>
          </D.Content>
        </D.Portal>
      </D.Root>
      <main id="main" tabIndex={-1} className="relative flex min-h-0 min-w-0 flex-1 flex-col outline-none">
        <div className="border-b border-line px-3 py-2 pt-[max(8px,env(safe-area-inset-top))] md:hidden">
          <button type="button" onClick={() => setMobileOpen(true)} aria-haspopup="dialog" aria-expanded={mobileOpen}
            className="min-h-11 rounded-md border border-line px-4 text-[13px] text-fg hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent">
            Workspaces
          </button>
        </div>
        {children}
      </main>
    </div>
  );
}

/**
 * Your space: plain by default (no tint, no grain). Colors and grain appear only once you set them
 * in the Space editor, or pick a palette in Preferences.
 */
function useSpaceTint(theme: string | undefined, custom: { colors: string[]; grain: number; intensity: number } | null) {
  useEffect(() => {
    if (custom) {
      applySpace(custom);
      return;
    }
    clearSpace();
    if (!theme) return;
    const palette = cardPalette(theme);
    applySpace({ colors: [palette.first, palette.second], grain: 0, intensity: 23 });
  }, [theme, custom]);
}


function Frame({ children }: { children: ReactNode }) {
  const ws = useWorkspace();
  const sidebarOpen = useSidebarOpen();
  const s = ws.settings;
  // Onboarding stays open until it closes itself (it finishes with a short "ready" moment).
  const pendingOnboarding = !!s?.onboarding && !s.onboarding.completedAt;
  const [onboarding, setOnboarding] = useState(false);
  useEffect(() => {
    if (pendingOnboarding) setOnboarding(true);
  }, [pendingOnboarding]);
  // Plain unless you picked a palette or made your own space in Preferences.
  useSpaceTint(s?.spaceColor && s.spaceColor !== "card" ? s.spaceColor : undefined, s?.space ?? null);
  useEffect(() => {
    const root = document.documentElement;
    if (s?.accent && s.accent !== "blue") root.dataset.accent = s.accent;
    else delete root.dataset.accent;
  }, [s?.accent]);
  useEffect(() => {
    setDatePrefs({ dateFormat: s?.dateFormat, timeFormat: s?.timeFormat, weekStart: s?.weekStart });
  }, [s?.dateFormat, s?.timeFormat, s?.weekStart]);
  useEffect(() => {
    setSoundsEnabled(s?.sounds !== false);
  }, [s?.sounds]);
  const standing = useStanding();
  useWorkspaceShortcuts();
  // Get the emoji list ready while nothing else is happening, so the icon picker opens instantly.
  useEffect(() => {
    const idle = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    const run = () => void import("@/components/page/IconPicker").then((m) => m.preloadEmojiData()).catch(() => undefined);
    const id = idle ? idle(run, { timeout: 6000 }) : window.setTimeout(run, 3000);
    return () => {
      if (!idle) window.clearTimeout(id);
    };
  }, []);
  const pathname = usePathname();
  const preview = WORKSPACE_NAVIGATION_PREVIEW && isWorkspacePreviewRoute(pathname);
  // Wait for the real frame, not the transient auth/settings splash. Mobile or a collapsed
  // sidebar lands at its navigation control instead of consuming the flight on a hidden logo.
  const workspaceReady = !ws.settingsLoading && standing?.status !== "banned";
  useLayoutEffect(() => {
    if (standing?.status === "banned") { cancelLogoReturn(); return; }
    if (!workspaceReady) return;
    let frame = 0;
    const started = performance.now();
    let from: ReturnType<typeof consumeLogoReturn> | undefined;
    const land = () => {
      if (from === undefined) from = consumeLogoReturn();
      if (!from) return;
      const visible = (el: Element) => {
        if (el.closest("[inert], [aria-hidden=true]:not(svg)")) return false;
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight && getComputedStyle(el).visibility !== "hidden";
      };
      const logo = Array.from(document.querySelectorAll("[data-workspace-flight-target]")).find(visible);
      const navigation = Array.from(document.querySelectorAll('[aria-label="Open navigation"], [aria-label="Open sidebar"]')).find(visible);
      const target = logo ?? navigation;
      if (target) flyLogoHome(target, from, !!logo);
      else if (performance.now() - started < 4000) frame = requestAnimationFrame(land);
      else cancelLogoReturn();
    };
    frame = requestAnimationFrame(land);
    return () => cancelAnimationFrame(frame);
  }, [workspaceReady, standing?.status]);
  if (standing?.status === "banned") return <BannedScreen standing={standing} />;
  // The frame width and typography depend on workspace preferences.
  if (ws.settingsLoading) return <Splash />;
  return (
    <div className="max-workspace-frame max-space flex h-dvh overflow-hidden" data-font={ws.settings?.font}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[90] focus:rounded-md focus:bg-overlay focus:px-3 focus:py-2 focus:shadow-pop">
        Skip to content
      </a>
      {WORKSPACE_NAVIGATION_PREVIEW && <WorkspaceRail />}
      {preview ? (
        <div className={sidebarOpen ? "hidden shrink-0 md:flex" : "hidden"} inert={!sidebarOpen}>
          <WorkspacePreviewSidebar />
        </div>
      ) : <Sidebar open={sidebarOpen} />}
      <D.Root open={ws.mobileNavOpen} onOpenChange={ws.setMobileNavOpen}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-[55] max-motion-scrim bg-[var(--scrim)] md:hidden" />
          <D.Content className="fixed inset-y-0 start-0 z-[56] flex max-motion-slide-start shadow-dialog outline-none md:hidden" aria-describedby={undefined}>
            <D.Title className="sr-only">Navigation</D.Title>
            {preview ? <WorkspacePreviewSidebar /> : <Sidebar mobile />}
          </D.Content>
        </D.Portal>
      </D.Root>
      <main id="main" tabIndex={-1} className="max-panel relative flex min-w-0 flex-1 flex-col outline-none md:[margin-inline-end:var(--max-split,0px)]" data-alone={!sidebarOpen || undefined} data-frame={ws.settings?.frame === "floating" ? undefined : "full"}>
        <OfflineNotice />
        {!preview && !onboarding && <UpdateBanner />}
        {standing?.status === "suspended" && <SuspendedBanner standing={standing} />}
        {children}
      </main>
      {!preview && onboarding && <Onboarding onClose={() => setOnboarding(false)} />}
      {!preview && !onboarding && <UpdatePopup />}
      {!preview && !!s && !onboarding && <PlatformNoticeHost />}
      {!preview && <LazyDialogs />}
      {!preview && <SpacePanel />}
      {!preview && <WebMcp />}
      {!preview && <FileDrop />}
    </div>
  );
}

function LazyDialogs() {
  const ws = useWorkspace();
  const search = useEverTrue(ws.searchOpen);
  const settings = useEverTrue(!!ws.settingsSection);
  const move = useEverTrue(!!ws.moveTarget);
  const importer = useEverTrue(ws.importOpen);
  const peek = useEverTrue(!!ws.peek);
  return (
    <>
      {search && <SearchDialog />}
      {settings && <SettingsDialog />}
      <ProductFeedbackHost />
      <TrashDialog />
      {move && <MoveDialog />}
      {importer && <ImportDialog />}
      {peek && <PeekHost />}
    </>
  );
}
