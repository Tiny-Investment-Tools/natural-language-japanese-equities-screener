"""EDINET (Financial Services Agency) client and parsers.

Where the data comes from
  EDINET is the FSA's official filing system. Every listed company files its
  annual securities report (有価証券報告書) there, with the numbers tagged in
  XBRL. The API is free; you need a free API key from
  https://api.edinet-fsa.go.jp/ (EDINET account -> API key issuance screen).

How it is fetched
  1. Company list: a zip of a Shift_JIS CSV, no key needed.
  2. Document list API: one call per calendar day lists every filing that day.
  3. Document API with type=5: a zip of CSV files that EDINET converts from
     the XBRL (UTF-16LE, tab separated). We read numbers straight from those.

Licence
  Public Data License 1.0 (PDL1.0): reuse, including commercial and public
  display, is allowed if you credit the source and say when data was edited.

Uses only the Python standard library.
"""

import csv
import io
import json
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

API = "https://api.edinet-fsa.go.jp/api/v2"
CODE_LIST_URL = "https://disclosure2dl.edinet-fsa.go.jp/searchdocument/codelist/Edinetcode.zip"
USER_AGENT = "tiny-investment-tools-screener/0.1"

DOC_ANNUAL_REPORT = "120"      # 有価証券報告書
DOC_ANNUAL_AMENDMENT = "130"   # 訂正有価証券報告書 (handled later)
DOC_HALF_YEAR_REPORT = "160"   # 半期報告書 (handled later)


class EdinetError(Exception):
    pass


class Client:
    """Small polite client. EDINET publishes no numeric rate limit, only that
    heavy bursts get HTTP 429 and may get a key suspended, so we wait
    `min_interval` seconds between calls and back off on 429/5xx."""

    def __init__(self, api_key, min_interval=1.0, retries=4, opener=None):
        # A pasted secret often carries a stray space, newline or quotes.
        api_key = (api_key or "").strip().strip('"\'').strip()
        if not api_key:
            raise EdinetError("EDINET_API_KEY is not set. Get a free key at "
                              "https://api.edinet-fsa.go.jp/ and add it as a secret.")
        self.api_key = api_key
        self.min_interval = min_interval
        self.retries = retries
        self._last = 0.0
        self._lock = threading.Lock()
        self._open = opener or urllib.request.urlopen

    def _get(self, url, params):
        params = {**params, "Subscription-Key": self.api_key}
        full = url + "?" + urllib.parse.urlencode(params)
        for attempt in range(self.retries + 1):
            # Calls may come from several threads; space their starts.
            with self._lock:
                wait = self.min_interval - (time.monotonic() - self._last)
                if wait > 0:
                    time.sleep(wait)
                self._last = time.monotonic()
            req = urllib.request.Request(full, headers={"User-Agent": USER_AGENT})
            try:
                with self._open(req, timeout=60) as resp:
                    return resp.read(), resp.headers.get("Content-Type", "")
            except urllib.error.HTTPError as err:
                if err.code in (429, 500, 502, 503, 504) and attempt < self.retries:
                    time.sleep(min(60, 5 * 2 ** attempt))
                    continue
                raise EdinetError(f"EDINET returned HTTP {err.code} for {url}") from None
            except urllib.error.URLError as err:
                if attempt < self.retries:
                    time.sleep(5 * 2 ** attempt)
                    continue
                raise EdinetError(f"Could not reach EDINET: {err.reason}") from None
        raise EdinetError("unreachable")

    def list_documents(self, date):
        """Every filing submitted on `date` (YYYY-MM-DD)."""
        body, _ = self._get(f"{API}/documents.json", {"date": date, "type": 2})
        try:
            data = json.loads(body)
        except ValueError:
            raise EdinetError(f"EDINET document list for {date} was not JSON: {body[:200]!r}") from None
        # EDINET reports some errors, such as a bad API key, as HTTP 200 with
        # a body like {"StatusCode": 401, "message": "..."} and no results.
        meta = data.get("metadata") or {}
        status = str(meta.get("status") or data.get("StatusCode") or data.get("statusCode") or "")
        if status != "200" or not isinstance(data.get("results"), list):
            msg = meta.get("message") or data.get("message") or str(data)[:200]
            raise EdinetError(f"EDINET document list for {date} failed ({status or 'no status'}): {msg}")
        return data["results"]

    def fetch_csv_zip(self, doc_id):
        """The XBRL-to-CSV zip for one filing."""
        body, ctype = self._get(f"{API}/documents/{doc_id}", {"type": 5})
        if "json" in ctype:  # errors come back as JSON instead of a zip
            raise EdinetError(f"EDINET could not return CSV for {doc_id}: {body[:200]!r}")
        return body


