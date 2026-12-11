# Where the screener's data comes from

Plain-English notes on every dataset: who publishes it, how we fetch it, how
fresh it is, and what we're allowed to do with it. Checked against the
official docs on 11 Dec 2026. Re-check before changing anything that costs
money or shows data publicly.

## At a glance

| Data | Source | Cost | How fresh | Can we show it publicly? |
|---|---|---|---|---|
| List of listed companies, industry, fiscal year end | EDINET code list (FSA) | Free, no key | Updated by the FSA as companies file | Yes, with credit (PDL1.0) |
| Annual fundamentals: revenue, profits, assets, equity, EPS, BPS, ROE, equity ratio, dividends, cash flows, employees, 5-year history | EDINET annual securities reports (FSA) | Free, needs a free API key | Once a year per company, the day it files (usually 3 months after year end, so late June for March year-ends) | Yes, with credit (PDL1.0) |
| Live prices, market cap, live P/E, P/B, yield, TSE market segment, quarterly results and guidance | J-Quants (JPX) | Free plan is 12 weeks delayed; ¥1,650 to ¥16,500 a month for current data | Daily around 16:30 JST on paid plans | **No.** Private use only, or each user brings their own key |

## EDINET (Financial Services Agency)

**What it is.** The FSA's official filing system. Every listed company must
file its annual securities report (有価証券報告書) there, with the numbers
tagged in XBRL.

**How we fetch it.** A GitHub Actions job runs every night at 22:30 Japan
time (free, because the repo is public):

1. Downloads the EDINET code list (a zip of a CSV, no key needed) and keeps
   the listed companies.
2. Asks the document list API what was filed each day since the last run.
3. For each new annual report, downloads EDINET's own XBRL-to-CSV
   conversion and reads the numbers we need.
4. Writes `data/screener.json` (one row per company), `data/fields.json`
   (what every field means, for the natural-language layer) and
   `data/meta.json` (credit line, build time, how many companies have each
   field), then commits them.

The first run backfills 13 months so every company's latest annual report
is in. That's around 4,000 downloads at one per second, so it takes two or
three nightly runs to finish.

**Delays.** Annual data only changes once a year per company. Quarterly
securities reports were abolished in April 2024, so EDINET now has annual
and half-year reports only. Half-year reports are a later addition.

**Limits.** No published numeric rate limit. The FSA says heavy bursts get
HTTP 429 and may get a key suspended without notice, so we wait one second
between calls and back off on errors. The API has no browser (CORS)
support, so it can only be called from a server or script, which is why the
nightly job does it. Keys unused for 2 years are deleted automatically.
History goes back 10 years.

**Licence.** Public Data License 1.0 (PDL1.0): anyone may reuse it,
commercially too, if they credit the source and say when it was edited. The
credit we show is in `data/meta.json`:
"出典：EDINET（金融庁）、PDL1.0。Tiny Investment Toolsが加工して作成。"
Fields we calculate ourselves (margins, growth, free cash flow) are marked
"derived" in `data/fields.json`. One grey area: the FSA's terms page applies
PDL1.0 to the site's content without explicitly naming company filings. The
financial figures themselves are facts, and many public sites republish them,
so the risk is low.

**What you need to do.** Create a free EDINET account, issue an API key at
<https://api.edinet-fsa.go.jp/>, and add it to this repo as a secret named
`EDINET_API_KEY` (Settings, Secrets and variables, Actions).

## J-Quants (JPX)

**What it is.** The Japan Exchange Group's official data API: daily prices,
listed issue info including market segment (Prime, Standard, Growth),
earnings summaries with company forecasts, earnings dates, and more.

**Plans (tax included, per month):** Free ¥0 (12-week delay, 2 years of
history, 5 requests/min, auto-cancels after a year), Light ¥1,650 (5 years,
60/min), Standard ¥3,300 (10 years, 120/min, adds indices, margin and
short-selling data), Premium ¥16,500 (up to 20 years, 500/min, adds full
financial statements and dividends). Add-ons for minute bars (¥5,500) and
TDnet disclosures (¥11,000) need a paid plan.

**The restriction that matters.** The personal plans are for the account
holder's own use. J-Quants' licence page says the data, and anything
computed from it such as rankings, signals or screen results, may not be
shown to anyone else, even occasionally to friends. Companies can't use the
personal plans at all; they need J-Quants Pro, which is priced on request.
The one allowed pattern is an app where each user brings their own key and
the data never passes through or is stored on the app maker's server.

**How we use it.** `screener_data/jquants.py` only runs with your own key in
the `JQUANTS_API_KEY` environment variable, writes only to the `private/`
folder (ignored by git), and refuses to write into the public `data/`
folder. The nightly job never touches it. A separate workflow, "Check
J-Quants browser access", tests whether J-Quants lets browsers call it
directly, which decides whether visitors can add live prices with their own
key on the public page.

## Sources we looked at and are not using

- **JPX listed companies spreadsheet** (`data_j.xlsx`, monthly). The jpx.co.jp
  terms forbid secondary use and redistribution without JPX permission, so we
  use the EDINET code list instead.
- **TDnet timely disclosures** (earnings releases, guidance). Only through the
  ¥11,000/month J-Quants add-on (same private-use rules) or J-Quants Pro for
  companies.

## Sources

- J-Quants plans and prices: <https://jpx-jquants.com/en>, <https://jpx-jquants.com/en/help/plan>
- J-Quants licence and allowed uses: <https://jpx-jquants.com/ja/help/usage>, <https://jpx-jquants.com/ja/termsofservice>
- J-Quants rate limits: <https://jpx-jquants.com/en/spec/rate-limits>
- J-Quants V2 API: <https://jpx-jquants.com/en/spec/migration-v1-v2>
- EDINET terms (PDL1.0): <https://disclosure2dl.edinet-fsa.go.jp/guide/static/disclosure/WZEK0030.html>
- EDINET API spec: <https://disclosure2dl.edinet-fsa.go.jp/guide/static/disclosure/download/ESE140206.pdf>
- EDINET code list and CSV formats: <https://disclosure2dl.edinet-fsa.go.jp/guide/static/disclosure/download/ESE140133.pdf>
- JPX site terms: <https://www.jpx.co.jp/term-of-use/index.html>
