import { ObjectId } from "mongodb";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { ensureSubdocIds, ensureSubdocIdsDeep, withId } from "../src/index.ts";

describe("subdoc", () => {
  it("ensureSubdocIds adds missing ids only, without mutation", () => {
    const keep = new ObjectId();
    const input = [{ _id: keep, a: 1 }, { a: 2 }];
    const out = ensureSubdocIds(input);
    expect(out[0]!._id).toBe(keep);
    expect(out[1]!._id).toBeInstanceOf(ObjectId);
    expect(input[1]).not.toHaveProperty("_id");
  });

  it("ensureSubdocIdsDeep reaches nested arrays and skips non-objects", () => {
    const out = ensureSubdocIdsDeep({ a: [{ b: [{ c: 1 }] }], ids: [new ObjectId()] });
    const a0 = out.a[0] as unknown as { _id: unknown; b: Array<{ _id: unknown }> };
    expect(a0._id).toBeInstanceOf(ObjectId);
    expect(a0.b[0]!._id).toBeInstanceOf(ObjectId);
    expect(out.ids[0]).toBeInstanceOf(ObjectId);
  });

  it("withId defaults _id in the schema", () => {
    const S = z.object({ items: z.array(withId(z.object({ name: z.string() }))) });
    const r = S.parse({ items: [{ name: "x" }] });
    expect(r.items[0]!._id).toBeInstanceOf(ObjectId);
  });
});
