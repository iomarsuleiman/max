"use client";

import { addTransitionType, startTransition } from "react";
import { pageIdFromPath } from "@/lib/pageUrl";

/**
 * Which of your personal workspaces this browser has open. Every request carries it (`ws`).
 * Switching is instant: no reload. The app is remounted for the new workspace (so nothing from
 * the previous one lingers) while the connection to the server stays open.
 */
const KEY = "max:workspace";
/** A personal workspace (8 characters) or an organization (org_ + 10). */
const VALID = /^([a-z0-9]{8}|org_[a-z0-9]{10})$/;

function stored(): string | null {
  try {
    const id = localStorage.getItem(KEY);
    return id && VALID.test(id) ? id : null;
  } catch {
    return null;
  }
}

let current: string | null | undefined;
const listeners = new Set<() => void>();

export function activeWorkspace(): string | null {
  if (current === undefined) current = typeof window === "undefined" ? null : stored();
  return current;
}

export function wsArgs(id = activeWorkspace()): { ws?: string } {
  return id ? { ws: id } : {};
}

let pending: string | null = null;
let navigate: ((path: string) => void) | null = null;

/** The app's router, so switching can load the new workspace's page (history alone doesn't). */
export function setWorkspaceNavigator(fn: ((path: string) => void) | null) {
  navigate = fn;
}

/** While switching: the path being opened (null once it's on screen). */
export const pendingPlace = () => pending;

export function arrived(path: string) {
  if (pending && pending === path) {
    pending = null;
    listeners.forEach((fn) => fn());
  }
}

export function onWorkspaceChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const PLACE = "max:workspace-place:";

/** Records a page after it loads in its workspace, or a workspace-wide view after it opens. */
export function rememberPlace(path: string, workspaceId: string | null) {
  if (workspaceId !== activeWorkspace()) return;
  try {
    localStorage.setItem(PLACE + (workspaceId ?? "main"), path);
  } catch {
    // Without storage, switching opens the workspace's last or first page.
  }
}

function placeIn(id: string | null): string | null {
  try {
    return localStorage.getItem(PLACE + (id ?? "main"));
  } catch {
    return null;
  }
}

/** The start page checks this hint against the target workspace's visible pages. */
export function rememberedPage(workspaceId: string | null): string | null {
  return pageIdFromPath(placeIn(workspaceId));
}

/** The destination URL to open for a workspace: its last visited page/view, or /home. */
export function targetPathForWorkspace(id: string | null): string {
  const place = placeIn(id);
  if (place && (/^\/p\/[^/?#]+/.test(place) || place === "/graph" || place === "/templates")) return place;
  return "/home";
}

/**
 * Opens a workspace (null: your main one) without reloading: directly at `path`, or wherever you
 * were in it last time (skipping the /home round-trip whenever a page is remembered).
 */
export function switchWorkspace(id: string | null, path?: string, direction: 1 | -1 = 1) {
  if (id === activeWorkspace()) return;
  startTransition(() => {
    if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      addTransitionType(direction > 0 ? "space-fwd" : "space-back");
    }
    selectWorkspace(id, path);
  });
}

function selectWorkspace(id: string | null, path?: string) {
  if (path === undefined) {
    path = targetPathForWorkspace(id);
    // A page currently open in the workspace we are leaving cannot belong to the target workspace;
    // fall back to /home so StartResolver picks a valid page in the target workspace.
    if (/^\/p\/[^/?#]+/.test(path) && path.split("?")[0] === window.location.pathname) {
      path = "/home";
    }
  }
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {
    // Private windows without storage keep the choice for this tab only.
  }
  current = id;
  // Load the new workspace's page through the router; until it arrives, the old workspace's page
  // (which doesn't exist here) isn't shown.
  const origin = window.location.origin && window.location.origin !== "null" ? window.location.origin : "http://localhost";
  const target = new URL(path, origin);
  const wasPending = pending !== null;
  pending = window.location.pathname === target.pathname ? null : target.pathname;
  const currentUrl = `${window.location.pathname ?? ""}${window.location.search ?? ""}${window.location.hash ?? ""}`;
  if (wasPending || currentUrl !== path) {
    if (navigate) navigate(path);
    else window.location.assign?.(path);
  }
  listeners.forEach((fn) => fn());
}
