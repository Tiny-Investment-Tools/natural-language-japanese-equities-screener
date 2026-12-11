"""The field catalog: every number the screener can filter on.

This list is the single source of truth. The build writes it to
data/fields.json, and the natural-language layer reads that file to learn
which fields exist, what they mean and what unit they are in, so a query like
"profitable mid-caps with ROE over 15%" can be turned into exact filters.

Each EDINET field lists the XBRL element IDs that can carry it. Japanese
companies file under Japanese GAAP, IFRS or US GAAP, and each standard uses a
different element name for the same idea, so the parser takes the first one it
finds. Element IDs are written as "prefix:Name", exactly as they appear in the
first column of EDINET's XBRL-to-CSV files.
"""

# Fields copied from the company list (EDINET code list), not from filings.
COMPANY_FIELDS = [
    {"key": "code", "label": "Securities code", "unit": "text",
     "description": "4-character TSE code, e.g. 7203 for Toyota."},
    {"key": "name", "label": "Company name (Japanese)", "unit": "text",
     "description": "Name as filed with the FSA."},
    {"key": "name_en", "label": "Company name (English)", "unit": "text",
     "description": "English name as filed with the FSA. Can be blank."},
    {"key": "industry", "label": "Industry", "unit": "category",
     "description": "EDINET filer industry, which follows the TSE 33-sector names "
                    "(e.g. 輸送用機器 = transportation equipment)."},
    {"key": "fiscal_year_end", "label": "Fiscal year end", "unit": "text",
     "description": "Month and day the fiscal year ends, e.g. '3月31日'."},
]

