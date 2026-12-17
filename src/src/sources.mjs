import { mean, median, quantile, stdev } from "./analytics.mjs";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const SEC_UA =
  process.env.SEC_USER_AGENT ||
  "JinliangTokenEye/1.0 (personal research dashboard; contact: local-user@example.com)";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function requestText(url, options = {}) {
  const {
    method = "GET",
    headers = {},
    body,
    timeout = 45000,
    retries = 2,
    label = url,
  } = options;
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        method,
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "application/json, text/plain, text/html, */*",
          "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
          ...headers,
        },
        body,
        signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      return await res.text();
    } catch (err) {
      lastError = err;
      if (attempt < retries) await sleep(500 * (attempt + 1));
    }
  }
  throw new Error(`${label}: ${lastError?.message || "request failed"}`);
}

export async function requestJson(url, options = {}) {
  const text = await requestText(url, options);
  return JSON.parse(text);
}

/* ------------------------------------------------------------------ */
/* 行情：Yahoo Finance chart / Nasdaq 官方历史                         */
/* ------------------------------------------------------------------ */

export function parseYahooChart(payload) {
  const result = payload?.chart?.result?.[0];
  if (!result?.timestamp?.length) throw new Error("Yahoo chart returned no timestamps");
  const q = result.indicators?.quote?.[0] || {};
  const adj = result.indicators?.adjclose?.[0]?.adjclose || [];
  const out = [];
  for (let i = 0; i < result.timestamp.length; i++) {
    const close = q.close?.[i] ?? adj[i];
    if (!Number.isFinite(close)) continue;
    out.push({
      date: new Date(result.timestamp[i] * 1000).toISOString().slice(0, 10),
      close,
      volume: Number.isFinite(q.volume?.[i]) ? q.volume[i] : null,
    });
  }
  out.sort((a, b) => a.date.localeCompare(b.date));
  return {
    symbol: result.meta?.symbol,
    currency: result.meta?.currency,
    series: out,
  };
}

export async function fetchYahooChart(symbol, range = "5y", interval = "1d") {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    symbol,
  )}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}&events=div%2Csplits`;
  const payload = await requestJson(url, { label: `Yahoo ${symbol}` });
  return { url, ...parseYahooChart(payload) };
}

export function parseNasdaqQuoteHistory(payload) {
  const rows = payload?.data?.tradesTable?.rows;
  if (!Array.isArray(rows)) throw new Error("Nasdaq historical API returned no rows");
  return rows
    .map((row) => {
      const [m, d, y] = String(row.date).split("/");
      if (!m || !d || !y) return null;
      const close = Number(String(row.close ?? "").replace(/[$,]/g, ""));
      if (!Number.isFinite(close)) return null;
      return {
        date: `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`,
        close,
        volume: Number(String(row.volume ?? "").replace(/,/g, "")) || null,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function fetchNasdaqQuoteHistory(symbol, assetclass, fromdate, todate) {
  const url = `https://api.nasdaq.com/api/quote/${encodeURIComponent(
    symbol,
  )}/historical?assetclass=${encodeURIComponent(assetclass)}&fromdate=${fromdate}&todate=${todate}&limit=2000`;
  const payload = await requestJson(url, {
    headers: {
      Accept: "application/json, text/plain, */*",
      Origin: "https://www.nasdaq.com",
      Referer: "https://www.nasdaq.com/",
    },
    label: `Nasdaq ${symbol}`,
  });
  return { url, series: parseNasdaqQuoteHistory(payload) };
}

export function parseNasdaqIndexHistory(payload) {
  if (!Array.isArray(payload) || !payload.length) {
    throw new Error("Nasdaq index history returned no rows");
  }
  return payload
    .map((row) => ({
      date: new Date(Number(row.x)).toISOString().slice(0, 10),
      close: Number(row.y),
      volume: null,
    }))
    .filter((row) => row.date && Number.isFinite(row.close))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function fetchNasdaqIndexHistory(symbol, years = 5) {
  const end = new Date();
  const start = new Date(end);
  start.setUTCFullYear(start.getUTCFullYear() - years);
  const fmt = (d) =>
    `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCDate()).padStart(2, "0")}/${d.getUTCFullYear()}`;
  const url = "https://indexes.nasdaq.com/Index/HistoryChartData";
  const payload = await requestJson(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: "https://indexes.nasdaq.com",
      Referer: `https://indexes.nasdaq.com/Index/History/${symbol}`,
      Accept: "application/json, text/javascript, */*; q=0.01",
    },
    body: `id=${encodeURIComponent(symbol)}&startDate=${encodeURIComponent(
      fmt(start),
    )}&endDate=${encodeURIComponent(fmt(end))}`,
    label: `Nasdaq index ${symbol}`,
  });
  return { url, series: parseNasdaqIndexHistory(payload), seriesYears: years };
}

