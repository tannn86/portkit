/**
 * Guards spreadsheet exports against formula injection (also called CSV injection), following the OWASP "CSV Injection"
 * guidance: a text cell that starts with a formula trigger gets a leading single quote, so Excel, LibreOffice and Google
 * Sheets show it as text instead of running it.
 */

/** OWASP triggers plus their full-width forms, which some spreadsheet locales also treat as formula starts. */
const DEFAULT_TRIGGERS = ["=", "+", "-", "@", "\t", "\r", "＝", "＋", "－", "＠"];

/** Plain numbers and phone numbers (`-5`, `+84 912 345 678`, `1.000,50`, `(028) 3822`) cannot carry a formula. */
const NUMBER_LIKE = /^[+-]?[\d\s.,()]+$/;

export type SanitizeOptions = {
  /** Characters that start a formula. Default: `= + - @`, tab, carriage return and their full-width forms. */
  triggers?: ReadonlyArray<string>;
  /** Text put in front of a dangerous value. Default `'`. */
  prefix?: string;
  /** Leave number-like text such as `-5` or `+84 912 345 678` untouched. Default `true`. */
  allowNumberLike?: boolean;
};

/** True when `value` would be read as a formula by a spreadsheet application. */
export function isDangerous(value: string, options: SanitizeOptions = {}): boolean {
  const { triggers = DEFAULT_TRIGGERS, allowNumberLike = true } = options;
  const first = value.charAt(0);
  if (!first || !triggers.includes(first)) {
    return false;
  }
  return !(allowNumberLike && NUMBER_LIKE.test(value));
}

/** Returns `value` with a leading `'` when it would run as a formula, otherwise unchanged. */
export function sanitizeText(value: string, options: SanitizeOptions = {}): string {
  return isDangerous(value, options) ? `${options.prefix ?? "'"}${value}` : value;
}

/** Applies {@link sanitizeText} to strings and returns numbers, dates, booleans and nullish values unchanged. */
export function sanitizeCell<T>(value: T, options?: SanitizeOptions): T {
  return (typeof value === "string" ? sanitizeText(value, options) : value) as T;
}

/** Sanitizes every string value of a row object (shallow) and returns a new object. */
export function sanitizeRow<T extends Record<string, unknown>>(
  row: T,
  options?: SanitizeOptions,
): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = sanitizeCell(value, options);
  }
  return out as T;
}

export type CsvColumn<Row> = {
  header: string;
  /** Property name or a function that returns the cell value. */
  value: keyof Row | ((row: Row) => unknown);
};

export type CsvOptions = SanitizeOptions & {
  /** Default `,`. */
  delimiter?: string;
  /** Default `\r\n` (RFC 4180). */
  newline?: string;
  /** Prepend a UTF-8 byte order mark so Excel opens non-ASCII text correctly. Default `true`. */
  bom?: boolean;
  /** Formats Date cells. Default: ISO 8601. */
  formatDate?: (date: Date) => string;
};

function cellText(value: unknown, formatDate: (date: Date) => string): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (value instanceof Date) {
    return formatDate(value);
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return value.toString();
  }
  return JSON.stringify(value) ?? "";
}

/** Quotes a CSV field per RFC 4180 when it contains the delimiter, a quote or a line break. */
export function escapeCsvField(text: string, delimiter = ","): string {
  return text.includes(delimiter) || /["\r\n]/.test(text)
    ? `"${text.replaceAll('"', '""')}"`
    : text;
}

/** Builds a CSV string from rows. Text cells are sanitized against formula injection, and fields are quoted per RFC 4180. */
export function toCsv<Row>(
  rows: ReadonlyArray<Row>,
  columns: ReadonlyArray<CsvColumn<Row>>,
  options: CsvOptions = {},
): string {
  const {
    delimiter = ",",
    newline = "\r\n",
    bom = true,
    formatDate = (d) => d.toISOString(),
  } = options;
  const line = (cells: Array<string>) =>
    cells.map((c) => escapeCsvField(c, delimiter)).join(delimiter);
  const lines = [line(columns.map((c) => sanitizeText(c.header, options)))];
  for (const row of rows) {
    lines.push(
      line(
        columns.map((c) => {
          const raw = typeof c.value === "function" ? c.value(row) : row[c.value];
          const text = cellText(raw, formatDate);
          return typeof raw === "string" ? sanitizeText(text, options) : text;
        }),
      ),
    );
  }
  return `${bom ? "﻿" : ""}${lines.join(newline)}`;
}
