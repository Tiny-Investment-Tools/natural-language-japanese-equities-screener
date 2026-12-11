// The screener page. Everything runs in the browser on the nightly data file.
// Only the step that turns words into a filter may call our small server
// function (see config.js); if that's off or fails, local-parser.js does it.

import { API_URL } from "./config.js";
import {
  SECTORS, OPS, DIRECTIONS, maxYears, emptyFilter, cleanFilter, screen,
  numericFields, historyFields, toHash, fromHash,
} from "./filter.js";
import { parseLocally } from "./local-parser.js";

const PAGE = 100;
const DEFAULT_COLUMNS = ["revenue", "operating_margin", "roe", "equity_ratio"];
const OP_TEXT = { ">": ">", ">=": "≥", "<": "<", "<=": "≤" };

const $ = (id) => document.getElementById(id);
const state = { rows: [], fields: [], byKey: {}, meta: {}, filter: emptyFilter(), shown: PAGE, query: "" };

// ---------- number formatting ----------

function fmt(key, v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  const unit = state.byKey[key]?.unit;
  const a = Math.abs(v);
  switch (unit) {
    case "ratio": return (v * 100).toLocaleString("en", { maximumFractionDigits: a < 0.1 ? 1 : 0 }) + "%";
    case "JPY":
      if (a >= 1e12) return "¥" + (v / 1e12).toFixed(2) + "tn";
      if (a >= 1e9) return "¥" + (v / 1e9).toFixed(a >= 1e11 ? 0 : 1) + "bn";
      if (a >= 1e6) return "¥" + (v / 1e6).toFixed(0) + "m";
      return "¥" + Math.round(v).toLocaleString("en");
    case "JPY/share": return "¥" + v.toLocaleString("en", { maximumFractionDigits: 1 });
    case "times": return v.toFixed(1) + "x";
    case "people": return Math.round(v).toLocaleString("en");
  }
  return String(v);
}

// What people type in a chip, and back. Ratios in %, yen amounts in ¥bn.
function inputUnit(key) {
  const unit = state.byKey[key]?.unit;
  return unit === "ratio" ? "%" : unit === "JPY" ? "¥bn" : unit === "JPY/share" ? "¥" : unit === "times" ? "x" : "";
}
function toInput(key, v) {
  const unit = state.byKey[key]?.unit;
  const x = unit === "ratio" ? v * 100 : unit === "JPY" ? v / 1e9 : v;
  return +x.toPrecision(6);
}
function fromInput(key, x) {
  const unit = state.byKey[key]?.unit;
  return unit === "ratio" ? x / 100 : unit === "JPY" ? x * 1e9 : x;
}

const label = (key) => state.byKey[key]?.label || key;
const sectorText = (s) => `${SECTORS[s] || s} (${s})`;

// ---------- loading ----------

async function getJSON(name) {
  for (const base of ["data/", "../data/"]) {
    const r = await fetch(base + name).catch(() => null);
    if (r && r.ok) return r.json();
  }
  throw new Error("Could not load " + name);
}

async function load() {
  const [rows, fields, meta] = await Promise.all([getJSON("screener.json"), getJSON("fields.json"), getJSON("meta.json")]);
  state.rows = rows;
  state.fields = fields;
  state.byKey = Object.fromEntries(fields.map((f) => [f.key, f]));
  state.meta = meta;
  $("credit-ja").textContent = meta.credit_ja || "";
  const en = $("credit-en");
  en.textContent = (meta.credit_en || "") + " ";
  if (meta.licence_url) {
    const a = document.createElement("a");
    a.href = meta.licence_url;
    a.textContent = meta.licence || "Licence";
    en.append(a);
  }
  const add = $("add-field");
  for (const f of numericFields(fields)) add.append(new Option(f.label, "c:" + f.key));
  for (const f of historyFields(fields)) add.append(new Option(f.label + " (trend over years)", "t:" + f.key));
  add.append(new Option("Industry", "industry"));
  add.append(new Option("Company name or code", "name"));
}

// ---------- reading the query ----------

