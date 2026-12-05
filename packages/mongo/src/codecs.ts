import { ObjectId } from "mongodb";
import { z } from "zod";

const OBJECT_ID_HEX = /^[0-9a-fA-F]{24}$/;

/** True when `s` is a 24 char hex string that `new ObjectId(s)` accepts. */
export function isObjectIdString(s: unknown): s is string {
  return typeof s === "string" && OBJECT_ID_HEX.test(s);
}

function isObjectIdValue(v: unknown): v is ObjectId {
  return (
    v instanceof ObjectId ||
    (typeof v === "object" && v !== null && (v as { _bsontype?: unknown })._bsontype === "ObjectId")
  );
}

/**
 * Convert a hex string (or an existing ObjectId) to an ObjectId.
 * Throws a `TypeError` with a clear message on invalid input.
 */
export function toObjectId(v: string | ObjectId): ObjectId {
  if (isObjectIdValue(v)) {
    return v;
  }
  if (isObjectIdString(v)) {
    return new ObjectId(v);
  }
  throw new TypeError(
    `Invalid ObjectId: expected a 24 character hex string or an ObjectId, got ${
      typeof v === "string" ? JSON.stringify(v) : typeof v
    }`,
  );
}

/**
 * Zod schema for an ObjectId value as stored in a DB document.
 * Tagged with metadata `{ bsonType: "objectId" }` so `toMongoJsonSchema` can detect it.
 */
export function zObjectId() {
  return z
    .custom<ObjectId>(isObjectIdValue, { message: "Expected an ObjectId" })
    .meta({ bsonType: "objectId" });
}

/** Codec: hex string (wire) <-> ObjectId (DB). Use `z.decode` / `z.encode`. */
export const objectIdFromString = z.codec(z.string(), zObjectId(), {
  decode: (s, ctx) => {
    if (!isObjectIdString(s)) {
      ctx.issues.push({
        code: "invalid_format",
        format: "objectid",
        input: s,
        message: `Invalid ObjectId: expected a 24 character hex string, got ${JSON.stringify(s)}`,
      });
      return z.NEVER;
    }
    return new ObjectId(s);
  },
  encode: (o) => o.toHexString(),
});

/** Codec: ISO 8601 string (wire) <-> Date (DB). Use `z.decode` / `z.encode`. */
export const dateFromIso = z.codec(z.iso.datetime({ offset: true }), z.date(), {
  decode: (s) => new Date(s),
  encode: (d) => d.toISOString(),
});
