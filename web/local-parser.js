// A small rule-based reader for queries. It needs no AI and costs nothing.
// The page uses it when the AI function isn't set up, is over its daily cap,
// or can't be reached. It understands simpler phrasing than the AI does.

import { emptyFilter, cleanFilter, SECTORS, maxYears } from "./filter.js";

const SYNONYMS = {
  revenue: ["revenue", "net sales", "sales", "turnover", "売上高", "売上"],
  operating_income: ["operating income", "operating profit", "営業利益"],
  ordinary_income: ["ordinary income", "ordinary profit", "recurring profit", "経常利益"],
  net_income: ["net income", "net profit", "profit", "earnings", "純利益", "当期純利益"],
  total_assets: ["total assets", "assets", "総資産"],
  equity: ["shareholders' equity", "shareholders equity", "net assets", "equity", "純資産"],
  eps: ["earnings per share", "eps"],
  bps: ["book value per share", "bps"],
  dividend_per_share: ["dividend per share", "dividends per share", "dps", "dividend", "配当"],
  payout_ratio: ["payout ratio", "payout", "配当性向"],
  equity_ratio: ["equity ratio", "自己資本比率"],
  roe: ["return on equity", "roe"],
  pe_at_fy_end: ["price to earnings", "price/earnings", "p/e", "pe ratio", "per", "pe"],
  operating_cf: ["operating cash flow", "operating cf", "営業cf"],
  investing_cf: ["investing cash flow", "investing cf"],
  cash: ["cash", "現金"],
  employees: ["employees", "headcount", "staff", "従業員数", "従業員"],
  operating_margin: ["operating margin", "op margin", "営業利益率", "margin"],
  net_margin: ["net margin", "profit margin", "純利益率"],
  revenue_growth: ["revenue growth", "sales growth", "増収率"],
  net_income_growth: ["net income growth", "profit growth", "earnings growth", "増益率"],
  revenue_cagr_4y: ["revenue cagr", "sales cagr", "cagr"],
  free_cash_flow: ["free cash flow", "fcf"],
};

const SECTOR_WORDS = [
  [/\bmachiner(y|ies)\b|machine makers?/, "機械"],
  [/\bbanks?\b|banking/, "銀行業"],
  [/pharma|drug ?makers?|\bdrugs?\b/, "医薬品"],
  [/\bretail/, "小売業"],
  [/software|\bit\b|\btech\b|internet|telecom|information|media/, "情報・通信業"],
  [/construction|builders?\b/, "建設業"],
  [/real estate|property|properties/, "不動産業"],
  [/chemical/, "化学"],
  [/\bautos?\b|automakers?|car ?makers?|transport(ation)? equipment|auto parts/, "輸送用機器"],
  [/electronics?|electric(al)? (appliances|equipment)/, "電気機器"],
  [/\bfoods?\b|beverage/, "食料品"],
  [/trading compan|wholesale/, "卸売業"],
  [/insur/, "保険業"],
  [/\bservices?\b/, "サービス業"],
  [/\bsteel\b|\biron\b/, "鉄鋼"],
  [/utilit|power compan|\bgas\b/, "電気・ガス業"],
  [/shipping|marine|shipp?ers?\b/, "海運業"],
  [/airlines?|air transport/, "空運業"],
  [/railways?|\brail\b|trucking|land transport/, "陸運業"],
  [/warehous|logistics/, "倉庫・運輸関連"],
  [/textile|apparel/, "繊維製品"],
  [/\bpaper\b|\bpulp\b/, "パルプ・紙"],
  [/rubber|\btyres?\b|\btires?\b/, "ゴム製品"],
  [/glass|ceramic|cement/, "ガラス・土石製品"],
  [/\bmining\b|\bminers?\b/, "鉱業"],
  [/\boil\b|refiner/, "石油・石炭製品"],
  [/precision|medical devices?|optical/, "精密機器"],
  [/metal products/, "金属製品"],
  [/non-?ferrous/, "非鉄金属"],
  [/securities|brokers?\b|brokerage/, "証券、商品先物取引業"],
  [/fishery|fisheries|agricultur|forestry/, "水産・農林業"],
  [/leasing|consumer finance|credit card/, "その他金融業"],
];

