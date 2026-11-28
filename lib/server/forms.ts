import "server-only";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { CLOUD, CONVEX_URL } from "@/lib/config";
import type { PublicForm } from "@/lib/client/forms";
import { localDb, localModeAllowed } from "./local";

/**
 * A form link as an anonymous visitor sees it, for server rendering: the questions arrive with the
 * HTML instead of after the JavaScript. Identity-dependent state (sign-in, attempts) is fetched
 * again in the browser.
 */
export async function publicFormForServer(token: string): Promise<PublicForm | null> {
  try {
    if (CLOUD) return (await new ConvexHttpClient(CONVEX_URL).query(anyApi.forms.get, { token })) as PublicForm;
    if (!localModeAllowed()) return null;
    return (await (await import("@/lib/domain/formRespond")).loadPublicForm(await localDb(), token, null, Date.now())) as unknown as PublicForm;
  } catch (err) {
    // The page still works without it (the browser loads the form); record why it wasn't prefilled.
    if (!(err instanceof Error && /doesn.t exist|isn't available|not found/i.test(err.message))) console.error("forms: server render failed", err);
    return null;
  }
}

/** The respondent token behind /<handle>/form/<slug>, or null. */
export async function formTokenForLink(handle: string, slug: string): Promise<string | null> {
  try {
    if (CLOUD) return (await new ConvexHttpClient(CONVEX_URL).query(anyApi.forms.byLink, { handle, slug })) as string | null;
    if (!localModeAllowed()) return null;
    return await (await import("@/lib/domain/formLinks")).tokenForFormLink(await localDb(), handle, slug);
  } catch (err) {
    console.error("forms: readable link lookup failed", err);
    return null;
  }
}
