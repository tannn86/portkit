import { ObjectId } from "mongodb";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import {
  dateFromIso,
  isObjectIdString,
  objectIdFromString,
  toObjectId,
  zObjectId,
} from "../src/index.ts";

const HEX = "507f1f77bcf86cd799439011";

describe("codecs", () => {
  it("isObjectIdString / toObjectId", () => {
    expect(isObjectIdString(HEX)).toBe(true);
    expect(isObjectIdString("nope")).toBe(false);
    expect(isObjectIdString(123)).toBe(false);
    expect(toObjectId(HEX).toHexString()).toBe(HEX);
    const id = new ObjectId();
    expect(toObjectId(id)).toBe(id);
    expect(() => toObjectId("zzz")).toThrow(/Invalid ObjectId/);
  });

  it("zObjectId accepts ObjectId only", () => {
    expect(zObjectId().safeParse(new ObjectId()).success).toBe(true);
    expect(zObjectId().safeParse(HEX).success).toBe(false);
    expect(z.globalRegistry.get(zObjectId())).toEqual({ bsonType: "objectId" });
  });

  it("objectIdFromString decodes and encodes", () => {
    const id = z.decode(objectIdFromString, HEX);
    expect(id).toBeInstanceOf(ObjectId);
    expect(z.encode(objectIdFromString, id)).toBe(HEX);
  });

  it("objectIdFromString gives a clear error on invalid hex", () => {
    const r = z.safeDecode(objectIdFromString, "not-hex");
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toMatch(/24 character hex/);
  });

  it("dateFromIso round trips", () => {
    const d = z.decode(dateFromIso, "2026-01-02T03:04:05.000Z");
    expect(d).toEqual(new Date("2026-01-02T03:04:05.000Z"));
    expect(z.encode(dateFromIso, d)).toBe("2026-01-02T03:04:05.000Z");
    expect(z.safeDecode(dateFromIso, "yesterday").success).toBe(false);
  });
});
