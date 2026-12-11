import { test } from "node:test";
import assert from "node:assert/strict";
import { handle, normalise, today, MODEL, CF_MODEL, modelClient } from "../src/index.js";

function fakes({ answer, used = 0, fail = false } = {}) {
  const store = new Map();
  const kv = new Map(used ? [["calls:" + today(), String(used)]] : []);
  const calls = [];
  const deps = {
    cache: {
      match: async (req) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
      put: async (req, res) => { store.set(req.url, await res.text()); },
    },
    client: {
      messages: {
        create: async (params) => {
          calls.push(params);
          if (fail) throw Object.assign(new Error("boom"), { status: 500 });
          return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer) }] };
        },
      },
    },
  };
  const env = {
    DAILY_CAP: "2",
    ALLOWED_ORIGINS: "https://tinyinvestmenttools.xyz",
    USAGE: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); } },
  };
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p) };
  return { deps, env, ctx, calls, kv, settle: () => Promise.all(waits) };
}

const req = (query, origin = "https://tinyinvestmenttools.xyz") => new Request("https://w.example/parse", {
  method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ query }),
});

const answer = {
  conditions: [{ field: "roe", op: ">=", value: 0.12 }, { field: "market_cap", op: ">", value: 1 }],
  trends: [], industries: ["機械"], name_contains: null, sort: { field: "roe", order: "desc" }, unsupported: [],
};

test("calls Haiku 5.5 with the schema, cleans the answer, then caches it", async () => {
  const f = fakes({ answer });
  let r = await handle(req("Machinery with ROE over 12%"), f.env, f.ctx, f.deps);
  assert.equal(r.status, 200);
  let body = await r.json();
  assert.equal(body.cached, false);
  assert.deepEqual(body.filter.conditions, [{ field: "roe", op: ">=", value: 0.12 }]); // unknown field dropped
  assert.equal(f.calls[0].model, MODEL);
  assert.equal(f.calls[0].output_config.format.type, "json_schema");
  assert.equal(r.headers.get("access-control-allow-origin"), "https://tinyinvestmenttools.xyz");
  await f.settle();
  r = await handle(req("  machinery WITH roe over 12% "), f.env, f.ctx, f.deps);
  body = await r.json();
  assert.equal(body.cached, true);
  assert.equal(f.calls.length, 1);
});

test("daily cap stops model calls", async () => {
  const f = fakes({ answer, used: 2 });
  const r = await handle(req("banks"), f.env, f.ctx, f.deps);
  assert.equal(r.status, 429);
  assert.equal((await r.json()).error, "daily_cap");
  assert.equal(f.calls.length, 0);
});

test("counts calls per Japan day", async () => {
  const f = fakes({ answer });
  await handle(req("banks"), f.env, f.ctx, f.deps);
  assert.equal(f.kv.get("calls:" + today()), "1");
  assert.equal(today(Date.UTC(2026, 11, 11, 15, 30)), "2026-12-12"); // 00:30 JST
});

test("rejects bad input and reports model errors", async () => {
  const f = fakes({ answer, fail: true });
  assert.equal((await handle(req("x".repeat(301)), f.env, f.ctx, f.deps)).status, 400);
  assert.equal((await handle(req(""), f.env, f.ctx, f.deps)).status, 400);
  const r = await handle(req("banks"), f.env, f.ctx, f.deps);
  assert.equal(r.status, 502);
  const other = await handle(new Request("https://w.example/other"), f.env, f.ctx, f.deps);
  assert.equal(other.status, 404);
});

test("foreign origins are not echoed back", async () => {
  const f = fakes({ answer });
  const r = await handle(req("banks", "https://evil.example"), f.env, f.ctx, f.deps);
  assert.equal(r.headers.get("access-control-allow-origin"), "https://tinyinvestmenttools.xyz");
});

test("normalise", () => {
  assert.equal(normalise("  ＲＯＥ  Over\t12％ "), "roe over 12%");
});

test("Workers AI binding is used when there's no Anthropic key, and code fences are tolerated", async () => {
  const seen = [];
  const env = { AI: { run: async (model, params) => {
    seen.push([model, params]);
    return { stop_reason: "end_turn", content: [{ type: "text", text: "```json\n" + JSON.stringify(answer) + "\n```" }] };
  } } };
  const client = modelClient(env);
  const f = fakes({ answer });
  f.deps.client = client;
  const r = await handle(req("machinery"), f.env, f.ctx, f.deps);
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).filter.industries, ["機械"]);
  assert.equal(seen[0][0], CF_MODEL);
  assert.equal(seen[0][1].model, undefined);
  assert.ok(seen[0][1].output_config.format);
});

test("no key and no binding says not configured", async () => {
  assert.equal(modelClient({}), null);
  const f = fakes({ answer });
  delete f.deps.client;
  const r = await handle(req("banks"), f.env, f.ctx, f.deps);
  assert.equal(r.status, 503);
});

test("tolerates wrapped Workers AI replies and reports a reason on failure", async () => {
  const wrapped = modelClient({ AI: { run: async () => ({ result: { content: [{ type: "text", text: JSON.stringify(answer) }] } }) } });
  let f = fakes({ answer });
  f.deps.client = wrapped;
  assert.equal((await handle(req("machinery"), f.env, f.ctx, f.deps)).status, 200);
  const odd = modelClient({ AI: { run: async () => ({ weird: true }) } });
  f = fakes({ answer });
  f.deps.client = odd;
  const r = await handle(req("banks"), f.env, f.ctx, f.deps);
  assert.equal(r.status, 502);
  assert.match((await r.json()).detail, /no text in reply/);
});
