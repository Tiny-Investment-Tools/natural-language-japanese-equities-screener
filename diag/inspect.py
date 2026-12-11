import os, re, sys
sys.path.insert(0, ".")
from screener_data import edinet
c = edinet.Client(os.environ["EDINET_API_KEY"], min_interval=0.5)
for doc in sys.argv[1:]:
    facts = edinet.read_facts(c.fetch_csv_zip(doc))
    print("=====", doc, len(facts), "facts")
    seen = set()
    for f in facts:
        if not f["context"].startswith("CurrentYear"):
            continue
        local = f["element"].rsplit(":", 1)[-1]
        if re.search(r"Revenue|Sales|PerShare|ReturnOnEquity|OperatingProfit|OperatingIncome|ProfitLoss", local) \
                and (f["element"], f["context"]) not in seen:
            seen.add((f["element"], f["context"]))
            print(f["element"], "|", f["context"], "|", f["consolidated"], "|", f["value"][:20])
