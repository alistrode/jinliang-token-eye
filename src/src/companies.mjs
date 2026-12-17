import { correlation, mean, ols, signedReturns, sum } from "./analytics.mjs";

const REVENUE_TAGS = [
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "Revenues",
  "SalesRevenueNet",
  "RevenueFromContractWithCustomerIncludingAssessedTax",
];

function rowsFor(payload, tag, unit = "USD") {
  return payload?.facts?.["us-gaap"]?.[tag]?.units?.[unit] || [];
}

function annualRows(payload, tag, unit = "USD") {
  return rowsFor(payload, tag, unit).filter(
    (r) => r.val != null && r.end && r.form === "10-K" && r.fp === "FY",
  );
}

function latestAnnual(payload, tags, unit = "USD") {
  const candidates = [];
  for (const tag of tags) {
    for (const row of annualRows(payload, tag, unit)) {
      candidates.push({ ...row, tag });
    }
  }
  candidates.sort((a, b) => {
    const byEnd = String(b.end).localeCompare(String(a.end));
    if (byEnd !== 0) return byEnd;
    return String(b.filed || "").localeCompare(String(a.filed || ""));
  });
  return candidates[0] || null;
}

function atEnd(payload, tags, end, unit = "USD") {
  let best = null;
  for (const tag of tags) {
    for (const row of annualRows(payload, tag, unit)) {
      if (row.end !== end) continue;
      if (
        !best ||
        String(row.filed || "").localeCompare(String(best.filed || "")) > 0
      ) {
        best = { ...row, tag };
      }
    }
  }
  return best;
}

function valueAtEnd(payload, tags, end, unit = "USD") {
  const row = atEnd(payload, tags, end, unit);
  return row?.val ?? null;
}

function ratio(numerator, denominator) {
  return Number.isFinite(numerator) && Number.isFinite(denominator) && denominator !== 0
    ? numerator / denominator
    : null;
}

export function extractCompanyFacts(company, payload) {
  const revenueRow =
    latestAnnual(payload, REVENUE_TAGS) ||
    latestAnnual(payload, ["RevenueFromContractWithCustomerExcludingAssessedTax"], "USD");
  if (!revenueRow) throw new Error(`${company.ticker}: no annual revenue fact`);
  const end = revenueRow.end;

  const revenue = revenueRow.val;
  const costOfRevenue = valueAtEnd(
    payload,
    ["CostOfRevenue", "CostOfGoodsAndServicesSold"],
    end,
  );
  let grossProfit = valueAtEnd(payload, ["GrossProfit"], end);
  let grossProfitBasis = "reported";
  if (grossProfit == null && Number.isFinite(revenue) && Number.isFinite(costOfRevenue)) {
    grossProfit = revenue - costOfRevenue;
    grossProfitBasis = "revenue_minus_cost";
  }

  const operatingIncome = valueAtEnd(payload, ["OperatingIncomeLoss"], end);
  const netIncome = valueAtEnd(payload, ["NetIncomeLoss"], end);
  const rnd = valueAtEnd(payload, ["ResearchAndDevelopmentExpense"], end);
  const equity = valueAtEnd(payload, ["StockholdersEquity"], end);
  const cash = valueAtEnd(
    payload,
    ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"],
    end,
  );
  const shortTermInvestments =
    valueAtEnd(
      payload,
      ["ShortTermInvestments", "MarketableSecuritiesCurrent", "AvailableForSaleSecuritiesDebtSecuritiesCurrent"],
      end,
    ) || 0;
  let debt = valueAtEnd(payload, ["DebtLongtermAndShorttermCombinedAmount"], end);
  if (debt == null) debt = valueAtEnd(payload, ["LongTermDebt"], end);
  if (debt == null) {
    const noncurrent = valueAtEnd(payload, ["LongTermDebtNoncurrent"], end);
    const current = valueAtEnd(payload, ["LongTermDebtCurrent", "DebtCurrent"], end) || 0;
    if (noncurrent != null) debt = noncurrent + current;
  }
  const ocf = valueAtEnd(
    payload,
    ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
    end,
  );
  const capex = valueAtEnd(
    payload,
    [
      "PaymentsToAcquirePropertyPlantAndEquipment",
      "PaymentsToAcquireProductiveAssets",
      "PaymentsToAcquirePropertyPlantAndEquipmentAndIntangibleAssets",
    ],
    end,
  );
  const shares = valueAtEnd(
    payload,
    ["WeightedAverageNumberOfDilutedSharesOutstanding"],
    end,
    "shares",
  );
  let depreciation = valueAtEnd(payload, ["DepreciationDepletionAndAmortization"], end);
  let daBasis = "reported";
  if (depreciation == null) {
    const dep = valueAtEnd(payload, ["Depreciation"], end);
    const amort = valueAtEnd(payload, ["AmortizationOfIntangibleAssets"], end) || 0;
    if (dep != null) {
      depreciation = dep + amort;
      daBasis = "depreciation_plus_amortization";
    }
  }

  const ebitda =
    Number.isFinite(operatingIncome) && Number.isFinite(depreciation)
      ? operatingIncome + depreciation
      : null;
  const netDebt =
    Number.isFinite(debt) && Number.isFinite(cash) ? debt - cash - shortTermInvestments : null;
  const freeCashFlow =
    Number.isFinite(ocf) && Number.isFinite(capex) ? ocf - capex : null;

  return {
    ticker: company.ticker,
    name: company.name,
    zh: company.zh,
    role: company.role,
    color: company.color,
    cik: company.cik,
    periodEnd: end,
    fiscalYear: revenueRow.fy ?? null,
    fiscalPeriod: revenueRow.fp ?? null,
    form: revenueRow.form,
    filed: revenueRow.filed,
    revenue,
    grossProfit,
    grossProfitBasis,
    costOfRevenue,
    operatingIncome,
    netIncome,
    rnd,
    equity,
    cash,
    shortTermInvestments,
    debt,
    ocf,
    capex,
    sharesDiluted: shares,
    da: depreciation,
    daBasis,
    ebitda,
    netDebt,
    freeCashFlow,
    grossMargin: ratio(grossProfit, revenue),
    operatingMargin: ratio(operatingIncome, revenue),
    netMargin: ratio(netIncome, revenue),
    rndIntensity: ratio(rnd, revenue),
    capexIntensity: ratio(capex, revenue),
    capexToOcf: ratio(capex, ocf),
    netDebtToEbitda: ratio(netDebt, ebitda),
    debtToEquity: ratio(debt, equity),
    fcfMargin: ratio(freeCashFlow, revenue),
  };
}

