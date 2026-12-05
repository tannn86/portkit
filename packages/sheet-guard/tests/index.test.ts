import { describe, expect, it } from "vite-plus/test";

import {
  escapeCsvField,
  isDangerous,
  sanitizeCell,
  sanitizeRow,
  sanitizeText,
  toCsv,
} from "../src/index.ts";

describe("sanitizeText", () => {
  it.each(["=1+1", "+SUM(A1)", "-2+3*cmd|' /C calc'!A0", "@SUM(A1)", "\t=1", "\r=1", "＝1+1"])(
    "prefixes %j",
    (v) => {
      expect(isDangerous(v)).toBe(true);
      expect(sanitizeText(v)).toBe(`'${v}`);
    },
  );

  it.each(["An", "-5", "+84 912 345 678", "1.000,50", "(028) 3822", "", "a=b", "3-4"])(
    "keeps %j",
    (v) => {
      expect(sanitizeText(v)).toBe(v);
    },
  );

  it("supports custom prefix, triggers and strict numbers", () => {
    expect(sanitizeText("=1", { prefix: " " })).toBe(" =1");
    expect(sanitizeText("|x", { triggers: ["|"] })).toBe("'|x");
    expect(sanitizeText("-5", { allowNumberLike: false })).toBe("'-5");
  });
});

describe("sanitizeCell / sanitizeRow", () => {
  it("only touches strings", () => {
    const d = new Date(0);
    expect(sanitizeCell(-5)).toBe(-5);
    expect(sanitizeCell(d)).toBe(d);
    expect(sanitizeCell(null)).toBeNull();
    expect(sanitizeRow({ a: "=x", b: 1, c: "ok" })).toEqual({ a: "'=x", b: 1, c: "ok" });
  });
});

describe("toCsv", () => {
  it("quotes per RFC 4180 and sanitizes text cells", () => {
    const csv = toCsv(
      [
        {
          name: 'Nguyen "An"',
          note: '=HYPERLINK("http://x")',
          amount: -5,
          at: new Date("2026-12-05T00:00:00Z"),
        },
        { name: "a,b", note: "line1\nline2", amount: 10, at: null },
      ],
      [
        { header: "Name", value: "name" },
        { header: "Note", value: "note" },
        { header: "Amount", value: "amount" },
        { header: "At", value: (r) => r.at },
      ],
      { bom: false },
    );
    expect(csv.split("\r\n")).toEqual([
      "Name,Note,Amount,At",
      '"Nguyen ""An""","\'=HYPERLINK(""http://x"")",-5,2026-12-05T00:00:00.000Z',
      '"a,b","line1\nline2",10,',
    ]);
  });

  it("adds a BOM by default", () => {
    expect(toCsv([], [{ header: "x", value: "x" }]).startsWith("﻿")).toBe(true);
  });

  it("escapes with a custom delimiter", () => {
    expect(escapeCsvField("a;b", ";")).toBe('"a;b"');
    expect(escapeCsvField("a,b", ";")).toBe("a,b");
  });
});
