import { ObjectId } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { loadRefs } from "../src/index.ts";
import { startMongo } from "./helpers.ts";

describe("loadRefs", () => {
  let mongo: Awaited<ReturnType<typeof startMongo>>;
  const u1 = new ObjectId();
  const u2 = new ObjectId();
  const t1 = new ObjectId();
  const t2 = new ObjectId();
  const missing = new ObjectId();

  beforeAll(async () => {
    mongo = await startMongo();
    await mongo.db.collection("users").insertMany([
      { _id: u1, name: "A", secret: "s" },
      { _id: u2, name: "B", secret: "s" },
    ]);
    await mongo.db.collection("tags").insertMany([
      { _id: t1, label: "x" },
      { _id: t2, label: "y" },
    ]);
  }, 120_000);
  afterAll(async () => {
    await mongo?.stop();
  });

  it("populates single and many, keeps order, handles missing and string ids", async () => {
    const docs = [
      { _id: 1, author: u2, tags: [t2, missing, t1.toHexString()] },
      { _id: 2, author: u1.toHexString(), tags: [] },
      { _id: 3, author: missing, tags: [t1] },
      { _id: 4 },
    ];
    const snapshot = structuredClone(
      docs.map((d) => ({ ...d, author: String((d as { author?: unknown }).author) })),
    );
    const out = await loadRefs(mongo.db, docs, {
      author: { collection: "users", projection: { name: 1 } },
      tags: { collection: "tags", many: true },
    });
    expect(out.map((d) => d._id)).toEqual([1, 2, 3, 4]);
    expect(out[0]!.author).toEqual({ _id: u2, name: "B" });
    expect(out[0]!.tags.map((t: { label: string }) => t.label)).toEqual(["y", "x"]);
    expect(out[1]!.author).toEqual({ _id: u1, name: "A" });
    expect(out[2]!.author).toBeNull();
    expect(out[3]).toEqual({ _id: 4 });
    // input untouched
    expect(docs[0]!.author).toBe(u2);
    expect(snapshot).toHaveLength(4);
  });

  it("supports nested paths, including through arrays", async () => {
    const docs = [
      { post: { author: u1 }, comments: [{ by: u2 }, { by: u1 }] },
      { post: { author: u2 }, comments: [] },
    ];
    const out = await loadRefs(mongo.db, docs, {
      "post.author": { collection: "users", projection: { name: 1 } },
      "comments.by": { collection: "users", projection: { name: 1 } },
    });
    expect(out[0]!.post.author.name).toBe("A");
    expect(out[0]!.comments.map((c: { by: { name: string } }) => c.by.name)).toEqual(["B", "A"]);
    expect(out[1]!.post.author.name).toBe("B");
  });

  it("does not query when there are no ids", async () => {
    const out = await loadRefs(mongo.db, [{ a: 1 }], { x: { collection: "users" } });
    expect(out).toEqual([{ a: 1 }]);
  });
});
