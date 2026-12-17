import {
  blendPrice,
  calculateFromMultipliers,
  calculateFromQuote,
  clampShare,
  DEFAULT_BENCHMARK_CNY_PER_YI,
  DEFAULT_FX_CNY_PER_USD,
  DEFAULT_INPUT_SHARE,
} from "./relay-math.mjs";

const WATCH_KEY = "jinliang-rate-watch";
const THEME_KEY = "jinliang-theme";
const PAGE_SIZE = 30;
const DRAWER_PREVIEW_ROWS = 24;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const state = {
  data: null,
  apiAvailable: false,
  visible: PAGE_SIZE,
  watch: new Set(readWatch()),
  detailCache: new Map(),
  precomputedDetails: null,
  precomputedPromise: null,
  gemini4Models: {},
  rateData: new Map(),
  rateFetching: new Set(),
  rateErrors: new Set(),
  rateGeneration: 0,
  drawerSlug: null,
  drawerDetail: null,
  drawerExpanded: false,
  calcReady: false,
  calcMode: "quote",
};

function readWatch() {
  try {
    const rows = JSON.parse(localStorage.getItem(WATCH_KEY) || "[]");
    return Array.isArray(rows) ? rows.filter((row) => typeof row === "string") : [];
  } catch {
    return [];
  }
}

function saveWatch() {
  try {
    localStorage.setItem(WATCH_KEY, JSON.stringify([...state.watch]));
  } catch {
    // 本地存储不可用时，收藏只保留在当前页面。
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function finite(value, fallback = null) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function fmtInt(value) {
  return Number.isFinite(Number(value)) ? Number(value).toLocaleString("zh-CN") : "—";
}

function fmtUsdPerM(value) {
  if (!Number.isFinite(value)) return "—";
  if (value === 0) return "$0";
  const abs = Math.abs(value);
  const digits = abs >= 1 ? 2 : abs >= 0.01 ? 3 : abs >= 0.0001 ? 5 : 7;
  return `$${value.toLocaleString("en-US", { maximumFractionDigits: digits })}`;
}

function fmtCny(value, digits) {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const d = digits ?? (abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6);
  return `¥${value.toLocaleString("zh-CN", {
    minimumFractionDigits: Math.min(2, d),
    maximumFractionDigits: d,
  })}`;
}

function fmtCnySigned(value, digits) {
  if (!Number.isFinite(value)) return "—";
  const formatted = fmtCny(Math.abs(value), digits);
  if (value > 0) return `+${formatted}`;
  if (value < 0) return `−${formatted}`;
  return formatted;
}

function fmtMultiple(value) {
  if (!Number.isFinite(value)) return "—";
  if (value >= 100) return `${value.toFixed(0)}×`;
  if (value >= 10) return `${value.toFixed(1)}×`;
  if (value >= 1) return `${value.toFixed(2)}×`;
  if (value >= 0.01) return `${value.toFixed(3)}×`;
  return `${value.toPrecision(2)}×`;
}

function fmtPercent(value, digits = 2) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(digits)}%` : "—";
}

function fmtDateTime(iso) {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return String(iso);
  }
}

function medianOf(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function extractRateQuotes(detail) {
  const quotes = Array.isArray(detail?.quotes) ? detail.quotes : [];
  return quotes
    .filter((quote) => quote?.unit === "1m_tokens" && quote.official && quote.multiplier)
    .map((quote) => {
      const input = finite(quote.multiplier?.input);
      if (input == null) return null;
      return {
        model: quote.model || quote.official.id || "",
        officialId: quote.official.id || "",
        label: quote.official.label || quote.model || "未知模型",
        input,
        output: finite(quote.multiplier?.output),
        variant: quote.official.match === "variant",
      };
    })
    .filter(Boolean);
}

function matchesRateModel(rate, model) {
  if (!model) return true;
  return (
    rate.model === model ||
    rate.officialId === model ||
    String(rate.officialId).endsWith(`/${model}`) ||
    String(rate.label).toLowerCase() === model.toLowerCase()
  );
}

function rateEntriesFor(slug, model = "") {
  const entries = state.rateData.get(slug);
  if (!entries) return null;
  return entries.filter((entry) => matchesRateModel(entry, model));
}

function chooseRateEntry(entries) {
  if (!Array.isArray(entries) || !entries.length) return null;
  const exact = entries.filter((entry) => !entry.variant);
  const pool = exact.length ? exact : entries;
  return pool.reduce((best, entry) => {
    if (!best) return entry;
    if (entry.input !== best.input) return entry.input < best.input ? entry : best;
    return (entry.output ?? Infinity) < (best.output ?? Infinity) ? entry : best;
  }, null);
}

function rateCellHtml(slug) {
  const model = $("#modelFilter")?.value || "";
  if (!state.rateData.has(slug)) {
    if (state.rateErrors.has(slug)) {
      return `<span class="rate-pending">—</span><span class="rate-sub">明细暂时取不到</span>`;
    }
    if (state.apiAvailable || state.rateFetching.has(slug)) {
      return `<span class="rate-pending">自动计算中…</span>`;
    }
    return `<span class="rate-pending">—</span><span class="rate-sub">静态快照暂未包含</span>`;
  }
  const entries = rateEntriesFor(slug, model);
  if (!entries || !entries.length) {
    return `<span class="rate-pending">—</span><span class="rate-sub">${
      model ? "该模型暂无有效报价" : "暂无可用匹配报价"
    }</span>`;
  }
  const best = chooseRateEntry(entries);
  if (!best) {
    return `<span class="rate-pending">—</span><span class="rate-sub">暂无可用匹配报价</span>`;
  }
  const outDiff =
    Number.isFinite(best.output) && Math.abs(best.output - best.input) > 0.005;
  const sub = `${best.label}${best.variant ? " · 近似" : ""}${
    outDiff ? ` · 出 ${fmtMultiple(best.output)}` : ""
  }`;
  const tip = `站内美元口径：输入 ${fmtMultiple(best.input)}${
    outDiff ? `，输出 ${fmtMultiple(best.output)}` : ""
  }`;
  return `<span class="rate-main ${best.input > 1.05 ? "is-expensive" : ""}" title="${escapeHtml(
    tip,
  )}">${escapeHtml(fmtMultiple(best.input))}</span><span class="rate-sub">${escapeHtml(sub)}</span>`;
}

function refreshRateCell(slug) {
  const tbody = $("#stationRows");
  if (!tbody) return;
  const row = [...tbody.children].find((item) => item.dataset.slug === slug);
  if (!row) return;
  const cell = row.querySelector('td[data-label="有效倍率"]');
  if (cell) cell.innerHTML = rateCellHtml(slug);
}

function setLive(kind, text) {
  const badge = $("#liveBadge");
  const label = $("#liveText");
  if (badge) badge.classList.toggle("is-busy", kind === "busy");
  if (label) label.textContent = text;
}

function showToast(message) {
  const toast = $("#toast");
  if (!toast) return;
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toast.hidden = true;
  }, 3200);
}

