"use client";

import { useCallback, useMemo } from "react";
import { useConvex } from "convex/react";
import { anyApi } from "convex/server";
import { CLOUD } from "@/lib/config";
import { OpError, toOpError } from "./errors";

export interface AdminUser {
  id: string;
  name: string | null;
  email: string | null;
  joinedAt: number | null;
  lastActive: number | null;
  pages: number;
  databases: number;
  rows: number;
  trashed: number;
  sites: number;
  shares: number;
  /** People who joined Max through their invite link (a count, never who). */
  invited: number;
  workspaces: number;
  organizations: number;
  /** Organizations switched on for this account (they start off). */
  orgsOn: boolean;
  onboarding?: { audience: string | null; uses: string[]; role: string | null; teamSize: string | null; done: boolean; skipped: boolean } | null;
  status: "active" | "suspended" | "banned";
  reason: string | null;
}
export type Standing = "active" | "suspended" | "banned";
export interface AdminOverview {
  totals: {
    users: number;
    activeThisWeek: number;
    newThisWeek: number;
    organizations: number;
    activeOrganizations: number;
    orgMembers: number;
    pendingInvites: number;
    sites: number;
    suspended: number;
    suspendedOrgs: number;
    openReports: number;
    failuresThisWeek: number;
    truncated: boolean;
  };
  trends: { signups: { weekStart: number; count: number }[]; organizations: { weekStart: number; count: number }[] };
  incidents: { what: string; count: number }[];
  onboarding?: { started: number; finished: number; skipped: number; audience: { key: string; n: number }[]; uses: { key: string; n: number }[]; roles: { key: string; n: number }[]; teamSizes: { key: string; n: number }[] };
}
export interface AdminOrgRow {
  id: string;
  name: string;
  slug: string;
  icon: string | null;
  createdAt: number;
  updatedAt: number;
  owner: { id: string; name: string | null; email: string | null } | null;
  members: number;
  admins: number;
  guests: number;
  pendingInvites: number;
  maxMembers: number | null;
  status: Standing;
  reason: string | null;
}
export interface AuditEvent {
  _id: string;
  ownerId: string;
  scopeName?: string;
  actorId: string;
  actorName: string | null;
  action: string;
  targetId: string | null;
  detail: string | null;
  at: number;
}
export interface AdminOrgDetail {
  org: { id: string; name: string; slug: string; icon: string | null; description: string; createdAt: number; updatedAt: number; createdBy: string; policies: Record<string, boolean>; maxMembers: number | null; maxPages?: number | null; maxStorageMb?: number | null; status: Standing; reason: string | null };
  members: { accountId: string; name: string | null; email: string | null; role: "owner" | "admin" | "member" | "guest"; status: "active" | "suspended"; joinedAt: number; invitedBy: string | null; teams: string[] }[];
  teams: { id: string; name: string; members: number; archivedAt: number | null }[];
  teamspaces: { id: string; title: string; icon: string | null }[];
  invitations: { id: string; email: string; role: string; status: string; invitedByName: string | null; createdAt: number; resolvedAt: number | null }[];
  events: AuditEvent[];
  stats: { pages: number; databases: number; rows: number; trashed: number; files: number; storageBytes: number; sites: number; shares: number };
}
export interface AdminUserDetail {
  user: { id: string; name: string | null; email: string | null; joinedAt: number | null; updatedAt: number | null; workspaces: { name: string }[]; status: Standing; reason: string | null };
  organizations: { id: string; name: string; icon: string | null; role: string; status: string; joinedAt: number }[];
  invitations: { id: string; orgId: string; orgName: string | null; role: string; status: string; createdAt: number; invitedByName: string | null }[];
  events: AuditEvent[];
}
export type OrgAction =
  | { action: "moderate"; status: Standing; reason: string }
  | { action: "recover"; accountId: string; reason: string }
  | { action: "limits"; maxMembers?: number | null; maxPages?: number | null; maxStorageMb?: number | null }
  | { action: "removeMember"; accountId: string; reason: string }
  | { action: "delete"; confirmName: string; reason: string };
export interface Report {
  _id: string;
  reporterName: string | null;
  reporterEmail: string | null;
  kind: "bug" | "content" | "other";
  message: string;
  url: string | null;
  pageId: string | null;
  siteSlug: string | null;
  status: "open" | "resolved";
  createdAt: number;
}
export type ReportInput = { kind: Report["kind"]; message: string; url?: string | null; pageId?: string | null; siteSlug?: string | null };

