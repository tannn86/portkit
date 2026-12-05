import type {
  Collection,
  Document,
  Filter,
  ObjectId,
  UpdateFilter,
  UpdateOptions,
  UpdateResult,
  WithId,
} from "mongodb";
import type { z } from "zod";
import { toObjectId } from "./codecs.ts";
import { ensureSubdocIdsDeep } from "./subdoc.ts";
import { withCreateTimestamps, withUpdateTimestamps } from "./timestamps.ts";
import type { TimestampNames } from "./timestamps.ts";

export interface RepositoryOptions<S extends z.ZodObject> {
  collection: Collection<z.output<S> & Document>;
  /** Zod object describing the document as stored in the DB. */
  schema: S;
  /** `true` for `createdAt`/`updatedAt`, or custom field names. */
  timestamps?: boolean | Required<TimestampNames>;
  /** Add `_id` to plain-object array elements lacking one. Default true. */
  subdocIds?: boolean;
}

export interface Repository<S extends z.ZodObject> {
  collection: Collection<z.output<S> & Document>;
  schema: S;
  insertOne(input: z.input<S>): Promise<WithId<z.output<S>>>;
  insertMany(inputs: ReadonlyArray<z.input<S>>): Promise<Array<WithId<z.output<S>>>>;
  updateOne(
    filter: Filter<z.output<S> & Document>,
    update: UpdateFilter<z.output<S> & Document>,
    options?: UpdateOptions,
  ): Promise<UpdateResult<z.output<S> & Document>>;
  findById(id: string | ObjectId): Promise<WithId<z.output<S>> | null>;
}

const NAME_ONLY_OPS = [
  "$unset",
  "$inc",
  "$mul",
  "$min",
  "$max",
  "$push",
  "$addToSet",
  "$pull",
  "$pullAll",
  "$pop",
  "$currentDate",
  "$bit",
];

/** Thin typed repository: zod validation on write, driver passthrough everywhere else. */
export function defineRepository<S extends z.ZodObject>(
  options: RepositoryOptions<S>,
): Repository<S> {
  const { collection, schema } = options;
  const names: Required<TimestampNames> | null = !options.timestamps
    ? null
    : options.timestamps === true
      ? { createdAt: "createdAt", updatedAt: "updatedAt" }
      : options.timestamps;
  const subdocIds = options.subdocIds ?? true;
  const shape = schema.shape as Record<string, z.ZodType>;

  function prepare(input: unknown): z.output<S> {
    const now = new Date();
    const stamped = names ? withCreateTimestamps(input as object, now, names) : input;
    let parsed = schema.parse(stamped) as Record<string, unknown>;
    // Keep timestamps even if the schema does not declare them (strip would drop them).
    if (names) {
      parsed = withCreateTimestamps(parsed, now, names);
    }
    if (subdocIds) {
      parsed = ensureSubdocIdsDeep(parsed);
    }
    return parsed as z.output<S>;
  }

  function checkKey(op: string, key: string): string {
    const root = key.split(".")[0] as string;
    if (!(root in shape)) {
      throw new Error(`updateOne: unknown field "${root}" in ${op} (not in schema)`);
    }
    return root;
  }

  function validateUpdate(update: Record<string, unknown>): Record<string, unknown> {
    if (Array.isArray(update)) {
      throw new TypeError("updateOne: pipeline updates are not supported");
    }
    const out: Record<string, unknown> = { ...update };
    for (const op of Object.keys(update)) {
      if (!op.startsWith("$")) {
        throw new TypeError("updateOne: expected an update with operators ($set, ...)");
      }
    }
    for (const op of ["$set", "$setOnInsert"]) {
      const body = update[op] as Record<string, unknown> | undefined;
      if (!body) {
        continue;
      }
      const next: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(body)) {
        const root = checkKey(op, key);
        // Dotted paths: only the root is checked, the value is passed through.
        next[key] = key === root ? shape[root]!.parse(value) : value;
      }
      out[op] = next;
    }
    for (const op of NAME_ONLY_OPS) {
      const body = update[op] as Record<string, unknown> | undefined;
      if (body) {
        for (const key of Object.keys(body)) checkKey(op, key);
      }
    }
    if (update.$rename) {
      for (const [from, to] of Object.entries(update.$rename as Record<string, string>)) {
        checkKey("$rename", from);
        checkKey("$rename", to);
      }
    }
    return out;
  }

  return {
    collection,
    schema,
    async insertOne(input) {
      const doc = prepare(input);
      await collection.insertOne(doc as never);
      return doc as WithId<z.output<S>>;
    },
    async insertMany(inputs) {
      const docs = inputs.map(prepare);
      if (docs.length === 0) {
        return [];
      }
      await collection.insertMany(docs as never);
      return docs as Array<WithId<z.output<S>>>;
    },
    async updateOne(filter, update, opts) {
      let checked = validateUpdate(update);
      if (names) {
        checked = withUpdateTimestamps(checked, new Date(), { ...names, upsert: opts?.upsert });
      }
      return collection.updateOne(filter, checked, opts);
    },
    findById(id) {
      return collection.findOne({ _id: toObjectId(id) } as never);
    },
  };
}
