import { describe, expect, it } from "vite-plus/test";

import { parseStrapiQuery, qToFilter, StrapiQueryError } from "../src/index.ts";

const qs = (s: string) => new URLSearchParams(s);
const filterOf = (s: string, options = {}) => parseStrapiQuery(qs(s), options).filter;
const toObjectId = (s: string) => ({ oid: s });
const castN = (field: string, v: string) => (field === "n" ? Number(v) : undefined);
const codeOf = (s: string, options = {}): string | undefined => {
  try {
    parseStrapiQuery(qs(s), options);
  } catch (error) {
    return error instanceof StrapiQueryError ? error.code : "OTHER";
  }
  return undefined;
};

describe("operators", () => {
  it("plain and _eq", () => {
    expect(filterOf("name=bob")).toEqual({ name: "bob" });
    expect(filterOf("name_eq=bob")).toEqual({ name: "bob" });
  });

  it("_ne _lt _lte _gt _gte", () => {
    expect(filterOf("a_ne=1")).toEqual({ a: { $ne: "1" } });
    expect(filterOf("a_lt=1")).toEqual({ a: { $lt: "1" } });
    expect(filterOf("a_lte=1")).toEqual({ a: { $lte: "1" } });
    expect(filterOf("a_gt=1")).toEqual({ a: { $gt: "1" } });
    expect(filterOf("a_gte=1")).toEqual({ a: { $gte: "1" } });
  });

  it("combines operators on one field", () => {
    expect(filterOf("a_gte=1&a_lt=5")).toEqual({ a: { $gte: "1", $lt: "5" } });
  });

  it("_in and _nin (repeated and indexed)", () => {
    expect(filterOf("a_in=1&a_in=2")).toEqual({ a: { $in: ["1", "2"] } });
    expect(filterOf("a_in=1")).toEqual({ a: { $in: ["1"] } });
    expect(filterOf("a_nin[0]=1&a_nin[1]=2")).toEqual({ a: { $nin: ["1", "2"] } });
  });

  it("_contains family escapes input", () => {
    expect(filterOf("n_contains=a.b")).toEqual({ n: { $regex: String.raw`a\.b`, $options: "i" } });
    expect(filterOf("n_containss=a.b")).toEqual({ n: { $regex: String.raw`a\.b` } });
    expect(filterOf("n_ncontains=x")).toEqual({ n: { $not: /x/i } });
    expect(filterOf("n_ncontainss=x")).toEqual({ n: { $not: /x/ } });
  });

  it("_null", () => {
    expect(filterOf("a_null=true")).toEqual({ a: { $eq: null } });
    expect(filterOf("a_null=false")).toEqual({ a: { $ne: null } });
  });

  it("_exists is not a Strapi v3 operator and stays part of the field name", () => {
    expect(filterOf("a_exists=true")).toEqual({ a_exists: "true" });
  });

  it("fields containing underscores and nested paths", () => {
    expect(filterOf("first_name=x&address.city_in=a")).toEqual({
      first_name: "x",
      "address.city": { $in: ["a"] },
    });
  });

  it("repeated plain key is an $or of equalities (Strapi behaviour)", () => {
    expect(filterOf("a=1&a=2")).toEqual({ $or: [{ a: "1" }, { a: "2" }] });
  });

  it("falls back to $and when clauses conflict", () => {
    expect(filterOf("a=1&_where[a]=2")).toEqual({ $and: [{ a: "1" }, { a: "2" }] });
  });
});

