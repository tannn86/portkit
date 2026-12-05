# @portkit/sheet-guard

Guard spreadsheet exports against **formula injection** (also called CSV injection). Zero dependencies, works in Node.js and browsers.

A cell such as `=HYPERLINK("http://evil","Click")` or `-2+3+cmd|' /C calc'!A0` typed by a user into your app becomes a live formula when someone opens your export in Excel, LibreOffice or Google Sheets. Following the [OWASP guidance](https://owasp.org/www-community/attacks/CSV_Injection), this package prefixes such text with `'` so it shows as text.

## Install

```sh
npm install @portkit/sheet-guard
```

## Usage

```ts
import { sanitizeText, sanitizeRow, toCsv } from "@portkit/sheet-guard";

sanitizeText("=1+1"); // "'=1+1"
sanitizeText("-5"); // "-5" (number-like text is left alone)
sanitizeText("+84 912 345 678"); // unchanged

// With any xlsx writer (exceljs, write-excel-file, SheetJS, ...): sanitize text cells before writing.
const safeRows = rows.map((row) => sanitizeRow(row));

// CSV: quoted per RFC 4180, text cells sanitized, UTF-8 BOM for Excel.
const csv = toCsv(rows, [
  { header: "Name", value: "name" },
  { header: "Amount", value: (r) => r.amount },
]);
```

## API

| Function                           | Description                                             |
| ---------------------------------- | ------------------------------------------------------- |
| `isDangerous(value, options?)`     | `true` when the text would start a formula              |
| `sanitizeText(value, options?)`    | Prefixes dangerous text, otherwise returns it unchanged |
| `sanitizeCell(value, options?)`    | Same for any value; only strings are touched            |
| `sanitizeRow(row, options?)`       | Shallow copy of an object with every string sanitized   |
| `escapeCsvField(text, delimiter?)` | RFC 4180 quoting                                        |
| `toCsv(rows, columns, options?)`   | Builds a CSV string (sanitized, quoted, BOM by default) |

Options: `triggers` (default `= + - @`, tab, carriage return and their full-width forms), `prefix` (default `'`), `allowNumberLike` (default `true`). `toCsv` also takes `delimiter`, `newline`, `bom` and `formatDate`.

## Notes

- Writing a value as a text (string) cell in `.xlsx` already stops it from running as a formula in that file. The guard matters when the data is saved again as CSV, copied into another sheet, or exported as CSV directly, so apply it to every export of user-entered text.
- Never sanitize data you store; sanitize at export time only.

## License

MIT
