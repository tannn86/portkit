import { ObjectId } from "mongodb";
import type { z } from "zod";
import { zObjectId } from "./codecs.ts";

type WithObjectId<T> = T & { _id: ObjectId };

function isPlain(v: unknown): v is Record<string, unknown> {
  if (typeof v !== "object" || v === null) {
    return false;
  }
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}

/**
 * Return a copy of `array` where every plain-object element lacking `_id` gets a new ObjectId.
 * Existing `_id`s and non-object elements are kept. Input is not mutated.
 */
export function ensureSubdocIds<T>(array: ReadonlyArray<T>): Array<WithObjectId<T>> {
  return array.map((item) =>
    isPlain(item) && (item._id === undefined || item._id === null)
      ? { ...item, _id: new ObjectId() }
      : item,
  ) as Array<WithObjectId<T>>;
}

/** Deeply apply `ensureSubdocIds` to every array of plain objects inside `value` (copy). */
export function ensureSubdocIdsDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return ensureSubdocIds(value.map((v) => ensureSubdocIdsDeep(v))) as unknown as T;
  }
  if (isPlain(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = ensureSubdocIdsDeep(v);
    }
    return out as T;
  }
  return value;
}

/**
 * Extend a zod object schema with `_id: ObjectId` defaulting to a fresh ObjectId
 * (what Mongoose did for array subdocuments). An existing `_id` field is kept.
 */
export function withId<S extends z.ZodObject>(
  schema: S,
): z.ZodObject<Omit<S["shape"], "_id"> & { _id: z.ZodDefault<z.ZodType<ObjectId>> }> {
  if ("_id" in schema.shape) {
    return schema as never;
  }
  return schema.extend({ _id: zObjectId().default(() => new ObjectId()) }) as never;
}
