import "server-only";
import { CLOUD, CONVEX_URL } from "@/lib/config";
import { MaxError } from "@/lib/domain/errors";
import { readLocalFile } from "./local";
import { READ_LIMITS } from "./fileContent";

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
  let next = new URL(url);
  for (let hop = 0; hop < 4; hop++) {
    if (next.protocol !== "https:" || !allowed.has(next.host) || next.username || next.password) throw new MaxError("FORBIDDEN", "Max only reads files from its own storage.");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await fetch(next, { redirect: "manual", signal: controller.signal, headers: { accept: "*/*" } });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) throw new MaxError("NOT_FOUND", "That file isn't available.");
        next = new URL(location, next);
        continue;
      }
      if (res.status === 404 || res.status === 403) throw new MaxError("NOT_FOUND", "That file isn't available.");
      if (!res.ok || !res.body) throw new MaxError("INTERNAL", "Max's storage didn't return the file. Try again.");
      const declared = Number(res.headers.get("content-length") ?? 0);
      if (declared > READ_LIMITS.bytes) throw new MaxError("LIMIT", "This file is too large to read here.");
      // Count bytes as they arrive: a missing or wrong Content-Length can't push past the cap.
      const chunks: Uint8Array[] = [];
      let size = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > READ_LIMITS.bytes) {
          await reader.cancel();
          throw new MaxError("LIMIT", "This file is too large to read here.");
        }
        chunks.push(value);
      }
      const out = new Uint8Array(size);
      let at = 0;
      for (const c of chunks) {
        out.set(c, at);
        at += c.length;
      }
      return out;
    } catch (err) {
      if (err instanceof MaxError) throw err;
      throw new MaxError("INTERNAL", controller.signal.aborted ? "Reading the file took too long. Try again." : "Max's storage couldn't be reached. Try again.");
    } finally {
      clearTimeout(timer);
    }
  }
  throw new MaxError("INTERNAL", "Too many redirects while reading the file.");
}
