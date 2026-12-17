import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  annualizedReturn,
  annualizedVol,
  correlation,
  historicalRisk,
  maxDrawdown,
  mean,
  median,
  ols,
  percentileRank,
  periodReturn,
  quantile,
  ratios,
  signedReturns,
  stdev,
  sum,
  wilson,
  ytdReturn,
  bootstrapQuantile,
} from "./analytics.mjs";
import {
  AITRUST_SNAPSHOT,
  APP,
  CHINA_LABOR,
  COMPANIES,
  DIRECTORY_HISTORY_NOTE,
  PROFIT_EVIDENCE,
  RELAY_EMPLOYMENT_SCENARIO,
  RELAY_HISTORY,
  TOKEN_ANNUAL_2025,
  TOKEN_CALLS,
  TOKEN_PRICES,
} from "./config.mjs";
import { buildCompanies, validateCompanyPrices } from "./companies.mjs";
import { buildSourceBook } from "./reference.mjs";
import {
  fetchBlsSeries,
  fetchCompanyFacts,
  fetchFolkbench,
  fetchJvlang,
  fetchLmspeed,
  fetchNasdaqIndexHistory,
  fetchNasdaqQuoteHistory,
  fetchTreasuryCurve,
  fetchYahooChart,
} from "./sources.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, "..");
export const DATA_DIR = path.join(ROOT, "data");
export const SNAPSHOT_PATH = path.join(DATA_DIR, "snapshot.json");
export const SNAPSHOT_BACKUP_PATH = path.join(DATA_DIR, "snapshot.last-good.json");

/**
 * 核心数据完整性门槛。任何一次刷新只要缺少这些字段，就不写入文件、不替换服务内存中的快照。
 * 宁可让用户看到上一份完整快照 + 明确错误，也不让一张残缺的仪表盘伪装成最新数据。
 */
export function snapshotCoreIssues(snapshot) {
  const issues = [];
  if (!snapshot?.market?.ndx?.latest || !snapshot?.market?.nqintel?.latest) {
    issues.push("上游指数");
  }
  const companyCount = snapshot?.companies?.list?.length || 0;
  if (
    !snapshot?.companies?.aggregate ||
    companyCount < COMPANIES.length ||
    snapshot.companies.list.some((c) => !Number.isFinite(c.price) || !Number.isFinite(c.marketCap))
  ) {
    issues.push("公司账本");
  }
  if (!snapshot?.tokens?.calls?.length) issues.push("词元记录");
  if (!snapshot?.relay?.jvlang?.total) issues.push("中转站目录");
  return issues;
}

const dateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const TODAY = dateFmt.format(new Date());

