#!/usr/bin/env bash
# Build against the selected Convex production deployment and push its functions
# before Vercel publishes the web app. Without a deploy key, build only the web app.
set -euo pipefail
if [ "${VERCEL_ENV:-}" = "production" ] && [ -n "${CONVEX_DEPLOY_KEY:-}" ]; then
  pnpm exec convex deploy --cmd "pnpm build"
else
  if [ "${VERCEL_ENV:-}" = "production" ]; then
    echo "warning: CONVEX_DEPLOY_KEY isn't set, so Convex was NOT deployed. Run \`pnpm convex:deploy\` or add the key in Vercel." >&2
  fi
  pnpm build
fi
