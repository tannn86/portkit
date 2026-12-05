/**
 * @portkit/strapi-query
 *
 * Translate Strapi v3 REST query parameters (`_limit`, `_sort`, `_where`,
 * `field_gte`, `field_contains`, ...) into a MongoDB filter, sort, skip and
 * limit. Zero runtime dependencies; works with the native MongoDB driver.
 */

/** Built-in value types that query-string values can be cast to. */
export type FieldType = "string" | "number" | "boolean" | "date" | "objectId";

/** A plain MongoDB filter document. */
export type MongoFilter = Record<string, unknown>;

/** Machine-readable reason of a {@link StrapiQueryError}. */
export type StrapiQueryErrorCode =
  | "INVALID_PARAM"
  | "INVALID_VALUE"
  | "FORBIDDEN_KEY"
  | "FORBIDDEN_FIELD"
  | "MISSING_OPTION";

/** Options of {@link parseStrapiQuery}. */
export interface StrapiQueryOptions {
  /** Limit used when `_limit` is absent. Strapi default is `100`. `-1` means no limit. */
  defaultLimit?: number;
  /** Upper bound for the returned `limit`. Also caps `_limit=-1` and `_limit=0`. */
  maxLimit?: number;
  /** Built-in casting per field (dotted path, `id` and `_id` are interchangeable). */
  fields?: Record<string, FieldType>;
  /**
   * Custom cast hook, called with the Mongo field name (`id` becomes `_id`) and the raw
   * string value. Return `undefined` to fall back to the built-in casting.
   */
  cast?: (field: string, value: string) => unknown;
  /** Builds an ObjectId from a string. Required for the `objectId` field type. */
  toObjectId?: (value: string) => unknown;
  /**
   * With `toObjectId` set, convert any 24-char hex string of an untyped field to an
   * ObjectId, like Strapi does. Defaults to `true`. Fields typed `string` are never converted.
   */
  autoObjectId?: boolean;
  /**
   * Whitelist of filterable and sortable fields. A dotted path is allowed when it, or one of
   * its parent paths, is listed. Anything else throws {@link StrapiQueryError}.
   */
  allowFields?: Array<string>;
}

/** Result of {@link parseStrapiQuery}. */
export interface ParsedStrapiQuery {
  /** MongoDB filter, `{}` when there are no conditions. */
  filter: MongoFilter;
  /** Sort document for `cursor.sort()`. */
  sort?: Record<string, 1 | -1>;
  /** Number of documents to skip (`_start`). */
  skip?: number;
  /** Maximum number of documents. `undefined` means no limit. */
  limit?: number;
  /** Raw `_q` search string. Full-text search is left to the caller, see {@link qToFilter}. */
  q?: string;
}

/** Error thrown for invalid, forbidden or malicious query input. */
export class StrapiQueryError extends Error {
  /** Machine-readable reason. */
  code: StrapiQueryErrorCode;
  /** Offending field or parameter name, when known. */
  field: string | undefined;

  constructor(code: StrapiQueryErrorCode, message: string, field?: string) {
    super(message);
    this.name = "StrapiQueryError";
    this.code = code;
    this.field = field;
  }
}

type Dict = Record<string, unknown>;

const OPERATORS = new Set([
  "eq",
  "ne",
  "in",
  "nin",
  "contains",
  "ncontains",
  "containss",
  "ncontainss",
  "lt",
  "lte",
  "gt",
  "gte",
  "null",
]);
const RESERVED = new Set(["_sort", "_start", "_limit", "_where", "_q", "_publicationState"]);
const MAX_DEPTH = 10;
const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;

function fail(code: StrapiQueryErrorCode, message: string, field?: string): never {
  throw new StrapiQueryError(code, message, field);
}

function newDict(): Dict {
  return { __proto__: null };
}

