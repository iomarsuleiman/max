/**
 * Convex function modules for `convexTest`.
 *
 * Max's Convex functions use the `*Generic` builders and never import `convex/_generated`, which is
 * gitignored and absent in CI. convex-test still locates the functions root through a
 * `_generated` path in the module map, so this adds an inert marker at that location.
 */
export const convexModules: Record<string, () => Promise<unknown>> = {
  ...import.meta.glob("../../convex/**/*.*s"),
  "../../convex/_generated/server.ts": async () => ({}),
};
