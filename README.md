# Natural-language Japanese equities screener

Screen every company listed in Japan by typing what you want, e.g.
"profitable machinery makers with ROE over 12% and growing revenue".
Part of the Tiny Investment Tools 365-day challenge. It will live at
`/terminal` on tinyinvestmenttools.xyz.

This repo currently holds the **data layer**. Read
[docs/DATA_SOURCES.md](docs/DATA_SOURCES.md) for where every number comes
from, how fresh it is and what we're allowed to show.

## How it works

- `screener_data/edinet.py` fetches the company list and annual reports from
  EDINET, the FSA's free filing system.
- `screener_data/fields.py` lists every field the screener can filter on.
  It's written to `data/fields.json` so the natural-language layer knows what
  exists.
- `screener_data/build.py` turns it all into `data/screener.json`, one row
  per company.
- `screener_data/jquants.py` is for **private** use with your own J-Quants
  key only. Its data never goes into `data/`.
- `.github/workflows/refresh-data.yml` runs the build every night for free.

## Run it yourself

Only Python 3 is needed, nothing to install.

```
export EDINET_API_KEY=your-free-key     # from https://api.edinet-fsa.go.jp/
python3 -m screener_data update
python3 -m unittest
```