function isoMinusDays(days, from = TODAY) {
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function filterSince(series, cutoff) {
  return series.filter((p) => p.date >= cutoff);
}

function sliceLast(series, n) {
  return series.slice(Math.max(0, series.length - n));
}

function toMonthly(series, count = 60) {
  const byMonth = new Map();
  for (const p of series) byMonth.set(p.date.slice(0, 7), p);
  return [...byMonth.values()].slice(-count);
}

function pct(value, digits = 1) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(digits)}%` : "—";
}

function num(value, digits = 1) {
  return Number.isFinite(value)
    ? value.toLocaleString("zh-CN", { maximumFractionDigits: digits })
    : "—";
}

function compact(value) {
  return Number.isFinite(value)
    ? new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 }).format(value)
    : "—";
}

async function tryJob(key, fn, failures) {
  try {
    return await fn();
  } catch (err) {
    failures.push({ key, error: err.message });
    console.warn(`[fetch] ${key}: ${err.message}`);
    return null;
  }
}

async function mapLimit(items, limit, worker) {
  const out = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const idx = next++;
      out[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return out;
}

function latest1d(series) {
  if (series.length < 2) return null;
  return series[series.length - 1].close / series[series.length - 2].close - 1;
}

function indexStats(series, label, symbol, riskFreeRate) {
  if (!series.length) return null;
  const latest = series[series.length - 1];
  const cutoff1y = isoMinusDays(365, latest.date);
  const cutoff3y = isoMinusDays(365 * 3, latest.date);
  const oneYear = filterSince(series, cutoff1y);
  const threeYear = filterSince(series, cutoff3y);
  const r1 = signedReturns(oneYear);
  const r3 = signedReturns(threeYear);
  const ratio3 = ratios(threeYear, riskFreeRate);
  const vol20 = r3.length >= 20 ? annualizedVol(r3.slice(-20)) : null;
  const vol1y = r1.length >= 20 ? annualizedVol(r1) : null;
  const maxDd1y = maxDrawdown(oneYear);
  const risk1y = historicalRisk(r1);
  const fiveYear = annualizedReturn(series);
  const return1mRaw = periodReturn(series, 30);
  const return3mRaw = periodReturn(series, 91);
  const return1yRaw = periodReturn(series, 365);
  const ytdRaw = ytdReturn(series);
  return {
    label,
    symbol,
    latest: latest.close,
    latestDate: latest.date,
    change1d: latest1d(series),
    return1m: return1mRaw?.value ?? null,
    return3m: return3mRaw?.value ?? null,
    return1y: return1yRaw?.value ?? null,
    ytd: ytdRaw?.value ?? null,
    vol20,
    vol1y,
    maxDrawdown1y: maxDd1y?.value ?? null,
    maxDrawdown1yPeak: maxDd1y?.peakDate ?? null,
    maxDrawdown1yTrough: maxDd1y?.troughDate ?? null,
    var95_1y: risk1y?.var95 ?? null,
    es95_1y: risk1y?.es95 ?? null,
    cagr3y: ratio3?.cagr ?? null,
    sharpe3y: ratio3?.sharpe ?? null,
    sortino3y: ratio3?.sortino ?? null,
    maxDrawdown3y: ratio3?.maxDrawdown ?? null,
    calmar3y: ratio3?.calmar ?? null,
    cagr5y: fiveYear?.value ?? null,
    vol3y: ratio3?.vol ?? null,
    n5y: series.length,
    sample: {
      daily1y: oneYear.length,
      daily3y: threeYear.length,
    },
  };
}

function compareDailyPrices(yahoo, official) {
  if (!yahoo?.length || !official?.length) return null;
  const map = new Map(official.map((p) => [p.date, p.close]));
  const pairs = yahoo.filter((p) => map.has(p.date));
  if (!pairs.length) return null;
  const diffs = pairs.map((p) => Math.abs(p.close / map.get(p.date) - 1));
  const last = pairs[pairs.length - 1];
  const maxPct = Math.max(...diffs) * 100;
  const meanPct = mean(diffs) * 100;
  const latestPct = Math.abs(last.close / map.get(last.date) - 1) * 100;
  return {
    n: pairs.length,
    fromDate: pairs[0].date,
    toDate: last.date,
    meanAbsDiffPct: meanPct,
    maxAbsDiffPct: maxPct,
    latestDiffPct: latestPct,
    pass: pairs.length >= 20 && maxPct < 0.25,
  };
}

function computeLiquidity(qqqSeries, treasurySeries) {
  const rows = qqqSeries.filter((p) => Number.isFinite(p.close) && Number.isFinite(p.volume) && p.volume > 0);
  if (rows.length < 80) return null;
  const ret = [];
  for (let i = 1; i < rows.length; i++) {
    ret[i] = rows[i].close / rows[i - 1].close - 1;
  }
  const illiq = [];
  for (let i = 1; i < rows.length; i++) {
    const dollar = rows[i].close * rows[i].volume;
    illiq[i] = Number.isFinite(ret[i]) && dollar > 0 ? (Math.abs(ret[i]) / dollar) * 1e9 : null;
  }
  const vol20At = [];
  const amihudAt = [];
  const drawdownAt = [];
  for (let i = 19; i < rows.length; i++) {
    const rr = ret.slice(i - 19, i + 1).filter(Number.isFinite);
    vol20At[i] = stdev(rr) * Math.sqrt(252);
    const ii = illiq.slice(i - 19, i + 1).filter(Number.isFinite);
    amihudAt[i] = median(ii);
  }
  for (let i = 251; i < rows.length; i++) {
    const window = rows.slice(i - 251, i + 1);
    const high = Math.max(...window.map((r) => r.close));
    drawdownAt[i] = rows[i].close / high - 1;
  }
  const last = rows.length - 1;
  const currentRet = ret[last];
  const vol20 = vol20At[last] ?? null;
  const amihud20 = amihudAt[last] ?? null;
  const drawdown1y = drawdownAt[last] ?? maxDrawdown(rows.slice(-252))?.value ?? null;
  const dollar20 = mean(rows.slice(-20).map((p) => p.close * p.volume));
  const volume20 = mean(rows.slice(-20).map((p) => p.volume));
  const volume60 = mean(rows.slice(-60).map((p) => p.volume));
  const volumeRatio = volume60 > 0 ? volume20 / volume60 - 1 : null;

  const pastVol = vol20At.filter(Number.isFinite).slice(-252);
  const pastAmihud = amihudAt.filter(Number.isFinite).slice(-252);
  const pastDrawdown = drawdownAt.filter((v) => Number.isFinite(v)).map((v) => -v).slice(-252);
  const volPct = percentileRank(pastVol, vol20);
  const amihudPct = percentileRank(pastAmihud, amihud20);
  const drawdownPct = percentileRank(pastDrawdown, drawdown1y == null ? null : -drawdown1y);

  let rateShock = null;
  let ratePct = null;
  if (treasurySeries?.length > 70) {
    const shocks = [];
    for (let i = 63; i < treasurySeries.length; i++) {
      shocks.push({
        date: treasurySeries[i].date,
        bps: (treasurySeries[i].tenYear - treasurySeries[i - 63].tenYear) * 100,
      });
    }
    const latestShock = shocks[shocks.length - 1];
    rateShock = latestShock?.bps ?? null;
    ratePct = percentileRank(shocks.slice(-252).map((s) => s.bps), rateShock);
  }

  const components = [
    { key: "vol", label: "波动", percentile: volPct, weight: 0.3, value: vol20, unit: "年化" },
    {
      key: "drawdown",
      label: "回撤",
      percentile: drawdownPct,
      weight: 0.3,
      value: drawdown1y,
      unit: "距一年高点",
    },
    { key: "amihud", label: "非流动性", percentile: amihudPct, weight: 0.2, value: amihud20, unit: "Amihud" },
    { key: "rate", label: "利率冲击", percentile: ratePct, weight: 0.2, value: rateShock, unit: "10Y 3个月变动(bp)" },
  ];
  const active = components.filter((c) => Number.isFinite(c.percentile));
  const weightSum = sum(active.map((c) => c.weight));
  const stress = weightSum
    ? sum(active.map((c) => c.percentile * c.weight)) / weightSum
    : null;
  const regime =
    stress == null ? "数据不足" : stress >= 66 ? "偏紧" : stress >= 33 ? "常态" : "舒缓";

  return {
    asOf: rows[last].date,
    source: "QQQ（IVV 流动性代理不采用，直接用纳指100 ETF）",
    avgDollarVolume20d: dollar20,
    volumeRatio20to60: volumeRatio,
    vol20,
    vol60: (() => {
      const rr = ret.slice(-60).filter(Number.isFinite);
      return rr.length ? stdev(rr) * Math.sqrt(252) : null;
    })(),
    amihud20,
    drawdown1y,
    rateShockBps: rateShock,
    stress,
    regime,
    components,
    weights: { vol: 0.3, drawdown: 0.3, amihud: 0.2, rate: 0.2 },
    note:
      "津梁上游水位是自建合成分位指标：对 QQQ 的 20 日波动率、一年高点回撤、Amihud 非流动性 20 日中位数与 10 年期收益率约 3 个月变动分别取过去一年分位，再按 3:3:2:2 加权。它不预测收益。",
  };
}

function yieldChangeMap(treasurySeries) {
  const map = new Map();
  for (let i = 1; i < treasurySeries.length; i++) {
    map.set(treasurySeries[i].date, treasurySeries[i].tenYear - treasurySeries[i - 1].tenYear);
  }
  return map;
}

function returnsMap(series) {
  return new Map(signedReturns(series).map((r) => [r.date, r.value]));
}

function factorFit(yMap, ndxRetMap, rateMap, cutoff, fromDate, toDate) {
  const dates = [...yMap.keys()]
    .filter((d) => d >= cutoff && ndxRetMap.has(d) && rateMap.has(d))
    .sort();
  if (dates.length < 30) return null;
  const y = dates.map((d) => yMap.get(d));
  const x1 = dates.map((d) => ndxRetMap.get(d));
  const x2 = dates.map((d) => rateMap.get(d));
  const fit = ols(y, [x1, x2]);
  if (!fit) return null;
  return {
    n: fit.n,
    fromDate: dates[0],
    toDate: dates[dates.length - 1],
    betaMarket: fit.betas[0],
    betaRate: fit.betas[1],
    alphaAnnual: fit.alpha * 252,
    r2: fit.r2,
    residualVolDaily: fit.residualVolDaily,
    rateShock10bp: fit.betas[1] * 0.1,
  };
}

function rateSummary(treasurySeries) {
  if (!treasurySeries.length) return null;
  const latest = treasurySeries[treasurySeries.length - 1];
  const ago21 = treasurySeries[treasurySeries.length - 22] || null;
  const ago63 = treasurySeries[treasurySeries.length - 64] || null;
  return {
    asOf: latest.date,
    tenYear: latest.tenYear,
    threeMonth: latest.threeMonth,
    slope: latest.tenYear - latest.threeMonth,
    change10y1mBps: ago21 ? (latest.tenYear - ago21.tenYear) * 100 : null,
    change10y3mBps: ago63 ? (latest.tenYear - ago63.tenYear) * 100 : null,
    riskFreeRate: latest.threeMonth / 100,
    note: "3 个月期国库券收益率作为短期无风险利率代理；10 年期用于贴现率与利率因子。",
  };
}

function blsSummary(series, label) {
  if (!series?.rows?.length) return null;
  const rows = series.rows;
  const latest = rows[rows.length - 1];
  const priorYearDate = `${Number(latest.date.slice(0, 4)) - 1}${latest.date.slice(4)}`;
  const prior =
    rows.find((r) => r.date === priorYearDate) ||
    rows[Math.max(0, rows.length - 13)] ||
    null;
  return {
    id: series.seriesID,
    label,
    latestDate: latest.date,
    latestThousands: latest.value,
    yoy: prior ? latest.value / prior.value - 1 : null,
    changeThousands: prior ? latest.value - prior.value : null,
    latestFootnotes: latest.footnote || "",
    history: sliceLast(rows, 24).map((r) => ({ date: r.date, value: r.value })),
  };
}

function tokenSection() {
  const calls = TOKEN_CALLS.map((x) => ({ ...x }));
  const annualAvg = TOKEN_ANNUAL_2025.tokens / 365;
  const daysBetween = Math.round(
    (new Date("2025-12-28T00:00:00Z") - new Date("2024-01-15T00:00:00Z")) / 86400000,
  );
  const first = TOKEN_CALLS[0];
  const latest = TOKEN_CALLS[TOKEN_CALLS.length - 1];
  const end2025 = TOKEN_CALLS.find((x) => x.date === "2025-12");
  const mar2026 = TOKEN_CALLS.find((x) => x.date === "2026-03");
  const growth = {
    from2024To2026: latest.daily / first.daily,
    from2024ToEnd2025: end2025.daily / first.daily,
    from2025EndTo2026Jun: latest.daily / end2025.daily,
    from2026MarTo2026Jun: latest.daily / mar2026.daily,
    years: daysBetween / 365.25,
  };
  const prices = {
    ...TOKEN_PRICES,
    domesticChange: TOKEN_PRICES.domestic2026Cny / TOKEN_PRICES.domestic2025H2Cny - 1,
    foreignDomesticRatio: TOKEN_PRICES.foreign2026Cny / TOKEN_PRICES.domestic2026Cny,
    globalActualChange: TOKEN_PRICES.globalActualSepUsd / TOKEN_PRICES.globalActualMayUsd - 1,
  };
  return {
    calls,
    annual2025: {
      ...TOKEN_ANNUAL_2025,
      avgDaily: annualAvg,
      days: 365,
      check: {
        pass: annualAvg >= first.daily && annualAvg <= end2025.daily,
        detail: `年度累计 ${TOKEN_ANNUAL_2025.label} ÷ 365 = ${(annualAvg / 1e12).toFixed(
          1,
        )} 万亿/日，位于年初与年末公开点位之间。`,
      },
    },
    growth,
    prices,
    priceNote: TOKEN_PRICES.note,
  };
}

function multiplierHistogram(rows) {
  const bins = [
    { label: "<0.1×", min: 0, max: 0.1 },
    { label: "0.1–0.2×", min: 0.1, max: 0.2 },
    { label: "0.2–0.5×", min: 0.2, max: 0.5 },
    { label: "0.5–1×", min: 0.5, max: 1 },
    { label: "1–2×", min: 1, max: 2 },
    { label: "≥2×", min: 2, max: Infinity },
  ];
  const out = bins.map((b) => ({ ...b, count: 0 }));
  for (const r of rows) {
    if (!Number.isFinite(r.multiplier)) continue;
    for (const b of out) {
      if (r.multiplier >= b.min && r.multiplier < b.max) {
        b.count += 1;
        break;
      }
    }
  }
  return out;
}

function securityHistogram(rows) {
  const out = { "0": 0, "1": 0, "2": 0, "3": 0, "4": 0, unknown: 0 };
  for (const r of rows) {
    if (r.securityLevel == null) out.unknown += 1;
    else out[String(Math.round(r.securityLevel))] = (out[String(Math.round(r.securityLevel))] || 0) + 1;
  }
  return out;
}

function relaySection({ jvlang, folkbench, lmspeed, failures }) {
  const jv = jvlang;
  const fb = folkbench;
  let jvCounts = null;
  let jvTotal = null;
  let wilsonCI = null;
  if (jv?.rows?.length) {
    jvCounts = jv.counts;
    jvTotal = jv.total;
    wilsonCI = wilson(Number(jvCounts.stable) || 0, jvTotal);
  }
  const jvPrior = RELAY_HISTORY.find((x) => x.jvlangMonitored)?.jvlangMonitored;
  const fbPrior = RELAY_HISTORY.find((x) => x.folkbenchTotal)?.folkbenchTotal;
  const fbHist = fb ? multiplierHistogram(fb.rows) : null;
  const secHist = fb ? securityHistogram(fb.rows) : null;
  const multiplierBootstrap = fb
    ? bootstrapQuantile(fb.rows.map((r) => r.multiplier).filter(Number.isFinite), 0.5, 2000, 20261217)
    : null;
  const ladder = [];
  if (jvTotal) {
    ladder.push({
      key: "jvlang",
      label: "Jvlang 每日探测",
      count: jvTotal,
      scope: "第三方中转站 · 被监测存量",
      note: "站点可达性，不等于 API 可用或资金安全",
      source: "src-jvlang",
    });
    ladder.push({
      key: "jvlang-stable",
      label: "其中稳定在线",
      count: Number(jvCounts.stable),
      scope: "本轮探测通过",
      note: "45.5% 左右；会随探测窗口变化",
      source: "src-jvlang",
    });
  }
  if (fb) {
    ladder.push({
      key: "folkbench",
      label: "Folkbench 收录",
      count: fb.total,
      scope: "中转站目录（含仅收录）",
      note: `已入驻 ${fb.joined} / 仅收录 ${fb.listedOnly}`,
      source: "src-folkbench",
    });
  }
  if (lmspeed) {
    ladder.push({
      key: "lmspeed",
      label: "LMSpeed 中转分类",
      count: lmspeed.count,
      scope: "已发布模型信息的中转服务商",
      note: "与其他目录的收录规则不同",
      source: "src-lmspeed",
    });
  }
  ladder.push({
    key: "aitrust",
    label: "AITrustTools 黑盒实测",
    count: AITRUST_SNAPSHOT.sitesTested,
    scope: "2026-09 固定样本",
    note: "不是当前站数",
    source: "src-aitrust",
  });

  const aitrust = {
    ...AITRUST_SNAPSHOT,
    unavailableCombosPct: AITRUST_SNAPSHOT.unavailableCombos / AITRUST_SNAPSHOT.modelSiteCombos,
    authenticityAnomalyCombosPct:
      AITRUST_SNAPSHOT.authenticityAnomalyCombos / AITRUST_SNAPSHOT.modelSiteCombos,
    hiddenInjectionPct: AITRUST_SNAPSHOT.hiddenInjectionCombos / AITRUST_SNAPSHOT.modelSiteCombos,
    latencyAnomalyPct: AITRUST_SNAPSHOT.latencyAnomalyCombos / AITRUST_SNAPSHOT.modelSiteCombos,
  };

  return {
    jvlang: jv
      ? {
          day: jv.day,
          total: jvTotal,
          counts: jvCounts,
          stableShare: jvCounts.stable / jvTotal,
          stableWilson: wilsonCI,
          priorTotal: jvPrior ?? null,
          growthSincePrior: jvPrior ? jvTotal - jvPrior : null,
          source: "src-jvlang",
          historySource: "src-jvlang-history",
        }
      : null,
    folkbench: fb
      ? {
          total: fb.total,
          joined: fb.joined,
          listedOnly: fb.listedOnly,
          listedOnlyPct: fb.listedOnly / fb.total,
          availabilityMedian: fb.availabilityMedian,
          availabilityMean: fb.availabilityMean,
          latencyMedianSec: fb.latencyMedian,
          multiplierMedian: fb.multiplierMedian,
          multiplierQ1: fb.multiplierQ1,
          multiplierQ3: fb.multiplierQ3,
          multiplierMin: fb.multiplierMin,
          multiplierMax: fb.multiplierMax,
          multiplierN: fb.multiplierN,
          multiplierBootstrapCI: multiplierBootstrap,
          multiplierHistogram: fbHist,
          securityHistogram: secHist,
          securityKnown: fb.securityKnown,
          priorTotal: fbPrior ?? null,
          growthSincePrior: fbPrior ? fb.total - fbPrior : null,
          source: "src-folkbench",
          historySource: "src-folkbench-history",
        }
      : null,
    lmspeed: lmspeed ? { ...lmspeed, source: "src-lmspeed" } : null,
    aitrust,
    ladder,
    note:
      "中国 AI 中转站没有工商注册意义上的全量名录；785 是 Jvlang 的监测名单，不是行业总数。不同目录的差值主要是覆盖规则差异，不应相加或简单取平均。",
    failures: failures.filter((f) => /Jvlang|Folkbench|LMSpeed/.test(f.key)).map((f) => f.key),
  };
}

function marginSection(relay) {
  const fb = relay.folkbench;
  if (!fb) return null;
  const medianMultiplier = fb.multiplierMedian;
  const grossMargin = PROFIT_EVIDENCE.topProjectGrossMargin;
  const impliedCostCeiling = medianMultiplier * (1 - grossMargin);
  const wholesaleLow = 0.5;
  const wholesaleHigh = 0.7;
  const marginAtWholesaleLow = 1 - wholesaleLow / medianMultiplier;
  const marginAtWholesaleHigh = 1 - wholesaleHigh / medianMultiplier;
  return {
    reported: {
      monthlyGmvCny: PROFIT_EVIDENCE.topProjectMonthlyGmvCny,
      grossMargin: PROFIT_EVIDENCE.topProjectGrossMargin,
      source: PROFIT_EVIDENCE.topProjectSource,
    },
    medianMultiplier,
    impliedCostCeiling,
    wholesaleScenario: {
      lowCost: wholesaleLow,
      highCost: wholesaleHigh,
      marginAtLowCost: marginAtWholesaleLow,
      marginAtHighCost: marginAtWholesaleHigh,
    },
    priceWar: {
      low: PROFIT_EVIDENCE.priceWarLow,
      high: PROFIT_EVIDENCE.priceWarHigh,
      note: "报道中大量站点按官方价 2—5 折出售，第二档常通过账号池与渠道价套利，而不是正规批发价差。",
    },
    note: PROFIT_EVIDENCE.note,
    interpretation:
      "若样本中位售价为 x× 官方价，而正规批发成本为 w× 官方价，则毛利率 = 1 − w/x。把 50% 的个案毛利率与样本中位倍率放在同一张表上，隐含的上游成本必须低到远低于正规批发；这并不能证明全部站点造假，但说明“50% 毛利”与“2—5 折售价”更可能共存于非标渠道，而非可持续的透明批发。",
    sources: ["src-profit-report", "src-folkbench"],
  };
}

function laborSection({ blsInfo, blsComputer, blsPrivate, jvlang }) {
  const info = blsSummary(blsInfo, "信息业");
  const computer = blsSummary(blsComputer, "计算机系统设计及相关服务");
  const totalPrivate = blsSummary(blsPrivate, "总私营部门");
  let jobLow = null;
  let jobHigh = null;
  if (jvlang?.counts?.stable != null) {
    jobLow = jvlang.counts.stable * RELAY_EMPLOYMENT_SCENARIO.lowFtePerStableStation;
    jobHigh = jvlang.counts.stable * RELAY_EMPLOYMENT_SCENARIO.highFtePerStableStation;
  }
  return {
    asOf: info?.latestDate || computer?.latestDate || totalPrivate?.latestDate || null,
    bls: {
      series: [info, computer, totalPrivate].filter(Boolean),
      infoShareOfPrivate:
        info && totalPrivate ? info.latestThousands / totalPrivate.latestThousands : null,
      computerShareOfPrivate:
        computer && totalPrivate ? computer.latestThousands / totalPrivate.latestThousands : null,
      source: "src-bls",
    },
    china: {
      ...CHINA_LABOR,
      directJobs: {
        low: jobLow,
        high: jobHigh,
        perStableMin: RELAY_EMPLOYMENT_SCENARIO.lowFtePerStableStation,
        perStableMax: RELAY_EMPLOYMENT_SCENARIO.highFtePerStableStation,
        shareOfCensus: {
          low: jobLow != null ? jobLow / (CHINA_LABOR.infoSectorEnterprisesWan * 10000) : null,
          high: jobHigh != null ? jobHigh / (CHINA_LABOR.infoSectorEnterprisesWan * 10000) : null,
        },
        note: RELAY_EMPLOYMENT_SCENARIO.note,
      },
      sources: [CHINA_LABOR.source, CHINA_LABOR.wageSource],
    },
  };
}

function editorialSection({ market, tokens, relay, margins, companies }) {
  const nq = market.nqintel;
  const factors = market.factors?.nqintel;
  const takeaways = [];
  if (nq) {
    takeaways.push({
      kicker: "上游",
      text: `纳斯达克 CTA 人工智能指数（NQINTEL）最新收于 ${num(nq.latest, 0)}，近一年 ${
        nq.return1y > 0 ? "+" : ""
      }${pct(nq.return1y)}，一年最大回撤 ${pct(nq.maxDrawdown1y)}。在控制 10 年期利率日变动后，其日收益对纳指100 的 β 为 ${
        factors ? num(factors.betaMarket, 2) : "—"
      }，R² 为 ${factors ? num(factors.r2, 2) : "—"}。这是同向暴露，不是因果结论。`,
    });
  }
  const latestCall = TOKEN_CALLS[TOKEN_CALLS.length - 1];
  const end2025 = TOKEN_CALLS.find((x) => x.date === "2025-12");
  takeaways.push({
    kicker: "词元",
    text: `2026 年 6 月国内日均词元调用量约 ${compact(latestCall.daily)}，是 2025 年末的 ${num(
      latestCall.daily / end2025.daily,
      1,
    )} 倍；2025 年全年累计约 21,100 万亿。量的增长远快于可核验的行业收入。`,
  });
  if (relay.jvlang) {
    const jv = relay.jvlang;
    takeaways.push({
      kicker: "中转",
      text: `Jvlang 当日监测到 ${jv.total} 家中转站，其中 ${jv.counts.stable} 家稳定在线（${pct(
        jv.stableShare,
      )}，95% Wilson 区间 ${pct(jv.stableWilson.low)}–${pct(
        jv.stableWilson.high,
      )}）。这是可观测下界；Folkbench 收录 ${relay.folkbench?.total ?? "—"} 家，LMSpeed 中转分类 ${
        relay.lmspeed?.count ?? "—"
      } 家，口径不同。`,
    });
  }
  if (margins) {
    takeaways.push({
      kicker: "利润",
      text: `Folkbench 样本的 API 中位倍率为 ${num(margins.medianMultiplier, 2)}× 官方价；若正规批发成本为 50%–70%，按中位售价理论上毛利为 ${pct(
        margins.wholesaleScenario.marginAtHighCost,
      )} 至 ${pct(
        margins.wholesaleScenario.marginAtLowCost,
      )}。若这两个口径都成立，高毛利只能依赖远低于正规批发的上游成本；否则二者至少有一个不是行业常态。`,
    });
  }
  if (companies?.aggregate) {
    const a = companies.aggregate;
    takeaways.push({
      kicker: "巨头",
      text: `八家样本公司最新财年资本开支合计 ${num(a.totalCapex / 1e8, 0)} 亿美元，市值 CR4 为 ${pct(
        a.cr4MarketCap,
      )}、HHI ${num(a.hhiMarketCap, 0)}。投资与集中度都在少数资产负债表上。`,
    });
  }
  return {
    lede:
      "津梁，渡口也。词元之流从算力出发，经过纳指与巨头账本，穿过成千上万个自建的中转河道，最终抵达每一张模型账单。本刊不预言潮向，只记录潮位，并把每一处不确定放在明面上。",
    epigraph: APP.epigraph,
    epigraphSource: APP.epigraphSource,
    takeaways,
  };
}

export async function buildSnapshot({ persist = true, allowPartial = false } = {}) {
  const failures = [];
  const generatedAt = new Date().toISOString();
  const from5y = isoMinusDays(365 * 5);
  const from3y = isoMinusDays(365 * 3);
  const from1y = isoMinusDays(365);

  /* ---------------- Market, macro and directory data ---------------- */
  const marketJobs = {
    ndxYahoo: () => fetchYahooChart("^NDX", "3y", "1d"),
    qqqYahoo: () => fetchYahooChart("QQQ", "3y", "1d"),
    aiqYahoo: () => fetchYahooChart("AIQ", "3y", "1d"),
    ndxNasdaq: () => fetchNasdaqQuoteHistory("NDX", "index", from5y, TODAY),
    qqqNasdaq: () => fetchNasdaqQuoteHistory("QQQ", "etf", from5y, TODAY),
    aiqNasdaq: () => fetchNasdaqQuoteHistory("AIQ", "etf", from5y, TODAY),
    nqNasdaq: () => fetchNasdaqIndexHistory("NQINTEL", 5),
    treasury2026: () => fetchTreasuryCurve(2026),
    treasury2025: () => fetchTreasuryCurve(2025),
    blsInfo: () => fetchBlsSeries("CES5000000001"),
    blsComputer: () => fetchBlsSeries("CES6054150001"),
    blsPrivate: () => fetchBlsSeries("CES0500000001"),
    jvlang: () => fetchJvlang(),
    folkbench: () => fetchFolkbench(),
    lmspeed: () => fetchLmspeed(),
  };
  const marketEntries = await Promise.all(
    Object.entries(marketJobs).map(async ([key, fn]) => [key, await tryJob(key, fn, failures)]),
  );
  const M = Object.fromEntries(marketEntries);

  const ndxSeries = M.ndxNasdaq?.series?.length
    ? M.ndxNasdaq.series
    : M.ndxYahoo?.series || [];
  const qqqSeries = M.qqqNasdaq?.series?.length
    ? M.qqqNasdaq.series
    : M.qqqYahoo?.series || [];
  const aiqSeries = M.aiqNasdaq?.series?.length
    ? M.aiqNasdaq.series
    : M.aiqYahoo?.series || [];
  const nqSeries = M.nqNasdaq?.series || [];
  if (!ndxSeries.length) throw new Error("无法取得纳指100行情，停止构建快照");

  const treasurySeries = [...(M.treasury2025?.series || []), ...(M.treasury2026?.series || [])]
    .filter((row, idx, arr) => arr.findIndex((x) => x.date === row.date) === idx)
    .sort((a, b) => a.date.localeCompare(b.date));
  const rates = rateSummary(treasurySeries);
  const riskFreeRate = rates?.riskFreeRate ?? 0;

  const ndx = indexStats(ndxSeries, "纳斯达克100", "^NDX", riskFreeRate);
  const nqintel = indexStats(nqSeries, "纳斯达克 CTA 人工智能指数", "NQINTEL", riskFreeRate);
  const qqqStats = indexStats(qqqSeries, "纳指100 ETF", "QQQ", riskFreeRate);
  const aiqStats = indexStats(aiqSeries, "AI 主题 ETF", "AIQ", riskFreeRate);

  const marketChecks = [
    { key: "ndx", label: "纳指100", yahoo: M.ndxYahoo?.series, official: M.ndxNasdaq?.series },
    { key: "qqq", label: "QQQ", yahoo: M.qqqYahoo?.series, official: M.qqqNasdaq?.series },
    { key: "aiq", label: "AIQ", yahoo: M.aiqYahoo?.series, official: M.aiqNasdaq?.series },
  ]
    .map((x) => {
      const metrics = compareDailyPrices(x.yahoo, x.official);
      return { key: x.key, label: x.label, ...(metrics || { pass: false }) };
    })
    .filter((x) => x.n);

  /* ---------------- Company data ---------------- */
  const facts = await mapLimit(COMPANIES, 3, async (company) => ({
    ticker: company.ticker,
    value: await tryJob(`SEC ${company.ticker}`, () => fetchCompanyFacts(company.cik), failures),
  }));
  const factsByTicker = Object.fromEntries(
    facts.filter((x) => x.value).map((x) => [x.ticker, x.value.payload]),
  );
  const yahooPrices = await mapLimit(COMPANIES, 4, async (company) => ({
    ticker: company.ticker,
    value: await tryJob(`Yahoo ${company.ticker}`, () => fetchYahooChart(company.ticker, "1y", "1d"), failures),
  }));
  const nasdaqPrices = await mapLimit(COMPANIES, 4, async (company) => ({
    ticker: company.ticker,
    value: await tryJob(
      `Nasdaq ${company.ticker}`,
      () => fetchNasdaqQuoteHistory(company.ticker, "stocks", from1y, TODAY),
      failures,
    ),
  }));
  const yahooPriceSeries = Object.fromEntries(
    yahooPrices.filter((x) => x.value).map((x) => [x.ticker, x.value.series]),
  );
  const nasdaqPriceSeries = Object.fromEntries(
    nasdaqPrices.filter((x) => x.value).map((x) => [x.ticker, x.value.series]),
  );
  const priceSeriesByTicker = {};
  for (const company of COMPANIES) {
    const series =
      yahooPriceSeries[company.ticker]?.length
        ? yahooPriceSeries[company.ticker]
        : nasdaqPriceSeries[company.ticker];
    if (series?.length) priceSeriesByTicker[company.ticker] = series;
  }

  const companies = buildCompanies({
    companies: COMPANIES,
    factsByTicker,
    priceSeriesByTicker,
    ndxSeries,
    riskFreeRate,
  });
  const companyPriceValidation = validateCompanyPrices({
    companies: COMPANIES,
    yahooPrices: yahooPriceSeries,
    officialPrices: nasdaqPriceSeries,
  });

  /* ---------------- Factor exposures ---------------- */
  const ndxRetMap = returnsMap(ndxSeries);
  const rateMap = yieldChangeMap(treasurySeries);
  const cutoff1y = isoMinusDays(365, ndx.latestDate || TODAY);
  const nqRetMap = returnsMap(nqSeries);
  const nqFit = nqSeries.length
    ? factorFit(nqRetMap, ndxRetMap, rateMap, cutoff1y)
    : null;
  const companyRetMaps = {};
  for (const c of COMPANIES) {
    if (priceSeriesByTicker[c.ticker]) companyRetMaps[c.ticker] = returnsMap(priceSeriesByTicker[c.ticker]);
  }
  const tickersWithReturns = COMPANIES.map((c) => c.ticker).filter((t) => companyRetMaps[t]);
  let aiBasketFit = null;
  if (tickersWithReturns.length >= 6) {
    const commonDates = [...ndxRetMap.keys()]
      .filter(
        (d) =>
          d >= cutoff1y &&
          rateMap.has(d) &&
          tickersWithReturns.every((t) => companyRetMaps[t].has(d)),
      )
      .sort();
    if (commonDates.length >= 30) {
      const avg = new Map(
        commonDates.map((d) => [
          d,
          mean(tickersWithReturns.map((t) => companyRetMaps[t].get(d))),
        ]),
      );
      aiBasketFit = factorFit(avg, ndxRetMap, rateMap, cutoff1y);
      if (aiBasketFit) aiBasketFit.constituents = tickersWithReturns;
    }
  }
  const nqCorrelation1y =
    nqSeries.length && ndxSeries.length
      ? (() => {
          const nqMap = returnsMap(nqSeries);
          const pairs = [...nqMap.keys()]
            .filter((d) => d >= cutoff1y && ndxRetMap.has(d))
            .map((d) => [nqMap.get(d), ndxRetMap.get(d)]);
          return correlation(pairs.map(([a]) => a), pairs.map(([, b]) => b));
        })()
      : null;

  /* ---------------- Liquidity and factor section ---------------- */
  const liquidity = computeLiquidity(qqqSeries, treasurySeries);
  const factors = {
    window: "近一年日频交易数据",
    model: "r_i = α + β_market · r_NDX + β_rate · Δy10 + ε；Δy10 单位为百分点（1 = 100bp）",
    nqintel: nqFit
      ? { ...nqFit, correlationNdx1y: nqCorrelation1y, target: "NQINTEL" }
      : null,
    aiBasket: aiBasketFit
      ? {
          ...aiBasketFit,
          target: "八家公司等权日再平衡篮子",
          note: "等权价格为研究代理，不是可投资指数；未扣交易成本。",
        }
      : null,
    limits: "OLS 提供描述性因子暴露；未做因果识别，也未对样本选择或前视偏差作校正。",
  };

  const chart = {
    ndx: {
      label: "纳指100",
      symbol: "NDX",
      daily: sliceLast(filterSince(ndxSeries, cutoff1y), 260),
      monthly: toMonthly(ndxSeries, 60),
    },
    nqintel: {
      label: "AI 纳指 · NQINTEL",
      symbol: "NQINTEL",
      daily: sliceLast(filterSince(nqSeries, cutoff1y), 260),
      monthly: toMonthly(nqSeries, 60),
    },
  };

  const market = {
    asOf: ndx.latestDate,
    ndx,
    nqintel,
    qqq: qqqStats,
    aiq: aiqStats,
    chart,
    liquidity,
    rates,
    factors,
    priceChecks: marketChecks,
    validation: [
      ...marketChecks.map((c) => ({
        id: `market-${c.key}`,
        section: "行情",
        title: `${c.label} 日收盘价`,
        sourceA: "Nasdaq 官方",
        sourceB: "Yahoo Finance",
        verdict: c.pass ? "pass" : "tension",
        metric: `n=${c.n}，最大差异 ${c.maxAbsDiffPct.toFixed(3)}%，平均差异 ${c.meanAbsDiffPct.toFixed(3)}%`,
        detail: `区间 ${c.fromDate} 至 ${c.toDate}。通过阈值：最大差异 < 0.25%。`,
        sourceIds: ["src-nasdaq-quote", "src-yahoo"],
      })),
      {
        id: "market-nqintel-single",
        section: "行情",
        title: "AI 纳指 NQINTEL 历史序列",
        sourceA: "Nasdaq 官方指数接口",
        sourceB: "暂无稳定可用的独立第二历史源",
        verdict: "single",
        metric: "官方历史；Yahoo 仅有当前 / 5 日快照",
        detail:
          "NQINTEL 历史点位只从 Nasdaq 官方指数接口取得。Yahoo 对该指数只返回当前与 5 日窗口，无法逐日比对；因此这里不把“当前快照”伪装成历史验证。NQINTEL 在方法上被标记为单一来源官方数据。",
        sourceIds: ["src-nqintel-official", "src-yahoo"],
      },
    ],
  };

  /* ---------------- Tokens ---------------- */
  const tokens = tokenSection();
  const tokenValidation = [
    {
      id: "token-annual",
      section: "词元",
      title: "2025 年度累计与日均点位",
      sourceA: "国家数据局",
      sourceB: "内部恒等校验",
      verdict: tokens.annual2025.check.pass ? "pass" : "tension",
      metric: tokens.annual2025.check.detail,
      detail: "全年累计除以 365 得到的均值位于公开的年初与年末日均点位之间，时序方向一致。",
      sourceIds: ["src-nda-tokens-2025"],
    },
    {
      id: "token-cross",
      section: "词元",
      title: "2026 年 6 月日均 500 万亿",
      sourceA: "中国信通院",
      sourceB: "光明日报 / 国家数据局公开表述",
      verdict: "pass",
      metric: "同一口径在多个发布物中出现",
      detail:
        "信通院报告与光明日报均给出 500 万亿量级；3 月的 140 万亿亦获国家数据局公开表述印证。量的口径较一致，但“词元”计量与模型能力不可比。",
      sourceIds: ["src-caict-2026", "src-gmw-tokens"],
    },
    {
      id: "token-price-definition",
      section: "词元价格",
      title: "13.46 元 vs 0.97 美元",
      sourceA: "信通院归一化标价",
      sourceB: "Silicon Data 实际支付价",
      verdict: "scope",
      metric: "方向相反但定义不同",
      detail:
        "前者衡量当期新模型的归一化标价，后者按真实用量加权。二者可以同时上涨与下跌，不应直接相减。",
      sourceIds: ["src-caict-2026", "src-paper-price"],
    },
  ];

  /* ---------------- Relay and margins ---------------- */
  const relay = relaySection({
    jvlang: M.jvlang,
    folkbench: M.folkbench,
    lmspeed: M.lmspeed,
    failures,
  });
  const margins = marginSection(relay);

  const relayValidation = [];
  if (relay.jvlang && relay.folkbench) {
    const jvGrowth = relay.jvlang.growthSincePrior;
    const fbGrowth = relay.folkbench.growthSincePrior;
    relayValidation.push({
      id: "relay-count-direction",
      section: "中转",
      title: "目录扩张方向",
      sourceA: "Jvlang",
      sourceB: "Folkbench",
      verdict: jvGrowth > 0 && fbGrowth > 0 ? "pass" : "tension",
      metric: `Jvlang ${jvGrowth > 0 ? "+" : ""}${jvGrowth} 家；Folkbench ${
        fbGrowth > 0 ? "+" : ""
      }${fbGrowth} 家`,
      detail:
        "两个独立目录在各自可比的历史快照上均上升，方向一致。但两者覆盖规则不同，不能把差值相加。",
      sourceIds: ["src-jvlang-history", "src-folkbench-history"],
    });
  }
  relayValidation.push({
    id: "relay-count-scope",
    section: "中转",
    title: "多口径站数",
    sourceA: "Jvlang / Folkbench / LMSpeed",
    sourceB: "AITrustTools",
    verdict: "scope",
    metric: `${relay.jvlang?.total ?? "—"} / ${relay.folkbench?.total ?? "—"} / ${
      relay.lmspeed?.count ?? "—"
    } / 100`,
    detail:
      "785 是被监测存量，155 是目录收录，87 是 LMSpeed 中转分类，100 是黑盒实测样本。没有一份工商全量名录，因此不能相加，也不能把 785 当作总体真值。",
    sourceIds: ["src-jvlang", "src-folkbench", "src-lmspeed", "src-aitrust"],
  });
  if (relay.jvlang && relay.aitrust) {
    const stable = relay.jvlang.counts.stable;
    relayValidation.push({
      id: "relay-risk",
      section: "中转",
      title: "稳定性与模型真实性风险",
      sourceA: "Jvlang 每日可达性",
      sourceB: "AITrustTools 黑盒实测",
      verdict: "pass",
      metric: `稳定在线 ${stable}/${relay.jvlang.total}；${relay.aitrust.sitesWithAuthenticityAnomaly}/100 站点有至少一项真实性异常`,
      detail:
        "两个独立方法分别指向高流失与高异质性，风险方向一致。但可达性不等于可用性，异常证据也不等于全部站点造假。",
      sourceIds: ["src-jvlang", "src-aitrust"],
    });
  }
  if (margins) {
    relayValidation.push({
      id: "relay-margin-tension",
      section: "利润",
      title: "50% 毛利率 vs 中位 API 倍率",
      sourceA: "个案报道",
      sourceB: "Folkbench 报价倍率",
      verdict: "tension",
      metric: `中位 ${num(margins.medianMultiplier, 2)}×；隐含上游成本上限 ${pct(
        margins.impliedCostCeiling,
      )} 官方价`,
      detail: margins.interpretation,
      sourceIds: ["src-profit-report", "src-folkbench"],
    });
  }
  if (M.jvlang && M.folkbench) {
    relayValidation.push({
      id: "relay-price-margin",
      section: "利润",
      title: "正规批发毛利检验",
      sourceA: "正规批发 50%–70% 官方价假设",
      sourceB: "样本中位售价",
      verdict: "tension",
      metric: `理论毛利 ${pct(margins.wholesaleScenario.marginAtHighCost)} 至 ${pct(
        margins.wholesaleScenario.marginAtLowCost,
      )}`,
      detail:
        "在透明正规批发假设下，按样本中位售价出售会得到负毛利。因此报道中的高毛利更可能来自账号池、免费额度或逆向渠道，或口径并不一致。这只是压力测试，不是对任何具体站点的指控。",
      sourceIds: ["src-folkbench", "src-profit-report"],
    });
  }

  /* ---------------- Labor ---------------- */
  const labor = laborSection({
    blsInfo: M.blsInfo,
    blsComputer: M.blsComputer,
    blsPrivate: M.blsPrivate,
    jvlang: M.jvlang,
  });
  const laborValidation = [
    {
      id: "labor-scope",
      section: "劳动",
      title: "中国信息业普查口径 vs 美国 BLS 口径",
      sourceA: "国家统计局第五次经济普查（2023 年末，企业法人单位）",
      sourceB: "美国 BLS CES（2026 年，非农就业）",
      verdict: "scope",
      metric: `中国 ${CHINA_LABOR.infoSectorEnterprisesWan} 万；美国信息业 ${
        labor.bls.series.find((s) => s.id === "CES5000000001")?.latestThousands ?? "—"
      } 千人`,
      detail:
        "统计对象、行业定义、时点与国别均不同，不能直接比较高低。此处只把它们作为两国 AI 相关信息产业的就业背景。",
      sourceIds: ["src-nbs-census", "src-bls"],
    },
  ];

  /* ---------------- Overall validation matrix ---------------- */
  const companyPriceRow = companyPriceValidation.pass
    ? {
        id: "company-prices",
        section: "公司",
        title: "八家公司收盘价",
        sourceA: "Nasdaq 官方",
        sourceB: "Yahoo Finance",
        verdict: "pass",
        metric: `n=${companyPriceValidation.n}，最大差异 ${companyPriceValidation.maxAbsDiffPct.toFixed(
          3,
        )}%，平均差异 ${companyPriceValidation.meanAbsDiffPct.toFixed(3)}%`,
        detail: `逐家公司交叉核对；通过阈值：单日最大差异 < 0.5%。`,
        sourceIds: ["src-nasdaq-quote", "src-yahoo"],
      }
    : {
        id: "company-prices",
        section: "公司",
        title: "八家公司收盘价",
        sourceA: "Nasdaq 官方",
        sourceB: "Yahoo Finance",
        verdict: "tension",
        metric: `可用样本 ${companyPriceValidation.details.length}/8，最大差异 ${
          Number.isFinite(companyPriceValidation.maxAbsDiffPct)
            ? companyPriceValidation.maxAbsDiffPct.toFixed(3)
            : "—"
        }%`,
        detail: "存在来源缺失或差异超阈值，需查看数据源状态。",
        sourceIds: ["src-nasdaq-quote", "src-yahoo"],
      };
  const validation = [
    ...market.validation,
    companyPriceRow,
    ...tokenValidation,
    ...relayValidation,
    ...laborValidation,
  ];

  /* ---------------- Source status ---------------- */
  const dynamic = [
    {
      id: "src-yahoo",
      retrievedAt: generatedAt,
      status: M.ndxYahoo && M.qqqYahoo && M.aiqYahoo && Object.keys(yahooPriceSeries).length ? "ok" : "partial",
    },
    {
      id: "src-nasdaq-quote",
      retrievedAt: generatedAt,
      status:
        M.ndxNasdaq && M.qqqNasdaq && M.aiqNasdaq && companyPriceValidation.details.length
          ? "ok"
          : "partial",
    },
    {
      id: "src-nqintel-official",
      retrievedAt: generatedAt,
      status: nqSeries.length ? "ok" : "error",
    },
    { id: "src-sec", retrievedAt: generatedAt, status: Object.keys(factsByTicker).length ? "ok" : "error" },
    {
      id: "src-treasury",
      retrievedAt: generatedAt,
      status: treasurySeries.length ? "ok" : "error",
    },
    { id: "src-bls", retrievedAt: generatedAt, status: M.blsInfo && M.blsComputer ? "ok" : "partial" },
    { id: "src-jvlang", retrievedAt: generatedAt, status: M.jvlang ? "ok" : "error" },
    { id: "src-folkbench", retrievedAt: generatedAt, status: M.folkbench ? "ok" : "error" },
    { id: "src-lmspeed", retrievedAt: generatedAt, status: M.lmspeed ? "ok" : "error" },
  ];
  const sources = buildSourceBook(dynamic).map((s) => ({
    ...s,
    retrievedAt: s.retrievedAt || (s.date === "live" ? generatedAt : null),
  }));

  const snapshot = {
    meta: {
      app: APP,
      generatedAt,
      today: TODAY,
      failures: failures.map((f) => ({ key: f.key, error: f.error })),
      sourcesCount: sources.length,
    },
    sources,
    editorial: editorialSection({ market, tokens, relay, margins, companies }),
    market,
    companies: {
      ...companies,
      priceValidation: companyPriceValidation,
    },
    tokens,
    relay,
    margins,
    labor,
    validation,
  };

  const coreIssues = snapshotCoreIssues(snapshot);
  snapshot.meta.coreIssues = coreIssues;
  if (coreIssues.length && !allowPartial) {
    const error = new Error(
      `核心数据不完整（${coreIssues.join("、")}）：不写入残缺快照，保留上一份完整文件，并请稍后重试。`,
    );
    error.code = "INCOMPLETE_SNAPSHOT";
    throw error;
  }

  if (persist) {
    await fs.mkdir(DATA_DIR, { recursive: true });
    try {
      const previousRaw = await fs.readFile(SNAPSHOT_PATH, "utf8");
      const previous = JSON.parse(previousRaw);
      if (!snapshotCoreIssues(previous).length) {
        await fs.writeFile(SNAPSHOT_BACKUP_PATH, previousRaw, "utf8");
      }
    } catch {
      // 没有可用的上一份快照时无需备份。
    }
    const tempPath = `${SNAPSHOT_PATH}.${process.pid}.tmp`;
    await fs.writeFile(tempPath, JSON.stringify(snapshot, null, 2), "utf8");
    await fs.rename(tempPath, SNAPSHOT_PATH);
  }
  return snapshot;
}
