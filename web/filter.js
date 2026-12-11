// The filter format shared by the page and the query-to-filter function.
// A filter is plain JSON, so it can be cached, shown as chips and put in a link:
//
// {
//   "conditions": [{"field": "roe", "op": ">=", "value": 0.12}],
//   "trends": [{"field": "dividend_per_share", "direction": "up", "years": 3}],
//   "industries": ["機械"],
//   "name_contains": null,
//   "sort": {"field": "roe", "order": "desc"},
//   "unsupported": ["market cap (we have no share prices yet)"]
// }
//
// Values are stored the same way as in screener.json: ratios as fractions
// (0.12 = 12%) and yen amounts in plain yen.

export const OPS = [">", ">=", "<", "<="];
export const DIRECTIONS = ["up", "down", "positive"];
// screener.json keeps this year plus 4 prior years: up to 4 year-on-year
// steps for "rising"/"falling", and up to 5 years for "above zero".
export const MAX_TREND_YEARS = 4;
export const maxYears = (direction) => (direction === "positive" ? MAX_TREND_YEARS + 1 : MAX_TREND_YEARS);

// TSE 33 sectors as EDINET spells them, with English names for the page.
export const SECTORS = {
  "水産・農林業": "Fishery, agriculture & forestry",
  "鉱業": "Mining",
  "建設業": "Construction",
  "食料品": "Foods",
  "繊維製品": "Textiles & apparel",
  "パルプ・紙": "Pulp & paper",
  "化学": "Chemicals",
  "医薬品": "Pharmaceuticals",
  "石油・石炭製品": "Oil & coal products",
  "ゴム製品": "Rubber products",
  "ガラス・土石製品": "Glass & ceramics",
  "鉄鋼": "Iron & steel",
  "非鉄金属": "Nonferrous metals",
  "金属製品": "Metal products",
  "機械": "Machinery",
  "電気機器": "Electric appliances",
  "輸送用機器": "Transportation equipment",
  "精密機器": "Precision instruments",
  "その他製品": "Other products",
  "電気・ガス業": "Electric power & gas",
  "陸運業": "Land transportation",
  "海運業": "Marine transportation",
  "空運業": "Air transportation",
  "倉庫・運輸関連": "Warehousing & harbor transport",
  "情報・通信業": "Information & communication",
  "卸売業": "Wholesale trade",
  "小売業": "Retail trade",
  "銀行業": "Banks",
  "証券、商品先物取引業": "Securities & commodity futures",
  "保険業": "Insurance",
  "その他金融業": "Other financing business",
  "不動産業": "Real estate",
  "サービス業": "Services",
};

const NUMERIC_UNITS = new Set(["JPY", "JPY/share", "ratio", "times", "people"]);

export function numericFields(fields) {
  return fields.filter((f) => NUMERIC_UNITS.has(f.unit));
}

export function historyFields(fields) {
  return fields.filter((f) => f.history);
}

export function emptyFilter() {
  return { conditions: [], trends: [], industries: [], name_contains: null, sort: null, unsupported: [] };
}

const nullable = (schema) => ({ anyOf: [schema, { type: "null" }] });

// JSON schema for structured outputs. Enums limit the model to fields we have.
export function jsonSchema(fields) {
  const num = numericFields(fields).map((f) => f.key);
  const hist = historyFields(fields).map((f) => f.key);
  return {
    type: "object",
    additionalProperties: false,
    required: ["conditions", "trends", "industries", "name_contains", "sort", "unsupported"],
    properties: {
      conditions: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["field", "op", "value"],
          properties: {
            field: { type: "string", enum: num },
            op: { type: "string", enum: OPS },
            value: { type: "number" },
          },
        },
      },
      trends: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["field", "direction", "years"],
          properties: {
            field: { type: "string", enum: hist },
            direction: { type: "string", enum: DIRECTIONS },
            years: { type: "integer" },
          },
        },
      },
      industries: { type: "array", items: { type: "string", enum: Object.keys(SECTORS) } },
      name_contains: nullable({ type: "string" }),
      sort: nullable({
        type: "object",
        additionalProperties: false,
        required: ["field", "order"],
        properties: {
          field: { type: "string", enum: num },
          order: { type: "string", enum: ["asc", "desc"] },
        },
      }),
      unsupported: { type: "array", items: { type: "string" } },
    },
  };
}