# Fields read from the annual securities report (有価証券報告書).
# "statement": "summary" values come from the 5-year summary table at the
# front of the report, which every listed company fills in.
EDINET_FIELDS = [
    {"key": "revenue", "label": "Revenue", "unit": "JPY",
     "description": "Net sales / revenue for the fiscal year.",
     "pattern": r"^(?!.*(PerShare|Cost|Ratio|Expense)).*(NetSales|Revenue)\w*(SummaryOfBusinessResults|KeyFinancialData)$",
     "fallback": ["jpigp_cor:NetSalesIFRS", "jpigp_cor:RevenueIFRS",
                  "jppfs_cor:NetSales", "jppfs_cor:OperatingRevenue1",
                  "jppfs_cor:OperatingRevenue2"],
     "elements": ["jpcrp_cor:NetSalesSummaryOfBusinessResults",
                  "jpcrp_cor:RevenueIFRSSummaryOfBusinessResults",
                  "jpcrp_cor:RevenuesUSGAAPSummaryOfBusinessResults",
                  "jpcrp_cor:OperatingRevenue1SummaryOfBusinessResults",
                  "jpcrp_cor:OrdinaryIncomeSummaryOfBusinessResults"]},
    {"key": "operating_income", "label": "Operating income", "unit": "JPY",
     "description": "Operating profit for the fiscal year (from the income statement).",
     "pattern": r"^(OperatingIncome|OperatingProfit)(Loss)?(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)?$",
     "elements": ["jppfs_cor:OperatingIncome",
                  "jpigp_cor:OperatingProfitLossIFRS",
                  "jpcrp_cor:OperatingIncomeLossUSGAAPSummaryOfBusinessResults"]},
    {"key": "ordinary_income", "label": "Ordinary income (経常利益)", "unit": "JPY",
     "description": "Japanese GAAP ordinary profit. Blank for IFRS and US GAAP filers.",
     "elements": ["jpcrp_cor:OrdinaryIncomeLossSummaryOfBusinessResults"]},
    {"key": "net_income", "label": "Net income", "unit": "JPY",
     "description": "Profit attributable to owners of the parent.",
     "pattern": r"^(ProfitLoss|NetIncomeLoss|NetIncome)AttributableToOwnersOfParent\w*(SummaryOfBusinessResults|KeyFinancialData)$",
     "elements": ["jpcrp_cor:ProfitLossAttributableToOwnersOfParentSummaryOfBusinessResults",
                  "jpcrp_cor:ProfitLossAttributableToOwnersOfParentIFRSSummaryOfBusinessResults",
                  "jpcrp_cor:NetIncomeLossAttributableToOwnersOfParentUSGAAPSummaryOfBusinessResults",
                  "jpcrp_cor:NetIncomeLossSummaryOfBusinessResults"]},
    {"key": "total_assets", "label": "Total assets", "unit": "JPY",
     "description": "Total assets at fiscal year end.",
     "pattern": r"^TotalAssets\w*(SummaryOfBusinessResults|KeyFinancialData)$",
     "elements": ["jpcrp_cor:TotalAssetsSummaryOfBusinessResults",
                  "jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults",
                  "jpcrp_cor:TotalAssetsUSGAAPSummaryOfBusinessResults"]},
    {"key": "equity", "label": "Shareholders' equity", "unit": "JPY",
     "description": "Net assets (J-GAAP) or equity attributable to owners of the parent (IFRS/US GAAP).",
     "pattern": r"^(EquityAttributableToOwnersOfParent|NetAssets|ShareholdersEquity|TotalEquity)(IFRS|USGAAP|JMIS)?(SummaryOfBusinessResults|KeyFinancialData)$",
     "elements": ["jpcrp_cor:NetAssetsSummaryOfBusinessResults",
                  "jpcrp_cor:EquityAttributableToOwnersOfParentIFRSSummaryOfBusinessResults",
                  "jpcrp_cor:EquityIncludingPortionAttributableToNonControllingInterestUSGAAPSummaryOfBusinessResults"]},
    {"key": "eps", "label": "Earnings per share", "unit": "JPY/share",
     "description": "Basic EPS for the fiscal year.",
     "pattern": r"^BasicEarnings(Loss)?PerShare\w*(SummaryOfBusinessResults|KeyFinancialData)$",
     "elements": ["jpcrp_cor:BasicEarningsLossPerShareSummaryOfBusinessResults",
                  "jpcrp_cor:BasicEarningsLossPerShareIFRSSummaryOfBusinessResults",
                  "jpcrp_cor:BasicEarningsLossPerShareUSGAAPSummaryOfBusinessResults"]},
    {"key": "bps", "label": "Book value per share", "unit": "JPY/share",
     "description": "Net assets per share at fiscal year end.",
     "pattern": r"^(?!.*Diluted).*(NetAssets|Equity)\w*PerShare\w*(SummaryOfBusinessResults|KeyFinancialData)$",
     "elements": ["jpcrp_cor:NetAssetsPerShareSummaryOfBusinessResults",
                  "jpcrp_cor:EquityAttributableToOwnersOfParentPerShareIFRSSummaryOfBusinessResults",
                  "jpcrp_cor:ShareholdersEquityPerShareUSGAAPSummaryOfBusinessResults"]},
    {"key": "dividend_per_share", "label": "Dividend per share", "unit": "JPY/share",
     "description": "Total dividends paid per share for the fiscal year.",
     "parent_ok": True,
     "pattern": r"^DividendPaidPerShare\w*(SummaryOfBusinessResults|KeyFinancialData)$",
     "elements": ["jpcrp_cor:DividendPaidPerShareSummaryOfBusinessResults"]},
    {"key": "payout_ratio", "label": "Payout ratio", "unit": "ratio",
     "description": "Dividends divided by net income, as reported (0.3 = 30%).",
     "parent_ok": True,
     "pattern": r"^PayoutRatio\w*(SummaryOfBusinessResults|KeyFinancialData)$",
     "elements": ["jpcrp_cor:PayoutRatioSummaryOfBusinessResults"]},
    {"key": "equity_ratio", "label": "Equity ratio", "unit": "ratio",
     "description": "Equity divided by total assets, as reported (0.5 = 50%).",
     "pattern": r"^(?!.*PerShare).*(EquityToAssetRatio|RatioOfOwnersEquityToGrossAssets)\w*(SummaryOfBusinessResults|KeyFinancialData)$",
     "elements": ["jpcrp_cor:EquityToAssetRatioSummaryOfBusinessResults",
                  "jpcrp_cor:RatioOfOwnersEquityToGrossAssetsIFRSSummaryOfBusinessResults",
                  "jpcrp_cor:EquityToAssetRatioUSGAAPSummaryOfBusinessResults"]},
    {"key": "roe", "label": "Return on equity", "unit": "ratio",
     "description": "As reported by the company (0.12 = 12%).",
     "pattern": r"ReturnOnEquity\w*(SummaryOfBusinessResults|KeyFinancialData)$",
     "elements": ["jpcrp_cor:RateOfReturnOnEquitySummaryOfBusinessResults",
                  "jpcrp_cor:RateOfReturnOnEquityIFRSSummaryOfBusinessResults",
                  "jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults"]},
    {"key": "pe_at_fy_end", "label": "P/E at fiscal year end", "unit": "times",
     "description": "Price/earnings the company reported using its share price on the "
                    "last day of the fiscal year. Not a live valuation.",
     "pattern": r"^PriceEarningsRatio\w*(SummaryOfBusinessResults|KeyFinancialData)$",
     "elements": ["jpcrp_cor:PriceEarningsRatioSummaryOfBusinessResults",
                  "jpcrp_cor:PriceEarningsRatioIFRSSummaryOfBusinessResults",
                  "jpcrp_cor:PriceEarningsRatioUSGAAPSummaryOfBusinessResults"]},
    {"key": "operating_cf", "label": "Operating cash flow", "unit": "JPY",
     "description": "Net cash from operating activities.",
     "pattern": r"OperatingActivities\w*(SummaryOfBusinessResults|KeyFinancialData)$",
     "elements": ["jpcrp_cor:NetCashProvidedByUsedInOperatingActivitiesSummaryOfBusinessResults",
                  "jpcrp_cor:CashFlowsFromUsedInOperatingActivitiesIFRSSummaryOfBusinessResults",
                  "jpcrp_cor:CashFlowsFromUsedInOperatingActivitiesUSGAAPSummaryOfBusinessResults"]},
    {"key": "investing_cf", "label": "Investing cash flow", "unit": "JPY",
     "description": "Net cash from investing activities (usually negative).",
     "pattern": r"InvestingActivities\w*(SummaryOfBusinessResults|KeyFinancialData)$",
     "elements": ["jpcrp_cor:NetCashProvidedByUsedInInvestingActivitiesSummaryOfBusinessResults",
                  "jpcrp_cor:CashFlowsFromUsedInInvestingActivitiesIFRSSummaryOfBusinessResults",
                  "jpcrp_cor:CashFlowsFromUsedInInvestingActivitiesUSGAAPSummaryOfBusinessResults"]},
    {"key": "cash", "label": "Cash and equivalents", "unit": "JPY",
     "description": "Cash and cash equivalents at fiscal year end.",
     "pattern": r"^CashAndCashEquivalents\w*(SummaryOfBusinessResults|KeyFinancialData)$",
     "elements": ["jpcrp_cor:CashAndCashEquivalentsSummaryOfBusinessResults",
                  "jpcrp_cor:CashAndCashEquivalentsIFRSSummaryOfBusinessResults",
                  "jpcrp_cor:CashAndCashEquivalentsUSGAAPSummaryOfBusinessResults"]},
    {"key": "employees", "label": "Employees", "unit": "people",
     "description": "Number of employees at fiscal year end.",
     "elements": ["jpcrp_cor:NumberOfEmployees"]},
]

