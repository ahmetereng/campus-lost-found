import { describe, expect, it } from "vitest";
import { parseUploadKey, thumbnailKey } from "../src/keys.js";

const ID = "3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b";

describe("parseUploadKey", () => {
  it("accepts a jpg upload key", () => {
    expect(parseUploadKey(`uploads/${ID}.jpg`)).toEqual({ itemId: ID, key: `uploads/${ID}.jpg` });
  });

  it("accepts png and URL-encoded keys", () => {
    expect(parseUploadKey(`uploads%2F${ID}.PNG`)?.itemId).toBe(ID);
  });

  it("ignores thumbnails and unexpected keys", () => {
    expect(parseUploadKey(`thumbnails/${ID}.jpg`)).toBeNull();
    expect(parseUploadKey(`uploads/../secret.jpg`)).toBeNull();
    expect(parseUploadKey(`uploads/${ID}.gif`)).toBeNull();
  });
});

describe("thumbnailKey", () => {
  it("puts thumbnails under thumbnails/", () => {
    expect(thumbnailKey(ID)).toBe(`thumbnails/${ID}.jpg`);
  });
});
