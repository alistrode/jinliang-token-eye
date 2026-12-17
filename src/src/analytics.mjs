/**
 * 津梁 · 统计与金融计算内核
 * 所有指标均为可复算的确定性函数；不使用随机模型冒充推断。
 */

export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const sum = (a) => a.reduce((s, x) => s + (Number.isFinite(x) ? x : 0), 0);
export const mean = (a) => (a.length ? sum(a) / a.length : null);

export function quantile(values, p) {
  const a = values.filter(Number.isFinite).slice().sort((x, y) => x - y);
  if (!a.length) return null;
  const pos = (a.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return a[lo];
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}

export const median = (a) => quantile(a, 0.5);

export function stdev(values, sample = true) {
  const a = values.filter(Number.isFinite);
  if (a.length < 2) return null;
  const m = mean(a);
  const ss = a.reduce((s, x) => s + (x - m) ** 2, 0);
  return Math.sqrt(ss / (a.length - (sample ? 1 : 0)));
}

export function correlation(x, y) {
  const pairs = x.map((v, i) => [v, y[i]]).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  if (pairs.length < 3) return null;
  const xs = pairs.map(([a]) => a);
  const ys = pairs.map(([, b]) => b);
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}

export function signedReturns(series) {
  const out = [];
  for (let i = 1; i < series.length; i++) {
    const a = series[i - 1]?.close;
    const b = series[i]?.close;
    if (Number.isFinite(a) && Number.isFinite(b) && a > 0) {
      out.push({ date: series[i].date, value: b / a - 1 });
    }
  }
  return out;
}

export function alignByDate(a, b, keyA = "close", keyB = "close") {
  const mapB = new Map(b.map((r) => [r.date, r]));
  const out = [];
  for (const ra of a) {
    const rb = mapB.get(ra.date);
    if (rb) {
      out.push({
        date: ra.date,
        a: ra[keyA],
        b: rb[keyB],
      });
    }
  }
  return out;
}

export function alignReturns(a, b) {
  const rb = signedReturns(b);
  const mapB = new Map(rb.map((r) => [r.date, r.value]));
  return signedReturns(a)
    .filter((r) => mapB.has(r.date))
    .map((r) => ({ date: r.date, a: r.value, b: mapB.get(r.date) }));
}

/**
 * 普通最小二乘：y = α + Σ β_j x_j + ε。
 * 返回系数、R²、样本数。用于因子暴露估计，不把回归结果当作因果证明。
 */
export function ols(y, factors) {
  const k = factors.length;
  const rows = [];
  for (let i = 0; i < y.length; i++) {
    const xs = factors.map((f) => f[i]);
    if ([y[i], ...xs].every(Number.isFinite)) rows.push([y[i], ...xs]);
  }
  const n = rows.length;
  if (n < k + 2) return null;
  const dim = k + 1;
  const XtX = Array.from({ length: dim }, () => Array(dim).fill(0));
  const Xty = Array(dim).fill(0);
  for (const row of rows) {
    const x = [1, ...row.slice(1)];
    const yi = row[0];
    for (let i = 0; i < dim; i++) {
      Xty[i] += x[i] * yi;
      for (let j = 0; j < dim; j++) XtX[i][j] += x[i] * x[j];
    }
  }
  const inv = inverseMatrix(XtX);
  if (!inv) return null;
  const beta = inv.map((row) => row.reduce((s, v, j) => s + v * Xty[j], 0));
  const meanY = mean(rows.map((r) => r[0]));
  let sse = 0;
  let sst = 0;
  for (const row of rows) {
    const pred = beta[0] + row.slice(1).reduce((s, v, j) => s + beta[j + 1] * v, 0);
    sse += (row[0] - pred) ** 2;
    sst += (row[0] - meanY) ** 2;
  }
  const r2 = sst === 0 ? null : 1 - sse / sst;
  return {
    alpha: beta[0],
    betas: beta.slice(1),
    r2,
    n,
    residualVolDaily: Math.sqrt(sse / Math.max(1, n - dim)),
  };
}

function inverseMatrix(a) {
  const n = a.length;
  const aug = a.map((row, i) => [
    ...row.map((v) => Number(v)),
    ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  ]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivot][col])) pivot = r;
    }
    if (Math.abs(aug[pivot][col]) < 1e-12) return null;
    [aug[col], aug[pivot]] = [aug[pivot], aug[col]];
    const div = aug[col][col];
    for (let j = 0; j < 2 * n; j++) aug[col][j] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = aug[r][col];
      for (let j = 0; j < 2 * n; j++) aug[r][j] -= f * aug[col][j];
    }
  }
  return aug.map((row) => row.slice(n));
}

export function maxDrawdown(series) {
  if (!series.length) return null;
  let peak = -Infinity;
  let worst = 0;
  let peakDate = null;
  let troughDate = null;
  let currentPeakDate = null;
  for (const point of series) {
    if (point.close > peak) {
      peak = point.close;
      currentPeakDate = point.date;
    }
    if (Number.isFinite(point.close) && peak > 0) {
      const dd = point.close / peak - 1;
      if (dd < worst) {
        worst = dd;
        peakDate = currentPeakDate;
        troughDate = point.date;
      }
    }
  }
  return { value: worst, peakDate, troughDate };
}