const UNSUPPORTED = [
  [/market ?cap|mid-?caps?|small-?caps?|large-?caps?|mega-?caps?|時価総額/, "market cap (we have no live share prices yet)"],
  [/dividend yield|配当利回り/, "dividend yield (needs live share prices)"],
  [/share price|stock price|\bp\/b\b|\bpbr\b|price to book|momentum|52.?week/, "share price based measures (no live prices yet)"],
  [/\bdebt\b(?! ?-?free)|leverage|d\/e|debt.to.equity/, null], // handled below with equity ratio
];

const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5 };
// Too ambiguous to flag as "couldn't read" when they appear on their own.
const WEAK_WORDS = new Set(["per", "pe", "margin", "profit", "earnings", "cash", "assets", "equity", "staff"]);

const GT = /^(?:is |are |of |at )?(?:over|above|more than|greater than|higher than|exceeding|>)\s*/;
const GTE = /^(?:is |are |of )?(?:at least|no less than|>=|≥|min(?:imum)?)\s*/;
const LT = /^(?:is |are |of |at )?(?:under|below|less than|lower than|<)\s*/;
const LTE = /^(?:is |are |of )?(?:at most|no more than|up to|<=|≤|max(?:imum)?)\s*/;
const NUM = /^[¥$]?\s*(-?\d+(?:[.,]\d+)*)\s*(%|x|times|bn|billion|b\b|million|mn|m\b|trillion|tn|t\b|億円?|兆円?|百万円?|万人|人)?/;
const JA_OP = /^\s*(以上|以下|超|未満)/;

function scale(field, n, unit, units) {
  const u = (unit || "").toLowerCase();
  const kind = units[field];
  if (kind === "ratio") return u === "%" || Math.abs(n) > 1 ? n / 100 : n;
  if (kind === "JPY") {
    if (/^(bn|billion|b)$/.test(u)) return n * 1e9;
    if (/^(million|mn|m|百万円?)$/.test(u)) return n * 1e6;
    if (/^(trillion|tn|t|兆円?)$/.test(u)) return n * 1e12;
    if (/^億/.test(u)) return n * 1e8;
    return Math.abs(n) < 1e6 ? n * 1e9 : n; // a bare small number means ¥bn
  }
  if (u === "万人") return n * 1e4;
  return n;
}

