import { app } from "@azure/functions";
import { randomUUID } from "node:crypto";
import { requireUser } from "../lib/auth.js";
import { items, presignDownload, presignUpload } from "../lib/clients.js";
import { handle, HttpError, json, readJson } from "../lib/http.js";
import { isStatusFilter, parseNewItem, uploadKey, type Item } from "../lib/items.js";

/** Shape returned to the browser: private S3 keys become short-lived URLs. */
async function toDto(item: Item, viewerOid: string) {
  return {
    id: item.id,
    title: item.title,
    description: item.description,
    location: item.location,
    category: item.category,
    status: item.status,
    reporterName: item.reporterName,
    createdAt: item.createdAt,
    returnedAt: item.returnedAt,
    mine: item.reporterOid === viewerOid,
    thumbnailUrl: item.thumbnailKey ? await presignDownload(item.thumbnailKey) : null,
    photoUrl: item.status !== "processing" ? await presignDownload(item.imageKey) : null,
  };
}

// GET /api/items?status=open|returned|mine
app.http("listItems", {
  route: "items",
  methods: ["GET"],
  authLevel: "anonymous",
  handler: handle(async (req) => {
    const user = await requireUser(req);
    const status = req.query.get("status");
    const filter = isStatusFilter(status) ? status : "open";

    const query =
      filter === "mine"
        ? { query: "SELECT * FROM c WHERE c.reporterOid = @oid ORDER BY c.createdAt DESC", parameters: [{ name: "@oid", value: user.oid }] }
        : filter === "returned"
          ? { query: "SELECT * FROM c WHERE c.status = 'returned' ORDER BY c.createdAt DESC" }
          : { query: "SELECT * FROM c WHERE c.status IN ('open', 'processing') ORDER BY c.createdAt DESC" };

    const { resources } = await items().items.query<Item>(query).fetchAll();
    return json(200, { items: await Promise.all(resources.map((i) => toDto(i, user.oid))) });
  }),
});

// POST /api/items  -> creates the record and returns a presigned S3 upload URL
app.http("createItem", {
  route: "items",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async (req, ctx) => {
    const user = await requireUser(req);
    const input = parseNewItem(await readJson(req));

    const id = randomUUID();
    const item: Item = {
      id,
      title: input.title,
      description: input.description,
      location: input.location,
      category: input.category,
      status: "processing",
      imageKey: uploadKey(id, input.contentType),
      reporterOid: user.oid,
      reporterName: user.name,
      createdAt: new Date().toISOString(),
    };
    await items().items.create(item);
    const uploadUrl = await presignUpload(item.imageKey, input.contentType);

    ctx.log(`Item ${id} created by ${user.oid}`);
    return json(201, { item: await toDto(item, user.oid), uploadUrl });
  }),
});

// POST /api/items/{id}/returned  -> only the person who reported it can close it
app.http("markReturned", {
  route: "items/{id}/returned",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async (req) => {
    const user = await requireUser(req);
    const id = req.params.id;
    const { resource: item } = await items().item(id, id).read<Item>();
    if (!item) throw new HttpError(404, "Item not found");
    if (item.reporterOid !== user.oid) throw new HttpError(403, "Only the reporter can mark this item as returned");

    item.status = "returned";
    item.returnedAt = new Date().toISOString();
    await items().item(id, id).replace(item);
    return json(200, { item: await toDto(item, user.oid) });
  }),
});
