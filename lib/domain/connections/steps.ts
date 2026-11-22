/**
 * The database steps flows.ts calls through its host. Only trusted server code reaches these
 * (an internal Convex mutation, or local mode's server): arguments come from flows, never
 * straight from a browser.
 */
import type { Db } from "../db";
import { MaxError } from "../errors";
import * as c from "./index";
import type { StepName } from "./flows";

type A = Record<string, never> & Record<string, unknown>;

export async function runStep(db: Db, name: StepName, args: A, now: number): Promise<unknown> {
  const input = args.input as never;
  switch (name) {
    case "beginOAuth":
      return c.beginOAuth(db, args.actor as never, input, now);
    case "takePending":
      return c.takePending(db, String(args.state), String(args.accountId), String(args.browserBindingHash), now);
    case "finishOAuth":
      return c.finishOAuth(db, input, now);
    case "addKeyConnection":
      return c.addKeyConnection(db, args.actor as never, input, now);
    case "loadConnectionFor":
      return c.loadConnectionFor(db, args.actor as never, String(args.id));
    case "leaseRun":
      return c.leaseRun(db, String(args.syncId), now);
    case "saveTokens":
      return c.saveTokens(db, input, now);
    case "markConnection":
      return c.markConnection(db, input, now);
    case "applyPull":
      return c.applyPull(db, input, now);
    case "pendingPushes":
      return c.pendingPushes(db, String(args.syncId), now);
    case "recordPush":
      return c.recordPush(db, input, now);
    case "finishRun":
      return c.finishRun(db, input, now);
    case "dueSyncs":
      return c.dueSyncs(db, now);
    case "duePosts":
      return c.duePosts(db, now);
    case "markPost":
      return c.markPost(db, input, now);
    default:
      throw new MaxError("VALIDATION", "Unknown step.");
  }
}
