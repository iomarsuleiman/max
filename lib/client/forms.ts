"use client";

import { useCallback, useEffect, useState } from "react";
import { useConvex } from "convex/react";
import { anyApi } from "convex/server";
import { CLOUD } from "@/lib/config";
import type { FormAnswers, FormQuestion, FormSettings } from "@/lib/domain/forms";
import { OpError, toOpError } from "./errors";

/** What a respondent receives for a form link (lib/domain/formRespond.ts). */
export interface PublicForm {
  form: {
    title: string;
    icon: string | null;
    description: string;
    version: number;
    questions: FormQuestion[];
    settings: Pick<FormSettings, "mode" | "access" | "onePerPerson" | "confirmation" | "submitLabel" | "showProgress" | "allowAnother">;
  };
  accepting: boolean;
  reason: string | null;
  needsSignIn: boolean;
  alreadyResponded: boolean;
}

export interface SubmitInput {
  token: string;
  version: number;
  submissionKey: string;
  answers: FormAnswers;
  other: Record<string, string>;
  startedAt: number | null;
  website?: string;
}

async function local<T>(body: unknown): Promise<T> {
  const res = await fetch("/api/local/forms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let json: { result?: T; error?: { code: string; message: string } };
  try {
    json = await res.json();
  } catch {
    throw new OpError({ code: "INTERNAL", message: "Max's server returned an unexpected response. Try again." });
  }
  if (!res.ok || json.error) throw new OpError(json.error as never);
  return json.result as T;
}

/** Loads a form by its link; `reload` fetches it again (after sign-in or a new version). */
export function usePublicForm(token: string) {
  const convex = CLOUD ? useConvex() : null; // eslint-disable-line react-hooks/rules-of-hooks -- CLOUD is a build-time constant
  const [state, setState] = useState<{ data?: PublicForm; error?: OpError }>({});
  const load = useCallback(async () => {
    try {
      const data = convex ? ((await convex.query(anyApi.forms.get, { token })) as PublicForm) : await local<PublicForm>({ fn: "get", token });
      setState({ data });
    } catch (err) {
      setState({ error: toOpError(err) });
    }
  }, [convex, token]);
  useEffect(() => {
    void load();
  }, [load]);
  const submit = useCallback(
    async (input: SubmitInput) => {
      try {
        return convex ? ((await convex.mutation(anyApi.forms.submit, { input })) as { receipt: string }) : await local<{ receipt: string }>({ fn: "submit", input });
      } catch (err) {
        throw toOpError(err);
      }
    },
    [convex],
  );
  return { ...state, reload: load, submit };
}

/* ── Respondent drafts: answers survive reloads and lost connections ─────── */

interface Draft {
  version: number;
  submissionKey: string;
  startedAt: number;
  answers: FormAnswers;
  other: Record<string, string>;
  /** Classic: section index; Focus: question id. */
  position: string | number | null;
}

const draftKey = (token: string) => `max:form-draft:${token}`;

export function newSubmissionKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function readDraft(token: string): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(token));
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}

/** Saves the draft; false when the browser refused (private mode, full storage). */
export function writeDraft(token: string, draft: Draft): boolean {
  try {
    localStorage.setItem(draftKey(token), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

/** Clears the draft only if it is still the attempt that was submitted. */
export function clearDraft(token: string, submissionKey: string) {
  try {
    const current = readDraft(token);
    if (!current || current.submissionKey === submissionKey) localStorage.removeItem(draftKey(token));
  } catch {
    // Storage blocked: nothing was kept.
  }
}
