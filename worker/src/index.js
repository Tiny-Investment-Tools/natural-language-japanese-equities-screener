// A small Cloudflare Worker: POST {"query": "..."} and get {"filter": {...}}.
// It keeps the Anthropic API key off the browser, reuses answers to repeated
// questions, and stops calling the model after DAILY_CAP calls a day.

import Anthropic from "@anthropic-ai/sdk";
import fields from "../../data/fields.json" with { type: "json" };
import { jsonSchema, cleanFilter } from "../../web/filter.js";
import { systemPrompt, PROMPT_VERSION } from "./prompt.js";

export const MODEL = "claude-haiku-5-5";
// The same model through Cloudflare Workers AI (no Anthropic account needed).
export const CF_MODEL = "anthropic/claude-haiku-5.5";
const MAX_QUERY = 300;
const CACHE_SECONDS = 7 * 24 * 3600;
const SYSTEM = systemPrompt(fields);
const SCHEMA = jsonSchema(fields);

export function normalise(query) {
  return query.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function corsHeaders(request, env) {
  const origin = request.headers.get("origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    "access-control-allow-origin": ok ? origin : allowed[0] || "null",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "vary": "origin",
  };
}

function reply(body, status, cors, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...cors, ...extra },
  });
}

// Japan's date, so the daily cap resets at midnight JST.
export function today(now = Date.now()) {
  return new Date(now + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

export async function askModel(client, query) {
  const msg = await client.messages.create({
    model: MODEL,
    max_tokens: 4000,
    system: SYSTEM,
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    messages: [{ role: "user", content: query }],
  });
  // Workers AI may wrap the reply or return it in a slightly different shape.
  const m = msg?.result?.content ? msg.result : msg;
  if (m?.stop_reason && m.stop_reason !== "end_turn") throw new Error("model stopped: " + m.stop_reason);
  const text = Array.isArray(m?.content)
    ? m.content.find((b) => b.type === "text")?.text || ""
    : typeof m?.response === "string" ? m.response : "";
  if (!text) throw new Error("no text in reply: " + JSON.stringify(msg).slice(0, 300));
  // Strip a ```json fence, in case a route ignores the JSON format setting.
  const json = text.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "");
  return cleanFilter(JSON.parse(json), fields);
}

// Two ways to reach Haiku 5.5: your own Anthropic API key (ANTHROPIC_API_KEY
// secret), or Cloudflare Workers AI through the AI binding in wrangler.toml,
// billed by Cloudflare. The key wins if both are set.
export function modelClient(env) {
  if (env.ANTHROPIC_API_KEY) {
    return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 15000 });
  }
  if (env.AI) {
    return {
      messages: {
        create: async ({ model, ...params }) => env.AI.run(CF_MODEL, params),
      },
    };
  }
  return null;
}

export async function handle(request, env, ctx, deps = {}) {
  const cors = corsHeaders(request, env);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const url = new URL(request.url);
  if (request.method !== "POST" || url.pathname !== "/parse") return reply({ error: "not_found" }, 404, cors);

  let query;
  try {
    query = (await request.json()).query;
  } catch {
    return reply({ error: "bad_request" }, 400, cors);
  }
  if (typeof query !== "string" || !query.trim()) return reply({ error: "bad_request" }, 400, cors);
  if (query.length > MAX_QUERY) return reply({ error: "too_long" }, 400, cors);

  // 1. Same question asked before? Free answer from the cache.
  const cache = deps.cache ?? caches.default;
  const key = new Request(`https://cache.screener/parse/v${PROMPT_VERSION}?q=${encodeURIComponent(normalise(query))}`);
  const hit = await cache.match(key);
  if (hit) {
    const body = await hit.json();
    return reply({ ...body, cached: true }, 200, cors);
  }

  // 2. Daily cap, so a busy day (or abuse) can't run up the bill.
  const cap = parseInt(env.DAILY_CAP || "300", 10);
  const dayKey = "calls:" + today();
  const used = parseInt((await env.USAGE.get(dayKey)) || "0", 10);
  if (used >= cap) return reply({ error: "daily_cap" }, 429, cors);
  await env.USAGE.put(dayKey, String(used + 1), { expirationTtl: 3 * 24 * 3600 });

  // 3. Ask Claude Haiku 5.5.
  let filter;
  try {
    const client = deps.client ?? modelClient(env);
    if (!client) return reply({ error: "not_configured" }, 503, cors);
    filter = await askModel(client, query);
  } catch (err) {
    console.error("model call failed", err?.status, err?.message);
    // A short reason helps diagnose from the browser; it never holds secrets.
    return reply({ error: "model_error", detail: String(err?.message || err).slice(0, 200) }, 502, cors);
  }

  const body = { filter, model: MODEL };
  ctx.waitUntil(cache.put(key, new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", "cache-control": `public, max-age=${CACHE_SECONDS}` },
  })));
  return reply({ ...body, cached: false }, 200, cors);
}

export default { fetch: (request, env, ctx) => handle(request, env, ctx) };
