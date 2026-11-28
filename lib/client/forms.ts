"use client";

import { useCallback, useEffect, useState } from "react";
import { useConvex, useConvexAuth } from "convex/react";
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
    quiz: { showScore: boolean; release: "immediate" | "manual" | "scheduled"; shuffleQuestions: boolean; maxAttempts: number | null } | null;
    exam: { durationMinutes: number | null; instructions: string; consent: string | null; requestFullscreen: boolean; minSubmitSeconds: number | null } | null;
  };
  accepting: boolean;
  reason: string | null;
  eligible: boolean;
  needsSignIn: boolean;
  alreadyResponded: boolean;
  attemptsUsed: number;
  attempt: Attempt | null;
  /** Server time when this was read (timers are derived from it, never from the device clock alone). */
  now: number;
}

export interface Attempt {
  id: string;
  status: "active" | "submitted" | "expired" | "terminated";
  startedAt: number;
  deadline: number | null;
  now: number;
  answers: FormAnswers;
  other: Record<string, string>;
  revision: number;
  seed: string;
  assigned: string[];
  responseId: string | null;
}

/** A respondent's quiz result (lib/domain/grading.ts resultFor). */
export type QuizResult =
  | { released: false; submittedAt: number; status: string }
  | {
      released: true;
      submittedAt: number;
      status: string;
      points?: number;
      max?: number;
      percent?: number;
      passed?: boolean | null;
      questions: { id: string; title: string; yourAnswer: string; points?: number; max?: number; correct?: boolean | null; correctAnswer?: string | null; explanation?: string; feedback?: string }[];
    };

export interface Finished {
  receipt: string | null;
  resultKey: string | null;
  result: QuizResult | null;
  status?: string;
  autoSubmitted?: boolean;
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
export function usePublicForm(token: string, initial?: PublicForm | null) {
  const convex = CLOUD ? useConvex() : null; // eslint-disable-line react-hooks/rules-of-hooks -- CLOUD is a build-time constant
  // Sign-in loads a moment after the page: asking before it's ready would ask as a stranger.
  const auth = CLOUD ? useConvexAuth() : { isLoading: false, isAuthenticated: false }; // eslint-disable-line react-hooks/rules-of-hooks -- CLOUD is a build-time constant
  const [state, setState] = useState<{ data?: PublicForm; error?: OpError }>(() => (initial ? { data: initial } : {}));
  // Server-rendered anonymous forms are complete; forms for signed-in people are read again with the visitor's identity.
  const [settled] = useState(() => !!initial && initial.form.settings.access === "anyone");
  const load = useCallback(async () => {
    try {
      const data = convex ? ((await convex.query(anyApi.forms.get, { token })) as PublicForm) : await local<PublicForm>({ fn: "get", token });
      setState({ data });
    } catch (err) {
      setState({ error: toOpError(err) });
    }
  }, [convex, token]);
  // Read (again) once sign-in is known, and whenever someone signs in or out in this tab.
  useEffect(() => {
    if (!settled && !auth.isLoading) void load();
  }, [load, settled, auth.isLoading, auth.isAuthenticated]);
  /** Calls a respondent mutation (submit, start, save, event, finish) on either backend. */
  const mutate = useCallback(
    async <T,>(fn: "submit" | "start" | "save" | "event" | "finish" | "uploadStart" | "uploadFinish", input: Record<string, unknown>): Promise<T> => {
      try {
        return convex ? ((await convex.mutation(anyApi.forms[fn], { input })) as T) : await local<T>({ fn, input });
      } catch (err) {
        throw toOpError(err);
      }
    },
    [convex],
  );
  const submit = useCallback((input: SubmitInput) => mutate<Finished>("submit", { ...input }), [mutate]);
  const result = useCallback(
    async (resultKey: string) => {
      try {
        return convex ? ((await convex.query(anyApi.forms.result, { token, resultKey })) as QuizResult) : await local<QuizResult>({ fn: "result", token, resultKey });
      } catch (err) {
        throw toOpError(err);
      }
    },
    [convex, token],
  );
  // Until the identity-aware read arrives, a sign-in form shows its loading state rather than a sign-in prompt.
  const pending = !settled && (auth.isLoading || (!!initial && state.data === initial));
  return { ...state, pending, reload: load, submit, mutate, result };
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

/* ── Quiz result keys: kept on this device so people can come back for released results ── */

const resultsKey = (token: string) => `max:form-results:${token}`;

export function rememberResult(token: string, resultKey: string) {
  try {
    const list = readResults(token).filter((k) => k !== resultKey);
    localStorage.setItem(resultsKey(token), JSON.stringify([resultKey, ...list].slice(0, 10)));
  } catch {
    // Storage blocked: the result is still shown now.
  }
}

export function readResults(token: string): string[] {
  try {
    const raw = localStorage.getItem(resultsKey(token));
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((k): k is string => typeof k === "string" && /^[A-Za-z0-9]{16,64}$/.test(k)) : [];
  } catch {
    return [];
  }
}

export interface UploadedFile {
  id: string;
  name: string;
  type: string;
  size: number;
}

type Mutate = <T>(fn: "uploadStart" | "uploadFinish", input: Record<string, unknown>) => Promise<T>;

/** Uploads one file for a file question: a ticket from the server, the bytes to storage, then a claim. */
export function makeUploader(mutate: Mutate, token: string, version: number, holder: string) {
  return async (questionId: string, file: File): Promise<UploadedFile> => {
    const type = file.type || "application/octet-stream";
    const t = await mutate<{ uploadId: string; uploadUrl: string; method: "PUT" | "POST"; headers: Record<string, string>; storageId: string | null }>("uploadStart", { token, version, questionId, holder, name: file.name, type, size: file.size });
    const res = await fetch(t.uploadUrl, { method: t.method, headers: t.headers, body: file });
    if (!res.ok) throw new OpError({ code: "INTERNAL", message: `“${file.name}” didn't upload. Try again.` });
    const storageId = t.storageId ?? ((await res.json()) as { storageId: string }).storageId;
    return mutate<UploadedFile>("uploadFinish", { token, uploadId: t.uploadId, holder, storageId });
  };
}
