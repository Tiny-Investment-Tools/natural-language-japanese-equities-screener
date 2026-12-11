"""Build the public screener data from EDINET.

    python -m screener_data update      # everything below, in order
    python -m screener_data companies   # data/companies.json
    python -m screener_data filings     # data/fundamentals.json (needs EDINET_API_KEY)
    python -m screener_data publish     # data/screener.json, fields.json, meta.json

The first `filings` run backfills about 13 months of annual reports, so every
listed company's latest one is in. That is roughly 4,000 downloads at one
per second, so it is split across runs with --max-docs; each later run only
reads the days since the last one.
"""

import argparse
import datetime as dt
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor

from . import edinet
from .fields import EDINET_FIELDS, catalog

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(HERE, "data")
BACKFILL_DAYS = 400
# Bump when the parser changes, so filings already read are read again.
EXTRACT_VERSION = 6
JST = dt.timezone(dt.timedelta(hours=9))

ATTRIBUTION = {
    "source": "EDINET (Financial Services Agency of Japan)",
    "source_url": "https://disclosure2.edinet-fsa.go.jp/",
    "licence": "Public Data License 1.0 (PDL1.0)",
    "licence_url": "https://www.digital.go.jp/resources/open_data/public_data_license_v1.0",
    "credit_ja": "出典：EDINET（金融庁）、PDL1.0。Tiny Investment Toolsが加工して作成。",
    "credit_en": "Source: EDINET (Financial Services Agency of Japan), PDL1.0. "
                 "Processed by Tiny Investment Tools; derived fields are our own calculations.",
}


def path(name):
    return os.path.join(DATA, name)


def load(name, default):
    try:
        with open(path(name)) as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def save(name, obj):
    os.makedirs(DATA, exist_ok=True)
    tmp = path(name) + ".tmp"
    with open(tmp, "w") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")
    os.replace(tmp, path(name))


def today_jst():
    return dt.datetime.now(JST).date()


# ------------------------------------------------------------------ commands

def cmd_companies(_args):
    companies = edinet.parse_code_list(edinet.download_code_list())
    if len(companies) < 1000:
        sys.exit(f"Only {len(companies)} listed companies in the EDINET code list; "
                 "refusing to overwrite companies.json. The file format may have changed.")
    save("companies.json", companies)
    print(f"companies.json: {len(companies)} listed companies")


def _read(client, doc):
    """Download one filing and pull out the fields. Runs in a worker thread."""
    try:
        facts = edinet.read_facts(client.fetch_csv_zip(doc["docID"]))
    except edinet.EdinetError as err:
        return doc, None, str(err)
    return doc, edinet.extract(facts, EDINET_FIELDS), None


def cmd_filings(args):
    client = edinet.Client(os.environ.get("EDINET_API_KEY", ""), min_interval=args.interval)
    state = load("state.json", {})
    funds = load("fundamentals.json", {})
    last = state.get("last_complete_date")
    if state.get("v") != EXTRACT_VERSION:
        last = None  # the parser changed: read every filing again
    start = (dt.date.fromisoformat(last) + dt.timedelta(days=1)) if last \
        else today_jst() - dt.timedelta(days=BACKFILL_DAYS)
    end = today_jst()
    downloads = seen = 0
    pool = ThreadPoolExecutor(max_workers=max(1, args.workers))
    day = start
    while day <= end:
        iso = day.isoformat()
        listed = client.list_documents(iso)
        seen += len(listed)
        docs = [d for d in listed if edinet.is_listed_annual_report(d)]
        todo = []
        for doc in docs:
            code = edinet.sec_code(doc["secCode"])
            have = funds.get(code)
            if have and have.get("period_end", "") > (doc.get("periodEnd") or ""):
                continue  # we already hold a newer year
            if have and have.get("doc_id") == doc["docID"] \
                    and have.get("v") == EXTRACT_VERSION:
                continue
            todo.append(doc)
        if downloads + len(todo) > args.max_docs:
            save("fundamentals.json", funds)
            save("state.json", state)
            print(f"Stopped at {iso} after {downloads} downloads (--max-docs). "
                  "The next run continues from here.")
            return
        for doc, values, err in pool.map(lambda d: _read(client, d), todo):
            code = edinet.sec_code(doc["secCode"])
            if err:
                print(f"  skip {code} {doc['docID']}: {err}")
                continue
            downloads += 1
            have = funds.get(code)
            if have and have.get("period_end", "") > (doc.get("periodEnd") or ""):
                continue  # a newer year arrived earlier the same day
            funds[code] = {
                "doc_id": doc["docID"],
                "v": EXTRACT_VERSION,
                "edinet_code": doc.get("edinetCode"),
                "period_end": doc.get("periodEnd"),
                "submitted": doc.get("submitDateTime"),
                "values": values,
            }
        # Today's list can still grow, so only mark finished days as done.
        if day < end:
            state["last_complete_date"] = iso
            state["v"] = EXTRACT_VERSION
        if docs:
            print(f"{iso}: {len(docs)} annual report(s)")
        day += dt.timedelta(days=1)
    if (end - start).days >= 7 and seen == 0:
        sys.exit(f"EDINET listed no filings at all between {start} and {end}. "
                 "That can't be right, so nothing was saved. Check the API key.")
    save("fundamentals.json", funds)
    save("state.json", state)
    print(f"fundamentals.json: {len(funds)} companies ({downloads} new downloads, "
          f"{seen} filings listed)")