/* ------------------------------------------------------------------ */
/* SEC XBRL company facts                                              */
/* ------------------------------------------------------------------ */

export async function fetchCompanyFacts(cik) {
  const cikNum = String(cik).replace(/^0+/, "");
  const url = `https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, "0")}.json`;
  const payload = await requestJson(url, {
    headers: {
      "User-Agent": SEC_UA,
      Accept: "application/json",
      "Accept-Encoding": "gzip, deflate",
    },
    label: `SEC ${cikNum}`,
    timeout: 60000,
  });
  return { url, payload };
}

/* ------------------------------------------------------------------ */
/* 美国财政部收益率曲线                                                */
/* ------------------------------------------------------------------ */

export function parseTreasuryXml(xml) {
  const rows = [];
  const entryRe = /<entry>([\s\S]*?)<\/entry>/g;
  let m;
  while ((m = entryRe.exec(xml))) {
    const block = m[1];
    const date = /<d:NEW_DATE[^>]*>(\d{4}-\d{2}-\d{2})/.exec(block)?.[1];
    const y10 = /<d:BC_10YEAR[^>]*>([\d.]+)<\/d:BC_10YEAR>/.exec(block)?.[1];
    const y3m = /<d:BC_3MONTH[^>]*>([\d.]+)<\/d:BC_3MONTH>/.exec(block)?.[1];
    if (date && y10 != null && y3m != null) {
      rows.push({
        date,
        tenYear: Number(y10),
        threeMonth: Number(y3m),
      });
    }
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return rows;
}

export async function fetchTreasuryCurve(year) {
  const url = `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value=${year}`;
  const xml = await requestText(url, {
    headers: { Accept: "application/xml, text/xml, */*" },
    label: `Treasury ${year}`,
  });
  return { url, series: parseTreasuryXml(xml) };
}

/* ------------------------------------------------------------------ */
/* BLS 就业                                                            */
/* ------------------------------------------------------------------ */

export function parseBlsSeries(payload) {
  const series = payload?.Results?.series?.[0];
  if (!series) throw new Error("BLS returned no series");
  const rows = (series.data || [])
    .filter((d) => /^M\d{2}$/.test(d.period))
    .map((d) => ({
      date: `${d.year}-${d.period.slice(1)}`,
      value: Number(d.value),
      latest: d.latest === "true",
      footnote: d.footnotes?.[0]?.text || "",
    }))
    .filter((r) => Number.isFinite(r.value))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { seriesID: series.seriesID, rows };
}

export async function fetchBlsSeries(seriesId) {
  const url = `https://api.bls.gov/publicAPI/v2/timeseries/data/${encodeURIComponent(seriesId)}`;
  const payload = await requestJson(url, {
    headers: { Accept: "application/json" },
    label: `BLS ${seriesId}`,
    timeout: 30000,
  });
  if (payload?.status !== "REQUEST_SUCCEEDED") {
    throw new Error(`BLS ${seriesId}: ${payload?.message?.[0] || "request failed"}`);
  }
  return { url, ...parseBlsSeries(payload) };
}

/* ------------------------------------------------------------------ */
/* 中转站目录：Jvlang / Folkbench / LMSpeed                            */
/* ------------------------------------------------------------------ */

export async function fetchJvlang() {
  const url = "https://jvlangai.com/assets/v2/data/alive.json";
  const payload = await requestJson(url, {
    headers: { Accept: "application/json" },
    label: "Jvlang alive.json",
    timeout: 30000,
  });
  const rows = [
    ...(Array.isArray(payload.s) ? payload.s : []),
    ...(Array.isArray(payload.r) ? payload.r : []),
    ...(Array.isArray(payload.w) ? payload.w : []),
    ...(Array.isArray(payload.u) ? payload.u : []),
  ];
  const derivedCounts = rows.reduce(
    (acc, row) => {
      if (row.qo && row.wo) acc.stable += 1;
      else if (row.qo && !row.wo) acc.recentDown += 1;
      else if (row.wo) acc.suspectedRunaway += 1;
      else acc.insufficientEvidence += 1;
      return acc;
    },
    { stable: 0, recentDown: 0, suspectedRunaway: 0, insufficientEvidence: 0 },
  );
  return {
    url,
    boardUrl: "https://jvlangai.com/alive",
    day: payload.day,
    counts: payload.counts || derivedCounts,
    derivedCounts,
    total: payload.counts
      ? Object.values(payload.counts).reduce((s, v) => s + (Number(v) || 0), 0)
      : rows.length,
    rows: rows.map((r) => ({ name: r.n, host: r.h, stable: Boolean(r.wo), quiet: Boolean(r.qo) })),
  };
}

export function parseFolkbenchHtml(html) {
  const rows = [];
  const trRe = /<tr class="fbd-rowbtn[^"]*">([\s\S]*?)<\/tr>/g;
  let m;
  while ((m = trRe.exec(html))) {
    const row = m[1];
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => x[1]);
    if (cells.length < 8) continue;
    const strip = (s) => s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    const name =
      /fbd-st-nmtext">([^<]+)/.exec(row)?.[1]?.trim() ||
      /aria-label="把 ([^"]+) 加入对比"/.exec(row)?.[1]?.trim() ||
      "未知";
    const listedOnly = /listed-station-label/.test(row) || /fbd-st-off/.test(row);
    const num = (cell) => {
      const n = Number(String(cell).replace(/[^\d.-]/g, ""));
      return Number.isFinite(n) ? n : null;
    };
    const modelsCell = strip(cells[3]);
    const availCell = strip(cells[4]);
    const latencyCell = strip(cells[5]);
    const multiplierCell = strip(cells[6]);
    const securityCell = strip(cells[7]);
    rows.push({
      name,
      listedOnly,
      models: /^\d+$/.test(modelsCell) ? Number(modelsCell) : null,
      availability: /%/.test(availCell) ? num(availCell) : null,
      latencySec: /s/.test(latencyCell) ? num(latencyCell) : null,
      multiplier: /×/.test(multiplierCell) ? num(multiplierCell) : null,
      securityLevel: /级/.test(securityCell) ? num(securityCell) : null,
      rank: strip(cells[1]) === "—" ? null : num(cells[1]),
    });
  }
  if (!rows.length) throw new Error("Folkbench HTML parsing returned no stations");

  const mul = rows.map((r) => r.multiplier).filter(Number.isFinite);
  const avail = rows.map((r) => r.availability).filter(Number.isFinite);
  const latency = rows.map((r) => r.latencySec).filter(Number.isFinite);
  const security = rows.map((r) => r.securityLevel).filter(Number.isFinite);
  const joined = rows.filter((r) => !r.listedOnly);
  return {
    rows,
    total: rows.length,
    joined: joined.length,
    listedOnly: rows.length - joined.length,
    withAvailability: avail.length,
    availabilityMedian: median(avail),
    availabilityMean: mean(avail),
    latencyMedian: median(latency),
    multiplierMedian: median(mul),
    multiplierQ1: quantile(mul, 0.25),
    multiplierQ3: quantile(mul, 0.75),
    multiplierMin: Math.min(...mul),
    multiplierMax: Math.max(...mul),
    multiplierN: mul.length,
    securityLevel0: security.filter((v) => v === 0).length,
    securityKnown: security.length,
    securityMedian: median(security),
    joinedRatio: joined.length / rows.length,
  };
}

