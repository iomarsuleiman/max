import { routePattern } from "@/lib/routePattern";
import { RateLimit, clientIp } from "@/lib/server/rateLimit";

const METRICS = new Set(["LCP", "INP", "CLS", "TTFB", "FCP"]);
const RATINGS = new Set(["good", "needs-improvement", "poor"]);
/** Anyone can post here, so what reaches the logs is bounded (per server instance). */
const reports = new RateLimit(120);

/** Receives Web Vitals from browsers for performance budgets: numbers and a route's pattern, never its ids or link tokens. */
export async function POST(request: Request) {
  const done = new Response(null, { status: 204 });
  try {
    if (!reports.take(clientIp(request) ?? "all")) return done;
    const text = await request.text();
    if (text.length > 1_000) return done;
    const m = JSON.parse(text) as { name?: unknown; value?: unknown; rating?: unknown; route?: unknown } | null;
    if (!m || typeof m.name !== "string" || !METRICS.has(m.name) || typeof m.value !== "number" || !Number.isFinite(m.value)) return done;
    console.info(JSON.stringify({ level: "info", type: "web-vital", name: m.name, value: Math.round(m.value * 100) / 100, rating: RATINGS.has(m.rating as string) ? m.rating : "", route: typeof m.route === "string" ? routePattern(m.route) : "" }));
  } catch {}
  return done;
}
