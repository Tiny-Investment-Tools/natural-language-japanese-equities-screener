"""J-Quants (JPX) client for PRIVATE use only.

Read this before using it
  J-Quants personal plans allow use by the account holder only. Their
  licence page (https://jpx-jquants.com/ja/help/usage) says the data, and
  values computed from it such as rankings or signals, may not be shown to
  anyone else, and that an app may only use it if each user brings their own
  key and the data never passes through or is stored on the app maker's
  server. So this module:

  * reads the key from the JQUANTS_API_KEY environment variable,
  * writes only to the private/ folder, which is in .gitignore,
  * refuses to write anywhere inside data/ (the public folder).

  Nothing from here is ever published by the GitHub Actions workflow.

How it is fetched
  REST API at https://api.jquants.com/v2, key in the x-api-key header.
  Results are in a "data" list; long results continue via pagination_key.

Delays and limits (official docs, checked Dec 2026)
  Free: 12-week delay, 2 years history, 5 requests/min.
  Light ¥1,650/mo: 60/min. Standard ¥3,300/mo: 120/min. Premium ¥16,500/mo: 500/min.
  Daily prices are updated around 16:30 JST. Financial summary and details
  endpoints are capped at 60/min on every plan. HTTP 429 has no Retry-After;
  wait at least a minute, and 429s count against the limit.
"""

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

API = "https://api.jquants.com/v2"
PER_MINUTE = {"free": 5, "light": 60, "standard": 120, "premium": 500}
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PRIVATE_DIR = os.path.join(HERE, "private")
PUBLIC_DIR = os.path.join(HERE, "data")


class JQuantsError(Exception):
    pass


class Client:
    def __init__(self, api_key=None, plan="free", opener=None):
        self.api_key = api_key or os.environ.get("JQUANTS_API_KEY", "")
        if not self.api_key:
            raise JQuantsError("Set JQUANTS_API_KEY to your own J-Quants API key.")
        plan = (plan or os.environ.get("JQUANTS_PLAN", "free")).lower()
        self.min_interval = 60.0 / PER_MINUTE.get(plan, 5)
        self._last = 0.0
        self._open = opener or urllib.request.urlopen

    def _get(self, path, params):
        url = f"{API}{path}?{urllib.parse.urlencode(params)}"
        for attempt in range(4):
            wait = self.min_interval - (time.monotonic() - self._last)
            if wait > 0:
                time.sleep(wait)
            self._last = time.monotonic()
            req = urllib.request.Request(url, headers={"x-api-key": self.api_key})
            try:
                with self._open(req, timeout=60) as resp:
                    return json.loads(resp.read())
            except urllib.error.HTTPError as err:
                if err.code == 429 and attempt < 3:
                    time.sleep(120)  # sliding 1-minute window; docs advise ~2 min
                    continue
                raise JQuantsError(f"J-Quants returned HTTP {err.code} for {path}") from None
        raise JQuantsError(f"J-Quants kept rate-limiting {path}")

    def get_all(self, path, **params):
        """Follow pagination_key until every row is in."""
        rows = []
        while True:
            page = self._get(path, params)
            rows.extend(page.get("data", []))
            key = page.get("pagination_key")
            if not key:
                return rows
            params = {**params, "pagination_key": key}

    def listed_issues(self, date=None):
        return self.get_all("/equities/master", **({"date": date} if date else {}))

    def daily_bars(self, date):
        return self.get_all("/equities/bars/daily", date=date)

    def financial_summaries(self, date):
        return self.get_all("/fins/summary", date=date)


def save_private(name, obj):
    """Write to private/ only. Raises if asked to write into data/."""
    path = os.path.realpath(os.path.join(PRIVATE_DIR, name))
    if not path.startswith(os.path.realpath(PRIVATE_DIR) + os.sep):
        raise JQuantsError("J-Quants data may only be saved inside private/.")
    if path.startswith(os.path.realpath(PUBLIC_DIR) + os.sep):
        raise JQuantsError("J-Quants data must never go into the public data/ folder.")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(obj, f, ensure_ascii=False)
    return path
