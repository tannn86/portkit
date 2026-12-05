import { describe, expect, it } from "vite-plus/test";
import { withCreateTimestamps, withUpdateTimestamps } from "../src/index.ts";

const now = new Date("2026-01-01T00:00:00.000Z");

describe("timestamps", () => {
  it("withCreateTimestamps sets both, keeps existing, custom names", () => {
    expect(withCreateTimestamps({ a: 1 }, now)).toEqual({ a: 1, createdAt: now, updatedAt: now });
    const old = new Date(0);
    expect(withCreateTimestamps({ createdAt: old }, now).createdAt).toBe(old);
    expect(withCreateTimestamps({}, now, { createdAt: "c", updatedAt: "u" })).toEqual({
      c: now,
      u: now,
    });
  });

  it("withUpdateTimestamps merges into $set", () => {
    const input = { $set: { a: 1 }, $inc: { n: 1 } };
    expect(withUpdateTimestamps(input, now)).toEqual({
      $set: { a: 1, updatedAt: now },
      $inc: { n: 1 },
    });
    expect(input.$set).toEqual({ a: 1 });
  });

  it("adds createdAt via $setOnInsert on upsert", () => {
    expect(
      withUpdateTimestamps({ $set: { a: 1 }, $setOnInsert: { x: 1 } }, now, { upsert: true }),
    ).toEqual({ $set: { a: 1, updatedAt: now }, $setOnInsert: { x: 1, createdAt: now } });
  });

  it("does not conflict with fields the update already touches", () => {
    const u = withUpdateTimestamps({ $set: { createdAt: 1, updatedAt: 2 } }, now, { upsert: true });
    expect(u).toEqual({ $set: { createdAt: 1, updatedAt: 2 } });
  });

  it("rejects replacement docs and pipelines", () => {
    expect(() => withUpdateTimestamps({ a: 1 }, now)).toThrow(/operators/);
    expect(() => withUpdateTimestamps([] as never, now)).toThrow(/pipeline/);
  });
});