function isPlainObject(value: unknown): value is Dict {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function escapeRegExp(value: string): string {
  return value.replaceAll(/[\\^$.*+?()[\]{}|\-/]/g, String.raw`\$&`);
}

// ---------------------------------------------------------------------------
// Input normalisation (URLSearchParams / flat object / qs-like object)
// ---------------------------------------------------------------------------

function mergeValue(existing: unknown, next: unknown): unknown {
  if (existing === undefined) {
    return next;
  }
  if (Array.isArray(existing)) {
    const list: Array<unknown> = existing;
    return list.concat(Array.isArray(next) ? next : [next]);
  }
  const tail: Array<unknown> = Array.isArray(next) ? next : [next];
  return [existing, ...tail];
}

function splitBracketKey(key: string): Array<string> | undefined {
  const open = key.indexOf("[");
  if (open <= 0) {
    return undefined;
  }
  const segments = [key.slice(0, open)];
  let i = open;
  while (i < key.length) {
    if (key[i] !== "[") {
      return undefined;
    }
    const close = key.indexOf("]", i);
    if (close === -1) {
      return undefined;
    }
    segments.push(key.slice(i + 1, close));
    i = close + 1;
  }
  return segments;
}

function setPath(root: Dict, segments: Array<string>, value: unknown, key: string): void {
  if (segments.length > MAX_DEPTH) {
    fail("INVALID_PARAM", `Query key nested deeper than ${MAX_DEPTH} levels`, key);
  }
  let node = root;
  for (let i = 0; i < segments.length; i++) {
    let seg = segments[i] ?? "";
    if (seg === "") {
      seg = String(Object.keys(node).length);
    } // `a[]=x` pushes
    if (i === segments.length - 1) {
      node[seg] = mergeValue(node[seg], value);
      return;
    }
    let next = node[seg];
    if (!isPlainObject(next)) {
      next = newDict();
      node[seg] = next;
    }
    if (isPlainObject(next)) {
      node = next;
    }
  }
}

function isSearchParams(
  value: URLSearchParams | Record<string, unknown>,
): value is URLSearchParams {
  return Object.prototype.toString.call(value) === "[object URLSearchParams]";
}

function normalizeInput(input: URLSearchParams | Record<string, unknown>): Dict {
  const root = newDict();
  const entries: Iterable<[string, unknown]> = isSearchParams(input)
    ? input.entries()
    : Object.entries(input);
  for (const [key, value] of entries) {
    const segments = splitBracketKey(key);
    if (segments) {
      setPath(root, segments, value, key);
    } else {
      root[key] = mergeValue(root[key], value);
    }
  }
  return root;
}

/** Arrays, and objects whose keys are all digits (`a[0]=..` or qs overflow), become lists. */
function asList(value: unknown): Array<unknown> | undefined {
  if (Array.isArray(value)) {
    const list: Array<unknown> = value;
    return list;
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length > 0 && keys.every((k) => /^\d+$/.test(k))) {
      return keys.sort((a, b) => Number(a) - Number(b)).map((k) => value[k]);
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Fields and values
// ---------------------------------------------------------------------------

interface Ctx {
  options: StrapiQueryOptions;
  allowed: Set<string> | undefined;
}

function isAllowed(ctx: Ctx, path: string): boolean {
  if (!ctx.allowed) {
    return true;
  }
  const parts = path.split(".");
  for (let i = parts.length; i > 0; i--) {
    if (ctx.allowed.has(parts.slice(0, i).join("."))) {
      return true;
    }
  }
  return false;
}

/** Validates a requested field and returns `[mongoField, requestedField]`. */
function resolveField(ctx: Ctx, raw: string): [string, string] {
  if (raw === "") {
    fail("INVALID_PARAM", "Empty field name", raw);
  }
  for (const seg of raw.split(".")) {
    if (seg.startsWith("$") || seg === "__proto__") {
      fail("FORBIDDEN_KEY", `Field "${raw}" is not allowed`, raw);
    }
  }
  const mongo = raw === "id" ? "_id" : raw;
  if (!isAllowed(ctx, raw) && !isAllowed(ctx, mongo)) {
    fail("FORBIDDEN_FIELD", `Field "${raw}" is not allowed`, raw);
  }
  return [mongo, raw];
}

function castString(ctx: Ctx, mongo: string, raw: string, value: string): unknown {
  const { options } = ctx;
  const hooked = options.cast?.(mongo, value);
  if (hooked !== undefined) {
    return hooked;
  }
  const type =
    options.fields?.[mongo] ??
    options.fields?.[raw] ??
    options.fields?.[raw === "_id" ? "id" : raw];
  switch (type) {
    case "string":
      return value;
    case "number": {
      const n = Number(value);
      if (value.trim() === "" || !Number.isFinite(n)) {
        fail("INVALID_VALUE", `Field "${raw}" expects a number`, raw);
      }
      return n;
    }
    case "boolean":
      if (value === "true") {
        return true;
      }
      if (value === "false") {
        return false;
      }
      return fail("INVALID_VALUE", `Field "${raw}" expects true or false`, raw);
    case "date": {
      const d = new Date(/^-?\d+$/.test(value) ? Number(value) : value);
      if (Number.isNaN(d.getTime())) {
        fail("INVALID_VALUE", `Field "${raw}" expects a date`, raw);
      }
      return d;
    }
    case "objectId": {
      if (!options.toObjectId) {
        fail(
          "MISSING_OPTION",
          `Field "${raw}" is typed objectId but options.toObjectId is missing`,
          raw,
        );
      }
      try {
        return options.toObjectId(value);
      } catch {
        return fail("INVALID_VALUE", `Field "${raw}" expects an ObjectId`, raw);
      }
    }
    default:
      if (options.toObjectId && options.autoObjectId !== false && OBJECT_ID_RE.test(value)) {
        return options.toObjectId(value);
      }
      return value;
  }
}

function castScalar(ctx: Ctx, mongo: string, raw: string, value: unknown): unknown {
  if (typeof value === "string") {
    return castString(ctx, mongo, raw, value);
  }
  if (Array.isArray(value) || isPlainObject(value)) {
    fail("INVALID_VALUE", `Field "${raw}" received a nested value`, raw);
  }
  return value;
}

// ---------------------------------------------------------------------------
// _where
// ---------------------------------------------------------------------------

function isOperatorObject(value: unknown): value is Dict {
  if (!isPlainObject(value)) {
    return false;
  }
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every((k) => k.startsWith("$"));
}

/** Combine AND-ed fragments into one document, falling back to `$and` on conflicts. */
function combine(fragments: Array<MongoFilter>): MongoFilter {
  if (fragments.length === 1) {
    return fragments[0] ?? {};
  }
  const out: MongoFilter = {};
  for (const fragment of fragments) {
    for (const [key, value] of Object.entries(fragment)) {
      if (!Object.hasOwn(out, key)) {
        out[key] = value;
        continue;
      }
      const prev = out[key];
      if (
        isOperatorObject(prev) &&
        isOperatorObject(value) &&
        Object.keys(value).every((k) => !Object.hasOwn(prev, k))
      ) {
        out[key] = { ...prev, ...value };
        continue;
      }
      return { $and: fragments };
    }
  }
  return out;
}

function buildClause(
  ctx: Ctx,
  op: string,
  mongo: string,
  raw: string,
  value: unknown,
): MongoFilter | undefined {
  if (op === "in" || op === "nin") {
    const list = asList(value) ?? [value];
    const values = list.map((v) => castScalar(ctx, mongo, raw, v));
    return { [mongo]: { [op === "in" ? "$in" : "$nin"]: values } };
  }
  const list = asList(value);
  if (list) {
    const parts = list
      .map((v) => buildClause(ctx, op, mongo, raw, v))
      .filter((c): c is MongoFilter => c !== undefined);
    if (parts.length === 0) {
      return undefined;
    }
    return parts.length === 1 ? parts[0] : { $or: parts };
  }
  if (isPlainObject(value)) {
    fail("INVALID_VALUE", `Field "${raw}" received a nested value`, raw);
  }

  switch (op) {
    case "eq":
      return { [mongo]: castScalar(ctx, mongo, raw, value) };
    case "ne":
    case "lt":
    case "lte":
    case "gt":
    case "gte":
      return { [mongo]: { [`$${op}`]: castScalar(ctx, mongo, raw, value) } };
    case "contains":
      return { [mongo]: { $regex: escapeRegExp(String(value)), $options: "i" } };
    case "containss":
      return { [mongo]: { $regex: escapeRegExp(String(value)) } };
    case "ncontains":
      return { [mongo]: { $not: new RegExp(escapeRegExp(String(value)), "i") } };
    case "ncontainss":
      return { [mongo]: { $not: new RegExp(escapeRegExp(String(value))) } };
    case "null": {
      const truthy = !(value === false || value === "false" || value === "0" || value === 0);
      return { [mongo]: truthy ? { $eq: null } : { $ne: null } };
    }
    default:
      return fail("INVALID_PARAM", `Unsupported operator "${op}"`, raw);
  }
}

function splitClauseKey(key: string): [string, string] {
  const idx = key.lastIndexOf("_");
  if (idx === -1) {
    return [key, "eq"];
  }
  const op = key.slice(idx + 1);
  if (!OPERATORS.has(op)) {
    return [key, "eq"];
  }
  return [key.slice(0, idx), op];
}

function convertWhere(ctx: Ctx, node: unknown): Array<MongoFilter> {
  const list = asList(node);
  if (list) {
    return list.flatMap((item) => convertWhere(ctx, item));
  }
  if (!isPlainObject(node)) {
    fail("INVALID_PARAM", "_where must be an object or an array of objects");
  }

  const out: Array<MongoFilter> = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === "_or") {
      const groups = (asList(value) ?? [value]).map((group) => {
        if (!isPlainObject(group) && !asList(group)) {
          fail("INVALID_PARAM", "_or expects a list of condition groups", key);
        }
        return convertWhere(ctx, group);
      });
      const nonEmpty = groups.filter((g) => g.length > 0).map(combine);
      if (nonEmpty.length > 0) {
        out.push({ $or: nonEmpty });
      }
      continue;
    }
    const [fieldName, op] = splitClauseKey(key);
    const [mongo, raw] = resolveField(ctx, fieldName);
    const clause = buildClause(ctx, op, mongo, raw, value);
    if (clause) {
      out.push(clause);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// _sort / _start / _limit / _q
// ---------------------------------------------------------------------------

function scalarParam(name: string, value: unknown): string | number {
  if (Array.isArray(value) || isPlainObject(value) || value === null || value === undefined) {
    fail("INVALID_PARAM", `${name} must be a single value`, name);
  }
  if (typeof value === "string" || typeof value === "number") {
    return value;
  }
  return fail("INVALID_PARAM", `${name} must be a single value`, name);
}

function toInteger(name: string, value: unknown): number {
  const v = scalarParam(name, value);
  const n = typeof v === "number" ? v : /^[+-]?\d+$/.test(v.trim()) ? Number(v) : Number.NaN;
  if (!Number.isSafeInteger(n)) {
    fail("INVALID_PARAM", `${name} must be an integer`, name);
  }
  return n;
}

function parseSort(ctx: Ctx, value: unknown): Record<string, 1 | -1> | undefined {
  const parts = (asList(value) ?? [value]).map((v) => String(scalarParam("_sort", v)));
  const sort: Record<string, 1 | -1> = {};
  for (const chunk of parts.join(",").split(",")) {
    if (chunk.trim() === "" && parts.join(",").trim() === "") {
      return undefined;
    }
    const pieces = chunk.split(":");
    if (pieces.length > 2) {
      fail("INVALID_PARAM", `Invalid _sort entry "${chunk}"`, "_sort");
    }
    const [fieldName = "", dir = "asc"] = pieces.map((p) => p.trim());
    const [mongo] = resolveField(ctx, fieldName);
    const lower = dir.toLowerCase();
    if (lower !== "asc" && lower !== "desc") {
      fail("INVALID_PARAM", "Sort order can only be asc or desc", "_sort");
    }
    sort[mongo] = lower === "asc" ? 1 : -1;
  }
  return sort;
}

/**
 * Build a filter matching `q` (case-insensitive, regex-escaped) in any of `fields`.
 * Useful to implement Strapi's `_q` parameter yourself.
 *
 * @example
 * qToFilter("john", ["name", "email"]);
 * // { $or: [{ name: { $regex: "john", $options: "i" } }, { email: ... }] }
 */
export function qToFilter(q: string, fields: Array<string>): MongoFilter {
  if (fields.length === 0) {
    fail("INVALID_PARAM", "qToFilter needs at least one field");
  }
  const regex = escapeRegExp(q);
  return {
    $or: fields.map((field) => {
      for (const seg of field.split(".")) {
        if (seg.startsWith("$") || seg === "__proto__") {
          fail("FORBIDDEN_KEY", `Field "${field}" is not allowed`, field);
        }
      }
      return { [field]: { $regex: regex, $options: "i" } };
    }),
  };
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Parse Strapi v3 REST query parameters into MongoDB query parts.
 *
 * Accepts a `URLSearchParams` (repeated keys and bracket notation such as
 * `_where[0][age_gte]=18` or `_where[_or][0][a]=1` are understood) or an
 * already parsed object (flat, or nested like `qs` output).
 *
 * @throws {StrapiQueryError} on invalid values, `$`-prefixed keys or fields outside `allowFields`.
 *
 * @example
 * const { filter, sort, skip, limit } = parseStrapiQuery(new URL(url).searchParams);
 * const docs = await collection.find(filter).sort(sort ?? {}).skip(skip ?? 0).limit(limit ?? 0).toArray();
 */
export function parseStrapiQuery(
  input: URLSearchParams | Record<string, unknown>,
  options: StrapiQueryOptions = {},
): ParsedStrapiQuery {
  const ctx: Ctx = {
    options,
    allowed: options.allowFields ? new Set(options.allowFields) : undefined,
  };
  const params = normalizeInput(input);
  const result: ParsedStrapiQuery = { filter: {} };

  const rest = newDict();
  for (const [key, value] of Object.entries(params)) {
    if (!RESERVED.has(key)) {
      rest[key] = value;
    }
  }
  const fragments = convertWhere(ctx, rest);
  if (params._where !== undefined) {
    fragments.push(...convertWhere(ctx, params._where));
  }
  if (fragments.length > 0) {
    result.filter = combine(fragments);
  }

  if (params._sort !== undefined) {
    const sort = parseSort(ctx, params._sort);
    if (sort) {
      result.sort = sort;
    }
  }

  if (params._start !== undefined) {
    const start = toInteger("_start", params._start);
    if (start < 0) {
      fail("INVALID_PARAM", "_start must be a non-negative integer", "_start");
    }
    result.skip = start;
  }

  let limit = options.defaultLimit ?? 100;
  if (params._limit !== undefined) {
    limit = toInteger("_limit", params._limit);
    if (limit < -1) {
      fail("INVALID_PARAM", "_limit must be -1 or a non-negative integer", "_limit");
    }
  }
  // Mongo treats limit(0) as "no limit": with maxLimit set, 0 and -1 both fall back to the cap.
  const max = options.maxLimit;
  if (limit === -1 || (limit === 0 && max !== undefined)) {
    if (max !== undefined) {
      result.limit = max;
    }
  } else {
    result.limit = max === undefined ? limit : Math.min(limit, max);
  }

  if (params._q !== undefined) {
    const raw = asList(params._q) ?? [params._q];
    const q = String(scalarParam("_q", raw.at(-1)));
    if (q !== "") {
      result.q = q;
    }
  }

  return result;
}
