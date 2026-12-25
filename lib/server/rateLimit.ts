import "server-only";
import { createHash } from "node:crypto";

/**
 * Fixed-window counters, per server instance. Memory is bounded: once full, the window closest to
 * ending makes room, so inventing keys can't grow it and can't lock anyone else out.
 */
export class RateLimit {
  private windows = new Map<string, { count: number; ends: number }>();
  constructor(private limit: number, private windowMs = 60_000, private maxKeys = 10_000) {}

  /** Counts one use. False once the key is over its limit. */
  take(key: string, now = Date.now()): boolean {
    const open = this.windows.get(key);
    if (open && open.ends > now) return ++open.count <= this.limit;
    // Re-inserted, so the oldest window is always first.
    this.windows.delete(key);
    if (this.windows.size >= this.maxKeys) this.windows.delete(this.windows.keys().next().value!);
    this.windows.set(key, { count: 1, ends: now + this.windowMs });
    return this.limit >= 1;
  }

  /** Whether the key has used up its window, without counting. */
  spent(key: string, now = Date.now()): boolean {
    const open = this.windows.get(key);
    return !!open && open.ends > now && open.count >= this.limit;
  }

  /** Undoes one `take`, if its window is still open. */
  giveBack(key: string, now = Date.now()) {
    const open = this.windows.get(key);
    if (open && open.ends > now && open.count > 0) open.count--;
  }

  /** Starts the key's window again from now. */
  renew(key: string, now = Date.now()) {
    this.windows.delete(key);
    this.take(key, now);
  }

  /** Whether the key has a window open. */
  has(key: string, now = Date.now()): boolean {
    return (this.windows.get(key)?.ends ?? 0) > now;
  }

  get size() {
    return this.windows.size;
  }
}

/** The caller's address, only where the platform sets it (anyone can send the header elsewhere). */
export const clientIp = (request: Request): string | null => (process.env.VERCEL ? request.headers.get("x-vercel-forwarded-for") : null);

/** One credential being checked. Settle it once with what was learned. */
interface Attempt {
  /** It's good, and trusted for a while from now. */
  worked(): void;
  /** It's wrong. */
  failed(): void;
  /** Nothing was learned: the request was malformed, or the server failed. */
  unchecked(): void;
}

/**
 * Stops guessing at credentials before it reaches the database. Wrong ones count against the caller's
 * address, each once a minute however often it's retried: a revoked key left running isn't guessing, and
 * mustn't use up the address for everyone else behind it (retried too often, only that key is refused).
 * A credential that worked recently always gets through.
 */
export class CredentialGate {
  private attempts: RateLimit;
  private shared: RateLimit;
  private wrong: RateLimit;
  private trusted = new RateLimit(Number.MAX_SAFE_INTEGER, 10 * 60_000);
  constructor(limit: number) {
    this.attempts = new RateLimit(limit);
    this.wrong = new RateLimit(limit);
    // Without a trustworthy address everyone shares one count, so it has to be far higher.
    this.shared = new RateLimit(limit * 20);
  }

  /** Null when the caller has to wait. The attempt counts from here, so guesses sent all at once can't slip past together. */
  enter(request: Request, credential: string): Attempt | null {
    // Hashed: the gate holds on to these, and they can be long.
    const key = createHash("sha256").update(credential).digest("base64");
    const trusted = this.trusted.has(key);
    const ip = clientIp(request);
    const [limit, from] = ip ? [this.attempts, ip] : [this.shared, "all"];
    if (!trusted && (this.wrong.spent(key) || limit.spent(from))) return null;
    if (!trusted) limit.take(from);
    const giveBack = () => {
      if (!trusted) limit.giveBack(from);
    };
    return {
      worked: () => {
        giveBack();
        this.trusted.renew(key);
      },
      failed: () => {
        if (this.wrong.has(key)) giveBack();
        this.wrong.take(key);
      },
      unchecked: giveBack,
    };
  }
}
