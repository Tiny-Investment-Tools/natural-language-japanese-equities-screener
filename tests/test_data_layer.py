import io
import json
import os
import tempfile
import unittest
import zipfile
from unittest import mock

from screener_data import build, edinet, jquants
from screener_data.fields import EDINET_FIELDS, catalog


def code_list_zip(rows):
    header = ["ＥＤＩＮＥＴコード", "提出者種別", "上場区分", "連結の有無", "資本金", "決算日",
              "提出者名", "提出者名（英字）", "提出者名（ヨミ）", "所在地", "提出者業種",
              "証券コード", "提出者法人番号"]
    lines = ["ダウンロード実行日,2026年12月11日現在,件数,3件", ",".join(header)]
    lines += [",".join(r) for r in rows]
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("EdinetcodeDlInfo.csv", "\r\n".join(lines).encode("cp932"))
    return buf.getvalue()


def xbrl_csv_zip(rows, audit_rows=()):
    def tsv(rs):
        head = ["要素ID", "項目名", "コンテキストID", "相対年度", "連結・個別",
                "期間・時点", "ユニットID", "単位", "値"]
        out = ["\t".join(f'"{c}"' for c in head)]
        out += ["\t".join(f'"{c}"' for c in r) for r in rs]
        return "\r\n".join(out).encode("utf-16")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("XBRL_TO_CSV/jpcrp030000-asr-001_E02144-000_2026-03-31_01_2026-06-20.csv", tsv(rows))
        z.writestr("XBRL_TO_CSV/jpaud-aar-cn-001_E02144-000_2026-03-31_01_2026-06-20.csv", tsv(audit_rows))
    return buf.getvalue()


def fact(element, context, value, consol="連結"):
    return [element, "", context, "", consol, "", "JPY", "円", value]


SAMPLE = [
    fact("jpcrp_cor:RevenueIFRSSummaryOfBusinessResults", "CurrentYearDuration", "48000000000000"),
    fact("jpcrp_cor:RevenueIFRSSummaryOfBusinessResults", "Prior1YearDuration", "45000000000000"),
    fact("jpcrp_cor:RevenueIFRSSummaryOfBusinessResults", "Prior4YearDuration", "30000000000000"),
    fact("jpigp_cor:OperatingProfitLossIFRS", "CurrentYearDuration", "4800000000000"),
    fact("jpcrp_cor:ProfitLossAttributableToOwnersOfParentIFRSSummaryOfBusinessResults",
         "CurrentYearDuration", "4000000000000"),
    fact("jpcrp_cor:ProfitLossAttributableToOwnersOfParentIFRSSummaryOfBusinessResults",
         "Prior1YearDuration", "5000000000000"),
    fact("jpcrp_cor:RateOfReturnOnEquityIFRSSummaryOfBusinessResults", "CurrentYearDuration", "0.115"),
    # Non-consolidated value must lose to the consolidated one.
    fact("jpcrp_cor:RateOfReturnOnEquityIFRSSummaryOfBusinessResults",
         "CurrentYearDuration_NonConsolidatedMember", "0.2", "個別"),
    # Segment rows are not company totals.
    fact("jpcrp_cor:NumberOfEmployees", "CurrentYearInstant_AutomotiveReportableSegmentMember", "100"),
    fact("jpcrp_cor:NumberOfEmployees", "CurrentYearInstant", "380000"),
    fact("jpcrp_cor:DividendPaidPerShareSummaryOfBusinessResults",
         "CurrentYearDuration_NonConsolidatedMember", "95.00", "個別"),
    fact("jpcrp_cor:PayoutRatioSummaryOfBusinessResults", "CurrentYearDuration", "－"),
    fact("jpcrp_cor:NetCashProvidedByUsedInOperatingActivitiesSummaryOfBusinessResults",
         "CurrentYearDuration", "4000"),
    fact("jpcrp_cor:NetCashProvidedByUsedInInvestingActivitiesSummaryOfBusinessResults",
         "CurrentYearDuration", "-1500"),
]


