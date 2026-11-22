"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useConvex } from "convex/react";
import { anyApi } from "convex/server";
import { CLOUD } from "@/lib/config";
import { OpError, toOpError } from "./errors";

/* Official Max announcements (lib/domain/communications.ts), client side. */

export type Category = "feature" | "improvement" | "fix" | "incident" | "policy";
export interface Announcement {
  id: string;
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
  test: boolean;
  at: number;
  seen: boolean;
  dismissed: boolean;
  acknowledged: boolean;
}
export interface Feed {
  items: Announcement[];
  unread: number;
  banner: Announcement | null;
  popup: Announcement | null;
}

export const CATEGORY_LABEL: Record<Category, string> = { feature: "New", improvement: "Improved", fix: "Fixed", incident: "Incident", policy: "Policy" };

/** The reader's language: Arabic when the browser asks for it, else English. */
export const readerLang = (): "en" | "ar" => (typeof navigator !== "undefined" && /^ar\b/i.test(navigator.language) ? "ar" : "en");

/** Text in the reader's language (Arabic when there's a translation). */
export function localized(a: Announcement, lang = readerLang()) {
  const ar = lang === "ar" && a.ar?.title ? a.ar : null;
  return { title: ar?.title || a.title, summary: ar?.summary || a.summary, body: ar?.body || a.body, ctaLabel: ar?.ctaLabel || a.cta?.label || "", dir: ar ? ("rtl" as const) : ("ltr" as const) };
}

const CHANGED = "max:announcements-changed";
const SHARED = "max:announcements-data";

async function postLocal<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/local/communications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as { result?: T; error?: { code: string; message: string } };
  if (!res.ok || json.error) throw new OpError((json.error ?? { code: "INTERNAL", message: "Max's server returned an unexpected response." }) as never);
  return json.result as T;
}

const useConvexIfCloud = CLOUD ? useConvex : () => null;
const minute = () => Math.floor(Date.now() / 60_000) * 60_000;

export function useCommsApi() {
  const convex = useConvexIfCloud();
  return useMemo(() => {
    const changed = () => window.dispatchEvent(new Event(CHANGED));
    return {
      read: <T,>(fn: string, args: Record<string, unknown> = {}): Promise<T> => (convex ? (convex.query(anyApi.communications[fn], { ...args, at: minute() }).catch((e) => Promise.reject(toOpError(e))) as Promise<T>) : postLocal<T>({ fn, ...args })),
      call: async <T,>(fn: string, args: Record<string, unknown>): Promise<T> => {
        const r = convex ? ((await convex.mutation(anyApi.communications[fn], args).catch((e) => Promise.reject(toOpError(e)))) as T) : await postLocal<T>({ fn, ...args });
        changed();
        return r;
      },
    };
  }, [convex]);
}

/** A read that refreshes after changes from this tab and every couple of minutes. */
export function useCommsRead<T>(fn: string, args: Record<string, unknown> | "skip") {
  const api = useCommsApi();
  const key = args === "skip" ? "skip" : JSON.stringify(args);
  const [state, setState] = useState<{ data?: T; error: OpError | null }>({ error: null });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (key === "skip") return;
    let live = true;
    api.read<T>(fn, JSON.parse(key)).then(
      (data) => {
        if (!live) return;
        setState({ data, error: null });
        // Every other view of the same feed (banner, sidebar, page) gets the fresh copy too.
        window.dispatchEvent(new CustomEvent(SHARED, { detail: { id: `${fn}:${key}`, data } }));
      },
      (error: OpError) => live && setState((s) => ({ data: s.data, error })),
    );
    return () => {
      live = false;
    };
  }, [api, fn, key, tick]);
  useEffect(() => {
    const onShared = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; data: T }>).detail;
      if (d.id === `${fn}:${key}`) setState({ data: d.data, error: null });
    };
    window.addEventListener(SHARED, onShared);
    return () => window.removeEventListener(SHARED, onShared);
  }, [fn, key]);
  useEffect(() => {
    window.addEventListener(CHANGED, reload);
    const t = window.setInterval(() => document.visibilityState === "visible" && reload(), 120_000);
    return () => {
      window.removeEventListener(CHANGED, reload);
      window.clearInterval(t);
    };
  }, [reload]);
  return { ...state, reload };
}

export const useWhatsNew = () => useCommsRead<Feed>("feed", { lang: readerLang() });