function updateScrollProgress() {
  const bar = $("#scrollProgress");
  if (!bar) return;
  const doc = document.documentElement;
  const max = doc.scrollHeight - doc.clientHeight;
  bar.style.width = `${max > 0 ? Math.min(100, Math.max(0, (doc.scrollTop / max) * 100)) : 0}%`;
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const button = $("#themeBtn");
  if (button) {
    button.textContent = theme === "night" ? "昼" : "夜";
    button.setAttribute("aria-label", theme === "night" ? "切换到昼读" : "切换到夜读");
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "night" ? "#232a2e" : "#f0f5f7");
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // ignore
  }
}

function initTheme() {
  let saved = null;
  try {
    saved = localStorage.getItem(THEME_KEY);
  } catch {
    saved = null;
  }
  applyTheme(saved === "night" ? "night" : "light");
}

function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === "night" ? "light" : "night");
}

/* -------------------------------------------------------------------------- */
/* Data loading                                                               */
/* -------------------------------------------------------------------------- */

async function fetchJson(url, options) {
  const res = await fetch(url, { cache: "no-store", ...options });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function loadData() {
  try {
    const data = await fetchJson("/api/relay-lab");
    state.apiAvailable = true;
    return data;
  } catch (apiError) {
    try {
      const data = await fetchJson("/data/relay-lab.json");
      state.apiAvailable = false;
      return data;
    } catch (staticError) {
      throw new Error(`接口与静态快照都不可用（${apiError.message} / ${staticError.message}）`);
    }
  }
}

async function loadGemini4Models() {
  try {
    const payload = await fetchJson("/data/gemini-4-models.json");
    state.gemini4Models = payload?.modelsBySlug || {};
  } catch (err) {
    state.gemini4Models = {};
  }
}

async function loadPrecomputedDetails() {
  if (state.precomputedDetails) return state.precomputedDetails;
  if (!state.precomputedPromise) {
    state.precomputedPromise = fetchJson("/data/station-details.json")
      .then((payload) => {
        state.precomputedDetails = payload;
        return payload;
      })
      .catch(() => null)
      .finally(() => {
        state.precomputedPromise = null;
      });
  }
  return state.precomputedPromise;
}

function seedRatesFromPrecomputed() {
  const details = state.precomputedDetails?.details || state.precomputedDetails;
  if (!details || !state.data) return;
  for (const station of state.data.stations || []) {
    if (state.rateData.has(station.slug) || !details[station.slug]) continue;
    state.rateData.set(station.slug, extractRateQuotes(details[station.slug]));
  }
}

async function autoComputeRates(rows) {
  if (!state.apiAvailable || !Array.isArray(rows) || !rows.length) return;
  const generation = state.rateGeneration;
  const queue = rows.filter((station) => {
    const slug = station.slug;
    if (
      state.rateData.has(slug) ||
      state.rateFetching.has(slug) ||
      state.rateErrors.has(slug)
    ) {
      return false;
    }
    state.rateFetching.add(slug);
    return true;
  });
  if (!queue.length) return;

  const worker = async () => {
    while (generation === state.rateGeneration) {
      const station = queue.shift();
      if (!station) break;
      try {
        const detail = await fetchStationDetail(station.slug);
        if (generation !== state.rateGeneration) return;
        state.rateData.set(station.slug, extractRateQuotes(detail));
        state.rateErrors.delete(station.slug);
      } catch (err) {
        if (generation === state.rateGeneration) state.rateErrors.add(station.slug);
      } finally {
        if (generation === state.rateGeneration) {
          state.rateFetching.delete(station.slug);
          refreshRateCell(station.slug);
          updateAutoRateStatus();
        }
      }
    }
  };

  const workers = Array.from({ length: Math.min(3, queue.length) }, () => worker());
  await Promise.all(workers);
  if (generation === state.rateGeneration) {
    updateAutoRateStatus();
    if (state.data) renderStats(state.data);
  }
}

function updateAutoRateStatus(rows = null) {
  const host = $("#autoRateStatus");
  if (!host) return;
  const visible = rows || filterAndSortStations().slice(0, state.visible);
  if (!visible.length) {
    host.textContent = "当前筛选没有站点。";
    return;
  }
  const model = $("#modelFilter")?.value || "";
  let ready = 0;
  let pending = 0;
  let missing = 0;
  for (const station of visible) {
    if (!state.rateData.has(station.slug)) {
      if (!state.apiAvailable || state.rateErrors.has(station.slug)) missing += 1;
      else pending += 1;
      continue;
    }
    const entries = rateEntriesFor(station.slug, model);
    if (entries && chooseRateEntry(entries)) ready += 1;
    else missing += 1;
  }
  const total = visible.length;
  const basis = model
    ? "按所选模型取最低输入倍率"
    : "取各模型最低输入倍率，精确匹配优先";
  let text;
  if (pending > 0) {
    text = `正在自动计算当前列表的有效倍率… 已就绪 ${ready} / ${total} 家`;
  } else {
    text = `已自动算好当前 ${ready} / ${total} 家有效倍率`;
    if (missing > 0) text += `，${missing} 家暂无可用匹配报价`;
  }
  host.textContent = `${text}；${basis}，未计充值比例。`;
}

function applyData(data) {
  state.data = data;
  state.visible = PAGE_SIZE;
  state.rateGeneration += 1;
  state.rateData = new Map();
  state.rateFetching = new Set();
  state.rateErrors = new Set();
  seedRatesFromPrecomputed();
  renderStats(data);
  renderMeta(data);
  renderMonitor();
  renderBenchmark(data);
  if (!state.calcReady) {
    initCalculator(data);
  } else {
    refreshModelOptions();
    updateOfficialHint();
    renderCalculator();
  }
  setLive(state.apiAvailable ? "ok" : "static", state.apiAvailable ? "已核对" : "静态快照");
}

function renderStats(data) {
  const host = $("#rateStats");
  if (!host) return;
  const s = data.summary || {};
  const topStations = (data.stations || []).slice(0, 30);
  const topRates = topStations
    .map((station) => chooseRateEntry(rateEntriesFor(station.slug, "") || []))
    .filter(Boolean);
  const medianMultiple = medianOf(topRates.map((entry) => entry.input));
  const items = [
    {
      label: "监测站数",
      value: fmtInt(s.stationCount),
      sub: "Jvlang Gemini 稳定专区",
    },
    {
      label: "公开 Gemini 报价",
      value: fmtInt(s.geminiQuoteCount),
      sub: `条 · 全站公开报价 ${fmtInt(s.totalQuoteCount)} 条`,
    },
    {
      label: "覆盖 Gemini 4",
      value: fmtInt(s.gemini4StationCount),
      sub: "Neon / Carbon / Argon / Hydrogen",
    },
    {
      label: "自动中位倍率",
      value: fmtMultiple(medianMultiple),
      sub: medianMultiple == null
        ? "正在自动计算…"
        : topRates.length >= 30
          ? "榜单前 30 家"
          : `已算 ${topRates.length} / 30 家`,
      title: "取榜单前 30 家各自最低有效输入倍率的中位数；站内美元口径，不是人民币实付。",
    },
  ];
  host.innerHTML = items
    .map(
      (item) => `<div class="rate-stat"${item.title ? ` title="${escapeHtml(item.title)}"` : ""}>
        <span class="rate-stat-label">${escapeHtml(item.label)}</span>
        <span class="rate-stat-value">${escapeHtml(item.value)}</span>
        <span class="rate-stat-sub">${escapeHtml(item.sub)}</span>
      </div>`,
    )
    .join("");
}

function renderMeta(data) {
  const meta = data.meta || {};
  const s = data.summary || {};
  const failures = Array.isArray(meta.failures) ? meta.failures : [];
  const failText = failures.length
    ? ` · 本次回退：${failures.map((item) => item.key).join("、")}`
    : "";
  const metaLine = $("#rateMeta");
  if (metaLine) {
    const officialSource = String(meta.officialSource || "OpenRouter 实时").replace(
      "OpenRouter live",
      "OpenRouter 实时",
    );
    metaLine.textContent = `数据生成于 ${fmtDateTime(meta.generatedAt)}（Asia/Shanghai） · 官方参考价：${
      officialSource
    }${failText} · 监测 ${fmtInt(s.stationCount)} 家 · Gemini 公开报价 ${fmtInt(
      s.geminiQuoteCount,
    )} 条`;
  }
  const stamp = $("#footerStamp");
  if (stamp) stamp.textContent = `数据截至 ${fmtDateTime(meta.generatedAt)}`;
}

/* -------------------------------------------------------------------------- */
/* Monitor table                                                              */
/* -------------------------------------------------------------------------- */

function stationPassesFilter(station, filter) {
  if (filter.watchOnly && !state.watch.has(station.slug)) return false;
  const knownModels = new Set([
    ...station.models,
    ...(state.gemini4Models[station.slug] || []),
  ]);
  if (filter.model && !knownModels.has(filter.model)) return false;
  if (filter.query) {
    const haystack = `${station.name} ${station.host} ${[...knownModels].join(" ")}`.toLowerCase();
    if (!haystack.includes(filter.query)) return false;
  }
  return true;
}

function filterAndSortStations() {
  const data = state.data;
  if (!data) return [];
  const filter = {
    query: ($("#stationSearch")?.value || "").trim().toLowerCase(),
    model: $("#modelFilter")?.value || "",
    watchOnly: Boolean($("#watchOnly")?.checked),
  };
  const sort = $("#sortSelect")?.value || "rank";
  const rows = data.stations.filter((station) => stationPassesFilter(station, filter));
  const byNullLast = (a, b) => {
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return a - b;
  };
  rows.sort((a, b) => {
    if (sort === "price_asc") {
      return (
        byNullLast(a.referencePrice?.input, b.referencePrice?.input) ||
        byNullLast(a.referencePrice?.output, b.referencePrice?.output) ||
        a.rank - b.rank
      );
    }
    if (sort === "streak_desc") {
      return b.streakDays - a.streakDays || b.uptimePct - a.uptimePct || a.rank - b.rank;
    }
    if (sort === "quotes_desc") {
      return b.geminiQuoteCount - a.geminiQuoteCount || a.rank - b.rank;
    }
    if (sort === "name") {
      return a.name.localeCompare(b.name, "zh-CN");
    }
    return a.rank - b.rank;
  });
  return rows;
}

function stationRowHtml(station) {
  const watched = state.watch.has(station.slug);
  const chips = station.models.slice(0, 3);
  const extra = station.models.length - chips.length;
  const price = station.referencePrice;
  const priceHtml = price
    ? `<span class="price-main"><b>${escapeHtml(fmtUsdPerM(price.input))}</b> / ${escapeHtml(
        fmtUsdPerM(price.output),
      )}</span>
       <span class="price-sub">${escapeHtml(
         price.currency === "USD_CREDIT" ? "站内美元余额 / 百万 Token" : `${price.currency || "未知币种"} / 百万 Token`,
       )}</span>`
    : `<span class="price-main">—</span><span class="price-sub">无公开参考价</span>`;
  const modelsHtml =
    chips.length > 0
      ? chips
          .map((model) => `<span class="model-chip">${escapeHtml(model)}</span>`)
          .join("") + (extra > 0 ? `<span class="model-chip is-more">+${extra}</span>` : "")
      : `<span class="model-chip is-more">未列出</span>`;
  return `<tr data-slug="${escapeHtml(station.slug)}" class="${watched ? "is-watched" : ""}">
    <td data-label="#" class="num">${escapeHtml(station.rank)}</td>
    <td data-label="中转站">
      <div class="station-cell">
        <button class="star-btn ${watched ? "is-watched" : ""}" type="button" data-action="watch"
          data-slug="${escapeHtml(station.slug)}" aria-label="${watched ? "取消关注" : "关注"} ${escapeHtml(
            station.name,
          )}" aria-pressed="${watched}">${watched ? "★" : "☆"}</button>
        <div>
          <span class="station-name">${escapeHtml(station.name)}</span>
          <span class="station-host">${escapeHtml(station.host)}</span>
        </div>
      </div>
    </td>
    <td data-label="公开模型">
      <div class="model-chips">${modelsHtml}</div>
    </td>
    <td data-label="存活记录">
      <span class="stability-main">连续 ${fmtInt(station.streakDays)} 天</span>
      <span class="stability-sub">稳定率 ${escapeHtml(
        Number.isFinite(station.uptimePct) ? `${station.uptimePct}%` : "—",
      )} · 观察 ${fmtInt(station.observedDays)} 天</span>
    </td>
    <td data-label="Gemini 报价">
      <span class="quote-count">${fmtInt(station.geminiQuoteCount)} 条<small>全站 ${fmtInt(
        station.totalQuoteCount,
      )} 条</small></span>
    </td>
    <td data-label="最低参考标价">${priceHtml}</td>
    <td data-label="有效倍率">${rateCellHtml(station.slug)}</td>
    <td data-label="操作" class="action-cell">
      <button class="button" type="button" data-action="detail" data-slug="${escapeHtml(
        station.slug,
      )}">看明细</button>
    </td>
  </tr>`;
}

function renderMonitor() {
  const data = state.data;
  const tbody = $("#stationRows");
  if (!data || !tbody) return;
  const rows = filterAndSortStations();
  const visibleRows = rows.slice(0, state.visible);
  if (!visibleRows.length) {
    tbody.innerHTML = `<tr><td colspan="8" class="table-empty">没有符合条件的站点。试试清空筛选或换个关键词。</td></tr>`;
  } else {
    tbody.innerHTML = visibleRows.map(stationRowHtml).join("");
  }
  const count = $("#rowCount");
  if (count) {
    count.textContent = `显示 ${fmtInt(visibleRows.length)} / ${fmtInt(rows.length)} 家（榜单共 ${fmtInt(
      data.stations.length,
    )} 家）`;
  }
  const more = $("#loadMoreBtn");
  if (more) more.hidden = rows.length <= state.visible;
  updateAutoRateStatus(visibleRows);
  void autoComputeRates(visibleRows);

  const summary = $("#monitorSummary");
  if (summary) {
    const s = data.summary || {};
    summary.textContent = `共 ${fmtInt(s.stationCount)} 家稳定站 · ${fmtInt(
      s.pricedStationCount,
    )} 家有参考价 · ${fmtInt(s.gemini4StationCount)} 家覆盖 Gemini 4`;
  }

  const notes = $("#monitorNotes");
  if (notes) {
    const s = data.summary || {};
    const min = s.minReferenceInputUsd;
    const anomaly =
      Number.isFinite(min) && min > 0 && min < 0.001
        ? ` 另有个别站的参考价低至 ${escapeHtml(
            fmtUsdPerM(min),
          )} / 百万 Token，需核验计费单位、模型版本与真实性。`
        : "";
    notes.innerHTML = `参考标价为 Jvlang 从各站公开报价汇总的 Gemini 最低标价，单位是“站内美元余额 / 百万 Token”，<b>不是人民币实付</b>。${fmtInt(
      s.stationCount,
    )} 家中有 ${fmtInt(s.pricedStationCount)} 家可解析出参考价；未含充值比例、条件价与模型验真。数据里存在 ${
      fmtInt(s.identicalQuoteClusters)
    } 组（${fmtInt(
      s.identicalQuoteStations,
    )} 家）完全相同的报价簇——可能共用上游或贴牌，寻找备用供应时不要只看站名数量。${anomaly} 模型筛选额外合并了 ${
      Object.keys(state.gemini4Models).length
    } 家站点的 Gemini 4 逐站审计报价（补足榜单只列前 3 个模型的盲区）；其余模型仍按榜单前 3 个过滤，未列出的模型请点开详情查看。列表中的有效倍率由页面自动计算：取各模型最低输入倍率（精确匹配优先，近似匹配会标注），未计充值比例；它与抽屉里的站内美元口径一致。`;
  }
}

/* -------------------------------------------------------------------------- */
/* Station drawer                                                             */
/* -------------------------------------------------------------------------- */

async function fetchStationDetail(slug) {
  if (state.detailCache.has(slug)) return state.detailCache.get(slug);
  if (state.apiAvailable) {
    try {
      const data = await fetchJson(`/api/relay-lab/station?slug=${encodeURIComponent(slug)}`);
      state.detailCache.set(slug, data);
      return data;
    } catch (err) {
      // 降级到预先烘焙的静态明细（如果存在）。
    }
  }
  try {
    const precomputed = await loadPrecomputedDetails();
    const details = precomputed?.details || precomputed;
    const detail = details?.[slug];
    if (detail) {
      state.detailCache.set(slug, detail);
      return detail;
    }
  } catch {
    // ignore, 下面给用户可读的错误
  }
  throw new Error("实时站点明细不可用，可能源站限流或当前为静态快照。");
}

function openDrawer(slug) {
  const station = state.data?.stations.find((item) => item.slug === slug);
  if (!station) return;
  state.drawerSlug = slug;
  state.drawerDetail = null;
  state.drawerExpanded = false;
  $("#drawerTitle").textContent = station.name;
  $("#drawerHost").textContent = station.host;
  $("#drawerBody").innerHTML = `<p class="drawer-loading">正在拆开 ${escapeHtml(
    station.name,
  )} 的 Gemini 报价……</p>`;
  $("#stationDrawer").hidden = false;
  $("#stationDrawer").setAttribute("aria-hidden", "false");
  $("#drawerBackdrop").hidden = false;
  document.body.classList.add("drawer-open");
  fetchStationDetail(slug)
    .then((detail) => {
      if (state.drawerSlug !== slug) return;
      state.drawerDetail = detail;
      renderDrawerDetail(detail);
    })
    .catch((err) => {
      if (state.drawerSlug !== slug) return;
      $("#drawerBody").innerHTML = `<p class="drawer-error">${
        escapeHtml(err.message) || "读取失败"
      }<br /><a href="${escapeHtml(station.detailUrl || "#")}" target="_blank" rel="noopener">到 Jvlang 查看该站报价 ↗</a></p>`;
    });
}

function closeDrawer() {
  state.drawerSlug = null;
  state.drawerDetail = null;
  const drawer = $("#stationDrawer");
  if (!drawer) return;
  drawer.hidden = true;
  drawer.setAttribute("aria-hidden", "true");
  const backdrop = $("#drawerBackdrop");
  if (backdrop) backdrop.hidden = true;
  document.body.classList.remove("drawer-open");
}

function quoteRowHtml(quote) {
  const isToken = quote.unit === "1m_tokens";
  const unitBadge = isToken
    ? ""
    : `<span class="quote-unit is-request">${quote.unit === "request" ? "按次" : escapeHtml(quote.unit)}</span>`;
  const matchBadge = quote.official
    ? `<span class="quote-unit ${quote.official.match === "variant" ? "is-variant" : ""}">${
        quote.official.match === "variant" ? "近似匹配" : "官方匹配"
      }</span>`
    : "";
  const priceText = isToken
    ? `${fmtUsdPerM(quote.minInput)} / ${fmtUsdPerM(quote.minOutput)}`
    : quote.minInput != null
      ? `${fmtUsdPerM(quote.minInput)} / 次`
      : "—";
  const officialText = quote.official
    ? `${fmtUsdPerM(quote.official.inputUsdPerM)} / ${fmtUsdPerM(quote.official.outputUsdPerM)}`
    : "—";
  const multText = quote.multiplier
    ? `${fmtMultiple(quote.multiplier.input)}${
        quote.multiplier.output != null &&
        Math.abs(quote.multiplier.output - quote.multiplier.input) > 0.005
          ? ` / ${fmtMultiple(quote.multiplier.output)}`
          : ""
      }`
    : "—";
  const multClass = quote.multiplier
    ? quote.multiplier.input > 1.05
      ? "is-expensive"
      : "is-good"
    : "";
  const action = isToken && quote.official
    ? `<button class="button" type="button" data-calc-model="${escapeHtml(
        quote.official.id,
      )}" data-calc-in="${escapeHtml(quote.minInput)}" data-calc-out="${escapeHtml(
        quote.minOutput,
      )}" data-calc-model-name="${escapeHtml(quote.official.label)}" data-calc-label="${escapeHtml(
        quote.model,
      )}">带入计算</button>`
    : "";
  return `<tr>
    <td>
      <span class="quote-model">${escapeHtml(quote.model)}</span>${unitBadge}${matchBadge}
      ${
        quote.groupCount > 1
          ? `<span class="quote-unit">${fmtInt(quote.groupCount)} 组</span>`
          : ""
      }
    </td>
    <td><span class="quote-price">${escapeHtml(priceText)}</span></td>
    <td><span class="quote-official">${escapeHtml(officialText)}</span></td>
    <td><span class="quote-mult ${multClass}">${escapeHtml(multText)}</span></td>
    <td>${action}</td>
  </tr>`;
}

function renderDrawerDetail(detail) {
  const station = detail.station || {};
  const body = $("#drawerBody");
  if (!body) return;
  const quotes = Array.isArray(detail.quotes) ? detail.quotes : [];
  const shown = state.drawerExpanded ? quotes : quotes.slice(0, DRAWER_PREVIEW_ROWS);
  const modelChips =
    (station.models || []).map((model) => `<span class="model-chip">${escapeHtml(model)}</span>`).join("") ||
    `<span class="model-chip is-more">未列出</span>`;
  const kpis = [
    ["连续在线", `${fmtInt(station.streakDays)} 天`],
    ["稳定率", Number.isFinite(station.uptimePct) ? `${station.uptimePct}%` : "—"],
    ["Gemini 模型", fmtInt(detail.totalGeminiModels ?? quotes.length)],
    ["行情日", escapeHtml(detail.snapshot || "—")],
  ];
  const table = quotes.length
    ? `<div class="table-wrap table-wrap-compact">
        <table class="quote-table">
          <thead>
            <tr>
              <th>模型</th>
              <th>站内最低价 · 入 / 出</th>
              <th>官方参考 · 入 / 出</th>
              <th>有效倍率 · 入 / 出</th>
              <th></th>
            </tr>
          </thead>
          <tbody>${shown.map(quoteRowHtml).join("")}</tbody>
        </table>
      </div>
      ${
        quotes.length > DRAWER_PREVIEW_ROWS
          ? `<p class="drawer-note">按可算倍率、官方匹配和价格优先排列，当前显示 ${fmtInt(
              shown.length,
            )} / ${fmtInt(
              quotes.length,
            )} 个 Gemini 模型；完整报价以 Jvlang 站点页为准。${
              state.drawerExpanded ? "" : "（点击下方按钮展开，但内容会较长）"
            }</p>
            <p style="margin-top:12px"><button class="button" type="button" data-action="expand-quotes">${
              state.drawerExpanded ? "收起明细" : `展开全部 ${fmtInt(quotes.length)} 行`
            }</button></p>`
          : ""
      }`
    : `<p class="drawer-note">Jvlang 当前未给出该站可解析的 Gemini 报价。</p>`;

  body.innerHTML = `
    <div class="drawer-kpis">
      ${kpis
        .map(
          ([label, value]) =>
            `<div class="drawer-kpi"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`,
        )
        .join("")}
    </div>
    <div class="drawer-models">${modelChips}</div>
    <div class="drawer-actions">
      <a class="button" href="${escapeHtml(station.detailUrl || "#")}" target="_blank" rel="noopener">Jvlang 站点页 ↗</a>
      <a class="button" href="${escapeHtml(station.homeUrl || "#")}" target="_blank" rel="noopener">访问站点官网 ↗</a>
      <button class="button" type="button" data-action="toggle-watch" data-slug="${escapeHtml(
        station.slug,
      )}">${state.watch.has(station.slug) ? "★ 已关注" : "☆ 关注"}</button>
    </div>
    <div class="drawer-section-title">
      <h3>按模型明细</h3>
      <span>${fmtInt(detail.geminiRows)} 条 Gemini 原始公开报价</span>
    </div>
    ${table}
    <p class="drawer-note">
      <b>口径：</b>表内标价是“站内美元余额 / 百万 Token”，按次模型单独标注；“有效倍率”= 站内最低标价 ÷ 官方美元价，
      <b>没有计充值比例</b>。人民币实付与真正的汇率倍率请在计算器里按你的充值条件重算。
      同一模型的最低价可能来自低倍率分组、限速或模型别名，充值前请小额验证。
    </p>`;
}

/* -------------------------------------------------------------------------- */
/* Calculator                                                                 */
/* -------------------------------------------------------------------------- */

function formatModelOption(model) {
  return `${model.label} · ${fmtUsdPerM(model.inputUsdPerM)} / ${fmtUsdPerM(model.outputUsdPerM)}`;
}

function refreshModelOptions() {
  const select = $("#calcModel");
  if (!select || !state.data) return;
  const previous = select.value;
  const official = state.data.official || [];
  const groups = new Map();
  for (const model of official) {
    const vendorLabel = model.vendor === "OpenAI" ? "OpenAI · GPT 对照" : "Google · Gemini 监测";
    if (!groups.has(vendorLabel)) groups.set(vendorLabel, []);
    groups.get(vendorLabel).push(model);
  }
  select.innerHTML = [...groups.entries()]
    .map(
      ([label, models]) =>
        `<optgroup label="${escapeHtml(label)}">${models
          .map(
            (model) =>
              `<option value="${escapeHtml(model.id)}">${escapeHtml(formatModelOption(model))}</option>`,
          )
          .join("")}</optgroup>`,
    )
    .join("");
  const values = new Set(official.map((model) => model.id));
  if (previous && values.has(previous)) {
    select.value = previous;
  } else if (values.has("google/gemini-2.5-flash-lite")) {
    select.value = "google/gemini-2.5-flash-lite";
  } else if (official.length) {
    select.value = official[0].id;
  }
}

function selectedOfficial() {
  const id = $("#calcModel")?.value;
  return (state.data?.official || []).find((model) => model.id === id) || null;
}

function updateOfficialHint() {
  const hint = $("#officialPriceHint");
  const model = selectedOfficial();
  if (!hint) return;
  if (!model) {
    hint.textContent = "未找到官方参考价。";
    return;
  }
  hint.textContent = `官方参考：输入 ${fmtUsdPerM(model.inputUsdPerM)} / 输出 ${fmtUsdPerM(
    model.outputUsdPerM,
  )} · 每百万 Token（${model.vendor}）`;
}

function setCalcMode(mode) {
  state.calcMode = mode === "multiplier" ? "multiplier" : "quote";
  $$(".mode-switch button").forEach((button) => {
    const active = button.dataset.mode === state.calcMode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
  });
  const quoteInputs = $("#quoteInputs");
  const multiplierInputs = $("#multiplierInputs");
  if (quoteInputs) quoteInputs.hidden = state.calcMode !== "quote";
  if (multiplierInputs) multiplierInputs.hidden = state.calcMode !== "multiplier";
  const hint = $("#calcHint");
  if (hint) {
    hint.textContent =
      state.calcMode === "quote"
        ? "按站点公开报价换算：标价单位是“站内美元余额 / 百万 Token”，需乘以充值汇率。若站点按 ¥1 到账 $1，就把充值汇率改成 1。"
        : "按倍率链路估算：站内扣费 = 官方价 × 模型倍率 × 分组倍率；实付倍率还要乘充值汇率与官方汇率的比值。不同平台倍率基准与收费顺序不同，以站点账单说明为准。";
  }
  renderCalculator();
}

function inputNumber(selector, fallback) {
  const el = $(selector);
  if (!el) return fallback;
  const raw = String(el.value ?? "").trim();
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function inputOptionalNumber(selector) {
  const el = $(selector);
  if (!el) return null;
  const raw = String(el.value ?? "").trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function resultItems(result, mode, official, extras) {
  const items = [
    {
      label: "每月用量成本",
      value: fmtCny(result.monthlyCostCny),
      sub: `${fmtInt(result.monthlyTokensM)} 百万 Token / 月`,
    },
    {
      label: "官方直付参考",
      value: fmtCny(result.monthlyOfficialCny),
      sub: `官方综合 ${fmtCny(result.officialCnyPerM)} / 百万`,
    },
    {
      label: "相对官方",
      value: result.officialSavingsCny >= 0 ? `省 ${fmtCny(result.officialSavingsCny)}` : `多付 ${fmtCny(
        Math.abs(result.officialSavingsCny),
      )}`,
      sub: result.officialSavingsCny >= 0 ? "按本月用量" : "比官方直付更贵",
    },
    {
      label: "相对便签基准",
      value: fmtCnySigned(result.actualCnyPerYi - result.benchmarkCnyPerYi),
      sub: `每亿 Token · 基准 ${fmtCny(result.benchmarkCnyPerYi)}`,
    },
  ];
  if (result.sellingCnyPerYi != null) {
    items.push(
      {
        label: "每月收入",
        value: fmtCny(result.monthlyRevenueCny),
        sub: `综合售价 ${fmtCny(result.sellingCnyPerYi)} / 亿（${fmtCny(
          result.sellingCnyPerYi / 100,
        )} / 百万）`,
      },
      {
        label: "每月毛利",
        value: fmtCny(result.grossMarginCny),
        sub: Number.isFinite(result.grossMarginPct)
          ? `毛利率 ${fmtPercent(result.grossMarginPct, 1)}`
          : "售价为零",
      },
    );
  }
  return items
    .map(
      (item) => `<div class="result-item">
        <span>${escapeHtml(item.label)}</span>
        <b>${escapeHtml(item.value)}</b>
        <em>${escapeHtml(item.sub)}</em>
      </div>`,
    )
    .join("");
}

function renderCalculator() {
  const host = $("#calcOutput");
  if (!host || !state.data) return;
  const official = selectedOfficial();
  if (!official) {
    host.innerHTML = `<p class="eyebrow">RESULT</p><p class="result-loading">没有官方参考价。</p>`;
    return;
  }
  const inputShare = clampShare(inputNumber("#calcShare", DEFAULT_INPUT_SHARE * 100) / 100);
  const recharge = inputNumber("#calcRecharge", DEFAULT_FX_CNY_PER_USD);
  const fx = inputNumber("#calcFx", DEFAULT_FX_CNY_PER_USD);
  const monthlyTokensM = inputNumber("#calcTokens", 100);
  const benchmarkCnyPerYi = inputNumber("#calcBenchmark", DEFAULT_BENCHMARK_CNY_PER_YI);
  const sellInput = inputOptionalNumber("#calcSellInput");
  const sellOutput = inputOptionalNumber("#calcSellOutput");
  let sellingCnyPerYi = null;
  if (sellInput != null || sellOutput != null) {
    const sellingBlendPerM = blendPrice(
      { input: sellInput ?? 0, output: sellOutput ?? 0 },
      inputShare,
    );
    sellingCnyPerYi = sellingBlendPerM * 100;
  }
  const mode = state.calcMode;

  let result;
  let params;
  try {
    if (mode === "quote") {
      const quoteInput = inputNumber("#calcQuoteInput", 0);
      const quoteOutput = inputNumber("#calcQuoteOutput", 0);
      params = {
        quoteInput,
        quoteOutput,
        modelMult: null,
        groupMult: null,
      };
      result = calculateFromQuote({
        quoteInput,
        quoteOutput,
        officialInput: official.inputUsdPerM,
        officialOutput: official.outputUsdPerM,
        inputShare,
        rechargeCnyPerUsd: recharge,
        officialFxCnyPerUsd: fx,
        monthlyTokensM,
        benchmarkCnyPerYi,
        sellingCnyPerYi,
      });
    } else {
      const modelMult = inputNumber("#calcModelMult", 1);
      const groupMult = inputNumber("#calcGroupMult", 1);
      params = {
        quoteInput: null,
        quoteOutput: null,
        modelMult,
        groupMult,
      };
      result = calculateFromMultipliers({
        officialInput: official.inputUsdPerM,
        officialOutput: official.outputUsdPerM,
        modelMultiplier: modelMult,
        groupMultiplier: groupMult,
        inputShare,
        rechargeCnyPerUsd: recharge,
        officialFxCnyPerUsd: fx,
        monthlyTokensM,
        benchmarkCnyPerYi,
        sellingCnyPerYi,
      });
    }
  } catch (err) {
    host.innerHTML = `<p class="eyebrow">RESULT</p><p class="result-loading">${escapeHtml(
      err.message || "输入有误",
    )}</p>`;
    return;
  }

  const sharePct = fmtPercent(inputShare, 0);
  const mult = result.effectiveMultiplier;
  const multClass = mult == null ? "" : mult > 1.05 ? "is-warn" : mult < 0.95 ? "is-good" : "";
  const benchClass =
    result.benchmarkRatio == null ? "" : result.benchmarkRatio > 1.05 ? "is-warn" : "is-good";
  const formula =
    mode === "quote"
      ? `（${fmtUsdPerM(params.quoteInput)} × ${sharePct} + ${fmtUsdPerM(
          params.quoteOutput,
        )} × ${fmtPercent(1 - inputShare, 0)}） × ${fmtCny(recharge)}/站内美元 = ${fmtCny(
          result.actualCnyPerM,
        )} / 百万；官方对照 = （${fmtUsdPerM(official.inputUsdPerM)} × ${sharePct} + ${fmtUsdPerM(
          official.outputUsdPerM,
        )} × ${fmtPercent(1 - inputShare, 0)}） × ${fmtCny(fx)} = ${fmtCny(
          result.officialCnyPerM,
        )} / 百万。`
      : `官方综合 ${fmtUsdPerM(result.officialBlendedUsdPerM)} × 模型倍率 ${fmtMultiple(
          params.modelMult,
        )} × 分组倍率 ${fmtMultiple(params.groupMult)} × 充值汇率 ${fmtCny(
          recharge,
        )}/站内美元 = ${fmtCny(
          result.actualCnyPerM,
        )} / 百万；有效倍率 = 模型倍率 × 分组倍率 × 充值汇率 ÷ 官方汇率 ${fmtCny(fx)}。`;

  const warnings = [];
  if (result.actualCnyPerM > result.officialCnyPerM * 1.05) {
    warnings.push(
      `<div class="result-warning is-alert"><b>加价预警：</b>当前参数下实付比官方直付贵约 ${fmtMultiple(
        result.actualCnyPerM / result.officialCnyPerM,
      )} 倍。低价标价不一定等于低价实付，先看充值汇率和分组倍率。</div>`,
    );
  }
  if (result.benchmarkRatio != null && result.benchmarkRatio > 1.05) {
    warnings.push(
      `<div class="result-warning"><b>距便签基准：</b>当前成本约是 ¥${result.benchmarkCnyPerYi}/亿 Token 基准的 ${fmtMultiple(
        result.benchmarkRatio,
      )} 倍。若 10 元/亿是你真实的成本锚点，这个方案没有打到该锚点。</div>`,
    );
  }
  if (recharge < fx * 0.999) {
    warnings.push(
      `<div class="result-warning"><b>余额折扣：</b>充值汇率低于官方汇率，说明站内余额有折扣或补贴。请额外确认余额是否可提现、是否有有效期、是否只能用于特定分组。</div>`,
    );
  } else if (recharge > fx * 1.001) {
    warnings.push(
      `<div class="result-warning"><b>余额溢价：</b>充值汇率高于官方汇率，你正在为站内余额付溢价；即使标价低于官方，实付也未必更便宜。</div>`,
    );
  }
  if (sellingCnyPerYi != null && result.grossMarginPct != null && result.grossMarginPct < 0) {
    warnings.push(
      `<div class="result-warning is-alert"><b>毛利为负：</b>按 ${fmtCny(
        sellingCnyPerYi,
      )}/亿的对外售价计算，每月亏 ${fmtCny(Math.abs(result.grossMarginCny))}。别忘了支付手续费、投放、退款与坏账。</div>`,
    );
  }

  host.innerHTML = `
    <p class="eyebrow">YOUR EFFECTIVE PRICE</p>
    <p class="result-price">${escapeHtml(fmtCny(result.actualCnyPerYi))}<small>/ 亿 Token</small></p>
    <p class="result-subline">${escapeHtml(fmtCny(result.actualCnyPerM))} / 百万 Token · 每月 ${escapeHtml(
      fmtInt(result.monthlyTokensM),
    )} 百万 Token ≈ <b>${escapeHtml(fmtCny(result.monthlyCostCny))}</b> · 输入占比 ${escapeHtml(sharePct)}</p>
    <div class="result-badges">
      <span class="result-badge ${multClass}">相对官方 <b>${escapeHtml(fmtMultiple(mult))}</b></span>
      <span class="result-badge ${benchClass}">是 ${escapeHtml(
        fmtCny(result.benchmarkCnyPerYi),
      )}/亿 基准的 <b>${escapeHtml(fmtMultiple(result.benchmarkRatio))}</b></span>
      <span class="result-badge">参考模型 <b>${escapeHtml(official.label)}</b></span>
    </div>
    <div class="result-grid">${resultItems(result, mode, official, params)}</div>
    <p class="result-formula">${escapeHtml(formula)}</p>
    ${warnings.join("")}`;
}

function applyCalculatorPreset(name) {
  if (!state.data) return;
  const setValue = (selector, value) => {
    const el = $(selector);
    if (el) el.value = String(value);
  };
  if (name === "kfc") {
    setValue("#calcModel", "google/gemini-2.5-flash-lite");
    setValue("#calcQuoteInput", 0.038);
    setValue("#calcQuoteOutput", 0.152);
    setValue("#calcRecharge", 7.2);
    setValue("#calcFx", 7.2);
    setValue("#calcShare", 70);
    setValue("#calcTokens", 100);
    setValue("#calcBenchmark", 10);
    state.calcMode = "quote";
  } else if (name === "official") {
    setValue("#calcModelMult", 1);
    setValue("#calcGroupMult", 1);
    setValue("#calcRecharge", 7.2);
    setValue("#calcFx", 7.2);
    state.calcMode = "multiplier";
  } else if (name === "gpt62") {
    setValue("#calcModel", "openai/gpt-6.2-sol");
    setValue("#calcModelMult", 1);
    setValue("#calcGroupMult", 1);
    setValue("#calcRecharge", 7.2);
    setValue("#calcFx", 7.2);
    state.calcMode = "multiplier";
  } else if (name === "gpt63") {
    setValue("#calcModel", "openai/gpt-6.3-astra");
    setValue("#calcModelMult", 1);
    setValue("#calcGroupMult", 1);
    setValue("#calcRecharge", 7.2);
    setValue("#calcFx", 7.2);
    state.calcMode = "multiplier";
  } else if (name === "gemini4") {
    setValue("#calcModel", "google/gemini-4-neon");
    setValue("#calcModelMult", 1);
    setValue("#calcGroupMult", 1);
    setValue("#calcRecharge", 7.2);
    setValue("#calcFx", 7.2);
    state.calcMode = "multiplier";
  } else if (name === "jinliang-gemini") {
    setValue("#calcModel", "google/gemini-4-neon");
    setValue("#calcModelMult", 1);
    setValue("#calcGroupMult", 1);
    setValue("#calcRecharge", 7.2);
    setValue("#calcFx", 7.2);
    setValue("#calcSellInput", 2.4);
    setValue("#calcSellOutput", 12);
    state.calcMode = "multiplier";
  }
  setCalcMode(state.calcMode);
  updateOfficialHint();
  renderCalculator();
}

function initCalculator(data) {
  if (state.calcReady) return;
  state.calcReady = true;
  refreshModelOptions();
  if (data) {
    const values = new Set((data.official || []).map((model) => model.id));
    if (!values.has($("#calcModel")?.value) && values.has("google/gemini-2.5-flash-lite")) {
      $("#calcModel").value = "google/gemini-2.5-flash-lite";
    }
  }
  $$(".mode-switch button").forEach((button) => {
    button.addEventListener("click", () => setCalcMode(button.dataset.mode));
  });
  for (const selector of [
    "#calcModel",
    "#calcRecharge",
    "#calcFx",
    "#calcShare",
    "#calcTokens",
    "#calcBenchmark",
    "#calcSellInput",
    "#calcSellOutput",
    "#calcQuoteInput",
    "#calcQuoteOutput",
    "#calcModelMult",
    "#calcGroupMult",
  ]) {
    const el = $(selector);
    if (!el) continue;
    el.addEventListener("input", () => {
      if (selector === "#calcModel") updateOfficialHint();
      renderCalculator();
    });
    el.addEventListener("change", () => {
      if (selector === "#calcModel") updateOfficialHint();
      renderCalculator();
    });
  }
  $$(".calc-presets [data-preset]").forEach((button) => {
    button.addEventListener("click", () => applyCalculatorPreset(button.dataset.preset));
  });
  setCalcMode("quote");
  updateOfficialHint();
  renderCalculator();
}

/* -------------------------------------------------------------------------- */
/* Benchmark                                                                   */
/* -------------------------------------------------------------------------- */

function officialBlendedCnyPerYi(model, fx = DEFAULT_FX_CNY_PER_USD, inputShare = DEFAULT_INPUT_SHARE) {
  return (model.inputUsdPerM * inputShare + model.outputUsdPerM * (1 - inputShare)) * fx * 100;
}

function renderBenchmark(data) {
  const benchHost = $("#benchmarkCompare");
  const tableHost = $("#benchmarkTable");
  if (!data) return;
  const official = data.official || [];
  const byId = new Map(official.map((model) => [model.id, model]));
  const benchmark = data.meta?.benchmark?.cnyPerYi ?? DEFAULT_BENCHMARK_CNY_PER_YI;
  const keyIds = [
    "openai/gpt-6.3-astra",
    "openai/gpt-6.2-sol",
    "google/gemini-4-neon",
  ];
  if (benchHost) {
    benchHost.innerHTML = keyIds
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((model) => {
        const officialCny = officialBlendedCnyPerYi(model);
        const ratio = officialCny > 0 ? benchmark / officialCny : null;
        return `<div class="bench-row">
          <strong>${escapeHtml(model.label)} · 官方综合 ${escapeHtml(fmtCny(officialCny))} / 亿</strong>
          <span>${escapeHtml(fmtCny(benchmark))} / 亿只相当于官方综合的 <b>${escapeHtml(
            fmtPercent(ratio, 3),
          )}</b>（差距 ${escapeHtml(fmtMultiple(ratio ? 1 / ratio : null))}）</span>
        </div>`;
      })
      .join("");
  }
  if (tableHost) {
    const rows = [
      ...official.filter((model) => model.vendor === "OpenAI").slice(0, 6),
      "google/gemini-4-neon",
      "google/gemini-4-carbon",
      "google/gemini-4-argon",
      "google/gemini-4-hydrogen",
      "google/gemini-2.5-flash-lite",
    ]
      .map((item) => (typeof item === "string" ? byId.get(item) : item))
      .filter(Boolean);
    const seen = new Set();
    const unique = rows.filter((model) => {
      if (seen.has(model.id)) return false;
      seen.add(model.id);
      return true;
    });
    tableHost.innerHTML = unique
      .map((model) => {
        const cnyPerYi = officialBlendedCnyPerYi(model);
        const ratio = cnyPerYi > 0 ? benchmark / cnyPerYi : null;
        const key = ["openai/gpt-6.3-astra", "openai/gpt-6.2-sol", "google/gemini-4-neon"].includes(
          model.id,
        );
        return `<tr class="${key ? "is-key" : ""}">
          <td>${escapeHtml(model.label)}</td>
          <td>${escapeHtml(fmtUsdPerM(model.inputUsdPerM))} / ${escapeHtml(
            fmtUsdPerM(model.outputUsdPerM),
          )}</td>
          <td>${escapeHtml(fmtCny(cnyPerYi))}</td>
          <td class="ratio">${escapeHtml(fmtPercent(ratio, 3))}</td>
        </tr>`;
      })
      .join("");
  }
}

/* -------------------------------------------------------------------------- */
/* Events                                                                      */
/* -------------------------------------------------------------------------- */

function bindStationEvents() {
  const search = $("#stationSearch");
  if (search) {
    search.addEventListener("input", () => {
      state.visible = PAGE_SIZE;
      renderMonitor();
    });
  }
  for (const selector of ["#modelFilter", "#sortSelect", "#watchOnly"]) {
    const el = $(selector);
    if (el) {
      el.addEventListener("change", () => {
        state.visible = PAGE_SIZE;
        renderMonitor();
      });
    }
  }
  const clear = $("#clearFiltersBtn");
  if (clear) {
    clear.addEventListener("click", () => {
      $("#stationSearch").value = "";
      $("#modelFilter").value = "";
      $("#sortSelect").value = "rank";
      $("#watchOnly").checked = false;
      state.visible = PAGE_SIZE;
      renderMonitor();
    });
  }
  const more = $("#loadMoreBtn");
  if (more) {
    more.addEventListener("click", () => {
      state.visible += PAGE_SIZE;
      renderMonitor();
    });
  }
  const tbody = $("#stationRows");
  if (tbody) {
    tbody.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (button?.dataset.action === "watch") {
        const slug = button.dataset.slug;
        if (state.watch.has(slug)) state.watch.delete(slug);
        else state.watch.add(slug);
        saveWatch();
        renderMonitor();
        return;
      }
      const detailButton = event.target.closest('[data-action="detail"]');
      const row = event.target.closest("tr[data-slug]");
      const slug = detailButton?.dataset.slug || row?.dataset.slug;
      if (slug) openDrawer(slug);
    });
  }
  const drawerBody = $("#drawerBody");
  if (drawerBody) {
    drawerBody.addEventListener("click", (event) => {
      const expand = event.target.closest('[data-action="expand-quotes"]');
      if (expand) {
        state.drawerExpanded = !state.drawerExpanded;
        if (state.drawerDetail) renderDrawerDetail(state.drawerDetail);
        return;
      }
      const toggleWatch = event.target.closest('[data-action="toggle-watch"]');
      if (toggleWatch) {
        const slug = toggleWatch.dataset.slug;
        if (state.watch.has(slug)) state.watch.delete(slug);
        else state.watch.add(slug);
        saveWatch();
        if (state.drawerDetail) renderDrawerDetail(state.drawerDetail);
        renderMonitor();
        showToast(state.watch.has(slug) ? "已加入关注" : "已取消关注");
        return;
      }
      const calc = event.target.closest("[data-calc-model]");
      if (calc) {
        const modelId = calc.dataset.calcModel;
        const quoteInput = finite(calc.dataset.calcIn);
        const quoteOutput = finite(calc.dataset.calcOut);
        const select = $("#calcModel");
        if (select && [...select.options].some((option) => option.value === modelId)) {
          select.value = modelId;
        }
        const qIn = $("#calcQuoteInput");
        const qOut = $("#calcQuoteOutput");
        if (qIn) qIn.value = String(quoteInput ?? 0);
        if (qOut) qOut.value = String(quoteOutput ?? 0);
        state.calcMode = "quote";
        setCalcMode("quote");
        updateOfficialHint();
        renderCalculator();
        closeDrawer();
        $("#calculator")?.scrollIntoView({ behavior: "smooth", block: "start" });
        showToast(
          `已带入 ${calc.dataset.calcModelName || "站点报价"}：${fmtUsdPerM(
            quoteInput,
          )} / ${fmtUsdPerM(quoteOutput)}（站内美元 / 百万）`,
        );
      }
    });
  }
}

function bindGlobalEvents() {
  window.addEventListener("scroll", updateScrollProgress, { passive: true });
  window.addEventListener("resize", updateScrollProgress);
  const theme = $("#themeBtn");
  if (theme) theme.addEventListener("click", toggleTheme);
  const refresh = $("#refreshBtn");
  if (refresh) refresh.addEventListener("click", refreshData);
  $("#stationDrawer")?.addEventListener("click", (event) => {
    if (event.target.closest("#drawerClose")) closeDrawer();
  });
  const closeButton = $("#drawerClose");
  if (closeButton) closeButton.addEventListener("click", closeDrawer);
  const backdrop = $("#drawerBackdrop");
  if (backdrop) backdrop.addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.drawerSlug) closeDrawer();
  });
}

