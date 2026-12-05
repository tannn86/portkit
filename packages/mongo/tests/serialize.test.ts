import { ObjectId } from "mongodb";
import { describe, expect, it } from "vite-plus/test";
import { serialize } from "../src/index.ts";

describe("serialize", () => {
  const a = new ObjectId();
  const b = new ObjectId();
  const date = new Date("2026-01-01T00:00:00.000Z");
  const buf = Buffer.from("hi");

  it("renames _id, stringifies ObjectIds, keeps Date and Buffer, deep", () => {
    const doc = {
      _id: a,
      owner: b,
      at: date,
      data: buf,
      items: [{ _id: b, ref: a }],
      n: 1,
      nil: null,
    };
    const out = serialize(doc);
    expect(out).toEqual({
      id: a.toHexString(),
      owner: b.toHexString(),
      at: date,
      data: buf,
      items: [{ id: b.toHexString(), ref: a.toHexString() }],
      n: 1,
      nil: null,
    });
    expect(out.data).toBe(buf);
    const id: string = out.id;
    expect(id).toBe(a.toHexString());
  });

  it("does not mutate input", () => {
    const doc = { _id: a, nested: { _id: b } };
    serialize(doc);
    expect(doc._id).toBe(a);
    expect(doc.nested._id).toBe(b);
  });

  it("supports iso dates and keepId", () => {
    const out = serialize({ _id: a, at: date }, { dates: "iso", keepId: true });
    expect(out).toEqual({ id: a.toHexString(), _id: a.toHexString(), at: date.toISOString() });
    const s: string = out.at;
    expect(s).toBe(date.toISOString());
  });

  it("handles arrays at root", () => {
    expect(serialize([{ _id: a }])).toEqual([{ id: a.toHexString() }]);
  });
});
