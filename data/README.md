# Public data (built nightly, do not edit by hand)

- `screener.json`: one row per listed company. Latest annual values plus
  `<field>_history` lists (this year first, then up to 4 prior years).
- `fields.json`: what each field means, its unit and its source.
- `meta.json`: credit line, build time and field coverage.
- `companies.json`, `fundamentals.json`, `state.json`: working files for the
  build.

Source: EDINET (Financial Services Agency of Japan), PDL1.0. Processed by
Tiny Investment Tools. See ../docs/DATA_SOURCES.md.