def is_listed_annual_report(doc):
    """True for a live annual report from a listed company that has CSV data."""
    return (doc.get("docTypeCode") == DOC_ANNUAL_REPORT
            and bool(doc.get("secCode"))
            and doc.get("csvFlag") == "1"
            and doc.get("withdrawalStatus", "0") == "0")


def sec_code(raw):
    """EDINET uses 5-character codes (72030); the market uses 4 (7203).
    New-style codes with letters (e.g. 130A0) work the same way."""
    raw = (raw or "").strip()
    if len(raw) == 5 and raw.endswith("0"):
        return raw[:4]
    return raw


# ------------------------------------------------------------- company list

def download_code_list(opener=None):
    req = urllib.request.Request(CODE_LIST_URL, headers={"User-Agent": USER_AGENT})
    with (opener or urllib.request.urlopen)(req, timeout=120) as resp:
        return resp.read()


def parse_code_list(zip_bytes):
    """Listed domestic companies from the EDINET code list.

    The CSV is Shift_JIS. Row 1 is the download date and count, row 2 the
    headers. Only rows that are listed (上場) and have a securities code are
    kept, keyed by the 4-character code."""
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as z:
        name = next(n for n in z.namelist() if n.lower().endswith(".csv"))
        text = z.read(name).decode("cp932")
    rows = list(csv.reader(io.StringIO(text)))
    header_idx = next(i for i, r in enumerate(rows[:5]) if r and "ＥＤＩＮＥＴコード" in r[0])
    header = rows[header_idx]
    col = {h: i for i, h in enumerate(header)}

    def get(r, h):
        i = col.get(h)
        return r[i].strip() if i is not None and i < len(r) else ""

    out = {}
    for r in rows[header_idx + 1:]:
        if not r:
            continue
        code = sec_code(get(r, "証券コード"))
        if not code or get(r, "上場区分") != "上場":
            continue
        out[code] = {
            "code": code,
            "edinet_code": get(r, "ＥＤＩＮＥＴコード"),
            "name": get(r, "提出者名"),
            "name_en": get(r, "提出者名（英字）"),
            "industry": get(r, "提出者業種"),
            "fiscal_year_end": get(r, "決算日"),
            "consolidated": get(r, "連結の有無") == "有",
        }
    return out


# --------------------------------------------------------- XBRL-to-CSV facts

def read_facts(zip_bytes):
    """All rows from the main report CSV(s) in a type=5 zip.

    The zip holds the report (jpcrp...) and audit reports (jpaud...). Files
    are UTF-16 with a BOM, tab separated, quoted. Returns a list of dicts with
    keys element, context, consolidated, value."""
    facts = []
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as z:
        for name in z.namelist():
            base = name.rsplit("/", 1)[-1]
            if not (base.startswith("jpcrp") and base.endswith(".csv")):
                continue
            text = z.read(name).decode("utf-16")
            reader = csv.reader(io.StringIO(text), delimiter="\t")
            next(reader, None)  # header
            for r in reader:
                if len(r) < 9:
                    continue
                facts.append({"element": r[0], "context": r[2],
                              "consolidated": r[4], "value": r[8]})
    return facts