def _latest(series, i=0):
    return series[i] if series and len(series) > i else None


def _ratio(a, b):
    if a is None or b in (None, 0):
        return None
    return round(a / b, 4)


def derive(values):
    g = values.get
    rev, ni = g("revenue") or [], g("net_income") or []
    out = {
        "operating_margin": _ratio(_latest(g("operating_income")), _latest(rev)),
        "net_margin": _ratio(_latest(ni), _latest(rev)),
        "revenue_growth": None, "net_income_growth": None,
        "revenue_cagr_4y": None, "free_cash_flow": None,
    }
    if _latest(rev, 1):
        out["revenue_growth"] = round(rev[0] / rev[1] - 1, 4) if rev[0] is not None else None
    if _latest(ni, 1) and _latest(ni, 1) > 0 and ni[0] is not None:
        out["net_income_growth"] = round(ni[0] / ni[1] - 1, 4)
    if _latest(rev, 4) and rev[0] and rev[0] > 0 and rev[4] > 0:
        out["revenue_cagr_4y"] = round((rev[0] / rev[4]) ** 0.25 - 1, 4)
    ocf, icf = _latest(g("operating_cf")), _latest(g("investing_cf"))
    if ocf is not None and icf is not None:
        out["free_cash_flow"] = ocf + icf
    return out


def cmd_publish(_args):
    companies = load("companies.json", {})
    funds = load("fundamentals.json", {})
    rows, coverage = [], {}
    for code, co in sorted(companies.items()):
        row = {k: co[k] for k in ("code", "name", "name_en", "industry", "fiscal_year_end")}
        f = funds.get(code)
        if f:
            row["period_end"] = f["period_end"]
            row["doc_id"] = f["doc_id"]
            for key, series in f["values"].items():
                row[key] = _latest(series)
                row[key + "_history"] = series
                coverage[key] = coverage.get(key, 0) + (row[key] is not None)
            row.update(derive(f["values"]))
        rows.append(row)
    save("screener.json", rows)
    save("fields.json", catalog())
    with_funds = sum(1 for r in rows if "period_end" in r)
    save("meta.json", {
        **ATTRIBUTION,
        "built_at": dt.datetime.now(JST).isoformat(timespec="minutes"),
        "companies": len(rows),
        "companies_with_fundamentals": with_funds,
        "field_coverage": dict(sorted(coverage.items())),
    })
    print(f"screener.json: {len(rows)} companies, {with_funds} with fundamentals")
    for key, n in sorted(coverage.items()):
        print(f"  {key}: {n}")


def main(argv=None):
    p = argparse.ArgumentParser(prog="python -m screener_data")
    p.add_argument("command", choices=["update", "companies", "filings", "publish"])
    p.add_argument("--max-docs", type=int, default=4000,
                   help="most filings to download in one run (default 4000)")
    p.add_argument("--workers", type=int, default=4,
                   help="filings downloaded at the same time (default 4)")
    p.add_argument("--interval", type=float, default=1.0,
                   help="seconds between EDINET calls (default 1)")
    args = p.parse_args(argv)
    try:
        if args.command in ("update", "companies"):
            cmd_companies(args)
        if args.command in ("update", "filings"):
            cmd_filings(args)
        if args.command in ("update", "publish"):
            cmd_publish(args)
    except edinet.EdinetError as err:
        sys.exit(str(err))
