import { httpActionGeneric, httpRouter, makeFunctionReference } from "convex/server";
import type { GenericId } from "convex/values";
import { submitNativeFeedback } from "./nativeFeedback";
import { LIMITS, UPLOAD_TYPES } from "../lib/domain/ops/helpers";

const available = makeFunctionReference<"query", { token: string }, boolean>("assetUploads:available");
const complete = makeFunctionReference<
  "mutation",
  { token: string; storageId: GenericId<"_storage">; size: number; type: string },
  boolean
>("assetUploads:complete");
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store",
};
const router = httpRouter();

router.route({
  path: "/asset-upload",
  method: "OPTIONS",
  handler: httpActionGeneric(async () => new Response(null, { status: 204, headers: cors })),
});

router.route({
  path: "/asset-upload",
  method: "POST",
  handler: httpActionGeneric(async (ctx, request) => {
    const token = new URL(request.url).searchParams.get("token") ?? "";
    if (!/^[a-f0-9-]{36}$/.test(token) || !(await ctx.runQuery(available, { token }))) {
      return new Response(null, { status: 403, headers: cors });
    }
    const type = request.headers.get("content-type")?.toLowerCase() ?? "";
    if (!UPLOAD_TYPES.includes(type) || !request.body) return new Response(null, { status: 400, headers: cors });
    if (Number(request.headers.get("content-length")) > LIMITS.uploadBytes) {
      return new Response(null, { status: 413, headers: cors });
    }
    const reader = request.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > LIMITS.uploadBytes) {
          await reader.cancel();
          return new Response(null, { status: 413, headers: cors });
        }
        const chunk = value.buffer instanceof ArrayBuffer
          ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
          : new Uint8Array(value);
        chunks.push(chunk);
      }
    } finally {
      reader.releaseLock();
    }
    if (!size) return new Response(null, { status: 400, headers: cors });
    const storageId = await ctx.storage.store(new Blob(chunks, { type }));
    if (!(await ctx.runMutation(complete, { token, storageId, type, size }))) {
      await ctx.storage.delete(storageId);
      return new Response(null, { status: 409, headers: cors });
    }
    return Response.json({ storageId }, { headers: cors });
  }),
});

router.route({path:"/product-feedback",method:"POST",handler:submitNativeFeedback});
export default router;
