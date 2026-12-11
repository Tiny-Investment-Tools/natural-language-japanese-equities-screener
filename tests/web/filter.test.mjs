import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanFilter, screen, trendHolds, jsonSchema, toHash, fromHash, emptyFilter } from "../../web/filter.js";
import { parseLocally } from "../../web/local-parser.js";

const fields = JSON.parse(readFileSync(new URL("../../data/fields.json", import.meta.url)));

const rows = [
  { code: "1111", name: "Ａ機械", name_en: "A MACHINE", industry: "機械", roe: 0.15, revenue: 2e11, equity_ratio: 0.6,
    dividend_per_share: 40, dividend_per_share_history: [40, 30, 20, 10, 10], net_income_history: [5, 4, 3, 2, 1] },
  { code: "2222", name: "Ｂ銀行", name_en: "B BANK", industry: "銀行業", roe: 0.05, revenue: 5e10, equity_ratio: 0.05,
    dividend_per_share: 10, dividend_per_share_history: [10, 10, 10, 10, 10], net_income_history: [5, -1, 3, 2, 1] },
  { code: "3333", name: "Ｃ", industry: "機械", roe: null, revenue: 9e11 },
];

test("cleanFilter drops unknown fields, ops and sectors", () => {
  const f = cleanFilter({
    conditions: [{ field: "roe", op: ">=", value: 0.1 }, { field: "market_cap", op: ">", value: 1 }, { field: "roe", op: "==", value: 1 }],
    trends: [{ field: "dividend_per_share", direction: "up", years: 9 }, { field: "net_margin", direction: "up", years: 2 }],
    industries: ["機械", "Robots"],
    sort: { field: "nope", order: "desc" },
  }, fields);
  assert.deepEqual(f.conditions, [{ field: "roe", op: ">=", value: 0.1 }]);
  assert.deepEqual(f.trends, [{ field: "dividend_per_share", direction: "up", years: 4 }]);
  assert.deepEqual(f.industries, ["機械"]);
  assert.equal(f.sort, null);
});

test("screen applies conditions, industries, trends, blanks fail, sort", () => {
  const f = { ...emptyFilter(), conditions: [{ field: "roe", op: ">", value: 0.01 }], sort: { field: "roe", order: "asc" } };
  assert.deepEqual(screen(rows, f).map((r) => r.code), ["2222", "1111"]);
  f.industries = ["機械"];
  assert.deepEqual(screen(rows, f).map((r) => r.code), ["1111"]);
  const t = { ...emptyFilter(), trends: [{ field: "dividend_per_share", direction: "up", years: 3 }] };
  assert.deepEqual(screen(rows, t).map((r) => r.code), ["1111"]);
});

test("trend directions", () => {
  assert.equal(trendHolds(rows[0], { field: "dividend_per_share", direction: "up", years: 4 }), false); // 10 -> 10 flat
  assert.equal(trendHolds(rows[0], { field: "dividend_per_share", direction: "up", years: 3 }), true);
  assert.equal(trendHolds(rows[0], { field: "net_income", direction: "positive", years: 5 }), true);
  assert.equal(trendHolds(rows[1], { field: "net_income", direction: "positive", years: 2 }), false);
  assert.equal(trendHolds(rows[2], { field: "net_income", direction: "positive", years: 1 }), false);
});

test("name search matches Japanese, English and code", () => {
  for (const q of ["機械", "a machine", "1111"]) {
    assert.deepEqual(screen(rows, { ...emptyFilter(), name_contains: q }).map((r) => r.code), ["1111"]);
  }
});

test("link round trip", () => {
  const f = cleanFilter({ conditions: [{ field: "roe", op: ">=", value: 0.12 }], industries: ["機械"] }, fields);
  assert.deepEqual(fromHash(toHash(f), fields), f);
  assert.equal(fromHash("#f=%7Bbad", fields), null);
});

test("schema only offers known fields and has no unsupported keywords", () => {
  const s = JSON.stringify(jsonSchema(fields));
  assert.ok(s.includes('"roe"') && !s.includes("market_cap"));
  assert.ok(!/minimum|maximum|minLength|maxLength/.test(s));
});

const cond = (f) => f.conditions.map((c) => `${c.field}${c.op}${+c.value.toPrecision(6)}`).sort();

test("local parser: numbers and units", () => {
  assert.deepEqual(cond(parseLocally("ROE over 12% and revenue above 100bn", fields)), ["revenue>100000000000", "roe>0.12"]);
  assert.deepEqual(cond(parseLocally("equity ratio at least 50", fields)), ["equity_ratio>=0.5"]);
  assert.deepEqual(cond(parseLocally("revenue between 10bn and 50bn", fields)), ["revenue<=50000000000", "revenue>=10000000000"]);
  assert.deepEqual(cond(parseLocally("ROE 10%以上 売上高 1000億円以上", fields)), ["revenue>=100000000000", "roe>=0.1"]);
  assert.deepEqual(cond(parseLocally("p/e under 10", fields)), ["pe_at_fy_end<10"]);
  assert.deepEqual(cond(parseLocally("over 15% operating margin", fields)), ["operating_margin>0.15"]);
});

test("local parser: words, sectors, trends, sort, unsupported", () => {
  const f = parseLocally("profitable machinery makers with low debt and rising dividends for 3 years, highest ROE first", fields);
  assert.deepEqual(cond(f), ["equity_ratio>=0.5", "net_income>0"]);
  assert.deepEqual(f.industries, ["機械"]);
  assert.deepEqual(f.trends, [{ field: "dividend_per_share", direction: "up", years: 3 }]);
  assert.deepEqual(f.sort, { field: "roe", order: "desc" });
  const g = parseLocally("mid-cap banks", fields);
  assert.deepEqual(g.industries, ["銀行業"]);
  assert.equal(g.unsupported.length, 1);
});

test("local parser: dividends over N years, and unread parts are flagged", () => {
  const f = parseLocally("profitable machinery makers with ROE over 12% and dividends over the past three years", fields);
  assert.deepEqual(f.trends, [{ field: "dividend_per_share", direction: "positive", years: 3 }]);
  assert.deepEqual(f.unsupported, []);
  const g = parseLocally("high dividend companies", fields);
  assert.equal(g.unsupported.length, 1);
  assert.match(g.unsupported[0], /dividend/);
});
