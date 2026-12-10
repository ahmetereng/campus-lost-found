import { HttpError } from "./http.js";

export const CATEGORIES = [
  "electronics",
  "keys",
  "wallet",
  "id-card",
  "bag",
  "clothing",
  "books",
  "other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CONTENT_TYPES = { "image/jpeg": "jpg", "image/png": "png" } as const;
export type ContentType = keyof typeof CONTENT_TYPES;

export type ItemStatus = "processing" | "open" | "returned";

/** Document stored in Cosmos DB (container "items", partition key /id). */
export interface Item {
  id: string;
  title: string;
  description: string;
  location: string;
  category: Category;
  status: ItemStatus;
  imageKey: string;
  thumbnailKey?: string;
  reporterOid: string;
  reporterName: string;
  createdAt: string;
  returnedAt?: string;
}

export interface NewItemInput {
  title: string;
  description: string;
  location: string;
  category: Category;
  contentType: ContentType;
}

function text(value: unknown, field: string, min: number, max: number): string {
  if (typeof value !== "string") throw new HttpError(400, `${field} is required`);
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw new HttpError(400, `${field} must be ${min}-${max} characters`);
  }
  return trimmed;
}

/** Validates the body of POST /api/items. Throws HttpError(400) on bad input. */
export function parseNewItem(body: unknown): NewItemInput {
  if (typeof body !== "object" || body === null) throw new HttpError(400, "Body must be an object");
  const b = body as Record<string, unknown>;

  const category = b.category as Category;
  if (!CATEGORIES.includes(category)) throw new HttpError(400, "Unknown category");

  const contentType = b.contentType as ContentType;
  if (!(contentType in CONTENT_TYPES)) throw new HttpError(400, "Photo must be JPEG or PNG");

  return {
    title: text(b.title, "Title", 3, 80),
    description: b.description === undefined ? "" : text(b.description, "Description", 0, 500),
    location: text(b.location, "Location", 2, 80),
    category,
    contentType,
  };
}

export function uploadKey(id: string, contentType: ContentType): string {
  return `uploads/${id}.${CONTENT_TYPES[contentType]}`;
}

export function isStatusFilter(value: string | null): value is "open" | "returned" | "mine" {
  return value === "open" || value === "returned" || value === "mine";
}
