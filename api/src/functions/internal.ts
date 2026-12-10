import { app } from "@azure/functions";
import { secretMatches } from "../lib/auth.js";
import { items } from "../lib/clients.js";
import { handle, HttpError, json, readJson } from "../lib/http.js";
import type { Item } from "../lib/items.js";

// POST /api/internal/thumbnail-ready
// Called by the AWS Lambda after it wrote the thumbnail to S3 (cross-cloud callback).
// Authenticated with a shared secret kept in Key Vault (Azure) and SSM Parameter Store (AWS).
app.http("thumbnailReady", {
  route: "internal/thumbnail-ready",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async (req, ctx) => {
    if (!secretMatches(req.headers.get("x-callback-secret"), process.env.CALLBACK_SECRET)) {
      throw new HttpError(401, "Invalid callback secret");
    }

    const body = (await readJson(req)) as { itemId?: unknown; thumbnailKey?: unknown };
    const id = typeof body.itemId === "string" ? body.itemId : "";
    const thumbnailKey = typeof body.thumbnailKey === "string" ? body.thumbnailKey : "";
    if (!id || thumbnailKey !== `thumbnails/${id}.jpg`) throw new HttpError(400, "Bad callback payload");

    const { resource: item } = await items().item(id, id).read<Item>();
    if (!item) throw new HttpError(404, "Item not found");

    item.thumbnailKey = thumbnailKey;
    if (item.status === "processing") item.status = "open";
    await items().item(id, id).replace(item);

    ctx.log(`Thumbnail ready for item ${id}`);
    return json(200, { ok: true });
  }),
});

// GET /api/health  (anonymous smoke test used by the deploy pipeline)
app.http("health", {
  route: "health",
  methods: ["GET"],
  authLevel: "anonymous",
  handler: async () => json(200, { status: "ok", time: new Date().toISOString() }),
});
