/** Routes whose names are ours. Everything after them, and any other first part, belongs to someone. */
const OWN = new Set(["admin", "apps", "connect", "f", "feedback", "feedback-policy", "graph", "home", "integrations", "join", "org", "p", "pricing", "privacy", "s", "sign-in", "sign-up", "site", "support", "templates", "terms", "trash", "w", "welcome", "whats-new", "work"]);
/** Our own public pages: the whole address is ours. */
const PUBLIC = /^\/(?:docs|product)(?:\/[a-z0-9-]{1,60})?$/;

/**
 * An address with everything personal taken out, for logs: "/s/<link>/<page>" becomes "/s/:id".
 * Share and form links are secrets (holding one is what grants access), so they must never be written down.
 */
export function routePattern(pathname: string): string {
  const path = pathname.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  if (path === "/" || PUBLIC.test(path)) return path;
  const [first, ...rest] = path.slice(1).split("/");
  return `/${OWN.has(first) ? first : ":handle"}${rest.length ? "/:id" : ""}`;
}
