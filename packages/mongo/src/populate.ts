import type { Db, Document } from "mongodb";
import { ObjectId } from "mongodb";
import { isObjectIdString } from "./codecs.ts";

export interface RefSpec {
  /** Target collection name. */
  collection: string;
  /** Projection for the referenced docs (`_id` is always fetched). */
  projection?: Document;
  /** The field holds an array of ids. Missing refs are dropped instead of becoming null. */
  many?: boolean;
}

export type RefSpecs = Record<string, RefSpec>;

type Key = string;

function toKey(v: unknown): { key: Key; id: unknown } | null {
  if (v instanceof ObjectId) {
    return { key: v.toHexString(), id: v };
  }
  if (isObjectIdString(v)) {
    return { key: v.toLowerCase(), id: new ObjectId(v) };
  }
  if (typeof v === "string" && v.length > 0) {
    return { key: `s:${v}`, id: v };
  }
  if (
    typeof v === "object" &&
    v !== null &&
    (v as { _bsontype?: unknown })._bsontype === "ObjectId"
  ) {
    const h = (v as ObjectId).toHexString();
    return { key: h, id: new ObjectId(h) };
  }
  return null;
}

function keyOf(v: unknown): Key | null {
  return toKey(v)?.key ?? null;
}

// Rebuild `value` along `segs`, copying objects on the way and applying `leaf` at the end.
function mapPath(value: unknown, segs: Array<string>, leaf: (v: unknown) => unknown): unknown {
  if (segs.length === 0) {
    return leaf(value);
  }
  if (Array.isArray(value)) {
    return value.map((x) => mapPath(x, segs, leaf));
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const [head, ...rest] = segs as [string, ...Array<string>];
  const obj = value as Record<string, unknown>;
  if (!(head in obj)) {
    return value;
  }
  return { ...obj, [head]: mapPath(obj[head], rest, leaf) };
}

/**
 * Replace reference ids in `docs` with the referenced documents (Mongoose `.populate()`),
 * using one `$in` query per relation. Returns copies, input is not mutated, order is kept.
 * A missing ref becomes `null` (single) or is removed from the array (`many`).
 * Keys may be nested paths such as `author.company`; arrays on the path are traversed.
 */
export async function loadRefs<T extends object = Document, R = Document>(
  db: Db,
  docs: ReadonlyArray<T>,
  relations: RefSpecs,
): Promise<Array<R>> {
  let current: Array<unknown> = docs.map((d) => d);
  for (const [path, spec] of Object.entries(relations)) {
    const segs = path.split(".");
    const ids = new Map<Key, unknown>();
    for (const d of current) {
      mapPath(d, segs, (v) => {
        for (const item of Array.isArray(v) ? v : [v]) {
          const k = toKey(item);
          if (k) {
            ids.set(k.key, k.id);
          }
        }
        return v;
      });
    }
    const found = new Map<Key, Document>();
    if (ids.size > 0) {
      const rows = await db
        .collection(spec.collection)
        .find({ _id: { $in: [...ids.values()] } } as Document, {
          projection: spec.projection ? { ...spec.projection, _id: 1 } : undefined,
        })
        .toArray();
      for (const r of rows) {
        const k = keyOf(r._id);
        if (k) {
          found.set(k, r);
        }
      }
    }
    const resolve = (item: unknown): Document | null => {
      const k = keyOf(item);
      return k ? (found.get(k) ?? null) : null;
    };
    current = current.map((d) =>
      mapPath(d, segs, (v) => {
        if (v === null || v === undefined) {
          return v;
        }
        if (Array.isArray(v)) {
          const list = v.map(resolve);
          return spec.many ? list.filter((x) => x !== null) : list;
        }
        return spec.many ? [resolve(v)].filter((x) => x !== null) : resolve(v);
      }),
    );
  }
  return current as Array<R>;
}
