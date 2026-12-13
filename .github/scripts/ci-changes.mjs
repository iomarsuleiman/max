// Maps changed files on pull requests to the CI jobs they can affect.
// Pushes to main always run every job; unrecognized paths fail open.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const INERT_PATTERNS = [
  /^docs\//,
  /^experiments\//,
  /^\.vscode\//,
  /^\.github\/(ISSUE_TEMPLATE\/|PULL_REQUEST_TEMPLATE\.md$|dependabot\.yml$)/,
  /^[^/]+\.md$/,
  /^LICENSE$/,
];

const LINT_ONLY_PATTERNS = [
  /^tests\/unit\//,
  /^tests\/scale\//,
  /^tests\/backup\//,
  /^tests\/release\//,
  /^tests\/qualification\//,
  /^scripts\//,
  /^eslint\.config\.mjs$/,
  /^knip\.json$/,
  /^vitest\.config\.mts$/,
  /^\.prettier(ignore|rc\.json)$/,
];

export function classifyChanges(files) {
  if (!Array.isArray(files) || files.length === 0) {
    return { lint: true, build_and_smoke: true };
  }

  let lint = false;
  let buildAndSmoke = false;

  for (const raw of files) {
    const file = String(raw).replace(/\\/g, "/").trim();
    if (!file) continue;
    if (INERT_PATTERNS.some((re) => re.test(file))) continue;
    lint = true;
    if (!LINT_ONLY_PATTERNS.some((re) => re.test(file))) {
      buildAndSmoke = true;
    }
  }

  return { lint, build_and_smoke: buildAndSmoke };
}

function resolveChangedFiles() {
  if (process.env.GITHUB_EVENT_NAME !== "pull_request") {
    return null;
  }
  try {
    // On pull_request, actions/checkout checks out the synthetic merge commit (HEAD^1 = base, HEAD^2 = pr head).
    const out = execFileSync("git", ["diff", "--name-only", "HEAD^1", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const files = out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    return files.length > 0 ? files : null;
  } catch {
    return null;
  }
}

function main() {
  const files = resolveChangedFiles();
  const result = files === null
    ? { lint: true, build_and_smoke: true }
    : classifyChanges(files);

  const lines = [
    `lint=${result.lint}`,
    `build_and_smoke=${result.build_and_smoke}`,
  ];
  console.log(`Changed files: ${files === null ? "(all — fail open / non-PR)" : files.length}`);
  console.log(lines.join("\n"));

  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