// Keep only what we can run. Anything from the model or a link goes through here.
export function cleanFilter(raw, fields) {
  const out = emptyFilter();
  if (!raw || typeof raw !== "object") return out;
  const num = new Set(numericFields(fields).map((f) => f.key));
  const hist = new Set(historyFields(fields).map((f) => f.key));
  for (const c of arr(raw.conditions)) {
    if (c && num.has(c.field) && OPS.includes(c.op) && Number.isFinite(c.value)) {
      out.conditions.push({ field: c.field, op: c.op, value: c.value });
    }
  }
  for (const t of arr(raw.trends)) {
    if (t && hist.has(t.field) && DIRECTIONS.includes(t.direction) && Number.isInteger(t.years)) {
      out.trends.push({
        field: t.field,
        direction: t.direction,
        years: Math.min(Math.max(t.years, 1), maxYears(t.direction)),
      });
    }
  }
  out.industries = [...new Set(arr(raw.industries).filter((s) => s in SECTORS))];
  if (typeof raw.name_contains === "string" && raw.name_contains.trim()) {
    out.name_contains = raw.name_contains.trim().slice(0, 60);
  }
  if (raw.sort && num.has(raw.sort.field) && ["asc", "desc"].includes(raw.sort.order)) {
    out.sort = { field: raw.sort.field, order: raw.sort.order };
  }
  out.unsupported = arr(raw.unsupported).filter((s) => typeof s === "string").map((s) => s.slice(0, 120)).slice(0, 5);
  return out;
}

function arr(x) {
  return Array.isArray(x) ? x : [];
}

// ---- Screening (runs in the browser) ----

function compare(v, op, x) {
  switch (op) {
    case ">": return v > x;
    case ">=": return v >= x;
    case "<": return v < x;
    case "<=": return v <= x;
  }
  return false;
}

export function trendHolds(row, t) {
  const h = row[t.field + "_history"];
  if (!Array.isArray(h)) return false;
  // history is newest first. "up for 3 years" = this year > last year > ... (3 steps).
  const need = t.direction === "positive" ? t.years : t.years + 1;
  if (h.length < need) return false;
  for (let i = 0; i < need; i++) if (!Number.isFinite(h[i])) return false;
  if (t.direction === "positive") {
    for (let i = 0; i < t.years; i++) if (!(h[i] > 0)) return false;
    return true;
  }
  for (let i = 0; i < t.years; i++) {
    if (t.direction === "up" && !(h[i] > h[i + 1])) return false;
    if (t.direction === "down" && !(h[i] < h[i + 1])) return false;
  }
  return true;
}

export function matches(row, f) {
  if (f.industries.length && !f.industries.includes(row.industry)) return false;
  if (f.name_contains) {
    const q = f.name_contains.toLowerCase();
    const hay = `${row.name || ""} ${row.name_en || ""} ${row.code || ""}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  for (const c of f.conditions) {
    if (!Number.isFinite(c.value)) continue; // a chip still being filled in
    const v = row[c.field];
    if (!Number.isFinite(v) || !compare(v, c.op, c.value)) return false;
  }
  for (const t of f.trends) if (!trendHolds(row, t)) return false;
  return true;
}

export function screen(rows, f) {
  const hits = rows.filter((r) => matches(r, f));
  if (f.sort) {
    const { field, order } = f.sort;
    const sign = order === "asc" ? 1 : -1;
    hits.sort((a, b) => {
      const x = a[field], y = b[field];
      const xa = Number.isFinite(x), ya = Number.isFinite(y);
      if (!xa || !ya) return xa ? -1 : ya ? 1 : 0; // blanks last
      return (x - y) * sign;
    });
  }
  return hits;
}

// ---- Filter in the address bar, so a screen can be shared as a link ----

export function toHash(f) {
  return "#f=" + encodeURIComponent(JSON.stringify(f));
}

export function fromHash(hash, fields) {
  const m = /^#f=(.*)$/.exec(hash || "");
  if (!m) return null;
  try {
    return cleanFilter(JSON.parse(decodeURIComponent(m[1])), fields);
  } catch {
    return null;
  }
}