function returnsMap(series) {
  return new Map(signedReturns(series).map((r) => [r.date, r.value]));
}

function alignRegression(ySeries, xSeries, extraSeries = []) {
  const yMap = returnsMap(ySeries);
  const xMap = returnsMap(xSeries);
  const data = [];
  for (const [date, y] of yMap) {
    if (!xMap.has(date)) continue;
    data.push({ date, y, x: xMap.get(date) });
  }
  data.sort((a, b) => a.date.localeCompare(b.date));
  if (!data.length) return null;
  const extras = extraSeries.map((s) => new Map(s.map((r) => [r.date, r.value])));
  const aligned = data.filter((row) => extras.every((m) => m.has(row.date)));
  const ys = aligned.map((r) => r.y);
  const xs = [aligned.map((r) => r.x), ...extras.map((m) => aligned.map((r) => m.get(r.date)))];
  return { ys, xs, dates: aligned.map((r) => r.date) };
}

export function buildCompanies({
  companies,
  factsByTicker,
  priceSeriesByTicker,
  ndxSeries,
  riskFreeRate = 0,
}) {
  const extracted = [];
  for (const company of companies) {
    const payload = factsByTicker[company.ticker];
    if (!payload) continue;
    try {
      extracted.push(extractCompanyFacts(company, payload));
    } catch (err) {
      console.warn(`[companies] ${company.ticker}: ${err.message}`);
    }
  }

  for (const row of extracted) {
    const prices = priceSeriesByTicker[row.ticker] || [];
    const dailyRet = signedReturns(prices);
    const latest = prices[prices.length - 1] || null;
    row.price = latest?.close ?? null;
    row.priceDate = latest?.date ?? null;
    row.marketCap = Number.isFinite(row.price) && Number.isFinite(row.sharesDiluted)
      ? row.price * row.sharesDiluted
      : null;

    const reg = alignRegression(prices, ndxSeries);
    const beta = reg ? ols(reg.ys, [reg.xs[0]]) : null;
    row.betaNdx = beta?.betas?.[0] ?? null;
    row.betaR2 = beta?.r2 ?? null;
    row.annualizedAlpha = beta?.alpha != null ? beta.alpha * 252 : null;

    row.price1yReturn = prices.length > 1
      ? (() => {
          let base = null;
          const last = prices[prices.length - 1];
          const cutoff = new Date(last.date + "T00:00:00Z");
          cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
          for (const p of prices) {
            if (new Date(p.date + "T00:00:00Z") <= cutoff) base = p;
          }
          return base ? last.close / base.close - 1 : null;
        })()
      : null;
    row.annualizedVol1y = dailyRet.length > 20
      ? (() => {
          const arr = dailyRet.map((r) => r.value);
          const m = mean(arr);
          const sd = Math.sqrt(sum(arr.map((v) => (v - m) ** 2)) / (arr.length - 1));
          return sd * Math.sqrt(252);
        })()
      : null;
  }

  const validCaps = extracted.filter((c) => Number.isFinite(c.marketCap));
  const totalMarketCap = sum(validCaps.map((c) => c.marketCap));
  const totalCapex = sum(extracted.map((c) => c.capex).filter(Number.isFinite));
  const totalRevenue = sum(extracted.map((c) => c.revenue).filter(Number.isFinite));
  const totalRnd = sum(extracted.map((c) => c.rnd).filter(Number.isFinite));
  const totalDebt = sum(extracted.map((c) => c.debt).filter(Number.isFinite));
  const totalCash = sum(extracted.map((c) => c.cash).filter(Number.isFinite));
  const totalSti = sum(extracted.map((c) => c.shortTermInvestments).filter(Number.isFinite));
  const totalOcf = sum(extracted.map((c) => c.ocf).filter(Number.isFinite));
  const totalFcf = sum(extracted.map((c) => c.freeCashFlow).filter(Number.isFinite));
  const totalEbitda = sum(extracted.map((c) => c.ebitda).filter(Number.isFinite));
  const totalNetDebt = sum(extracted.map((c) => c.netDebt).filter(Number.isFinite));
  const totalGrossProfit = sum(extracted.map((c) => c.grossProfit).filter(Number.isFinite));
  const grossMarginNames = extracted
    .filter((c) => Number.isFinite(c.grossProfit) && Number.isFinite(c.revenue))
    .map((c) => c.ticker);
  const grossMarginRevenue = sum(
    extracted
      .filter((c) => Number.isFinite(c.grossProfit) && Number.isFinite(c.revenue))
      .map((c) => c.revenue),
  );

  const hhi = (items, key) => {
    const total = sum(items.map((x) => x[key]).filter(Number.isFinite));
    if (!total) return null;
    return sum(
      items
        .map((x) => (Number.isFinite(x[key]) ? x[key] / total : 0))
        .map((share) => share * share),
    ) * 10000;
  };
  const cr = (items, key, n = 4) => {
    const sorted = items
      .filter((x) => Number.isFinite(x[key]))
      .sort((a, b) => b[key] - a[key]);
    const total = sum(sorted.map((x) => x[key]));
    return total ? sum(sorted.slice(0, n).map((x) => x[key])) / total : null;
  };

  const byMarketCap = extracted.slice().sort((a, b) => (b.marketCap || 0) - (a.marketCap || 0));
  const top4 = byMarketCap.slice(0, 4).map((c) => c.ticker);

  return {
    list: byMarketCap,
    aggregate: {
      count: extracted.length,
      periodLabel: "各公司最新财年（财年截止日不一）",
      totalMarketCap,
      totalRevenue,
      totalCapex,
      totalRnd,
      totalRndDisclosedCount: extracted.filter((c) => Number.isFinite(c.rnd)).length,
      totalDebt,
      totalCash: totalCash + totalSti,
      totalNetDebt,
      totalOcf,
      totalFcf,
      totalEbitda,
      totalGrossProfit,
      grossMarginDisclosedCount: grossMarginNames.length,
      aggregateGrossMargin: grossMarginRevenue ? totalGrossProfit / grossMarginRevenue : null,
      capexIntensity: totalRevenue ? totalCapex / totalRevenue : null,
      hhiMarketCap: hhi(validCaps, "marketCap"),
      hhiCapex: hhi(extracted, "capex"),
      hhiRevenue: hhi(extracted, "revenue"),
      cr4MarketCap: cr(validCaps, "marketCap"),
      cr4Capex: cr(extracted, "capex"),
      cr4Revenue: cr(extracted, "revenue"),
      top4,
      priceToSales: totalMarketCap && totalRevenue ? totalMarketCap / totalRevenue : null,
      evToEbitda: totalEbitda > 0 ? (totalMarketCap + totalNetDebt) / totalEbitda : null,
      netDebtToEbitda: totalEbitda > 0 ? totalNetDebt / totalEbitda : null,
      capexToOcf: totalOcf > 0 ? totalCapex / totalOcf : null,
      riskFreeRate,
    },
  };
}