# Values computed by this project from the fields above. The EDINET licence
# (PDL1.0) asks us to say when data was processed, so these are marked.
DERIVED_FIELDS = [
    {"key": "operating_margin", "label": "Operating margin", "unit": "ratio",
     "description": "operating_income / revenue. Computed by Tiny Investment Tools."},
    {"key": "net_margin", "label": "Net margin", "unit": "ratio",
     "description": "net_income / revenue. Computed by Tiny Investment Tools."},
    {"key": "revenue_growth", "label": "Revenue growth (1 year)", "unit": "ratio",
     "description": "Revenue vs the prior fiscal year. Computed by Tiny Investment Tools."},
    {"key": "net_income_growth", "label": "Net income growth (1 year)", "unit": "ratio",
     "description": "Net income vs the prior fiscal year. Computed by Tiny Investment Tools."},
    {"key": "revenue_cagr_4y", "label": "Revenue growth (4-year CAGR)", "unit": "ratio",
     "description": "Compound yearly revenue growth over the 5-year summary. "
                    "Computed by Tiny Investment Tools."},
    {"key": "free_cash_flow", "label": "Free cash flow", "unit": "JPY",
     "description": "operating_cf + investing_cf. Computed by Tiny Investment Tools."},
]

# Not part of the public data. Filled only in a private copy run with the
# user's own J-Quants key (see screener_data/jquants.py).
PRIVATE_JQUANTS_FIELDS = [
    {"key": "close", "label": "Last close price", "unit": "JPY"},
    {"key": "market_cap", "label": "Market cap", "unit": "JPY"},
    {"key": "pe", "label": "P/E (live)", "unit": "times"},
    {"key": "pb", "label": "P/B (live)", "unit": "times"},
    {"key": "dividend_yield", "label": "Dividend yield (live)", "unit": "ratio"},
    {"key": "market_segment", "label": "TSE market segment", "unit": "category"},
]


def catalog():
    """The public catalog written to data/fields.json."""
    out = []
    for f in COMPANY_FIELDS:
        out.append({**f, "source": "edinet_code_list"})
    for f in EDINET_FIELDS:
        item = {k: v for k, v in f.items() if k not in ("elements", "parent_ok", "pattern", "fallback")}
        out.append({**item, "source": "edinet_annual_report", "history": True})
    for f in DERIVED_FIELDS:
        out.append({**f, "source": "derived"})
    return out
