import "server-only";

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

/**
 * Stops guessing at credentials before it reaches the database. Failures count against the caller's
 * address, not the credential they made up. A credential that worked recently always gets through, so
 * one app's revoked key can't block its other customers behind the same address.
 */
export class CredentialGate {
  private failures: RateLimit;
  private shared: RateLimit;
  private trusted = new RateLimit(Number.MAX_SAFE_INTEGER, 10 * 60_000);
  constructor(limit: number) {
    this.failures = new RateLimit(limit);
    // Without a trustworthy address everyone shares one count, so it has to be far higher.
    this.shared = new RateLimit(limit * 20);
  }

  allows(request: Request, credential: string): boolean {
    if (this.trusted.has(credential)) return true;
    const ip = clientIp(request);
    return ip ? !this.failures.spent(ip) : !this.shared.spent("all");
  }

  worked(credential: string) {
    this.trusted.take(credential);
  }

  failed(request: Request) {
    const ip = clientIp(request);
    if (ip) this.failures.take(ip);
    else this.shared.take("all");
  }
}
