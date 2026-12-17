export const DEFAULT_INPUT_SHARE = 0.7;
export const DEFAULT_FX_CNY_PER_USD = 7.2;
export const DEFAULT_BENCHMARK_CNY_PER_YI = 10;

function asFinite(value, fallback = null) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function clampShare(value, fallback = DEFAULT_INPUT_SHARE) {
  const n = asFinite(value, fallback);
  return Math.min(1, Math.max(0, n));
}

/**
 * 把输入/输出两个单价按 token 用量占比合成一个“综合单价”。
 */
export function blendPrice(price, inputShare = DEFAULT_INPUT_SHARE) {
  const share = clampShare(inputShare);
  const input = asFinite(price?.input, 0);
  const output = asFinite(price?.output, 0);
  return input * share + output * (1 - share);
}

function commonMetrics({
  stationBlendedUsdPerM,
  officialBlendedUsdPerM,
  rechargeCnyPerUsd,
  officialFxCnyPerUsd,
  quotaCnyPerM,
  monthlyTokensM,
  benchmarkCnyPerYi,
  sellingCnyPerYi,
}) {
  const recharge = asFinite(rechargeCnyPerUsd, DEFAULT_FX_CNY_PER_USD);
  const fx = asFinite(officialFxCnyPerUsd, DEFAULT_FX_CNY_PER_USD);
  const tokens = Math.max(0, asFinite(monthlyTokensM, 100));
  const officialCnyPerM = officialBlendedUsdPerM * fx;
  const actualCnyPerM = stationBlendedUsdPerM * recharge;
  const effectiveMultiplier = officialCnyPerM > 0 ? actualCnyPerM / officialCnyPerM : null;
  const actualCnyPerYi = actualCnyPerM * 100;
  const officialCnyPerYi = officialCnyPerM * 100;
  const monthlyCostCny = actualCnyPerM * tokens;
  const monthlyOfficialCny = officialCnyPerM * tokens;
  const benchmark = asFinite(benchmarkCnyPerYi, DEFAULT_BENCHMARK_CNY_PER_YI);
  const benchmarkCnyPerM = benchmark / 100;
  const benchmarkRatio = benchmarkCnyPerM > 0 ? actualCnyPerM / benchmarkCnyPerM : null;
  const selling = asFinite(sellingCnyPerYi, null);
  const monthlyRevenueCny = selling != null ? (tokens / 100) * selling : null;
  const grossMarginCny = monthlyRevenueCny != null ? monthlyRevenueCny - monthlyCostCny : null;
  const grossMarginPct =
    monthlyRevenueCny != null && monthlyRevenueCny > 0
      ? (monthlyRevenueCny - monthlyCostCny) / monthlyRevenueCny
      : null;
  return {
    stationBlendedUsdPerM,
    officialBlendedUsdPerM,
    actualCnyPerM,
    officialCnyPerM,
    actualCnyPerYi,
    officialCnyPerYi,
    effectiveMultiplier,
    monthlyTokensM: tokens,
    monthlyCostCny,
    monthlyOfficialCny,
    officialSavingsCny: monthlyOfficialCny - monthlyCostCny,
    benchmarkCnyPerYi: benchmark,
    benchmarkCnyPerM,
    benchmarkRatio,
    sellingCnyPerYi: selling,
    monthlyRevenueCny,
    grossMarginCny,
    grossMarginPct,
    quotaCnyPerM,
  };
}

/**
 * 方式 A：站点给出“站内美元余额 / 百万 Token”标价，按充值汇率换算人民币。
 */
export function calculateFromQuote({
  quoteInput,
  quoteOutput,
  officialInput,
  officialOutput,
  inputShare = DEFAULT_INPUT_SHARE,
  rechargeCnyPerUsd = DEFAULT_FX_CNY_PER_USD,
  officialFxCnyPerUsd = DEFAULT_FX_CNY_PER_USD,
  monthlyTokensM = 100,
  benchmarkCnyPerYi = DEFAULT_BENCHMARK_CNY_PER_YI,
  sellingCnyPerYi = null,
}) {
  const share = clampShare(inputShare);
  const quote = {
    input: asFinite(quoteInput, 0),
    output: asFinite(quoteOutput, 0),
  };
  const official = {
    input: asFinite(officialInput, 0),
    output: asFinite(officialOutput, 0),
  };
  if (quote.input < 0 || quote.output < 0 || official.input < 0 || official.output < 0) {
    throw new Error("价格不能为负数");
  }
  const recharge = asFinite(rechargeCnyPerUsd, DEFAULT_FX_CNY_PER_USD);
  const fx = asFinite(officialFxCnyPerUsd, DEFAULT_FX_CNY_PER_USD);
  return commonMetrics({
    stationBlendedUsdPerM: blendPrice(quote, share),
    officialBlendedUsdPerM: blendPrice(official, share),
    rechargeCnyPerUsd: recharge,
    officialFxCnyPerUsd: fx,
    quotaCnyPerM: blendPrice(quote, share) * recharge,
    monthlyTokensM,
    benchmarkCnyPerYi,
    sellingCnyPerYi,
  });
}

/**
 * 方式 B：按 new-api 一类的计费链路估算：
 * 站内扣费 = 官方美元价 × 模型倍率 × 分组倍率，再按充值汇率换算人民币。
 * 注意：不同平台的倍率基准与收费顺序可能不同，本函数只做透明的场景估算。
 */
export function calculateFromMultipliers({
  officialInput,
  officialOutput,
  modelMultiplier = 1,
  groupMultiplier = 1,
  inputShare = DEFAULT_INPUT_SHARE,
  rechargeCnyPerUsd = DEFAULT_FX_CNY_PER_USD,
  officialFxCnyPerUsd = DEFAULT_FX_CNY_PER_USD,
  monthlyTokensM = 100,
  benchmarkCnyPerYi = DEFAULT_BENCHMARK_CNY_PER_YI,
  sellingCnyPerYi = null,
}) {
  const share = clampShare(inputShare);
  const official = {
    input: asFinite(officialInput, 0),
    output: asFinite(officialOutput, 0),
  };
  const modelMult = Math.max(0, asFinite(modelMultiplier, 1));
  const groupMult = Math.max(0, asFinite(groupMultiplier, 1));
  if (official.input < 0 || official.output < 0) throw new Error("官方价不能为负数");
  const officialBlended = blendPrice(official, share);
  const stationBlendedUsd = officialBlended * modelMult * groupMult;
  const recharge = asFinite(rechargeCnyPerUsd, DEFAULT_FX_CNY_PER_USD);
  const fx = asFinite(officialFxCnyPerUsd, DEFAULT_FX_CNY_PER_USD);
  return commonMetrics({
    stationBlendedUsdPerM: stationBlendedUsd,
    officialBlendedUsdPerM: officialBlended,
    rechargeCnyPerUsd: recharge,
    officialFxCnyPerUsd: fx,
    quotaCnyPerM: stationBlendedUsd * recharge,
    monthlyTokensM,
    benchmarkCnyPerYi,
    sellingCnyPerYi,
  });
}

/**
 * 便签里的基准：10 元 / 亿 Token ⇔ 0.1 元 / 百万 Token ⇔ 0.013888… 美元 / 百万（按 7.2）。
 */
export function benchmarkPerMillion(cnyPerYi = DEFAULT_BENCHMARK_CNY_PER_YI) {
  const n = asFinite(cnyPerYi, 0);
  return (n || 0) / 100;
}

export function pricePerYiFromPerMillion(cnyPerM) {
  return asFinite(cnyPerM, 0) * 100;
}
