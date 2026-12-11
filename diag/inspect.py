import os, sys
sys.path.insert(0, ".")
from screener_data import edinet
from screener_data.fields import EDINET_FIELDS
c = edinet.Client(os.environ["EDINET_API_KEY"], min_interval=0.5)
for doc in sys.argv[1:]:
    v = edinet.extract(edinet.read_facts(c.fetch_csv_zip(doc)), EDINET_FIELDS)
    print("=====", doc)
    for k in sorted(v): print("  ", k, v[k])
    print("   MISSING:", [f["key"] for f in EDINET_FIELDS if f["key"] not in v])