export function periodReturn(series, calendarDays) {
  if (series.length < 2) return null;
  const last = series[series.length - 1];
  const cutoff = new Date(last.date + "T00:00:00Z");
  cutoff.setUTCDate(cutoff.getUTCDate() - calendarDays);
  let base = null;
  for (let i = series.length - 2; i >= 0; i--) {
    if (new Date(series[i].date + "T00:00:00Z") <= cutoff) {
      base = series[i];
      break;
    }
  }
  if (!base) return null;
  return { value: last.close / base.close - 1, fromDate: base.date, toDate: last.date };
}

export function ytdReturn(series) {
  if (!series.length) return null;
  const last = series[series.length - 1];
  const year = last.date.slice(0, 4);
  let base = null;
  for (const p of series) {
    if (p.date.slice(0, 4) < year) base = p;
  }
  if (!base) return null;
  return { value: last.close / base.close - 1, fromDate: base.date, toDate: last.date };
}

export function annualizedReturn(series) {
  if (series.length < 2) return null;
  const first = series[0];
  const last = series[series.length - 1];
  const days = (new Date(last.date) - new Date(first.date)) / 86400000;
  if (days <= 0 || first.close <= 0) return null;
  return { value: (last.close / first.close) ** (365.25 / days) - 1, days };
}

export function annualizedVol(returns) {
  return stdev(returns.map((r) => r.value ?? r)) * Math.sqrt(252);
}

export function ratios(series, riskFree = 0) {
  const rr = signedReturns(series);
  if (rr.length < 30) return null;
  const vol = annualizedVol(rr);
  const cagr = annualizedReturn(series);
  const ytd = ytdReturn(series);
  const annualReturn = cagr?.value;
  const excess = annualReturn != null ? annualReturn - riskFree : null;
  const sharpe = excess != null && vol > 0 ? excess / vol : null;
  const downside = rr.filter((r) => r.value < 0).map((r) => r.value);
  const downsideVol = downside.length ? Math.sqrt(mean(downside.map((v) => v * v))) * Math.sqrt(252) : null;
  const sortino = excess != null && downsideVol > 0 ? excess / downsideVol : null;
  const dd = maxDrawdown(series);
  const calmar = annualReturn != null && dd && dd.value < 0 ? annualReturn / Math.abs(dd.value) : null;
  return {
    cagr: annualReturn,
    vol,
    sharpe,
    sortino,
    maxDrawdown: dd?.value ?? null,
    maxDrawdownPeak: dd?.peakDate ?? null,
    maxDrawdownTrough: dd?.troughDate ?? null,
    calmar,
    ytd: ytd?.value ?? null,
  };
}

export function historicalRisk(returns) {
  const arr = returns.map((r) => r.value ?? r).filter(Number.isFinite);
  if (arr.length < 20) return null;
  const m = mean(arr);
  const sd = stdev(arr);
  const q05 = quantile(arr, 0.05);
  const tail = arr.filter((v) => v <= q05);
  return {
    meanDaily: m,
    volDaily: sd,
    var95: -q05,
    es95: -mean(tail),
    worstDay: Math.min(...arr),
    bestDay: Math.max(...arr),
    n: arr.length,
  };
}

export function trailingChange(series, positionsBack) {
  if (series.length <= positionsBack) return null;
  const last = series[series.length - 1];
  const base = series[series.length - 1 - positionsBack];
  return { value: last.close - base.close, pct: last.close / base.close - 1, fromDate: base.date, toDate: last.date };
}

export const percentileRank = (values, current) => {
  const a = values.filter(Number.isFinite);
  if (!a.length || !Number.isFinite(current)) return null;
  return (a.filter((v) => v <= current).length / a.length) * 100;
};

export function wilson(successes, n, z = 1.96) {
  if (!n) return null;
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return { p, low: clamp(center - half, 0, 1), high: clamp(center + half, 0, 1) };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function bootstrapQuantile(values, q = 0.5, reps = 2000, seed = 20261217) {
  const a = values.filter(Number.isFinite);
  if (a.length < 3) return null;
  const rnd = mulberry32(seed);
  const out = [];
  for (let i = 0; i < reps; i++) {
    const sample = Array.from({ length: a.length }, () => a[Math.floor(rnd() * a.length)]);
    out.push(quantile(sample, q));
  }
  out.sort((x, y) => x - y);
  return { low: quantile(out, 0.025), high: quantile(out, 0.975), reps, n: a.length };
}

export function principalSummary(series) {
  const rr = signedReturns(series);
  return {
    latest: series[series.length - 1] ?? null,
    return1m: periodReturn(series, 30),
    return3m: periodReturn(series, 91),
    return1y: periodReturn(series, 365),
    ytd: ytdReturn(series),
    ratios: ratios(series),
    risk: historicalRisk(rr),
  };
}

export function rollingValues(values, window, fn) {
  const out = [];
  for (let i = window - 1; i < values.length; i++) {
    out.push(fn(values.slice(i - window + 1, i + 1)));
  }
  return out;
}

export function safePct(value, digits = 1) {
  if (!Number.isFinite(value)) return "—";
  return `${(value * 100).toFixed(digits)}%`;
}