async function refreshData() {
  const button = $("#refreshBtn");
  if (!state.data) return;
  button.disabled = true;
  setLive("busy", "取数中");
  try {
    const res = await fetch("/api/relay-lab/refresh?wait=1", { method: "POST" });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const payload = await res.json();
        detail = payload.detail || payload.error || detail;
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    const data = await fetchJson("/api/relay-lab");
    state.apiAvailable = true;
    state.detailCache.clear();
    state.precomputedDetails = null;
    applyData(data);
    showToast("数据已刷新：站点报价与官方参考价均为最新一轮。");
  } catch (err) {
    setLive(state.apiAvailable ? "ok" : "static", state.apiAvailable ? "已核对" : "静态快照");
    showToast(`刷新失败：${err.message || "接口不可用"}。当前页面保留上一份数据。`);
  } finally {
    button.disabled = false;
  }
}

async function boot() {
  initTheme();
  bindGlobalEvents();
  bindStationEvents();
  updateScrollProgress();
  try {
    const [data] = await Promise.all([loadData(), loadGemini4Models(), loadPrecomputedDetails()]);
    applyData(data);
  } catch (err) {
    setLive("error", "连接失败");
    const tbody = $("#stationRows");
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="8" class="table-empty">倍率台数据暂时取不到：${escapeHtml(
        err.message,
      )}。请确认运行的是 <code>node rate-lab-server.mjs</code>，或静态快照 <code>/data/relay-lab.json</code> 存在。</td></tr>`;
    }
    const calc = $("#calcOutput");
    if (calc) {
      calc.innerHTML = `<p class="eyebrow">RESULT</p><p class="result-loading">数据未就绪。</p>`;
    }
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
