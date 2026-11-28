#!/usr/bin/env bash
# Vercel's build: production deploys ship Convex (functions, schema, indexes) first, then build the
# web app against it, so the two never drift apart. Needs CONVEX_DEPLOY_KEY in Vercel's production
# environment (Convex dashboard → Settings → Deploy key). Without the key it only builds the web app.
set -euo pipefail
if [ "${VERCEL_ENV:-}" = "production" ] && [ -n "${CONVEX_DEPLOY_KEY:-}" ]; then
  npx convex deploy --cmd "pnpm build"
else
  if [ "${VERCEL_ENV:-}" = "production" ]; then
    echo "warning: CONVEX_DEPLOY_KEY isn't set, so Convex was NOT deployed. Run \`pnpm convex:deploy\` or add the key in Vercel." >&2
  fi
  pnpm build
fi