class CodeListTest(unittest.TestCase):
    def test_keeps_listed_companies_with_4_char_codes(self):
        z = code_list_zip([
            ["E02144", "内国法人・組合", "上場", "有", "635401", "3月31日", "トヨタ自動車株式会社",
             "TOYOTA MOTOR CORPORATION", "トヨタジドウシャ", "愛知県", "輸送用機器", "72030", "1180301018771"],
            ["E99999", "内国法人・組合", "非上場", "無", "10", "3月31日", "非上場株式会社",
             "", "", "東京都", "サービス業", "", ""],
            ["E39999", "内国法人・組合", "上場", "無", "10", "12月31日", "新コード株式会社",
             "NEW CODE INC.", "", "東京都", "情報・通信業", "130A0", ""],
        ])
        got = edinet.parse_code_list(z)
        self.assertEqual(sorted(got), ["130A", "7203"])
        self.assertEqual(got["7203"]["industry"], "輸送用機器")
        self.assertTrue(got["7203"]["consolidated"])


class FactsTest(unittest.TestCase):
    def test_reads_only_report_csv_and_extracts_series(self):
        facts = edinet.read_facts(xbrl_csv_zip(SAMPLE, [fact("jpcrp_cor:NumberOfEmployees", "CurrentYearInstant", "1")]))
        self.assertEqual(len(facts), len(SAMPLE))
        v = edinet.extract(facts, EDINET_FIELDS)
        self.assertEqual(v["revenue"], [48000000000000, 45000000000000, None, None, 30000000000000])
        self.assertEqual(v["roe"], [0.115])
        self.assertEqual(v["employees"], [380000])
        self.assertEqual(v["dividend_per_share"], [95.0])
        self.assertNotIn("payout_ratio", v)

    def test_group_figures_beat_parent_only_figures(self):
        # Like Toyota: parent-only sales under the J-GAAP element, group
        # revenue under the IFRS one; employees for the group this year but
        # only parent-only history.
        facts = edinet.read_facts(xbrl_csv_zip([
            fact("jpcrp_cor:NetSalesSummaryOfBusinessResults",
                 "CurrentYearDuration_NonConsolidatedMember", "18", "個別"),
            fact("jpcrp_cor:RevenueIFRSSummaryOfBusinessResults", "CurrentYearDuration", "48"),
            fact("jpcrp_cor:RevenueIFRSSummaryOfBusinessResults", "Prior1YearDuration", "45"),
            fact("jpcrp_cor:NumberOfEmployees", "CurrentYearInstant", "390000"),
            fact("jpcrp_cor:NumberOfEmployees", "Prior1YearInstant_NonConsolidatedMember", "71000", "個別"),
            fact("jpcrp_cor:NetAssetsSummaryOfBusinessResults",
                 "CurrentYearInstant_NonConsolidatedMember", "7", "個別"),
        ]))
        v = edinet.extract(facts, EDINET_FIELDS)
        self.assertEqual(v["revenue"], [48, 45])
        self.assertEqual(v["employees"], [390000])
        self.assertNotIn("equity", v)  # no parent-only numbers beside group ones

    def test_company_specific_labels_are_matched_by_name(self):
        facts = edinet.read_facts(xbrl_csv_zip([
            fact("jpcrp030000-asr_E02144-000:SalesRevenuesIFRSSummaryOfBusinessResults",
                 "CurrentYearDuration", "48"),
            fact("jpcrp_cor:NetSalesSummaryOfBusinessResults",
                 "CurrentYearDuration_NonConsolidatedMember", "18", "個別"),
            fact("jpcrp030000-asr_E02144-000:EquityAttributableToOwnersOfParentPerShareIFRSSummaryOfBusinessResults",
                 "CurrentYearInstant", "1815.72"),
            fact("jpcrp_cor:DilutedEarningsPerShareIFRSSummaryOfBusinessResults",
                 "CurrentYearDuration", "250"),
        ]))
        v = edinet.extract(facts, EDINET_FIELDS)
        self.assertEqual(v["revenue"], [48])
        self.assertEqual(v["bps"], [1815.72])
        self.assertNotIn("eps", v)  # diluted EPS is not basic EPS

    def test_key_financial_data_and_statement_fallback(self):
        # Real element names from Toyota's and Sony's FY2026 reports.
        toyota = edinet.read_facts(xbrl_csv_zip([
            fact("jpcrp030000-asr_E02144-000:OperatingRevenuesIFRSKeyFinancialData",
                 "CurrentYearDuration", "50684952000000", "その他"),
            fact("jpcrp030000-asr_E02144-000:OperatingRevenuesIFRSKeyFinancialData",
                 "Prior1YearDuration", "48036704000000", "その他"),
            fact("jpcrp_cor:NetSalesSummaryOfBusinessResults",
                 "CurrentYearDuration_NonConsolidatedMember", "18259979000000", "その他"),
        ]))
        self.assertEqual(edinet.extract(toyota, EDINET_FIELDS)["revenue"],
                         [50684952000000, 48036704000000])
        other = edinet.read_facts(xbrl_csv_zip([
            fact("jpigp_cor:NetSalesIFRS", "CurrentYearDuration", "12479620000000", "その他"),
            fact("jpigp_cor:NetSalesIFRS", "CurrentYearDuration_MusicReportableSegmentMember", "1", "その他"),
        ]))
        self.assertEqual(edinet.extract(other, EDINET_FIELDS)["revenue"], [12479620000000])

    def test_parent_only_company_uses_parent_figures(self):
        facts = edinet.read_facts(xbrl_csv_zip([
            fact("jpcrp_cor:NetSalesSummaryOfBusinessResults",
                 "CurrentYearDuration_NonConsolidatedMember", "18", "個別"),
        ]))
        self.assertEqual(edinet.extract(facts, EDINET_FIELDS)["revenue"], [18])

    def test_parent_only_company_with_memberless_share_counts(self):
        # Real parent-only filers (e.g. Hokuryo 1384) also report share
        # counts and audit fees with no member; those are not group results.
        facts = edinet.read_facts(xbrl_csv_zip([
            fact("jpcrp_cor:NumberOfSharesHeld", "CurrentYearInstant", "1000", "その他"),
            fact("jpcrp_cor:AuditFeesReportingCompany", "CurrentYearDuration", "30", "その他"),
            fact("jpcrp_cor:NetSalesSummaryOfBusinessResults",
                 "CurrentYearDuration_NonConsolidatedMember", "18", "その他"),
            fact("jpcrp_cor:NetIncomeLossSummaryOfBusinessResults",
                 "CurrentYearDuration_NonConsolidatedMember", "2", "その他"),
        ]))
        got = edinet.extract(facts, EDINET_FIELDS)
        self.assertEqual(got["revenue"], [18])
        self.assertEqual(got["net_income"], [2])

    def test_switch_from_japanese_gaap_to_ifrs(self):
        # INPEX moved to IFRS: the recent years sit under IFRS labels and the
        # older years under Japanese GAAP ones. Show both, newest first.
        facts = edinet.read_facts(xbrl_csv_zip([
            fact("jpcrp_cor:NetSalesSummaryOfBusinessResults", "Prior2YearDuration", "80", "その他"),
            fact("jpcrp_cor:NetSalesSummaryOfBusinessResults", "Prior3YearDuration", "70", "その他"),
            fact("jpcrp_cor:RevenueIFRSSummaryOfBusinessResults", "CurrentYearDuration", "100", "その他"),
            fact("jpcrp_cor:RevenueIFRSSummaryOfBusinessResults", "Prior1YearDuration", "90", "その他"),
        ]))
        self.assertEqual(edinet.extract(facts, EDINET_FIELDS)["revenue"], [100, 90, 80, 70])

    def test_annual_report_filter(self):
        ok = {"docTypeCode": "120", "secCode": "72030", "csvFlag": "1", "withdrawalStatus": "0"}
        self.assertTrue(edinet.is_listed_annual_report(ok))
        self.assertFalse(edinet.is_listed_annual_report({**ok, "secCode": None}))
        self.assertFalse(edinet.is_listed_annual_report({**ok, "docTypeCode": "140"}))
        self.assertFalse(edinet.is_listed_annual_report({**ok, "withdrawalStatus": "1"}))


