// Object key conventions shared with the API:
//   uploads/<itemId>.<jpg|png>   original photo, written by the browser via a presigned URL
//   thumbnails/<itemId>.jpg      thumbnail, written by this Lambda

const UPLOAD_KEY = /^uploads\/([0-9a-f-]{36})\.(jpg|png)$/i;

export interface UploadRef {
  itemId: string;
  key: string;
}

/** Parses an S3 event object key (URL-encoded) into an item reference, or null if it is not an upload. */
export function parseUploadKey(rawKey: string): UploadRef | null {
  const key = decodeURIComponent(rawKey.replace(/\+/g, " "));
  const match = UPLOAD_KEY.exec(key);
  return match ? { itemId: match[1].toLowerCase(), key } : null;
}

export function thumbnailKey(itemId: string): string {
  return `thumbnails/${itemId}.jpg`;
}
