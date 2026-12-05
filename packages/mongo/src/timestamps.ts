export interface TimestampNames {
  createdAt?: string;
  updatedAt?: string;
}

export interface UpdateTimestampOptions extends TimestampNames {
  /** The update will be run with `upsert: true`: also set `createdAt` via `$setOnInsert`. */
  upsert?: boolean;
}

type Doc = Record<string, unknown>;

/** Return a copy of `doc` with `createdAt` / `updatedAt` set (existing values are kept). */
export function withCreateTimestamps<T extends object>(
  doc: T,
  now: Date = new Date(),
  names: TimestampNames = {},
): T & Record<string, Date> {
  const createdAt = names.createdAt ?? "createdAt";
  const updatedAt = names.updatedAt ?? "updatedAt";
  const out = { ...doc } as Doc;
  if (out[createdAt] === undefined) {
    out[createdAt] = now;
  }
  if (out[updatedAt] === undefined) {
    out[updatedAt] = now;
  }
  return out as T & Record<string, Date>;
}

function touches(update: Doc, path: string): boolean {
  for (const [op, body] of Object.entries(update)) {
    if (!op.startsWith("$") || typeof body !== "object" || body === null) {
      continue;
    }
    for (const key of Object.keys(body)) {
      if (key === path || key.startsWith(`${path}.`) || path.startsWith(`${key}.`)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Return a copy of an update document (operator form) with `updatedAt` merged into `$set`,
 * and with `upsert: true` also `createdAt` in `$setOnInsert`. A field the update already
 * touches in any operator is left alone, to avoid MongoDB path conflicts.
 */
export function withUpdateTimestamps<U extends object>(
  update: U,
  now: Date = new Date(),
  options: UpdateTimestampOptions = {},
): U {
  if (Array.isArray(update)) {
    throw new TypeError("withUpdateTimestamps does not support aggregation pipeline updates");
  }
  const src = update as Doc;
  const keys = Object.keys(src);
  if (keys.length > 0 && !keys.every((k) => k.startsWith("$"))) {
    throw new TypeError("withUpdateTimestamps expects an update with operators ($set, ...)");
  }
  const createdAt = options.createdAt ?? "createdAt";
  const updatedAt = options.updatedAt ?? "updatedAt";
  const out: Doc = { ...src };
  if (!touches(src, updatedAt)) {
    out.$set = { ...(src.$set as Doc | undefined), [updatedAt]: now };
  }
  if (options.upsert && !touches(src, createdAt)) {
    out.$setOnInsert = { ...(src.$setOnInsert as Doc | undefined), [createdAt]: now };
  }
  return out as U;
}