def _number(value):
    v = value.strip().replace(",", "")
    if v in ("", "－", "-", "―", "—"):
        return None
    try:
        n = float(v)
    except ValueError:
        return None
    return int(n) if n.is_integer() and abs(n) < 1e18 and "." not in v else n


def _period(context):
    """'CurrentYearDuration' -> 0, 'Prior3YearInstant' -> 3, else None.
    Contexts with a member suffix (segments, non-consolidated) are not
    plain company totals, except the non-consolidated member, which we use
    when the company has no consolidated figures."""
    base, _, member = context.partition("_")
    if member and member != "NonConsolidatedMember":
        return None, False
    nonconsol = member == "NonConsolidatedMember"
    if base.startswith("CurrentYear"):
        return 0, nonconsol
    if base.startswith("Prior") and "Year" in base:
        n = base[len("Prior"):base.index("Year")]
        if n.isdigit():
            return int(n), nonconsol
    return None, False


_RESULTS_TABLE = re.compile(r"(SummaryOfBusinessResults|KeyFinancialData)$")


def extract(facts, fields):
    """Turn raw facts into {field_key: [value_this_year, prior_1, ...]}.

    Consolidated (group) figures always beat parent-only ones, even when the
    parent-only figure sits under an element listed earlier: an IFRS company
    such as Toyota reports group revenue under the IFRS element and its
    parent-only sales under the Japanese GAAP one. Within each kind, the
    first element ID (in catalog order) that has any value wins, and a
    series never mixes the two kinds. A company that reports any group
    figures gets no parent-only fallback at all, because a parent-only
    number next to group numbers would mislead a screen."""
    index = {}
    for f in facts:
        years_ago, nonconsol = _period(f["context"])
        if years_ago is None or years_ago > 4:
            continue
        val = _number(f["value"])
        if val is None:
            continue
        rank = 1 if (nonconsol or f["consolidated"] == "個別") else 0
        index.setdefault((f["element"], years_ago, rank), val)

    # A company has group figures only if its group (rank 0) facts include
    # real financial results. Parent-only filers still report share counts
    # and audit fees with no member, which must not count as group data.
    known = {e for field in fields if not field.get("parent_ok")
             for e in field["elements"] + field.get("fallback", [])}
    has_group = any(
        k[2] == 0 and (k[0] in known or _RESULTS_TABLE.search(k[0]))
        for k in index)
    out = {}
    for field in fields:
        # Dividends are a parent-company figure even in group reports.
        ranks = (0, 1) if field.get("parent_ok") or not has_group else (0,)
        for rank in ranks:
            series = _best_series(index, _candidates(index, field, rank), rank)
            if series is not None:
                out[field["key"]] = series
                break
    return out


def _candidates(index, field, rank):
    """Element IDs that may hold this field, best first: the standard list,
    then company-specific labels matched by name (e.g. Toyota's IFRS
    revenue), then the financial statements themselves."""
    names = [e for e in field["elements"]]
    if field.get("pattern"):
        pat = re.compile(field["pattern"])
        found = {k[0] for k in index if k[2] == rank
                 and pat.search(k[0].rsplit(":", 1)[-1])}
        # Most years first, so a full five-year label beats a stray one.
        names += sorted(found - set(names), key=lambda e: (
            -sum((e, y, rank) in index for y in range(5)), e))
    names += [e for e in field.get("fallback", []) if e not in names]
    return names


def _best_series(index, elements, rank):
    """Build one five-year series. Elements that have this year's figure
    come first, so a company that moved from Japanese GAAP to IFRS shows
    its new IFRS figures for recent years and its older Japanese GAAP
    figures for the years before."""
    rows = []
    for order, element in enumerate(elements):
        series = [index.get((element, y, rank)) for y in range(5)]
        if any(v is not None for v in series):
            rows.append((series[0] is None, order, series))
    if not rows:
        return None
    rows.sort(key=lambda r: (r[0], r[1]))
    merged = [next((r[2][y] for r in rows if r[2][y] is not None), None)
              for y in range(5)]
    while merged and merged[-1] is None:
        merged.pop()
    return merged