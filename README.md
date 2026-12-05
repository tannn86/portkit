# portkit

Small, typed tools for moving a Node.js API off **Strapi v3** and **Mongoose** onto the **MongoDB native driver**, plus guards for spreadsheet exports.

| Package                                          | What it does                                                                                                                                                                      |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@portkit/mongo`](packages/mongo)               | Explicit replacements for what Mongoose did implicitly: zod codecs for ObjectId and Date, subdocument `_id`, `_id` to `id` serializer, populate, timestamps, zod to `$jsonSchema` |
| [`@portkit/strapi-query`](packages/strapi-query) | Turns Strapi v3 REST query parameters (`_limit`, `_sort`, `_where`, `field_in`, `_contains`, ...) into a MongoDB query, so the old API contract keeps working during a migration  |
| [`@portkit/sheet-guard`](packages/sheet-guard)   | Formula (CSV) injection guard for Excel and CSV exports, plus RFC 4180 CSV writing                                                                                                |

Each package is ESM, written in TypeScript, and has no runtime dependencies beyond its peers (`mongodb` and `zod` for `@portkit/mongo`).

## Development

Requires Node 22.18+ and pnpm. The toolchain is [Vite+](https://viteplus.dev) (`vp`): Oxlint, Oxfmt, Vitest and `vp pack`.

```sh
pnpm install
pnpm ready      # check + test + build every package
```

## License

MIT
