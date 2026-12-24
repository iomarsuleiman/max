import { APP_URL, REPO_URL } from "@/lib/config";
import { PITCH, PUBLIC_PAGES } from "@/lib/marketing/pages";

export const dynamic = "force-static";

/** A plain-text map of Max's public pages for AI assistants (llmstxt.org). */
export function GET() {
  const lines = [
    "# Max",
    "",
    `> ${PITCH}`,
    "",
    `- MCP server (Streamable HTTP, OAuth or access token): ${APP_URL}/mcp`,
    `- Source code (MIT): ${REPO_URL}`,
    "",
    "## Pages",
    "",
    ...PUBLIC_PAGES.map((p) => `- [${p.name}](${APP_URL}${p.path}): ${p.description}`),
    "",
  ];
  return new Response(lines.join("\n"), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