describe("sort / limit / start / q", () => {
  it("parses _sort with directions", () => {
    expect(parseStrapiQuery(qs("_sort=name:ASC,age:desc,id")).sort).toEqual({
      name: 1,
      age: -1,
      _id: 1,
    });
  });

  it("rejects a bad sort direction and ignores an empty _sort", () => {
    expect(() => parseStrapiQuery(qs("_sort=a:up"))).toThrow(StrapiQueryError);
    expect(parseStrapiQuery(qs("_sort=")).sort).toBeUndefined();
  });

  it("defaults, explicit and unlimited limits", () => {
    expect(parseStrapiQuery(qs("")).limit).toBe(100);
    expect(parseStrapiQuery(qs(""), { defaultLimit: 20 }).limit).toBe(20);
    expect(parseStrapiQuery(qs("_limit=5")).limit).toBe(5);
    expect(parseStrapiQuery(qs("_limit=-1")).limit).toBeUndefined();
  });

  it("maxLimit caps explicit, unlimited and zero limits", () => {
    expect(parseStrapiQuery(qs("_limit=500"), { maxLimit: 50 }).limit).toBe(50);
    expect(parseStrapiQuery(qs("_limit=-1"), { maxLimit: 50 }).limit).toBe(50);
    expect(parseStrapiQuery(qs("_limit=0"), { maxLimit: 50 }).limit).toBe(50);
    expect(parseStrapiQuery(qs("_limit=10"), { maxLimit: 50 }).limit).toBe(10);
  });

  it("parses _start and rejects invalid numbers", () => {
    expect(parseStrapiQuery(qs("_start=20")).skip).toBe(20);
    expect(parseStrapiQuery(qs("")).skip).toBeUndefined();
    expect(() => parseStrapiQuery(qs("_start=-1"))).toThrow(StrapiQueryError);
    expect(() => parseStrapiQuery(qs("_limit=abc"))).toThrow(StrapiQueryError);
    expect(() => parseStrapiQuery(qs("_limit=-2"))).toThrow(StrapiQueryError);
  });

  it("returns _q without touching the filter", () => {
    const parsed = parseStrapiQuery(qs("_q=hello&a=1"));
    expect(parsed.q).toBe("hello");
    expect(parsed.filter).toEqual({ a: "1" });
  });

  it("qToFilter builds an escaped case-insensitive $or", () => {
    expect(qToFilter("a+b", ["name", "email"])).toEqual({
      $or: [
        { name: { $regex: String.raw`a\+b`, $options: "i" } },
        { email: { $regex: String.raw`a\+b`, $options: "i" } },
      ],
    });
    expect(() => qToFilter("x", [])).toThrow(StrapiQueryError);
    expect(() => qToFilter("x", ["$where"])).toThrow(StrapiQueryError);
  });
});

describe("_where and _or", () => {
  it("object, indexed array (AND) and object input", () => {
    expect(filterOf("_where[a]=1&_where[b_gt]=2")).toEqual({ a: "1", b: { $gt: "2" } });
    expect(filterOf("_where[0][a]=1&_where[1][b]=2")).toEqual({ a: "1", b: "2" });
    expect(parseStrapiQuery({ _where: [{ a: "1" }, { b_lt: "2" }] }).filter).toEqual({
      a: "1",
      b: { $lt: "2" },
    });
  });

  it("_or groups with bracket notation", () => {
    expect(filterOf("_where[_or][0][a]=1&_where[_or][1][b]=2")).toEqual({
      $or: [{ a: "1" }, { b: "2" }],
    });
  });

  it("an _or group with several keys is an AND", () => {
    expect(filterOf("_where[_or][0][a]=1&_where[_or][0][b_gt]=2&_where[_or][1][c]=3")).toEqual({
      $or: [{ a: "1", b: { $gt: "2" } }, { c: "3" }],
    });
  });

  it("top-level _or and mixing with other params", () => {
    expect(filterOf("x=1&_or[0][a]=1&_or[1][a]=2")).toEqual({
      x: "1",
      $or: [{ a: "1" }, { a: "2" }],
    });
  });

  it("accepts qs-style nested objects", () => {
    expect(parseStrapiQuery({ _where: { _or: [{ a: "1" }, { b: "2" }] } }).filter).toEqual({
      $or: [{ a: "1" }, { b: "2" }],
    });
  });

  it("rejects malformed _where", () => {
    expect(() => parseStrapiQuery(qs("_where=x"))).toThrow(StrapiQueryError);
  });
});

describe("input shapes", () => {
  it("flat objects with repeated values and bracket keys", () => {
    expect(parseStrapiQuery({ a_in: ["1", "2"], "b[0]": "x" }).filter).toEqual({
      a: { $in: ["1", "2"] },
      b: "x",
    });
  });

  it("indexed bracket keys beyond the qs array limit still work", () => {
    expect(filterOf("a_in[50]=x&a_in[51]=y")).toEqual({ a: { $in: ["x", "y"] } });
  });
});