async function readQuery(query) {
  if (API_URL) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      const r = await fetch(API_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      const body = await r.json().catch(() => ({}));
      if (r.ok && body.filter) return { filter: cleanFilter(body.filter, state.fields), how: "ai" };
      const why = body.error === "daily_cap" ? "The AI reader is resting for today (daily limit reached)"
        : body.error === "too_long" ? "That was too long for the AI reader"
        : "The AI reader is unavailable right now" + (body.detail ? ` (${String(body.detail).slice(0, 80)})` : "");
      return { filter: parseLocally(query, state.fields), how: "local", why };
    } catch {
      return { filter: parseLocally(query, state.fields), how: "local", why: "The AI reader didn't answer in time" };
    }
  }
  return { filter: parseLocally(query, state.fields), how: "local" };
}

function isEmpty(f) {
  return !f.conditions.length && !f.trends.length && !f.industries.length && !f.name_contains;
}

async function onAsk(e) {
  e?.preventDefault();
  const query = $("q").value.trim();
  if (!query || !state.rows.length) return;
  state.query = query;
  $("go").disabled = true;
  setStatus("Reading your question…");
  const { filter, how, why } = await readQuery(query);
  $("go").disabled = false;
  // A short query that matched nothing we know is probably a company name.
  if (isEmpty(filter) && !filter.unsupported.length && query.split(/\s+/).length <= 3) filter.name_contains = query;
  state.filter = filter;
  state.shown = PAGE;
  const note = how === "ai" ? "Read by AI. Check the filters below and click any of them to change it."
    : (why ? why + ", so we used simple rules instead. " : "Read with simple rules. ")
      + "Check the filters below and click any of them to change it.";
  setStatus(isEmpty(filter) ? "We couldn't turn that into filters. Try naming a measure, e.g. \"ROE over 10%\"." : note, !!why);
  render();
}

function setStatus(text, warn = false) {
  $("status").textContent = text;
  $("status").classList.toggle("warn", warn);
}

// ---------- chips ----------

function chip(text, onEdit, onRemove, extraClass = "") {
  const el = document.createElement("span");
  el.className = "chip " + extraClass;
  if (onEdit) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "label";
    b.textContent = text;
    b.title = "Change";
    b.addEventListener("click", () => onEdit(el));
    el.append(b);
  } else {
    el.append(text);
  }
  if (onRemove) {
    const x = document.createElement("button");
    x.type = "button";
    x.textContent = "×";
    x.setAttribute("aria-label", "Remove " + text);
    x.addEventListener("click", () => { onRemove(); changed(); });
    el.append(x);
  }
  return el;
}

function select(options, value) {
  const s = document.createElement("select");
  for (const [v, t] of options) s.append(new Option(t, v, false, v === value));
  return s;
}

function editor(el, parts, apply) {
  el.replaceChildren(...parts);
  const ok = document.createElement("button");
  ok.type = "button";
  ok.textContent = "✓";
  ok.setAttribute("aria-label", "Apply");
  ok.addEventListener("click", () => { apply(); changed(); });
  el.append(ok);
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); apply(); changed(); }
    if (e.key === "Escape") renderChips();
  });
  (el.querySelector("input") || el.querySelector("select"))?.focus();
}

function conditionEditor(c) {
  return (el) => {
    const op = select(OPS.map((o) => [o, OP_TEXT[o]]), c.op);
    const num = document.createElement("input");
    num.type = "number";
    num.step = "any";
    num.value = Number.isFinite(c.value) ? toInput(c.field, c.value) : "";
    editor(el, [label(c.field) + " ", op, num, " " + inputUnit(c.field)], () => {
      const x = parseFloat(num.value);
      c.op = op.value;
      if (Number.isFinite(x)) c.value = fromInput(c.field, x);
      else state.filter.conditions = state.filter.conditions.filter((y) => y !== c);
    });
  };
}

function trendEditor(t) {
  return (el) => {
    const dir = select(DIRECTIONS.map((d) => [d, d === "positive" ? "above zero" : d === "up" ? "rising" : "falling"]), t.direction);
    const yrs = select([...Array(maxYears("positive"))].map((_, i) => [String(i + 1), String(i + 1)]), String(t.years));
    editor(el, [label(t.field) + " ", dir, " for ", yrs, " years in a row"], () => {
      t.direction = dir.value;
      t.years = Math.min(parseInt(yrs.value, 10), maxYears(t.direction));
    });
  };
}