class FakeResponse(io.BytesIO):
    def __init__(self, body):
        super().__init__(body)
        self.headers = {"Content-Type": "application/json"}

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class DocumentListTest(unittest.TestCase):
    def client(self, body):
        return edinet.Client("k", min_interval=0, opener=lambda req, timeout: FakeResponse(body))

    def test_bad_key_reported_as_200_is_an_error(self):
        body = b'{"StatusCode": 401, "message": "Access denied due to invalid subscription key."}'
        with self.assertRaisesRegex(edinet.EdinetError, "invalid subscription key"):
            self.client(body).list_documents("2026-06-20")

    def test_key_is_trimmed(self):
        self.assertEqual(edinet.Client(' "abc123"\n', min_interval=0).api_key, "abc123")

    def test_good_list(self):
        body = json.dumps({"metadata": {"status": "200"}, "results": [{"docID": "S1"}]}).encode()
        self.assertEqual(self.client(body).list_documents("2026-06-20"), [{"docID": "S1"}])


class FakeClient:
    def __init__(self, *a, **k):
        pass

    def list_documents(self, date):
        if date == "2026-06-19":
            return [{"docID": "OTHER", "docTypeCode": "350"}]
        if date == "2026-06-20":
            return [{"docID": "S100TEST", "edinetCode": "E02144", "secCode": "72030",
                     "docTypeCode": "120", "csvFlag": "1", "withdrawalStatus": "0",
                     "periodEnd": "2026-03-31", "submitDateTime": "2026-06-20 15:00"}]
        return []

    def fetch_csv_zip(self, doc_id):
        return xbrl_csv_zip(SAMPLE)