describe("casting", () => {
  const fields = {
    age: "number",
    active: "boolean",
    born: "date",
    owner: "objectId",
    code: "string",
  } as const;
  it("casts by field type", () => {
    const f = filterOf("age_gte=18&active=true&born_lt=2020-01-01&code=007", {
      fields,
      toObjectId,
    });
    expect(f).toEqual({
      age: { $gte: 18 },
      active: true,
      born: { $lt: new Date("2020-01-01") },
      code: "007",
    });
  });

  it("casts every item of _in", () => {
    expect(filterOf("age_in=1&age_in=2", { fields })).toEqual({ age: { $in: [1, 2] } });
  });

  it("maps id to _id and uses toObjectId", () => {
    const oid = "507f1f77bcf86cd799439011";
    expect(filterOf(`id=${oid}`, { toObjectId })).toEqual({ _id: { oid } });
    expect(filterOf(`id_in=${oid}`, { fields: { _id: "objectId" }, toObjectId })).toEqual({
      _id: { $in: [{ oid }] },
    });
    expect(filterOf(`owner=${oid}`, { fields, toObjectId })).toEqual({ owner: { oid } });
    // field typed string is never auto converted
    expect(filterOf(`code=${oid}`, { fields, toObjectId })).toEqual({ code: oid });
    expect(filterOf(`id=${oid}`)).toEqual({ _id: oid });
  });

  it("throws on invalid typed values or missing toObjectId", () => {
    expect(() => filterOf("age=abc", { fields })).toThrow(StrapiQueryError);
    expect(() => filterOf("active=yes", { fields })).toThrow(StrapiQueryError);
    expect(() => filterOf("born=nope", { fields })).toThrow(StrapiQueryError);
    expect(() => filterOf("owner=1", { fields })).toThrow(StrapiQueryError);
  });

  it("keeps unknown fields as strings", () => {
    expect(filterOf("zzz=12")).toEqual({ zzz: "12" });
  });

  it("cast hook wins and can defer with undefined", () => {
    expect(filterOf("n_gt=3&m=3", { cast: castN })).toEqual({ n: { $gt: 3 }, m: "3" });
  });

  it("does not cast regex operators", () => {
    expect(filterOf("age_contains=1", { fields })).toEqual({ age: { $regex: "1", $options: "i" } });
  });
});

describe("security", () => {
  it("rejects $-prefixed fields at any position", () => {
    for (const q of [
      "$where=1",
      "a[$ne]=1",
      "_where[$expr]=1",
      "_where[_or][0][$where]=1",
      "a.$gt=1",
      "_sort=$natural",
    ]) {
      expect(() => parseStrapiQuery(qs(q)), q).toThrow(StrapiQueryError);
    }
    expect(() => parseStrapiQuery({ $where: "1" })).toThrow(StrapiQueryError);
  });

  it("rejects nested values and __proto__", () => {
    expect(() => parseStrapiQuery(qs("a[b]=1"))).toThrow(StrapiQueryError);
    expect(() => parseStrapiQuery(qs("__proto__=1"))).toThrow(StrapiQueryError);
    expect(() => parseStrapiQuery(qs("_where[__proto__][x]=1"))).toThrow(StrapiQueryError);
  });

  it("errors are typed", () => {
    expect(codeOf("$where=1")).toBe("FORBIDDEN_KEY");
  });

  it("allowFields whitelist covers filters, _where, _or and sort", () => {
    const options = { allowFields: ["name", "profile", "id"] };
    expect(filterOf("name=a&profile.age_gt=3&id=1", options)).toEqual({
      name: "a",
      "profile.age": { $gt: "3" },
      _id: "1",
    });
    for (const q of [
      "secret=1",
      "_where[secret_in]=1",
      "_where[_or][0][secret]=1",
      "_sort=secret:asc",
      "secret_null=true",
    ]) {
      expect(() => parseStrapiQuery(qs(q), options), q).toThrow(StrapiQueryError);
    }
    expect(codeOf("secret=1", options)).toBe("FORBIDDEN_FIELD");
  });

  it("escapes regex metacharacters", () => {
    expect(filterOf("n_contains=.*")).toEqual({ n: { $regex: String.raw`\.\*`, $options: "i" } });
    const f = filterOf("n_ncontains=(a|b)%2B");
    expect(f).toEqual({ n: { $not: /\(a\|b\)\+/i } });
  });
});