function trendText(t) {
  return t.direction === "positive"
    ? `${label(t.field)} above zero ${t.years} year${t.years > 1 ? "s" : ""} running`
    : `${label(t.field)} ${t.direction === "up" ? "rising" : "falling"} ${t.years} year${t.years > 1 ? "s" : ""} in a row`;
}

function renderChips() {
  const f = state.filter;
  const box = $("chips");
  box.replaceChildren();
  for (const c of f.conditions) {
    box.append(chip(`${label(c.field)} ${OP_TEXT[c.op]} ${fmt(c.field, c.value)}`, conditionEditor(c),
      () => { f.conditions = f.conditions.filter((y) => y !== c); }));
  }
  for (const t of f.trends) {
    box.append(chip(trendText(t), trendEditor(t), () => { f.trends = f.trends.filter((y) => y !== t); }));
  }
  for (const s of f.industries) {
    box.append(chip("Industry: " + sectorText(s), (el) => {
      const sel = select(Object.keys(SECTORS).map((k) => [k, sectorText(k)]), s);
      editor(el, ["Industry ", sel], () => { f.industries = f.industries.map((y) => (y === s ? sel.value : y)); });
    }, () => { f.industries = f.industries.filter((y) => y !== s); }));
  }
  if (f.name_contains) {
    box.append(chip(`Name contains "${f.name_contains}"`, (el) => {
      const inp = document.createElement("input");
      inp.value = f.name_contains;
      editor(el, ["Name contains ", inp], () => { f.name_contains = inp.value.trim() || null; });
    }, () => { f.name_contains = null; }));
  }
  if (f.sort) {
    box.append(chip(`Sorted by ${label(f.sort.field)}, ${f.sort.order === "desc" ? "highest" : "lowest"} first`, null,
      () => { f.sort = null; }));
  }
  for (const u of f.unsupported) {
    box.append(chip("Not used: " + u, null, () => { f.unsupported = f.unsupported.filter((y) => y !== u); }, "note"));
  }
  $("filters").hidden = false;
}

function onAddField() {
  const v = $("add-field").value;
  $("add-field").value = "";
  if (!v) return;
  const f = state.filter;
  if (v === "industry") f.industries.push("機械");
  else if (v === "name") f.name_contains = f.name_contains || "";
  else if (v.startsWith("t:")) f.trends.push({ field: v.slice(2), direction: "up", years: 3 });
  else f.conditions.push({ field: v.slice(2), op: ">=", value: NaN });
  renderChips();
  // Open the new chip's editor straight away.
  const chips = $("chips").querySelectorAll(".chip:not(.note)");
  const idx = v === "industry" ? f.conditions.length + f.trends.length + f.industries.length - 1
    : v === "name" ? f.conditions.length + f.trends.length + f.industries.length
    : v.startsWith("t:") ? f.conditions.length + f.trends.length - 1 : f.conditions.length - 1;
  chips[idx]?.querySelector("button.label")?.click();
}

// ---------- results ----------

function columns() {
  const f = state.filter;
  const keys = [...f.conditions.map((c) => c.field), ...f.trends.map((t) => t.field), ...(f.sort ? [f.sort.field] : [])];
  for (const k of DEFAULT_COLUMNS) if (keys.length < 4 || !keys.includes(k)) keys.push(k);
  return [...new Set(keys)].slice(0, 7);
}

