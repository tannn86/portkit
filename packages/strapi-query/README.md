# @portkit/strapi-query

Translate Strapi v3 REST query parameters into a MongoDB query.

Porting a Strapi v3 (mongoose connector) API to a new stack, for example Hono and the native MongoDB driver, usually means the frontend keeps sending `?_limit=20&_sort=name:ASC&age_gte=18&_where[_or][0][a]=1`. This package keeps that contract alive while the frontend migrates. It follows Strapi v3.5 semantics, has zero runtime dependencies and does not import `mongodb`.

## Install

```sh
pnpm add @portkit/strapi-query
```

## Usage

```ts
import { Hono } from "hono";
import { MongoClient, ObjectId } from "mongodb";
import { parseStrapiQuery, StrapiQueryError } from "@portkit/strapi-query";

const users = new MongoClient(process.env.MONGO_URL!).db("app").collection("users");
const app = new Hono();

app.get("/users", async (c) => {
  try {
    const { filter, sort, skip, limit } = parseStrapiQuery(new URL(c.req.url).searchParams, {
      defaultLimit: 100,
      maxLimit: 500,
      allowFields: ["name", "age", "active", "createdAt", "id"],
      fields: { age: "number", active: "boolean", createdAt: "date" },
      toObjectId: (s) => new ObjectId(s),
    });
    return c.json(
      await users
        .find(filter)
        .sort(sort ?? {})
        .skip(skip ?? 0)
        .limit(limit ?? 0)
        .toArray(),
    );
  } catch (error) {
    if (error instanceof StrapiQueryError) return c.json({ error: error.message }, 400);
    throw error;
  }
});
```

`parseStrapiQuery` accepts a `URLSearchParams` (repeated keys and bracket notation such as `_where[0][age_gte]=18`) or an already parsed object (flat, or nested like `qs` output).

Full-text `_q` is returned as `q`. Build the filter yourself with `qToFilter(q, ["name", "email"])`, which gives an `$or` of escaped, case-insensitive regexes, and combine it with `filter` using `$and`.

## Operators

The operator is a suffix of the field name (`age_gte=18`). Without a suffix, or with `_eq`, the field is compared for equality.

| Param                 | MongoDB                                          |
| --------------------- | ------------------------------------------------ |
| `f=v`, `f_eq=v`       | `{ f: v }`                                       |
| `f_ne`                | `{ f: { $ne: v } }`                              |
| `f_lt`, `f_lte`       | `$lt`, `$lte`                                    |
| `f_gt`, `f_gte`       | `$gt`, `$gte`                                    |
| `f_in`, `f_nin`       | `$in`, `$nin` (repeat the key or use `[0]`)      |
| `f_contains`          | `{ $regex: escaped, $options: "i" }`             |
| `f_containss`         | `{ $regex: escaped }` (case-sensitive)           |
| `f_ncontains`         | `{ $not: /escaped/i }`                           |
| `f_ncontainss`        | `{ $not: /escaped/ }`                            |
| `f_null=true`         | `{ f: { $eq: null } }` (null or missing)         |
| `f_null=false`        | `{ f: { $ne: null } }`                           |
| `_where[...]`         | object = AND, array = AND of items               |
| `_where[_or][0][a]=1` | `$or` of groups (keys inside a group are AND-ed) |
| `_sort=a:ASC,b:desc`  | `{ a: 1, b: -1 }` (`a` alone is ascending)       |
| `_start=n`            | `skip`                                           |
| `_limit=n`            | `limit` (`-1` = no limit, default 100)           |
| `_q=text`             | returned as `q`                                  |

Notes: `id` maps to `_id`; dotted paths (`address.city_in`) pass through; `_publicationState` is ignored. A suffix that is not an operator stays part of the field name (`first_name=x` filters `first_name`). `_exists` is not a Strapi v3 operator, so it is not supported.

## Casting

Query-string values are strings. Strapi casts them with the model schema; here you describe the fields you care about:

- `fields: { age: "number", active: "boolean", createdAt: "date", owner: "objectId" }`
- `toObjectId: (s) => new ObjectId(s)` is needed for `objectId` fields. With it set, 24-char hex strings on untyped fields (including `_id`) are converted too, like Strapi does. Disable with `autoObjectId: false`.
- `cast: (field, value) => unknown` runs first for every string value; return `undefined` to fall back to the built-in casting.

Unknown fields stay strings. Invalid typed values throw `StrapiQueryError` with code `INVALID_VALUE`.

## Security

- Any key starting with `$` (at any depth, including inside `_where`, `_or`, dotted paths and `_sort`) is rejected, as is `__proto__`. Callers cannot inject `$where` or `$expr`.
- Nested object values such as `a[b]=1` are rejected, so `a[$ne]=1` cannot become an operator.
- Regex input of the `contains` family is escaped.
- `allowFields` is a whitelist for filters and sorting. A dotted path is allowed when it or a parent is listed. Anything else throws `FORBIDDEN_FIELD`.
- `maxLimit` caps `_limit`, and also replaces `-1` and `0` (Mongo treats `limit(0)` as unlimited).
- Errors are `StrapiQueryError` with `code` (`INVALID_PARAM`, `INVALID_VALUE`, `FORBIDDEN_KEY`, `FORBIDDEN_FIELD`, `MISSING_OPTION`) and `field`.

## Differences from Strapi v3

- `contains` values are regex-escaped. Strapi passes them to `$regex` raw, which allows regex injection and ReDoS.
- `f_null=false` works. Strapi checks the truthiness of the raw string, so `"false"` behaves like `true`.
- `_q` is not executed, it is returned. Strapi searches all string attributes of the model.
- No relation filtering or population (`author.name_eq` is passed to Mongo as a plain dotted path), and no `_publicationState`.
- `_sort=` (empty) is ignored instead of throwing. `_limit=0` is passed through like Strapi unless `maxLimit` is set.
- Same as Strapi: a repeated key with a non-`in` operator becomes an `$or` of the values, and the default limit is 100.
- Clauses are merged into a flat filter when they do not collide, otherwise wrapped in `$and`. Strapi always emits `$and`.

## License

MIT
