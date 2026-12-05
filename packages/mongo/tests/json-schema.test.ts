/* oxlint-disable typescript/no-explicit-any -- assertions on loose $jsonSchema output */
import { ObjectId } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { collectionValidator, toMongoJsonSchema, zObjectId } from "../src/index.ts";
import { startMongo } from "./helpers.ts";

const Schema = z.object({
  _id: zObjectId(),
  name: z.string().min(1),
  age: z.number().int().optional(),
  score: z.number(),
  active: z.boolean().default(true),
  born: z.date().nullable(),
  owner: zObjectId().optional(),
  role: z.enum(["a", "b"]),
  tags: z.array(z.string()),
  meta: z.object({ k: z.string() }),
});

describe("toMongoJsonSchema (unit)", () => {
  const js = toMongoJsonSchema(Schema) as any;

  it("maps types", () => {
    expect(js.bsonType).toBe("object");
    expect(js.properties._id).toEqual({ bsonType: "objectId" });
    expect(js.properties.name).toEqual({ bsonType: "string", minLength: 1 });
    expect(js.properties.age.bsonType).toEqual(["int", "long"]);
    expect(js.properties.score.bsonType).toEqual(["int", "long", "double", "decimal"]);
    expect(js.properties.active).toEqual({ bsonType: "bool" });
    expect(js.properties.born).toEqual({ bsonType: ["date", "null"] });
    expect(js.properties.owner).toEqual({ bsonType: "objectId" });
    expect(js.properties.role).toEqual({ enum: ["a", "b"] });
    expect(js.properties.tags).toEqual({ bsonType: "array", items: { bsonType: "string" } });
    expect(js.properties.meta.required).toEqual(["k"]);
  });

  it("required excludes optional", () => {
    expect(js.required).toContain("name");
    expect(js.required).not.toContain("age");
    expect(js.required).not.toContain("owner");
  });

  it("maps number and string bounds", () => {
    const js3 = toMongoJsonSchema(
      z.object({ n: z.number().int().min(1).lt(10), s: z.string().max(4), i: z.int() }),
    ) as any;
    expect(js3.properties.n).toMatchObject({ minimum: 1, maximum: 10, exclusiveMaximum: true });
    expect(js3.properties.s.maxLength).toBe(4);
    expect(js3.properties.i).toEqual({ bsonType: ["int", "long"] });
  });

  it("strict objects set additionalProperties false and allow _id", () => {
    const js2 = toMongoJsonSchema(z.strictObject({ a: z.string() })) as any;
    expect(js2.additionalProperties).toBe(false);
    expect(js2.properties._id).toEqual({ bsonType: "objectId" });
  });

  it("throws on unsupported types", () => {
    expect(() => toMongoJsonSchema(z.object({ t: z.tuple([z.string()]) }))).toThrow(
      /unsupported zod type "tuple" at t/,
    );
  });

  it("collectionValidator", () => {
    const v = collectionValidator(Schema, { level: "moderate", action: "warn" });
    expect(v.validationLevel).toBe("moderate");
    expect(v.validationAction).toBe("warn");
    expect(v.validator.$jsonSchema).toEqual(js);
    expect(collectionValidator(Schema).validationAction).toBe("error");
  });
});

describe("toMongoJsonSchema (real mongod)", () => {
  let mongo: Awaited<ReturnType<typeof startMongo>>;
  beforeAll(async () => {
    mongo = await startMongo();
  }, 120_000);
  afterAll(async () => {
    await mongo?.stop();
  });

  const good = {
    name: "x",
    age: 3,
    score: 1.5,
    active: true,
    born: null,
    role: "a",
    tags: ["t"],
    meta: { k: "v" },
  };

  it("accepts valid docs and rejects bad ones with action error", async () => {
    await mongo.db.createCollection("v", collectionValidator(Schema, { action: "error" }));
    const col = mongo.db.collection("v");
    await col.insertOne({ ...good, owner: new ObjectId(), born: new Date() });
    const { age: _a, ...noAge } = good;
    await col.insertOne(noAge);
    await expect(col.insertOne({ ...good, role: "zzz" })).rejects.toThrow(/validation/i);
    await expect(col.insertOne({ ...good, name: 5 })).rejects.toThrow(/validation/i);
    await expect(col.insertOne({ ...good, owner: "str" })).rejects.toThrow(/validation/i);
    await expect(col.insertOne({ ...good, tags: [1] })).rejects.toThrow(/validation/i);
    const { name: _n, ...noName } = good;
    await expect(col.insertOne(noName)).rejects.toThrow(/validation/i);
  });

  it("works with collMod", async () => {
    await mongo.db.createCollection("m");
    const { validator, validationLevel, validationAction } = collectionValidator(Schema, {
      level: "moderate",
    });
    await mongo.db.command({ collMod: "m", validator, validationLevel, validationAction });
    await expect(mongo.db.collection("m").insertOne({ nope: 1 })).rejects.toThrow(/validation/i);
  });
});