function render() {
  const f = state.filter;
  history.replaceState(null, "", isEmpty(f) && !f.sort ? location.pathname + location.search : toHash(f));
  renderChips();
  const hits = screen(state.rows, f);
  state.hits = hits;
  const cols = columns();
  const m = state.meta;
  $("count").textContent = `${hits.length.toLocaleString("en")} of ${state.rows.length.toLocaleString("en")} listed companies match.`
    + (m.companies_with_fundamentals < m.companies
      ? ` We have annual report figures for ${m.companies_with_fundamentals.toLocaleString("en")} of them so far; more are added each night.`
      : "");

  const head = document.createElement("tr");
  for (const [key, text, num] of [["code", "Code"], ["name", "Company"], ["industry", "Industry"], ...cols.map((k) => [k, label(k), true])]) {
    const th = document.createElement("th");
    th.textContent = text;
    if (num) th.className = "n";
    if (f.sort?.field === key) th.classList.add("sorted", f.sort.order);
    if (num) th.addEventListener("click", () => {
      f.sort = { field: key, order: f.sort?.field === key && f.sort.order === "desc" ? "asc" : "desc" };
      changed();
    });
    head.append(th);
  }
  $("table").tHead.replaceChildren(head);

  const body = document.createDocumentFragment();
  for (const r of hits.slice(0, state.shown)) {
    const tr = document.createElement("tr");
    const td = (text, cls) => { const c = document.createElement("td"); c.textContent = text; if (cls) c.className = cls; tr.append(c); return c; };
    td(r.code);
    const name = td(r.name_en || r.name);
    if (r.name_en) { const ja = document.createElement("span"); ja.className = "ja"; ja.textContent = r.name; name.append(ja); }
    td(SECTORS[r.industry] || r.industry || "–");
    for (const k of cols) td(fmt(k, r[k]), "n");
    body.append(tr);
  }
  $("table").tBodies[0].replaceChildren(body);
  $("more").hidden = hits.length <= state.shown;
  $("results").hidden = false;
  stamp();
}

function changed() {
  state.shown = PAGE;
  render();
}

// ---------- CSV (credit line included, as PDL1.0 asks) ----------

function downloadCSV() {
  const cols = ["code", "name", "name_en", "industry", "fiscal_year_end", "period_end",
    ...numericFields(state.fields).map((f) => f.key)];
  const esc = (v) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  // Header first so Excel and Numbers find the columns; the source credit
  // (required by PDL1.0) goes in rows under the data.
  const lines = [
    cols.join(","),
    ...state.hits.map((r) => cols.map((c) => esc(r[c])).join(",")),
    "",
    esc(state.meta.credit_ja),
    esc(`${state.meta.credit_en} ${state.meta.licence_url || ""}`.trim()),
    esc(`Built ${state.meta.built_at}. Ratios are fractions (0.12 = 12%), amounts in yen.`),
  ];
  const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "japan-screen.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------- Japanese accents ----------

// "2026-12-11" -> "令和8年12月11日" (Reiwa era began 1 May 2019).
function wareki(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  if (!m) return "";
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  if (y < 2019 || (y === 2019 && mo < 5)) return "";
  const n = y - 2018;
  return `令和${n === 1 ? "元" : n}年${mo}月${d}日`;
}

function stamp() {
  const h = $("hanko");
  h.classList.remove("stamp");
  void h.offsetWidth; // restart the animation
  h.classList.add("stamp");
}

// ---------- start ----------

async function start() {
  try {
    await load();
  } catch (err) {
    setStatus("Sorry, the company data didn't load. Please refresh the page.", true);
    return;
  }
  const day = (state.meta.built_at || "").slice(0, 10);
  const built = day ? ` Data as of ${day} (${wareki(day)}).` : "";
  setStatus(`${state.rows.length.toLocaleString("en")} companies loaded.${built}`);
  $("ask").addEventListener("submit", onAsk);
  document.querySelectorAll(".examples a").forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    $("q").value = a.dataset.q;
    onAsk();
  }));
  $("add-field").addEventListener("change", onAddField);
  $("clear").addEventListener("click", () => { state.filter = emptyFilter(); changed(); });
  $("share").addEventListener("click", async () => {
    await navigator.clipboard?.writeText(location.href).catch(() => {});
    $("share").textContent = "Link copied";
    setTimeout(() => { $("share").textContent = "Copy link"; }, 1500);
  });
  $("more").addEventListener("click", () => { state.shown += PAGE; render(); });
  $("csv").addEventListener("click", downloadCSV);
  $("hanko").addEventListener("click", stamp);
  const shared = fromHash(location.hash, state.fields);
  if (shared) {
    state.filter = shared;
    setStatus("Showing a shared screen. Click any filter to change it.");
    render();
  }
}

start();
