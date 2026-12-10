import { getAccessToken } from "./auth";
import { config } from "./config";

export const CATEGORIES = [
  { value: "electronics", label: "Electronics" },
  { value: "keys", label: "Keys" },
  { value: "wallet", label: "Wallet" },
  { value: "id-card", label: "ID / student card" },
  { value: "bag", label: "Bag" },
  { value: "clothing", label: "Clothing" },
  { value: "books", label: "Books & notes" },
  { value: "other", label: "Other" },
] as const;

export type Category = (typeof CATEGORIES)[number]["value"];
export type Filter = "open" | "returned" | "mine";

export interface Item {
  id: string;
  title: string;
  description: string;
  location: string;
  category: Category;
  status: "processing" | "open" | "returned";
  reporterName: string;
  createdAt: string;
  returnedAt?: string;
  mine: boolean;
  thumbnailUrl: string | null;
  photoUrl: string | null;
}

export interface NewItem {
  title: string;
  description: string;
  location: string;
  category: Category;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getAccessToken();
  const res = await fetch(`${config.apiBaseUrl}/api${path}`, {
    ...init,
    headers: { ...init.headers, authorization: `Bearer ${token}`, "content-type": "application/json" },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body as T;
}

export async function listItems(filter: Filter): Promise<Item[]> {
  const { items } = await call<{ items: Item[] }>(`/items?status=${filter}`);
  return items;
}

/** Creates the item, then uploads the photo straight to the private S3 bucket. */
export async function reportItem(input: NewItem, photo: File): Promise<Item> {
  const { item, uploadUrl } = await call<{ item: Item; uploadUrl: string }>("/items", {
    method: "POST",
    body: JSON.stringify({ ...input, contentType: photo.type }),
  });
  const upload = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "content-type": photo.type },
    body: photo,
  });
  if (!upload.ok) throw new Error(`Photo upload failed (${upload.status})`);
  return item;
}

export async function markReturned(id: string): Promise<Item> {
  const { item } = await call<{ item: Item }>(`/items/${id}/returned`, { method: "POST" });
  return item;
}
