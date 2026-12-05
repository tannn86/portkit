import type { z } from "zod";
import { z as zod } from "zod";

export type JsonSchemaNode = Record<string, unknown>;

export interface ValidatorOptions {
  /** Default `"strict"` (MongoDB default). */
  level?: "moderate" | "strict";
  /** Default `"error"` (MongoDB default). */
  action?: "warn" | "error";
}

interface Def {
  type: string;
  // zod keeps its internal definitions untyped; this module reads them per schema type.
  // oxlint-disable-next-line typescript/no-explicit-any
  [key: string]: any;
}

const INT_TYPES = ["int", "long"];
const NUM_TYPES = ["int", "long", "double", "decimal"];
const INT_FORMATS = new Set(["safeint", "int32", "uint32"]);

function checksOf(s: z.core.$ZodType): Array<Def> {
  const checks = (s as unknown as { _zod: { def: { checks?: Array<{ _zod: { def: Def } }> } } })
    ._zod.def.checks;
  return (checks ?? []).map((c) => c._zod.def as unknown as Def & { check: string });
}

function fail(path: string, what: string): never {
  throw new Error(`toMongoJsonSchema: unsupported zod type "${what}" at ${path || "<root>"}`);
}

function withNull(node: JsonSchemaNode): JsonSchemaNode {
  const bson = node.bsonType;
  if (typeof bson === "string") {
    return { ...node, bsonType: bson === "null" ? bson : [bson, "null"] };
  }
  if (Array.isArray(bson)) {
    return { ...node, bsonType: bson.includes("null") ? bson : [...bson, "null"] };
  }
  if (Array.isArray(node.enum)) {
    return { ...node, enum: [...node.enum, null] };
  }
  if (Array.isArray(node.anyOf)) {
    return { ...node, anyOf: [...node.anyOf, { bsonType: "null" }] };
  }
  return { anyOf: [node, { bsonType: "null" }] };
}

function convert(schema: z.core.$ZodType, path: string): JsonSchemaNode {
  let s = schema;
  let nullable = false;
  const done = (node: JsonSchemaNode) => (nullable ? withNull(node) : node);
  for (;;) {
    const meta = zod.globalRegistry.get(s as never) as
      | { bsonType?: string; description?: string }
      | undefined;
    if (meta?.bsonType) {
      return done({ bsonType: meta.bsonType });
    }
    const def = (s as unknown as { _zod: { def: Def } })._zod.def;
    switch (def.type) {
      case "optional":
      case "default":
      case "prefault":
      case "readonly":
      case "nonoptional":
      case "catch":
        s = def.innerType;
        continue;
      case "nullable":
        nullable = true;
        s = def.innerType;
        continue;
      case "pipe": // codecs: the DB side is the output
        s = def.out;
        continue;
      case "string": {
        const node: JsonSchemaNode = { bsonType: "string" };
        for (const c of checksOf(s)) {
          if (c.check === "min_length") {
            node.minLength = c.minimum;
          }
          if (c.check === "max_length") {
            node.maxLength = c.maximum;
          }
        }
        return done(node);
      }
      case "number": {
        const format = (s as unknown as { format?: string }).format;
        const isInt = format !== undefined && INT_FORMATS.has(format);
        const node: JsonSchemaNode = { bsonType: isInt ? INT_TYPES : NUM_TYPES };
        for (const c of checksOf(s)) {
          // Skip the implicit bounds of z.int() / int32.
          if (typeof c.value !== "number" || Math.abs(c.value) >= 2 ** 31 - 1) {
            continue;
          }
          if (c.check === "greater_than") {
            node.minimum = c.value;
            if (!c.inclusive) {
              node.exclusiveMinimum = true;
            }
          }
          if (c.check === "less_than") {
            node.maximum = c.value;
            if (!c.inclusive) {
              node.exclusiveMaximum = true;
            }
          }
        }
        return done(node);
      }
      case "bigint":
        return done({ bsonType: "long" });
      case "boolean":
        return done({ bsonType: "bool" });
      case "date":
        return done({ bsonType: "date" });
      case "null":
        return { bsonType: "null" };
      case "any":
      case "unknown":
        return done({});
      case "array":
        return done({ bsonType: "array", items: convert(def.element, `${path}[]`) });
      case "enum": {
        const values = Object.values(def.entries as Record<string, string | number>);
        return done({ enum: values });
      }
      case "literal":
        return done({ enum: [...(def.values as Array<unknown>)] });
      case "union":
        return done({
          anyOf: (def.options as Array<z.core.$ZodType>).map((o, i) => convert(o, `${path}|${i}`)),
        });
      case "record":
        return done({
          bsonType: "object",
          additionalProperties: convert(def.valueType, `${path}.*`),
        });
      case "object": {
        const shape = def.shape as Record<string, z.core.$ZodType>;
        const properties: Record<string, JsonSchemaNode> = {};
        const required: Array<string> = [];
        for (const [key, value] of Object.entries(shape)) {
          const p = path ? `${path}.${key}` : key;
          properties[key] = convert(value, p);
          if (value._zod.optout !== "optional") {
            required.push(key);
          }
        }
        const node: JsonSchemaNode = { bsonType: "object", properties };
        if (required.length > 0) {
          node.required = required;
        }
        const catchall = def.catchall as z.core.$ZodType | undefined;
        if (catchall) {
          const cdef = (catchall as unknown as { _zod: { def: Def } })._zod.def;
          if (cdef.type === "never") {
            node.additionalProperties = false;
            if (!path && !("_id" in properties)) {
              properties._id = { bsonType: "objectId" };
            }
          } else if (cdef.type !== "unknown" && cdef.type !== "any") {
            node.additionalProperties = convert(catchall, `${path}.*`);
          }
        }
        return done(node);
      }
      default:
        return fail(path, def.type);
    }
  }
}

/**
 * Convert a zod object schema to a MongoDB `$jsonSchema` (BSON types, draft-4 subset).
 * ObjectId fields must use `zObjectId()`. Unsupported zod types throw.
 */
export function toMongoJsonSchema(schema: z.ZodObject): JsonSchemaNode {
  return convert(schema, "");
}

/** Options for `db.createCollection(name, ...)` or the body of a `collMod` command. */
export function collectionValidator(
  schema: z.ZodObject,
  options: ValidatorOptions = {},
): {
  validator: { $jsonSchema: JsonSchemaNode };
  validationLevel: "moderate" | "strict";
  validationAction: "warn" | "error";
} {
  return {
    validator: { $jsonSchema: toMongoJsonSchema(schema) },
    validationLevel: options.level ?? "strict",
    validationAction: options.action ?? "error",
  };
}
