# Natural-language Japanese equities screener

Screen every company listed in Japan by typing what you want, e.g.
"profitable machinery makers with ROE over 12% and growing revenue".
Part of [Tiny Investment Tools](https://tinyinvestmenttools.xyz/). Live at
<https://tinyinvestmenttools.xyz/tools/japanese-stock-screener/>.

Read [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md) for where every number comes
from, how fresh it is and what we're allowed to show.

## How it works

The page (`web/`):

- `web/index.html` and `web/app.js` are the screener page. The site repo
  ([umbrella](https://github.com/Tiny-Investment-Tools/umbrella)) copies `web/`
  and the public data files to `/japanese-stock-screener/` when it builds.
- A question becomes a **filter**, shown as chips that people can click to
  change. The format is described at the top of `web/filter.js`.
- `web/filter.js` also does the screening, in the browser, on
  `data/screener.json`. No database, nothing to pay per search.
- The words-to-filter step uses Claude Haiku 5.5 through the small function in
  `worker/` when `web/config.js` has its address. Otherwise, or when the daily
  cap is reached, `web/local-parser.js` reads the question with simple rules.
- Screens are saved in the address bar, so a link reopens the same screen.

The data:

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

To try the page, serve the repo and open `/web/`:

```
python3 -m http.server 8000      # then open http://localhost:8000/web/
npm test                         # page tests (Node 20+, nothing to install)
```