export async function fetchFolkbench() {
  const url = "https://folkbench.com/stations";
  const html = await requestText(url, {
    headers: { Accept: "text/html,application/xhtml+xml" },
    label: "Folkbench stations",
    timeout: 45000,
  });
  return { url, methodUrl: "https://folkbench.com/methodology", ...parseFolkbenchHtml(html) };
}

export async function fetchLmspeed() {
  const url = "https://lmspeed.net/zh/provider/category/relay";
  const html = await requestText(url, {
    headers: { Accept: "text/html,application/xhtml+xml" },
    label: "LMSpeed relay category",
    timeout: 45000,
  });
  // 页面先渲染 8 个分类的 providerCount，再渲染当前选中的分类；不能取第一个匹配。
  const providerCounts = [...html.matchAll(/providerCount&quot;:\[0,(\d+)\]/g)].map((m) =>
    Number(m[1]),
  );
  const introCount = /当前对比其中\s*(\d+)\s*家/.exec(html)?.[1];
  const count = Number(introCount || providerCounts[providerCounts.length - 1]);
  if (!Number.isFinite(count)) throw new Error("LMSpeed provider count not found");
  return {
    url,
    count,
    categoryLabel: "API 中转站",
    hasErrorField: /&quot;hasError&quot;:\[0,true\]/.test(html),
    note: "LMSpeed 的中转分类；包含已发布模型信息的中转服务商，与 Jvlang 的“被监测存量”不是同一口径。",
  };
}

/* ------------------------------------------------------------------ */
/* 文本清洗辅助                                                        */
/* ------------------------------------------------------------------ */

export function summarizeSeries(series) {
  return {
    n: series.length,
    first: series[0],
    last: series[series.length - 1],
    stdev: stdev(series.map((s) => s.close)),
  };
}
