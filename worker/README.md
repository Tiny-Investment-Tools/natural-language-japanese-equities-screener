# Query-to-filter function

A tiny Cloudflare Worker. The screener page sends it the words a visitor
typed; it asks **Claude Haiku 5.5** to turn them into a filter (only fields we
really have) and sends the filter back. The screening itself happens in the
visitor's browser.

- **Your API key stays here**, never in the browser.
- **Repeated questions are free:** answers are cached for 7 days.
- **Daily cap:** after `DAILY_CAP` model calls in a Japan day (default 300) it
  says "daily limit reached" and the page falls back to its free rule-based
  reader until midnight JST.
- **Cost:** about $0.0004 per new question (roughly 2,500 tokens in, 300 out at
  $0.10 / $0.50 per million). 300 a day is at most about 12 US cents a day.
- **Hosting:** Cloudflare's free Workers plan (100,000 requests and 1,000 KV
  writes a day). No card needed.

Until this is deployed, the page works without it using the rule-based reader.

## Deploy (about 10 minutes, once)

There are two ways to pay for Haiku 5.5. The code handles both.

- **A. Through Cloudflare (Workers AI).** Only a Cloudflare account. The
  `[ai]` binding in `wrangler.toml` lets the function call
  `anthropic/claude-haiku-5.5` directly, so **no API token is needed**: don't
  create a "Workers AI API Token" (that is only for calling from outside
  Cloudflare). Cloudflare bills the usage; check its billing page for whether
  this model needs Workers Paid or credits on your account.
- **B. Your own Anthropic API key.** An account at console.anthropic.com with a
  few dollars of prepaid credit, no monthly fee. Set a monthly spend limit there
  (e.g. $5) as a second safety net. Delete the `[ai]` lines from
  `wrangler.toml`. If both are set up, the key is used.

```
cd worker
npm install
npx wrangler login                      # opens Cloudflare in your browser
npx wrangler kv namespace create USAGE  # paste the printed id into wrangler.toml
npx wrangler secret put ANTHROPIC_API_KEY   # option B only
npx wrangler deploy
```

`deploy` prints an address like
`https://screener-query.<your-name>.workers.dev`. Put that address plus
`/parse` into `web/config.js` as `API_URL` and push. The site picks it up on its
next build.

## Change things

- Daily cap or allowed sites: edit `[vars]` in `wrangler.toml`, then
  `npx wrangler deploy`.
- The model's instructions: `src/prompt.js`. Bump `PROMPT_VERSION` so old cached
  answers aren't reused.
- If Haiku misreads tricky questions, change `MODEL` in `src/index.js` to
  `claude-sonnet-5-5` (about 20 times the cost per question).

## Test

```
npm test
```

The tests use a fake model, so they cost nothing.
