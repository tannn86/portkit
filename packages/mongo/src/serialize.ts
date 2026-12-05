import { ObjectId } from "mongodb";

export interface SerializeOptions {
  /** `"date"` (default) keeps Date instances, `"iso"` converts them to ISO strings. */
  dates?: "date" | "iso";
  /** Keep `_id` (as string) next to `id`. Default false. */
  keepId?: boolean;
}

type BinaryLike = Uint8Array | { _bsontype: "Binary" };

export type Serialized<T, O extends SerializeOptions = {}> = T extends ObjectId
  ? string
  : T extends Date
    ? O extends { dates: "iso" }
      ? string
      : Date
    : T extends BinaryLike
      ? T
      : T extends ReadonlyArray<infer U>
        ? Array<Serialized<U, O>>
        : T extends object
          ? { [K in keyof T as K extends "_id" ? "id" : K]: Serialized<T[K], O> } & (O extends {
              keepId: true;
            }
              ? T extends { _id: infer I }
                ? { _id: Serialized<I, O> }
                : unknown
              : unknown)
          : T;

function isPlain(v: object): boolean {
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}

function isObjectId(v: unknown): v is ObjectId {
  return (
    v instanceof ObjectId ||
    (typeof v === "object" && v !== null && (v as { _bsontype?: unknown })._bsontype === "ObjectId")
  );
}

function walk(v: unknown, o: SerializeOptions): unknown {
  if (isObjectId(v)) {
    return v.toHexString();
  }
  if (v instanceof Date) {
    return o.dates === "iso" ? v.toISOString() : new Date(v.getTime());
  }
  if (Array.isArray(v)) {
    return v.map((x) => walk(x, o));
  }
  if (typeof v === "object" && v !== null && isPlain(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) {
      const s = walk(val, o);
      if (k === "_id") {
        out.id = s;
        if (o.keepId) {
          out._id = s;
        }
      } else {
        out[k] = s;
      }
    }
    return out;
  }
  // Buffer, Uint8Array, Binary, Decimal128, Long, ... are left as is.
  return v;
}

/**
 * Deep convert a DB document to an API shape: `_id` -> `id`, ObjectId -> hex string.
 * Does not mutate the input.
 */
export function serialize<T, const O extends SerializeOptions = {}>(
  doc: T,
  options?: O,
): Serialized<T, O> {
  return walk(doc, options ?? {}) as Serialized<T, O>;
}
