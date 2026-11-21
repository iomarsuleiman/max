import "server-only";
import { z } from "zod";
import { listOps } from "@/lib/domain/ops";
import { EVENTS, scopeFor, SCOPES } from "@/lib/domain/integrations";

/** Every operation an app can call, with its permission and JSON Schema (from the same zod input the server validates). */
export function appOperations() {
  return listOps()
    .map((op) => {
      const scope = scopeFor(op.name, op.kind);
      if (!scope || op.destructive || op.uiOnly) return null;
      let schema: Record<string, unknown>;
      try {
        schema = z.toJSONSchema(op.input, { unrepresentable: "any", io: "input" }) as Record<string, unknown>;
        delete schema.$schema;
      } catch {
        schema = { type: "object" };
      }
      return { name: op.name, kind: op.kind, title: op.title, description: op.description, scope, schema };
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
}

/** OpenAPI 3.1 for Max's app API: each operation is also POST /api/v1/ops/{name} with its arguments as the body. */
export function openApi(origin: string) {
  const ops = appOperations();
  const error = { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, details: {} }, required: ["code", "message"] } } };
  const paths: Record<string, unknown> = {
    "/api/v1/ops": {
      get: { summary: "List operations", operationId: "listOperations", security: [], responses: { 200: { description: "Operations and permissions" } } },
      post: {
        summary: "Run an operation",
        operationId: "run",
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["op"], properties: { op: { type: "string", enum: ops.map((o) => o.name) }, args: { type: "object" } } } } } },
        responses: { 200: { description: "The operation's result", content: { "application/json": { schema: { type: "object", properties: { result: {} } } } } }, default: { description: "Error", content: { "application/json": { schema: error } } } },
      },
    },
    "/api/v1/oauth/token": {
      post: {
        summary: "Exchange an authorization code or refresh token",
        operationId: "token",
        security: [],
        requestBody: { required: true, content: { "application/x-www-form-urlencoded": { schema: { type: "object", properties: { grant_type: { type: "string", enum: ["authorization_code", "refresh_token"] }, client_id: { type: "string" }, client_secret: { type: "string" }, code: { type: "string" }, code_verifier: { type: "string" }, redirect_uri: { type: "string" }, refresh_token: { type: "string" } }, required: ["grant_type", "client_id"] } } } },
        responses: { 200: { description: "Tokens", content: { "application/json": { schema: { type: "object", properties: { access_token: { type: "string" }, refresh_token: { type: "string" }, expires_in: { type: "integer" }, token_type: { type: "string" }, workspace: { type: ["string", "null"] }, scopes: { type: "array", items: { type: "string" } } } } } } } },
      },
    },
  };
  for (const o of ops) {
    paths[`/api/v1/ops/${o.name}`] = {
      post: {
        summary: o.title,
        description: `${o.description}\n\nNeeds the \`${o.scope}\` permission.`,
        operationId: o.name.replace(/\.(\w)/g, (_m, c: string) => c.toUpperCase()),
        tags: [o.name.split(".")[0]],
        "x-max-scope": o.scope,
        requestBody: { required: true, content: { "application/json": { schema: o.schema } } },
        responses: { 200: { description: "Result", content: { "application/json": { schema: { type: "object", properties: { result: {} } } } } }, default: { description: "Error", content: { "application/json": { schema: error } } } },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "Max API", version: "1", description: "The operations Max's own UI and MCP use, for connected apps. Authenticate with an app token (Authorization: Bearer maxi_…). Webhook events: " + EVENTS.join(", ") + "." },
    servers: [{ url: origin }],
    security: [{ appToken: [] }],
    components: {
      securitySchemes: {
        appToken: { type: "http", scheme: "bearer", description: "An app token from OAuth (expires in an hour; refresh it) or a private app's token." },
        oauth: { type: "oauth2", flows: { authorizationCode: { authorizationUrl: `${origin}/apps/{client_id}`, tokenUrl: `${origin}/api/v1/oauth/token`, refreshUrl: `${origin}/api/v1/oauth/token`, scopes: Object.fromEntries(Object.entries(SCOPES).map(([k, v]) => [k, v.label])) } } },
      },
    },
    paths,
  };
}
