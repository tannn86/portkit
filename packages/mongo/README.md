# @portkit/mongo

A thin, typed layer over the MongoDB Node driver 7 for teams moving off Mongoose (for example a ported Strapi v3 app) to `mongodb` + `zod` 4 as the single source of truth.

## Why

Mongoose did a lot implicitly: cast strings to ObjectId, strip unknown keys (strict), apply defaults, add `_id` to array subdocuments, set timestamps, populate refs, return `id` in JSON. The native driver does none of that. This package gives each behavior back as a small explicit function. It adds no runtime dependencies and does not wrap the driver: `repo.collection` is the plain `Collection<T>`.

## Install

```sh
pnpm add @portkit/mongo mongodb zod
```

`mongodb` ^7.10 and `zod` ^4.6 are peer dependencies. ESM only, Node >= 22.18.

## Usage

```ts
import { Hono } from "hono";
import { MongoClient } from "mongodb";
import { z } from "zod";
import {
  defineRepository,
  loadRefs,
  objectIdFromString,
  serialize,
  withId,
  zObjectId,
} from "@portkit/mongo";

// 1. DB document schema (what is stored)
const Comment = withId(z.object({ text: z.string() })); // subdoc _id like Mongoose
const Post = z.object({
  _id: zObjectId().optional(),
  title: z.string(),
  author: zObjectId(),
  comments: z.array(Comment).default([]),
  createdAt: z.date().optional(),
  updatedAt: z.date().optional(),
});

const db = (await MongoClient.connect(process.env.MONGO_URL!)).db();
const posts = defineRepository({
  collection: db.collection<z.output<typeof Post>>("posts"),
  schema: Post,
  timestamps: true,
});

// 2. Request body (what the client sends): string ids decoded to ObjectId
const CreatePost = z.object({ title: z.string(), author: objectIdFromString });

const app = new Hono();
app.post("/posts", async (c) => {
  const body = z.decode(CreatePost, await c.req.json()); // 400 handling omitted
  const doc = await posts.insertOne(body); // strip + defaults + subdoc ids + timestamps
  const [populated] = await loadRefs(db, [doc], {
    author: { collection: "users", projection: { name: 1 } },
  });
  return c.json(serialize(populated)); // _id -> id, ObjectId -> string
});
```

### Reference

| Module      | Exports                                                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| codecs      | `zObjectId()`, `objectIdFromString`, `dateFromIso`, `toObjectId(v)`, `isObjectIdString(s)`                                                  |
| subdoc      | `withId(schema)`, `ensureSubdocIds(array)`, `ensureSubdocIdsDeep(value)`                                                                    |
| serialize   | `serialize(doc, { dates?: "date" \| "iso", keepId? })`, type `Serialized<T>`                                                                |
| populate    | `loadRefs(db, docs, { "a.b": { collection, projection?, many? } })`                                                                         |
| timestamps  | `withCreateTimestamps(doc, now?, names?)`, `withUpdateTimestamps(update, now?, { upsert?, createdAt?, updatedAt? })`                        |
| repository  | `defineRepository({ collection, schema, timestamps?, subdocIds? })` giving `insertOne`, `insertMany`, `updateOne`, `findById`, `collection` |
| json-schema | `toMongoJsonSchema(zodObject)`, `collectionValidator(zodObject, { level, action })`                                                         |

Server side validation:

```ts
await db.createCollection(
  "posts",
  collectionValidator(Post, { level: "moderate", action: "error" }),
);
// later: db.command({ collMod: "posts", ...collectionValidator(Post) })
```

## Mongoose to native cheat sheet

| Mongoose                               | Native with this package                                                                      |
| -------------------------------------- | --------------------------------------------------------------------------------------------- |
| `.lean()`                              | Default. The driver always returns plain objects                                              |
| `.populate("author")`                  | `loadRefs(db, docs, { author: { collection: "users" } })`                                     |
| `.select("a b")`                       | `find(filter, { projection: { a: 1, b: 1 } })`                                                |
| `Model.count()`                        | `collection.countDocuments(filter)`                                                           |
| `findOneAndUpdate(..., { new: true })` | `collection.findOneAndUpdate(..., { returnDocument: "after" })` (returns the doc in driver 7) |
| `strict: true` (drops unknown keys)    | zod object parse strips unknown keys (`repo.insertOne`)                                       |
| schema defaults                        | `.default(...)` in the zod schema                                                             |
| `timestamps: true`                     | `defineRepository({ timestamps: true })` or `withCreateTimestamps` / `withUpdateTimestamps`   |
| subdocument `_id`                      | `withId(schema)` and `ensureSubdocIds` (done by `insertOne`)                                  |
| string to ObjectId cast                | `objectIdFromString` codec, `toObjectId(v)`                                                   |
| `toJSON` with `id`                     | `serialize(doc)`                                                                              |
| schema validation                      | `collectionValidator(schema)` (server side `$jsonSchema`)                                     |

## Limits

- `updateOne` validates `$set` / `$setOnInsert` values only for top level keys. Dotted paths (`"a.b"`) only have their root checked; other operators (`$inc`, `$push`, ...) only have field names checked. Pipeline updates and replacement documents are rejected.
- No hooks, virtuals, middleware, or change tracking. No `findOneAndUpdate` wrapper: use `repo.collection`.
- `loadRefs` is one `$in` query per relation, not a `$lookup`. Refs are not recursive. Ids that are neither ObjectId nor 24 char hex are matched as plain strings.
- `toMongoJsonSchema` supports string, number, bigint, boolean, date, null, any/unknown, array, object, record, enum, literal, union, optional, nullable, default, and codecs/pipes (DB side is the output type). Everything else (tuple, lazy, transforms, intersections) throws. String patterns/formats are not emitted (JS regex is not PCRE).
- `z.number().int()` maps to `int`/`long`. The driver serializes JS numbers outside the int32 range as `double`, so such values fail an int validator; use a plain `z.number()` or `bigint`/`Long` for them.
- Optional is decided on the stored shape: fields with `.default()` are marked required in `$jsonSchema`.
- Serialization leaves Buffer, Binary, Decimal128, Long as is and does not handle cyclic data.