class PipelineTest(unittest.TestCase):
    def test_filings_then_publish(self):
        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(build, "DATA", tmp), \
                mock.patch.object(build.edinet, "Client", FakeClient), \
                mock.patch.object(build, "today_jst", lambda: __import__("datetime").date(2026, 6, 21)), \
                mock.patch.object(build, "BACKFILL_DAYS", 3):
            build.save("companies.json", {"7203": {
                "code": "7203", "name": "トヨタ自動車株式会社", "name_en": "TOYOTA MOTOR CORPORATION",
                "industry": "輸送用機器", "fiscal_year_end": "3月31日"}})
            build.main(["filings"])
            build.main(["publish"])
            rows = build.load("screener.json", None)
            state = build.load("state.json", None)
            meta = build.load("meta.json", None)
        row = rows[0]
        self.assertEqual(row["period_end"], "2026-03-31")
        self.assertEqual(row["operating_margin"], 0.1)
        self.assertEqual(row["revenue_growth"], round(48 / 45 - 1, 4))
        self.assertEqual(row["net_income_growth"], -0.2)
        self.assertEqual(row["free_cash_flow"], 2500)
        self.assertEqual(state["last_complete_date"], "2026-06-20")
        self.assertIn("PDL1.0", meta["credit_ja"])

    def test_catalog_has_unique_keys_and_no_private_fields(self):
        keys = [f["key"] for f in catalog()]
        self.assertEqual(len(keys), len(set(keys)))
        self.assertNotIn("market_cap", keys)


class JQuantsGuardTest(unittest.TestCase):
    def test_refuses_to_write_public_data(self):
        with self.assertRaises(jquants.JQuantsError):
            jquants.save_private("../data/prices.json", {})

    def test_needs_key(self):
        with mock.patch.dict(os.environ, {"JQUANTS_API_KEY": ""}):
            with self.assertRaises(jquants.JQuantsError):
                jquants.Client()


if __name__ == "__main__":
    unittest.main()
