import { ObjectId } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { defineRepository, withId, zObjectId } from "../src/index.ts";
import { startMongo } from "./helpers.ts";

const Item = withId(z.object({ name: z.string() }));
const User = z.object({
  _id: zObjectId().optional(),
  email: z.string(),
  role: z.string().default("user"),
  items: z.array(Item).default([]),
  createdAt: z.date().optional(),
  updatedAt: z.date().optional(),
});
type UserDoc = z.output<typeof User>;

describe("defineRepository", () => {
  let mongo: Awaited<ReturnType<typeof startMongo>>;
  beforeAll(async () => {
    mongo = await startMongo();
  }, 120_000);
  afterAll(async () => {
    await mongo?.stop();
  });

  const make = (name: string, timestamps: boolean = true) =>
    defineRepository({
      collection: mongo.db.collection<UserDoc>(name),
      schema: User,
      timestamps,
    });

  it("insertOne strips unknown keys, applies defaults, subdoc ids, timestamps", async () => {
    const repo = make("u1");
    const doc = await repo.insertOne({ email: "a@b.c", junk: 1, items: [{ name: "n" }] } as never);
    expect(doc).not.toHaveProperty("junk");
    expect(doc.role).toBe("user");
    expect(doc.items[0]!._id).toBeInstanceOf(ObjectId);
    expect(doc.createdAt).toBeInstanceOf(Date);
    const stored = await repo.findById(doc._id.toHexString());
    expect(stored).toEqual(doc);
    expect(await repo.findById(new ObjectId())).toBeNull();
  });

  it("insertOne rejects invalid input", async () => {
    await expect(make("u2").insertOne({ email: 5 } as never)).rejects.toThrow();
  });

  it("insertMany", async () => {
    const repo = make("u3");
    const docs = await repo.insertMany([{ email: "1" }, { email: "2" }]);
    expect(docs).toHaveLength(2);
    expect(await repo.collection.countDocuments()).toBe(2);
    expect(await repo.insertMany([])).toEqual([]);
  });

  it("updateOne validates $set and touches updatedAt", async () => {
    const repo = make("u4");
    const doc = await repo.insertOne({ email: "x" });
    await new Promise((r) => setTimeout(r, 5));
    const res = await repo.updateOne({ _id: doc._id }, { $set: { role: "admin" } });
    expect(res.modifiedCount).toBe(1);
    const after = await repo.findById(doc._id);
    expect(after!.role).toBe("admin");
    expect(after!.updatedAt!.getTime()).toBeGreaterThan(doc.updatedAt!.getTime());
    expect(after!.createdAt).toEqual(doc.createdAt);
  });

  it("updateOne rejects unknown keys and bad values", async () => {
    const repo = make("u5");
    const doc = await repo.insertOne({ email: "x" });
    await expect(repo.updateOne({ _id: doc._id }, { $set: { nope: 1 } })).rejects.toThrow(
      /unknown field "nope"/,
    );
    await expect(
      repo.updateOne({ _id: doc._id }, { $set: { email: 5 } } as never),
    ).rejects.toThrow();
    await expect(
      repo.updateOne(
        { _id: doc._id },
        {
          $set: { "items.0.name": "z" },
          $unset: { zzz: 1 },
        },
      ),
    ).rejects.toThrow(/unknown field "zzz"/);
    await expect(repo.updateOne({ _id: doc._id }, { email: "q" })).rejects.toThrow(/operators/);
  });

  it("updateOne upsert sets createdAt once", async () => {
    const repo = make("u6");
    const filter = { email: "up" };
    await repo.updateOne(filter, { $set: { role: "r" } }, { upsert: true });
    const first = await repo.collection.findOne(filter);
    expect(first!.createdAt).toBeInstanceOf(Date);
    await new Promise((r) => setTimeout(r, 5));
    await repo.updateOne(filter, { $set: { role: "r2" } }, { upsert: true });
    const second = await repo.collection.findOne(filter);
    expect(second!.createdAt).toEqual(first!.createdAt);
    expect(second!.updatedAt!.getTime()).toBeGreaterThan(first!.updatedAt!.getTime());
  });

  it("works without timestamps and with custom names", async () => {
    const plain = defineRepository({
      collection: mongo.db.collection<UserDoc>("u7"),
      schema: User,
    });
    expect((await plain.insertOne({ email: "p" })).createdAt).toBeUndefined();
    const T = z.object({ n: z.number() });
    const custom = defineRepository({
      collection: mongo.db.collection<{ n: number }>("u8"),
      schema: T,
      timestamps: { createdAt: "c", updatedAt: "u" },
    });
    const d = (await custom.insertOne({ n: 1 })) as Record<string, unknown>;
    expect(d.c).toBeInstanceOf(Date);
    expect(d.u).toBeInstanceOf(Date);
  });
});