function readNumber(s) {
  const m = NUM.exec(s);
  if (!m) return null;
  const n = parseFloat(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? { n, unit: m[2], len: m[0].length } : null;
}

export function parseLocally(query, fields) {
  const units = Object.fromEntries(fields.map((f) => [f.key, f.unit]));
  const f = emptyFilter();
  let q = " " + query.toLowerCase().replace(/[％]/g, "%").replace(/\s+/g, " ") + " ";
  q = q.replace(/\b(one|two|three|four|five)\b/g, (w) => String(NUMBER_WORDS[w]));

  const add = (field, op, value) => f.conditions.push({ field, op, value });

  // Field mentions, longest synonym first so "equity ratio" beats "equity".
  const syns = Object.entries(SYNONYMS)
    .flatMap(([field, words]) => words.map((w) => [field, w]))
    .sort((a, b) => b[1].length - a[1].length);

  // Every field the query mentions, so we can say which parts we couldn't read.
  const mentioned = new Map();
  let masked = q;
  for (const [field, word] of syns) {
    let at = masked.indexOf(word);
    while (at !== -1) {
      const ascii = /[a-z]/.test(word[0]);
      const ok = !ascii || (!/[a-z0-9]/.test(masked[at - 1]) && !/[a-z0-9]/.test(masked[at + word.length] || " "));
      if (ok) {
        if (!WEAK_WORDS.has(word) && !mentioned.has(field)) mentioned.set(field, word);
        masked = masked.slice(0, at) + "#".repeat(word.length) + masked.slice(at + word.length);
      }
      at = masked.indexOf(word, at + 1);
    }
  }

  for (const [field, word] of syns) {
    let at = q.indexOf(word);
    while (at !== -1) {
      const before = q[at - 1], after = q[at + word.length];
      const ascii = /[a-z]/.test(word[0]);
      const boundary = !ascii || (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after || " "));
      if (boundary) {
        const rest = q.slice(at + word.length).replace(/^\s*(?:\(.*?\)\s*)?/, "");
        let used = false;
        const between = /^(?:is |of )?between\s+/.exec(rest);
        if (between) {
          const a = readNumber(rest.slice(between[0].length));
          if (a) {
            const tail = rest.slice(between[0].length + a.len).replace(/^\s*(and|-|to|~)\s*/, "");
            const b = readNumber(tail);
            if (b) {
              const unit = b.unit || a.unit;
              add(field, ">=", scale(field, a.n, a.unit || unit, units));
              add(field, "<=", scale(field, b.n, unit, units));
              used = true;
            }
          }
        }
        for (const [re, op] of [[GTE, ">="], [LTE, "<="], [GT, ">"], [LT, "<"]]) {
          if (used) break;
          const m = re.exec(rest);
          if (m) {
            const num = readNumber(rest.slice(m[0].length));
            if (num) { add(field, op, scale(field, num.n, num.unit, units)); used = true; }
          }
        }
        if (!used) {
          // Japanese style: "ROE 10%以上"
          const num = readNumber(rest);
          if (num) {
            const ja = JA_OP.exec(rest.slice(num.len));
            if (ja) {
              const op = { "以上": ">=", "以下": "<=", "超": ">", "未満": "<" }[ja[1]];
              add(field, op, scale(field, num.n, num.unit, units));
              used = true;
            }
          }
        }
        if (!used) {
          // Prefix style: "over 12% roe"
          const head = q.slice(Math.max(0, at - 30), at);
          const m = /(over|above|more than|at least|under|below|less than|at most)\s+[¥$]?(-?\d+(?:\.\d+)?)\s*(%|x|bn|billion|million|trillion)?\s*$/.exec(head);
          if (m) {
            const op = { over: ">", above: ">", "more than": ">", "at least": ">=", under: "<", below: "<", "less than": "<", "at most": "<=" }[m[1]];
            add(field, op, scale(field, parseFloat(m[2]), m[3], units));
            used = true;
          }
        }
        if (used) q = q.slice(0, at) + " ".repeat(word.length) + q.slice(at + word.length);
      }
      at = q.indexOf(word, at + 1);
    }
  }

  const has = (field) => f.conditions.some((c) => c.field === field);

  // Plain-word conditions.
  if (/\bunprofitable\b|loss-?making|losing money|赤字/.test(q)) add("net_income", "<", 0);
  else if (/\bprofitable\b|黒字/.test(q) && !has("net_income")) add("net_income", ">", 0);

  const yearsNear = (re) => {
    const m = new RegExp(re.source + "[^.]{0,30}?(\\d+)\\s*(?:\\+\\s*)?(?:years?|yrs?|年)").exec(q)
      || new RegExp("(\\d+)\\s*(?:years?|yrs?|年)[^.]{0,30}?" + re.source).exec(q);
    const y = m ? parseInt(m.slice(1).find((x) => /^\d+$/.test(x || "")), 10) : NaN;
    return Number.isFinite(y) ? Math.min(Math.max(y, 1), maxYears("positive")) : 3;
  };

  if (/(rising|growing|increasing|higher|raised?) dividends?|dividend (growth|increases?|hikes?)|増配/.test(q)) {
    f.trends.push({ field: "dividend_per_share", direction: "up", years: yearsNear(/dividend/) });
  } else if (/dividends?\b[^.,]{0,25}?\b(over|for|in|during|throughout) (each of )?(the )?(past|last|previous)? ?\d+ ?(years?|yrs?)|paid dividends? (every|each) year|(\d+) (straight |consecutive )?years? of dividends?|連続配当/.test(q)
      && !has("dividend_per_share")) {
    f.trends.push({ field: "dividend_per_share", direction: "positive", years: yearsNear(/dividend/) });
  } else if (/pays? (a )?dividends?|dividend payers?|with dividends?|配当あり/.test(q) && !has("dividend_per_share")) {
    add("dividend_per_share", ">", 0);
  }
  if (/(growing|rising|increasing) (revenue|sales)|(revenue|sales) (is |are )?(growing|rising|up)|増収/.test(q) && !has("revenue_growth")) {
    if (/(\d+)\s*(years?|yrs?)/.test(q)) f.trends.push({ field: "revenue", direction: "up", years: yearsNear(/(revenue|sales)/) });
    else add("revenue_growth", ">", 0);
  }
  if (/(growing|rising|increasing) (profits?|earnings|net income)|(profits?|earnings) (are |is )?(growing|rising|up)|増益/.test(q) && !has("net_income_growth")) {
    add("net_income_growth", ">", 0);
  }
  if (/profitable (for |every year|each year|in each of)|(\d+) (straight |consecutive )?years? of profit/.test(q)) {
    f.trends.push({ field: "net_income", direction: "positive", years: yearsNear(/profit/) });
    f.conditions = f.conditions.filter((c) => !(c.field === "net_income" && c.op === ">" && c.value === 0));
  }
  if (/low debt|little debt|no debt|debt-?free|strong balance sheet|solid balance sheet|conservative balance|無借金/.test(q) && !has("equity_ratio")) {
    add("equity_ratio", ">=", 0.5);
  }
  if (/positive free cash flow|fcf positive|positive fcf|generat\w* cash/.test(q) && !has("free_cash_flow")) add("free_cash_flow", ">", 0);
  if (/high roe/.test(q) && !has("roe")) add("roe", ">=", 0.15);
  if (/high(ly)? (operating )?margins?|high-margin|fat margins/.test(q) && !has("operating_margin")) add("operating_margin", ">=", 0.15);
  if (/\bcheap\b|low p\/?e|\bundervalued\b|割安/.test(q) && !has("pe_at_fy_end")) {
    add("pe_at_fy_end", ">", 0);
    add("pe_at_fy_end", "<=", 12);
  }

  for (const [re, note] of UNSUPPORTED) if (note && re.test(q)) f.unsupported.push(note);
  if (/\bdebt\b|leverage|d\/e/.test(q) && !/low debt|little debt|no debt|debt-?free/.test(q)) {
    f.unsupported.push("debt figures (we use equity ratio instead)");
  }

  const used = new Set([...f.conditions.map((c) => c.field), ...f.trends.map((t) => t.field), f.sort?.field]);
  const related = { revenue: ["revenue_growth", "revenue_cagr_4y"], net_income: ["net_income_growth"], equity: ["equity_ratio"] };
  for (const [field, word] of mentioned) {
    if (used.has(field) || (related[field] || []).some((r) => used.has(r))) continue;
    f.unsupported.push(`"${word}": couldn't read this part, add it with "Add a filter"`);
  }

  for (const [re, sector] of SECTOR_WORDS) if (re.test(q)) f.industries.push(sector);
  for (const name of Object.keys(SECTORS)) if (query.includes(name)) f.industries.push(name);

  // Sorting: "highest ROE", "top by revenue", "lowest P/E", "sorted by margin"
  const sortM = /(highest|largest|biggest|top|best|most|lowest|smallest|cheapest|least|sort(?:ed)? by|rank(?:ed)? by)\s+(?:by\s+)?([a-z/' ]{2,30}|[^\s]{2,8})/.exec(query.toLowerCase());
  if (sortM) {
    const asc = /lowest|smallest|cheapest|least/.test(sortM[1]);
    for (const [field, word] of syns) {
      if (sortM[2].startsWith(word)) { f.sort = { field, order: asc ? "asc" : "desc" }; break; }
    }
  }
  if (!f.sort && f.conditions.length) {
    const c = f.conditions[0];
    f.sort = { field: c.field, order: c.op.startsWith("<") ? "asc" : "desc" };
  }

  return cleanFilter(f, fields);
}