export function validateCompanyPrices({
  companies,
  yahooPrices,
  officialPrices,
}) {
  const details = [];
  for (const company of companies) {
    const ya = yahooPrices[company.ticker] || [];
    const of = officialPrices[company.ticker] || [];
    const map = new Map(of.map((r) => [r.date, r.close]));
    const pairs = ya.filter((r) => map.has(r.date));
    if (!pairs.length) continue;
    const diffs = pairs.map((r) => Math.abs(r.close / map.get(r.date) - 1));
    const last = pairs[pairs.length - 1];
    details.push({
      ticker: company.ticker,
      n: pairs.length,
      meanAbsDiffPct: mean(diffs) * 100,
      maxAbsDiffPct: Math.max(...diffs) * 100,
      latestDate: last.date,
      latestDiffPct: Math.abs(last.close / map.get(last.date) - 1) * 100,
    });
  }
  const all = details.flatMap((d) => [d.meanAbsDiffPct, d.maxAbsDiffPct]);
  const max = details.length ? Math.max(...details.map((d) => d.maxAbsDiffPct)) : null;
  const meanDiff = details.length ? mean(details.map((d) => d.meanAbsDiffPct)) : null;
  return {
    details,
    n: details.reduce((s, d) => s + d.n, 0),
    meanAbsDiffPct: meanDiff,
    maxAbsDiffPct: max,
    pass: details.length === companies.length && max != null && max < 0.5,
  };
}