export interface AdminGrowth {
  kpis: {
    totalUsers: number;
    signupsWowPct: number;
    orgsWowPct: number;
    pagesWowPct: number;
    active30d: number;
    activation1Pct: number;
    activation3Pct: number;
    totalOrgs: number;
    totalPages: number;
    totalSites: number;
  };
  series: {
    signups: { weekStart: number; count: number }[];
    organizations: { weekStart: number; count: number }[];
    pages: { weekStart: number; count: number }[];
    sites: { weekStart: number; count: number }[];
  };
  topOrgs: { id: string; name: string; members: number; added30d: number; createdAt: number }[];
}

export interface AdminAccessInvestigation {
  org: { id: string; name: string };
  page?: { id: string; title: string; restricted: boolean };
  entries?: { accountId: string; name: string | null; email: string | null; role: string; level: string; label: string; why: string }[];
  user?: { accountId: string; name: string | null; email: string | null; role: string; status: string; teams: string[] };
  pages?: { pageId: string; title: string; teamspace: boolean; restricted?: boolean; level?: string; label?: string; why?: string }[];
  members?: { accountId: string; name: string | null; email: string | null; role: string; status: string }[];
}

export interface PlatformNotice {
  _id: string;
  kind: "whats_new" | "update" | "popup" | "maintenance";
  title: string;
  body: string;
  ctaLabel: string | null;
  ctaUrl: string | null;
  audience: "all" | "org_only" | "personal_only";
  showAsPopup: boolean;
  active: boolean;
  createdBy: string;
  createdByName: string | null;
  createdAt: number;
  expiresAt: number | null;
}

export interface AdminApi {
  check(): Promise<{ admin: boolean; role?: PlatformStaffRole | null; accountId?: string | null }>;
  myOrganizationAccess(): Promise<OrganizationAccess>;
  overview(): Promise<AdminOverview>;
  growth(): Promise<AdminGrowth>;
  investigateAccess(q: { orgId: string; userId?: string | null; pageId?: string | null }): Promise<AdminAccessInvestigation>;
  users(q: { search?: string; offset?: number; limit?: number }): Promise<{ users: AdminUser[]; total: number; offset: number; limit: number }>;
  user(userId: string): Promise<AdminUserDetail>;
  organizations(q: { search?: string; offset?: number; limit?: number; status?: "active" | "suspended" | "banned"; sort?: "newest" | "oldest" | "largest" | "recent" }): Promise<{ organizations: AdminOrgRow[]; total: number; offset: number; limit: number }>;
  organization(orgId: string): Promise<AdminOrgDetail>;
  audit(q: { scope?: string; action?: string; actor?: string; before?: number; limit?: number }): Promise<{ events: AuditEvent[] }>;
  orgAction(orgId: string, a: OrgAction): Promise<unknown>;
  setOrganizations(userId: string | undefined, on: boolean): Promise<OrganizationAccess>;
  apps(): Promise<{ apps: (import("./apps").AppListing & { updatedAt: number })[] }>;
  connections(): Promise<ConnectionsHealth>;
  verifyApp(appId: string, verified: boolean): Promise<unknown>;
  reviewApp(appId: string, decision: "published" | "rejected" | "suspended", note: string): Promise<unknown>;
  reports(): Promise<{ reports: Report[] }>;
  setStatus(userId: string, status: AdminUser["status"], reason: string): Promise<unknown>;
  setReport(id: string, status: Report["status"]): Promise<unknown>;
  report(input: ReportInput): Promise<unknown>;
  notices(): Promise<{ notices: PlatformNotice[] }>;
  activeNotices(inOrg: boolean): Promise<{ notices: PlatformNotice[] }>;
  createNotice(input: { kind: PlatformNotice["kind"]; title: string; body: string; ctaLabel?: string | null; ctaUrl?: string | null; audience?: PlatformNotice["audience"]; showAsPopup?: boolean; expiresInDays?: number | null }): Promise<{ id: string }>;
  updateNotice(id: string, patch: { active?: boolean; showAsPopup?: boolean; title?: string; body?: string }): Promise<unknown>;
  deleteNotice(id: string): Promise<unknown>;
}

export type PlatformStaffRole = "admin" | "org_ops" | "moderator" | "security" | "support" | "comms";

export interface ConnectionsHealth {
  providers: { id: string; name: string; ready: boolean; oauthEnv: string | null }[];
  keyReady: boolean;
  activeSyncs: number;
  failing: { id: string; ownerId: string; provider: string; name: string; status: string; lastError: string | null; lastSuccessAt: number | null; failures: number }[];
  failedPosts: number;
}

export interface OrganizationAccess { enabled: boolean; organizations: boolean; canCreate: boolean }

