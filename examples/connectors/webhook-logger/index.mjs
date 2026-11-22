/**
 * Sample Max Connector: Signed Webhook Logger
 *
 * Usage:
 *   MAX_WEBHOOK_SECRET="..." PORT=4002 node examples/connectors/webhook-logger/index.mjs
 */
import http from "node:http";
import crypto from "node:crypto";

const PORT = Number(process.env.PORT ?? 4002);
const SECRET = process.env.MAX_WEBHOOK_SECRET ?? "";

function verifySignature(rawBody, header) {
  if (!SECRET || typeof header !== "string" || !header.startsWith("sha256=")) return false;
  const expected = `sha256=${crypto.createHmac("sha256", SECRET).update(rawBody).digest("hex")}`;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(header, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const server = http.createServer((req, res) => {
  if (req.method !== "POST" || req.url !== "/webhook") {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "POST /webhook" }));
    return;
  }
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks).toString("utf8");
    const sig = req.headers["x-max-signature"];
    if (SECRET && !verifySignature(raw, sig)) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Invalid signature" }));
      return;
    }
    const event = JSON.parse(raw || "{}");
    console.log(`[${new Date().toISOString()}] Received Max event:`, JSON.stringify(event, null, 2));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
});

server.listen(PORT, () => {
  console.log(`Max webhook logger listening on http://localhost:${PORT}/webhook`);
  if (!SECRET) console.log("Warning: MAX_WEBHOOK_SECRET is unset; signature verification is skipped.");
});
