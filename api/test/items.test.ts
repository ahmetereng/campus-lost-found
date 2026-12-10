import { describe, expect, it } from "vitest";
import { secretMatches } from "../src/lib/auth.js";
import { HttpError } from "../src/lib/http.js";
import { parseNewItem, uploadKey } from "../src/lib/items.js";

const valid = {
  title: "Black backpack",
  description: "Found under a desk in the library",
  location: "Central Library, 2nd floor",
  category: "bag",
  contentType: "image/jpeg",
};

describe("parseNewItem", () => {
  it("accepts and trims a valid item", () => {
    expect(parseNewItem({ ...valid, title: "  Black backpack  " }).title).toBe("Black backpack");
  });

  it("rejects unknown categories and file types", () => {
    expect(() => parseNewItem({ ...valid, category: "car" })).toThrow(HttpError);
    expect(() => parseNewItem({ ...valid, contentType: "image/gif" })).toThrow(/JPEG or PNG/);
  });

  it("rejects missing or too long fields", () => {
    expect(() => parseNewItem({ ...valid, title: "ab" })).toThrow(/Title/);
    expect(() => parseNewItem({ ...valid, location: undefined })).toThrow(/Location/);
    expect(() => parseNewItem({ ...valid, description: "x".repeat(501) })).toThrow(/Description/);
  });
});

describe("uploadKey", () => {
  it("maps the content type to the file extension", () => {
    expect(uploadKey("abc", "image/png")).toBe("uploads/abc.png");
  });
});

describe("secretMatches", () => {
  it("only accepts the exact secret", () => {
    expect(secretMatches("s3cret", "s3cret")).toBe(true);
    expect(secretMatches("wrong", "s3cret")).toBe(false);
    expect(secretMatches(null, "s3cret")).toBe(false);
    expect(secretMatches("s3cret", undefined)).toBe(false);
  });
});