function useAdminCloud(): AdminApi {
  const convex = useConvex();
  return useMemo(() => {
    const q = <T,>(fn: string, a: Record<string, unknown> = {}) => convex.query(anyApi.admin[fn], a).catch((e) => Promise.reject(toOpError(e))) as Promise<T>;
    const m = <T,>(fn: string, a: Record<string, unknown>) => convex.mutation(anyApi.admin[fn], a).catch((e) => Promise.reject(toOpError(e))) as Promise<T>;
    return {
      check: () => q("check"),
      myOrganizationAccess: () => q("myOrganizationAccess"),
      overview: () => q("overview", { at: Math.floor(Date.now() / 60_000) * 60_000 }),
      growth: () => q("growth", { at: Math.floor(Date.now() / 60_000) * 60_000 }),
      investigateAccess: (a) => q("investigateAccess", a),
      users: (a) => q("users", a),
      user: (userId) => q("user", { userId }),
      organizations: (a) => q("organizations", { ...a, at: Math.floor(Date.now() / 60_000) * 60_000 }),
      organization: (orgId) => q("organization", { orgId, at: Math.floor(Date.now() / 60_000) * 60_000 }),
      audit: (a) => q("audit", a),
      orgAction: (orgId, a) => m("orgAction", { orgId, ...a }),
      apps: () => q("apps"),
      connections: () => q("connections", { at: Math.floor(Date.now() / 60_000) * 60_000 }),
      verifyApp: (appId, verified) => m("verifyApp", { appId, verified }),
      setOrganizations: (userId, on) => m("setOrganizations", { ...(userId ? { userId } : {}), on }),
      reviewApp: (appId, decision, note) => m("reviewApp", { appId, decision, note }),
      reports: () => q("reports"),
      setStatus: (userId, status, reason) => m("setStatus", { userId, status, reason }),
      setReport: (id, status) => m("setReport", { id, status }),
      report: (input) => m("report", input),
      notices: () => q("notices"),
      activeNotices: (inOrg) => q("activeNotices", { inOrg }),
      createNotice: (input) => m("createNotice", input),
      updateNotice: (id, patch) => m("updateNotice", { id, ...patch }),
      deleteNotice: (id) => m("deleteNotice", { id }),
    };
  }, [convex]);
}

async function postAdmin<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/local/admin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as { result?: T; error?: { code: string; message: string } };
  if (!res.ok || json.error) throw new OpError((json.error ?? { code: "INTERNAL", message: "Max's server returned an unexpected response." }) as never);
  return json.result as T;
}

function useAdminLocal(): AdminApi {
  return useMemo(
    () => ({
      check: () => postAdmin({ fn: "check" }),
      myOrganizationAccess: () => postAdmin({ fn: "myOrganizationAccess" }),
      overview: () => postAdmin({ fn: "overview" }),
      growth: () => postAdmin({ fn: "growth" }),
      investigateAccess: (a) => postAdmin({ fn: "investigateAccess", ...a }),
      users: (a) => postAdmin({ fn: "users", ...a }),
      user: (userId) => postAdmin({ fn: "user", userId }),
      organizations: (a) => postAdmin({ fn: "organizations", ...a }),
      organization: (orgId) => postAdmin({ fn: "organization", orgId }),
      audit: (a) => postAdmin({ fn: "audit", ...a }),
      orgAction: (orgId, a) => postAdmin({ fn: "orgAction", orgId, ...a }),
      apps: () => postAdmin({ fn: "apps" }),
      connections: () => postAdmin({ fn: "connections" }),
      verifyApp: (appId, verified) => postAdmin({ fn: "verifyApp", appId, verified }),
      setOrganizations: (userId, on) => postAdmin({ fn: "setOrganizations", userId, on }),
      reviewApp: (appId, decision, note) => postAdmin({ fn: "reviewApp", appId, decision, note }),
      reports: () => postAdmin({ fn: "reports" }),
      setStatus: (userId, status, reason) => postAdmin({ fn: "setStatus", userId, status, reason }),
      setReport: (id, status) => postAdmin({ fn: "setReport", id, status }),
      report: (input) => postAdmin({ fn: "report", ...input }),
      notices: () => postAdmin({ fn: "notices" }),
      activeNotices: (inOrg) => postAdmin({ fn: "activeNotices", inOrg }),
      createNotice: (input) => postAdmin({ fn: "createNotice", ...input }),
      updateNotice: (id, patch) => postAdmin({ fn: "updateNotice", id, ...patch }),
      deleteNotice: (id) => postAdmin({ fn: "deleteNotice", id }),
    }),
    [],
  );
}

/** The admin dashboard's server calls (each checks you're an admin) and the report form's. */
export const useAdminApi: () => AdminApi = CLOUD ? useAdminCloud : useAdminLocal;

/** Sends a report from anywhere: in the app, or on a published page or site. */
export function useReport() {
  const api = useAdminApi();
  return useCallback((input: ReportInput) => api.report(input), [api]);
}
