import "server-only";
import { CLOUD, CONVEX_URL } from "@/lib/config";
import { MaxError } from "@/lib/domain/errors";
import { readLocalFile } from "./local";
import { READ_LIMITS } from "./fileContent";
import { openPublicHttps, UnsafeDestination } from "./egress";

/**
 * Fetches a stored file's bytes from a link Max itself issued (forms.fileUrl, assets.getUrl), never
 * from a caller-supplied address: local mode reads the file store directly, and the cloud fetch is
 * allowed only to Max's own storage hosts (the Convex deployment and the configured R2 bucket),
 * checked again on every redirect, with size and time limits.
 */

function storageHosts(): Set<string> {
  const hosts = new Set<string>();
  if (CONVEX_URL) {
    const convex = new URL(CONVEX_URL);
    hosts.add(convex.host);
    // Convex serves files from the deployment's .convex.cloud host (the site URL uses .convex.site).
    hosts.add(convex.host.replace(/\.convex\.site$/, ".convex.cloud"));
  }
  const account = process.env.R2_ACCOUNT_ID;
  const bucket = process.env.R2_BUCKET;
  if (account && /^[a-z0-9]+$/i.test(account)) {
    hosts.add(`${account}.r2.cloudflarestorage.com`);
    if (bucket) hosts.add(`${bucket}.${account}.r2.cloudflarestorage.com`);
  }
  return hosts;
}

export async function fetchStoredFile(url: string): Promise<Uint8Array> {
  const local = /^\/api\/local\/files\/([a-z0-9]{8,40})$/.exec(url);
  if (local) {
    if (CLOUD) throw new MaxError("NOT_FOUND", "That file isn't available.");
    const file = await readLocalFile(local[1]);
    if (!file) throw new MaxError("NOT_FOUND", "That file isn't available.");
    if (file.body.length > READ_LIMITS.bytes) throw new MaxError("LIMIT", "This file is too large to read here.");
    return new Uint8Array(file.body);
  }
  const allowed = storageHosts();
  try {
    const { response } = await openPublicHttps(new URL(url), {
      timeoutMs: 20_000,
      headers: { Accept: "*/*" },
      checkUrl(next) {
        if (!allowed.has(next.host)) throw new UnsafeDestination();
      },
    });
    try {
      const status = response.statusCode ?? 0;
      if (status === 403 || status === 404) throw new MaxError("NOT_FOUND", "That file isn't available.");
      if (status < 200 || status >= 300) throw new MaxError("INTERNAL", "Max's storage didn't return the file. Try again.");
      const declared = Number(response.headers["content-length"] ?? 0);
      if (declared > READ_LIMITS.bytes) throw new MaxError("LIMIT", "This file is too large to read here.");

      // Check the byte count even if the server omits or misreports the content length.
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of response) {
        if (!Buffer.isBuffer(chunk)) throw new MaxError("INTERNAL", "Max's storage returned an invalid file.");
        size += chunk.length;
        if (size > READ_LIMITS.bytes) throw new MaxError("LIMIT", "This file is too large to read here.");
        chunks.push(chunk);
      }
      return Buffer.concat(chunks, size);
    } finally {
      response.destroy();
    }
  } catch (err) {
    if (err instanceof MaxError) throw err;
    if (err instanceof UnsafeDestination) throw new MaxError("FORBIDDEN", "Max only reads files from its own storage.");
    throw new MaxError("INTERNAL", "Max's storage couldn't be reached. Try again.");
  }
}
