/* ==========================================================================
   津梁token经济眼 · 前端
   无第三方框架。全部图形由 SVG 与原生 DOM 生成；颜色随纸本 / 夜读主题切换。
   ========================================================================== */

const state = {
  data: null,
  sourceById: new Map(),
  selectedTicker: null,
  indexPeriod: "1y",
  scenario: {
    monetizedShare: 0.5,
    medianGmv: 30000,
    tailFactor: 2,
    grossMargin: 0.5,
    opexRatio: 0.25,
  },
  refreshing: false,
  toastTimer: null,
  chartHosts: [],
  lastChartWidth: 0,
};

const SCENARIO_PARAMS = [
  {
    key: "monetizedShare",
    label: "稳定站中有经营收入的比例",
    min: 0.2,
    max: 1,
    step: 0.05,
    format: (v) => `${Math.round(v * 100)}%`,
    note: "“稳定在线”不等于产生收入；这里让假设显式化。",
  },
  {
    key: "medianGmv",
    label: "其余活跃站的月 GMV 中位数",
    min: 10000,
    max: 200000,
    step: 10000,
    format: (v) => `${fmtCny(v)} / 月`,
    note: "不含头部样本；只是中位数，长尾倍数会把均值抬高。",
  },
  {
    key: "tailFactor",
    label: "长尾倍数（均值 ÷ 中位数）",
    min: 1,
    max: 4,
    step: 0.25,
    format: (v) => `${v.toFixed(2)}×`,
    note: "分布越肥，均值越是高于中位数。",
  },
  {
    key: "grossMargin",
    label: "毛利率假设",
    min: 0.2,
    max: 0.7,
    step: 0.05,
    format: (v) => `${Math.round(v * 100)}%`,
    note: "报道中单项目毛利率近 50%，但这不是行业平均。",
  },
  {
    key: "opexRatio",
    label: "期间费用率（占总 GMV）",
    min: 0.05,
    max: 0.5,
    step: 0.05,
    format: (v) => `${Math.round(v * 100)}%`,
    note: "销售、支付、合规、人力、坏账等。",
  },
];

const SCENARIO_PRESETS = {
  conservative: {
    monetizedShare: 0.3,
    medianGmv: 15000,
    tailFactor: 1.5,
    grossMargin: 0.4,
    opexRatio: 0.35,
  },
  base: {
    monetizedShare: 0.5,
    medianGmv: 30000,
    tailFactor: 2,
    grossMargin: 0.5,
    opexRatio: 0.25,
  },
  expansion: {
    monetizedShare: 0.8,
    medianGmv: 80000,
    tailFactor: 2.5,
    grossMargin: 0.5,
    opexRatio: 0.2,
  },
};

const VERDICT = {
  pass: { label: "交叉通过", cls: "verdict-pass" },
  tension: { label: "存在张力", cls: "verdict-tension" },
  scope: { label: "口径差异", cls: "verdict-scope" },
  single: { label: "单一来源", cls: "verdict-single" },
};

const CATEGORY_ORDER = ["行情", "公司", "词元", "中转", "利润", "劳动", "方法"];
const CATEGORY_LABEL = {
  行情: "行情与利率",
  公司: "公司申报",
  词元: "词元与价格",
  中转: "中转站目录",
  利润: "利润证据",
  劳动: "就业与工资",
  方法: "方法与他山之石",
};

/* --------------------------------------------------------------------------
   DOM & format helpers
   -------------------------------------------------------------------------- */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeUrl(url) {
  try {
    const u = new URL(String(url), window.location.origin);
    if (u.protocol === "http:" || u.protocol === "https:") return u.href;
  } catch {
    // ignore
  }
  return "#";
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function fmtNum(value, digits = 2, signed = false) {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value).toLocaleString("zh-CN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
  const sign = value < 0 ? "−" : signed && value > 0 ? "+" : "";
  return `${sign}${abs}`;
}

function fmtPct(value, digits = 1, signed = false) {
  if (!Number.isFinite(value)) return "—";
  return `${fmtNum(value * 100, digits, signed)}%`;
}

function fmtBps(value, digits = 0) {
  if (!Number.isFinite(value)) return "—";
  return `${fmtNum(value, digits, true)} bp`;
}

function fmtUsd(value) {
  if (!Number.isFinite(value)) return "—";
  const sign = value < 0 ? "−" : "";
  const abs = Math.abs(value);
  if (abs >= 1e12) return `${sign}${fmtNum(abs / 1e12, 2)} 万亿美元`;
  if (abs >= 1e8) return `${sign}${fmtNum(abs / 1e8, 1)} 亿美元`;
  if (abs >= 1e6) return `${sign}${fmtNum(abs / 1e6, 1)} 百万美元`;
  return `${sign}${fmtNum(abs, 0)} 美元`;
}

function fmtCny(value) {
  if (!Number.isFinite(value)) return "—";
  const sign = value < 0 ? "−" : "";
  const abs = Math.abs(value);
  if (abs >= 1e8) return `${sign}${fmtNum(abs / 1e8, 2)} 亿元`;
  if (abs >= 1e4) return `${sign}${fmtNum(abs / 1e4, 1)} 万元`;
  return `${sign}${fmtNum(abs, 0)} 元`;
}

function fmtTokens(value) {
  if (!Number.isFinite(value)) return "—";
  if (value >= 1e12) return `${fmtNum(value / 1e12, value >= 1e14 ? 0 : 2)} 万亿`;
  if (value >= 1e11) return `${fmtNum(value / 1e8, 0)} 亿`;
  if (value >= 1e8) return `${fmtNum(value / 1e8, 1)} 亿`;
  return fmtNum(value, 0);
}

function fmtMonth(dateStr) {
  if (!dateStr) return "—";
  return String(dateStr).slice(0, 7).replace("-", ".");
}

function fmtDate(dateStr) {
  if (!dateStr) return "—";
  return String(dateStr).slice(0, 10).replaceAll("-", ".");
}

function fmtDateTime(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value || "";
  return `${get("year")}.${get("month")}.${get("day")} ${get("hour")}:${get("minute")}`;
}

function fmtPublicDate(date) {
  if (!date) return "";
  if (date === "live") return "实时";
  return date.length === 7 ? date.replace("-", ".") : date.replaceAll("-", ".");
}

function niceTicks(min, max, count = 5) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) return [min];
  const range = max - min;
  const raw = range / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const start = Math.ceil(min / step - 1e-10) * step;
  const ticks = [];
  for (let value = start; value <= max + step * 1e-6; value += step) {
    ticks.push(Number(value.toPrecision(12)));
  }
  return ticks;
}

function sourceById(id) {
  return state.sourceById.get(id);
}

function sourceLink(id, label = null) {
  const source = sourceById(id);
  if (!source) return "";
  return `<a class="source-link" href="${esc(safeUrl(source.url))}" target="_blank" rel="noopener noreferrer" title="${esc(
    source.title,
  )}">${esc(label || source.publisher || source.title)}</a>`;
}

function sourceFoot(ids) {
  return ids
    .map((id) => sourceLink(id))
    .filter(Boolean)
    .join(' <span aria-hidden="true">·</span> ');
}

function verdictBadge(verdict) {
  const v = VERDICT[verdict] || VERDICT.scope;
  return `<span class="verdict ${v.cls}">${v.label}</span>`;
}

function getSource(id) {
  return sourceById(id);
}

/* --------------------------------------------------------------------------
   Theme, toast, refresh, scroll progress
   -------------------------------------------------------------------------- */

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const btn = $("#themeBtn");
  if (btn) {
    btn.textContent = theme === "night" ? "昼" : "夜";
    btn.setAttribute("aria-label", theme === "night" ? "切换到昼读" : "切换到夜读");
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "night" ? "#232a2e" : "#f0f5f7");
  try {
    localStorage.setItem("jinliang-theme", theme);
  } catch {
    // ignore
  }
}

function initTheme() {
  let saved = null;
  try {
    saved = localStorage.getItem("jinliang-theme");
  } catch {
    // ignore
  }
  applyTheme(saved === "night" ? "night" : "light");
}

function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === "night" ? "light" : "night");
}

function showToast(message, variant = "info", duration = 4600) {
  const toast = $("#toast");
  if (!toast) return;
  window.clearTimeout(state.toastTimer);
  toast.textContent = message;
  toast.classList.toggle("is-error", variant === "error");
  toast.classList.add("is-visible");
  state.toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), duration);
}

function setLive(text, busy = false) {
  const badge = $("#liveBadge");
  const label = $("#liveText");
  if (label) label.textContent = text;
  if (badge) badge.classList.toggle("is-busy", busy);
}

function updateScrollProgress() {
  const doc = document.documentElement;
  const max = doc.scrollHeight - doc.clientHeight;
  const progress = max > 0 ? doc.scrollTop / max : 0;
  const bar = $("#scrollProgress");
  if (bar) bar.style.width = `${Math.round(progress * 1000) / 10}%`;
}

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function refreshData() {
  if (state.refreshing) return;
  state.refreshing = true;
  const button = $("#refreshBtn");
  if (button) {
    button.disabled = true;
    button.textContent = "采集中…";
  }
  setLive("正在过河", true);
  showToast("正在穿过公开数据源，通常需要 30–90 秒；页面保持可读。", "info", 9000);
  const started = performance.now();
  const oldGeneratedAt = state.data?.meta?.generatedAt || null;
  try {
    const response = await fetch("/api/refresh", { method: "POST" });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.detail || payload.error || `HTTP ${response.status}`);
    }
    let healthy = null;
    for (let attempt = 0; attempt < 120; attempt++) {
      await sleep(1500);
      const healthResponse = await fetch("/api/health", { cache: "no-store" });
      if (!healthResponse.ok) throw new Error(`health HTTP ${healthResponse.status}`);
      healthy = await healthResponse.json();
      if (!healthy.refreshing) {
        if (healthy.lastRefreshError) throw new Error(healthy.lastRefreshError);
        break;
      }
      if (attempt === 15) {
        showToast("仍在采集 SEC 申报与公司行情；通常会在两分钟内完成。", "info", 7000);
      }
    }
    if (!healthy || healthy.refreshing) throw new Error("刷新超时（约 3 分钟）");
    if (healthResponseOk(healthy, oldGeneratedAt)) {
      await loadSnapshot({ quiet: true });
      const seconds = Math.round((performance.now() - started) / 1000);
      showToast(`数据已更新，用时 ${seconds} 秒。`, "info");
    } else {
      await loadSnapshot({ quiet: true });
      showToast("采集完成，快照已刷新。", "info");
    }
  } catch (err) {
    setLive("保留旧快照", false);
    showToast(`刷新失败：${err.message || "未知错误"}。页面仍显示上一份快照。`, "error", 9000);
  } finally {
    state.refreshing = false;
    if (button) {
      button.disabled = false;
      button.textContent = "取新数据";
    }
    setLive(
      state.data?.meta?.recovery
        ? "缓存恢复"
        : state.data?.meta?.failures?.length
          ? "部分异常"
          : "已核对",
      false,
    );
  }
}

function healthResponseOk(health, oldGeneratedAt) {
  return Boolean(health.generatedAt && health.generatedAt !== oldGeneratedAt);
}

/* --------------------------------------------------------------------------
   Chart engine
   -------------------------------------------------------------------------- */

function makeLineChart(host, cfg) {
  // 以容器的实际像素宽度作 viewBox 宽度：移动端不会被按比例缩小成 4px 的字。
  const measured = host.clientWidth || cfg.width || 760;
  const width = Math.min(920, Math.max(240, Math.round(measured)));
  const compact = width < 560;
  const height = cfg.height
    ? Math.round(cfg.height * (compact ? 0.84 : 1))
    : compact
      ? 288
      : 340;
  const margin = {
    top: 22,
    right: compact ? 12 : 20,
    bottom: 34,
    left: compact ? 56 : 56,
    ...(cfg.margin || {}),
  };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const series = (cfg.series || [])
    .map((s, index) => ({
      ...s,
      style: s.style || String(index + 1),
      points: (s.points || [])
        .filter((p) => p.date && Number.isFinite(p.value))
        .slice()
        .sort((a, b) => a.date.localeCompare(b.date)),
    }))
    .filter((s) => s.points.length > 0);

  if (!series.length) {
    host.innerHTML = `<div class="chart-empty">${esc(cfg.emptyText || "暂无可绘制的数据")}</div>`;
    return;
  }

  const dateTime = (date) => Date.parse(`${date}T00:00:00Z`);
  const isoDate = (ms) => new Date(ms).toISOString().slice(0, 10);
  const allPoints = series.flatMap((s) => s.points);
  const allTimes = allPoints.map((p) => dateTime(p.date));
  let xMin = Math.min(...allTimes);
  let xMax = Math.max(...allTimes);
  if (xMin === xMax) {
    xMin -= 86400000;
    xMax += 86400000;
  }
  const xScale = (ms) => margin.left + ((ms - xMin) / (xMax - xMin)) * plotW;
  const xForDate = (date) => xScale(dateTime(date));
  const allValues = allPoints.map((p) => p.value);
  let yMin;
  let yMax;
  let yTicks;
  if (cfg.yType === "log") {
    yTicks = (cfg.yTicks || []).map((tick) =>
      typeof tick === "number" ? { value: tick } : tick,
    );
    const tickValues = yTicks.map((t) => t.value).filter(Number.isFinite);
    yMin = Number.isFinite(cfg.yDomain?.[0])
      ? cfg.yDomain[0]
      : Math.min(...tickValues, ...allValues);
    yMax = Number.isFinite(cfg.yDomain?.[1])
      ? cfg.yDomain[1]
      : Math.max(...tickValues, ...allValues);
  } else if (Number.isFinite(cfg.yDomain?.[0]) && Number.isFinite(cfg.yDomain?.[1])) {
    yMin = cfg.yDomain[0];
    yMax = cfg.yDomain[1];
    yTicks = (cfg.yTicks || niceTicks(yMin, yMax, 5).map((value) => ({ value })));
  } else {
    const rawMin = Math.min(...allValues);
    const rawMax = Math.max(...allValues);
    const pad = (rawMax - rawMin || Math.abs(rawMax) || 1) * 0.09;
    yMin = rawMin - pad;
    yMax = rawMax + pad;
    yTicks = (cfg.yTicks || niceTicks(yMin, yMax, 5).map((value) => ({ value }))).filter(
      (tick) => tick.value >= yMin - 1e-9 && tick.value <= yMax + 1e-9,
    );
  }
  if (yMin === yMax) {
    yMin -= 1;
    yMax += 1;
  }
  const logMin = cfg.yType === "log" ? Math.log10(yMin) : 0;
  const logMax = cfg.yType === "log" ? Math.log10(yMax) : 0;
  const yScale =
    cfg.yType === "log"
      ? (value) => margin.top + plotH - ((Math.log10(value) - logMin) / (logMax - logMin)) * plotH
      : (value) => margin.top + plotH - ((value - yMin) / (yMax - yMin)) * plotH;

  const yTickFormatter = cfg.formatYTick || ((v) => fmtNum(v, 0));
  const xTickCount = cfg.xTickCount || (width < 360 ? 4 : 5);
  const xTicks = Array.from({ length: xTickCount }, (_, i) => {
    const ms = xMin + ((xMax - xMin) * i) / (xTickCount - 1);
    return { ms, label: cfg.formatX ? cfg.formatX(isoDate(ms)) : fmtMonth(isoDate(ms)) };
  });
  const geom = series.map((s) => ({
    ...s,
    coords: s.points.map((p) => {
      const x = xForDate(p.date);
      return { ...p, x, y: yScale(p.value) };
    }),
  }));

  const grid = yTicks
    .map((tick) => {
      const y = yScale(tick.value);
      return `<line class="chart-grid" x1="${margin.left}" x2="${width - margin.right}" y1="${y.toFixed(
        1,
      )}" y2="${y.toFixed(1)}"></line>
        <text class="chart-tick" x="${margin.left - 9}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${esc(
          yTickFormatter(tick.value, tick),
        )}</text>`;
    })
    .join("");

  const xAxis = xTicks
    .map((tick, index) => {
      const anchor = index === 0 ? "start" : index === xTicks.length - 1 ? "end" : "middle";
      return (
        `<line class="chart-grid" x1="${xScale(tick.ms).toFixed(1)}" x2="${xScale(tick.ms).toFixed(
          1,
        )}" y1="${margin.top + plotH}" y2="${margin.top + plotH + 4}"></line>
        <text class="chart-tick" x="${xScale(tick.ms).toFixed(1)}" y="${
          margin.top + plotH + 19
        }" text-anchor="${anchor}">${esc(tick.label)}</text>`
      );
    })
    .join("");

  const paths = geom
    .map((s) => {
      const line = s.coords
        .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
        .join(" ");
      const area = s.area
        ? `<path class="chart-area chart-area-${s.style}" d="${line} L${s.coords[s.coords.length - 1].x.toFixed(
            1,
          )},${(margin.top + plotH).toFixed(1)} L${s.coords[0].x.toFixed(1)},${(margin.top + plotH).toFixed(
            1,
          )} Z"></path>`
        : "";
      const last = s.coords[s.coords.length - 1];
      return `${area}<path class="chart-line chart-line-${s.style}" d="${line}"></path>
        <circle class="chart-dot chart-dot-${s.style}" cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(
          1,
        )}" r="4"></circle>`;
    })
    .join("");

  const labels = [];
  if (cfg.yLabel) {
    labels.push(
      `<text class="chart-axis-label" x="${margin.left}" y="${margin.top - 10}">${esc(cfg.yLabel)}</text>`,
    );
  }
  if (cfg.lastValueLabel) {
    const s = geom[0];
    const p = s.coords[s.coords.length - 1];
    labels.push(
      `<text class="chart-value-label" x="${Math.min(p.x + 8, width - margin.right)}" y="${Math.max(
        margin.top + 16,
        p.y - 12,
      )}" text-anchor="end">${esc(cfg.lastValueLabel(p.value, s))}</text>`,
    );
  }

  const tooltip = `<div class="chart-tip" role="status"></div>`;
  const overlay = `<rect class="chart-overlay" x="${margin.left}" y="${margin.top}" width="${plotW}" height="${plotH}" fill="transparent"></rect>`;
  const hoverDots = geom
    .map(
      (s) =>
        `<circle class="chart-hover-dot chart-hover-dot-${s.style}" data-hover-series="${esc(
          s.name,
        )}" cx="0" cy="0" r="4" opacity="0"></circle>`,
    )
    .join("");
  const svg = `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(
    cfg.ariaLabel || "时间序列图",
  )}">
    ${grid}
    ${xAxis}
    <line class="chart-axis" x1="${margin.left}" x2="${width - margin.right}" y1="${
      margin.top + plotH
    }" y2="${margin.top + plotH}"></line>
    <line class="chart-axis" x1="${margin.left}" x2="${margin.left}" y1="${margin.top}" y2="${
      margin.top + plotH
    }"></line>
    ${paths}
    ${labels.join("")}
    <line class="chart-crosshair" x1="0" x2="0" y1="${margin.top}" y2="${
      margin.top + plotH
    }" opacity="0"></line>
    ${hoverDots}
    ${overlay}
  </svg>${tooltip}`;

  host.innerHTML = svg;
  const svgEl = host.querySelector("svg");
  const tip = host.querySelector(".chart-tip");
  const crosshair = host.querySelector(".chart-crosshair");
  const dots = $$("[data-hover-series]", host);
  const uniqueTimes = [...new Set(allTimes)].sort((a, b) => a - b);

  function nearestTime(px) {
    let lo = 0;
    let hi = uniqueTimes.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (uniqueTimes[mid] < px) lo = mid + 1;
      else hi = mid;
    }
    const before = uniqueTimes[Math.max(0, lo - 1)];
    const after = uniqueTimes[lo];
    return Math.abs(before - px) <= Math.abs(after - px) ? before : after;
  }

  function nearestPoint(seriesItem, targetTime) {
    let best = seriesItem.coords[0];
    let bestDistance = Math.abs(dateTime(best.date) - targetTime);
    for (const point of seriesItem.coords) {
      const distance = Math.abs(dateTime(point.date) - targetTime);
      if (distance < bestDistance) {
        best = point;
        bestDistance = distance;
      }
    }
    return best;
  }

  function onMove(event) {
    const bounds = svgEl.getBoundingClientRect();
    if (!bounds.width) return;
    const localX = ((event.clientX - bounds.left) / bounds.width) * width;
    if (localX < margin.left || localX > width - margin.right) {
      hide();
      return;
    }
    const targetTime = nearestTime(
      xMin + ((localX - margin.left) / plotW) * (xMax - xMin),
    );
    const x = xScale(targetTime);
    crosshair.setAttribute("x1", x.toFixed(1));
    crosshair.setAttribute("x2", x.toFixed(1));
    crosshair.setAttribute("opacity", "1");

    let html = `<b>${esc(isoDate(targetTime))}</b>`;
    geom.forEach((s, index) => {
      const point = nearestPoint(s, targetTime);
      const dot = dots[index];
      if (dot) {
        dot.setAttribute("cx", point.x.toFixed(1));
        dot.setAttribute("cy", point.y.toFixed(1));
        dot.setAttribute("opacity", "1");
      }
      const value =
        cfg.formatTipValue?.(point.value, s) ?? fmtNum(point.value, cfg.tipDigits ?? 2);
      html += `<div><i style="background: var(--chart-${s.style})"></i>${esc(
        s.name,
      )} <strong style="float:right;margin-left:18px">${esc(value)}</strong></div>`;
      if (point.note) html += `<div style="opacity:.72;margin-top:2px">${esc(point.note)}</div>`;
    });
    tip.innerHTML = html;
    tip.classList.add("is-visible");
    const hostBounds = host.getBoundingClientRect();
    const tipWidth = tip.offsetWidth;
    const tipHeight = tip.offsetHeight;
    let left = event.clientX - hostBounds.left + 14;
    if (left + tipWidth > hostBounds.width - 6) {
      left = event.clientX - hostBounds.left - tipWidth - 14;
    }
    let top = event.clientY - hostBounds.top - tipHeight - 14;
    if (top < 2) top = event.clientY - hostBounds.top + 16;
    tip.style.left = `${Math.round(clamp(left, 6, Math.max(6, hostBounds.width - tipWidth - 6)))}px`;
    tip.style.top = `${Math.round(clamp(top, 4, Math.max(4, hostBounds.height - tipHeight - 4)))}px`;
  }

  function hide() {
    tip.classList.remove("is-visible");
    crosshair.setAttribute("opacity", "0");
    dots.forEach((dot) => dot.setAttribute("opacity", "0"));
  }

  svgEl.addEventListener("pointermove", onMove);
  svgEl.addEventListener("pointerleave", hide);
}

/* --------------------------------------------------------------------------
   Hero and meta
   -------------------------------------------------------------------------- */

function renderMeta() {
  const data = state.data;
  const meta = data.meta;
  document.title = meta.app.fullName;
  const lede = $("#heroLede");
  if (lede) lede.textContent = data.editorial?.lede || "";

  const asOf = $("#marketAsOf");
  if (asOf) asOf.textContent = fmtDate(data.market?.asOf);
  const relayAsOf = $("#relayAsOf");
  if (relayAsOf) relayAsOf.textContent = fmtDate(data.relay?.jvlang?.day);
  const generatedAt = $("#generatedAt");
  if (generatedAt) generatedAt.textContent = fmtDateTime(meta.generatedAt);
  const disclaimer = $("#footerDisclaimer");
  if (disclaimer) disclaimer.textContent = meta.app.disclaimer;

  const failed = meta.failures?.length || 0;
  setLive(meta.recovery ? "缓存恢复" : failed ? `部分数据 · ${failed}` : "已核对", false);
  const badge = $("#liveBadge");
  if (badge) {
    badge.title = meta.recovery?.note || (failed ? meta.failures.map((f) => f.key).join("、") : "最新数据源均已核对");
  }
}

function renderHero() {
  const data = state.data;
  const takeEl = $("#heroTakeaways");
  if (takeEl) {
    const takeaways = data.editorial?.takeaways || [];
    takeEl.innerHTML = takeaways
      .map(
        (item, index) =>
          `<div class="takeaway"><div class="takeaway-kicker">${String(index + 1).padStart(
            2,
            "0",
          )}<br>${esc(item.kicker)}</div><p class="takeaway-text">${esc(item.text)}</p></div>`,
      )
      .join("");
  }

  const ndx = data.market?.ndx;
  const nq = data.market?.nqintel;
  const jv = data.relay?.jvlang;
  const calls = data.tokens?.calls || [];
  const latestCall = calls[calls.length - 1];
  const end2025 = calls.find((x) => x.date === "2025-12");
  const stats = [];
  if (ndx) {
    stats.push({
      label: "纳指100 · NASDAQ 100",
      value: fmtNum(ndx.latest, 0),
      small: "",
      sub: `1 年 ${fmtPct(ndx.return1y, 1, true)} · 距一年高点 ${fmtPct(ndx.maxDrawdown1y)}`,
    });
  }
  if (nq) {
    stats.push({
      label: "AI 纳指 · NQINTEL",
      value: fmtNum(nq.latest, 0),
      small: "",
      sub: `1 年 ${fmtPct(nq.return1y, 1, true)} · 20 日波动 ${fmtPct(nq.vol20)}`,
    });
  }
  if (jv) {
    stats.push({
      label: "稳定在线中转站",
      value: fmtNum(jv.counts.stable, 0),
      small: `/ ${fmtNum(jv.total, 0)}`,
      sub: `${fmtPct(jv.stableShare)} · Wilson ${fmtPct(jv.stableWilson.low, 1)}–${fmtPct(
        jv.stableWilson.high,
        1,
      )}`,
    });
  }
  if (latestCall) {
    stats.push({
      label: `日均词元 · ${fmtMonth(latestCall.date)}`,
      value: fmtTokens(latestCall.daily).replace(" 万亿", ""),
      small: "万亿",
      sub: end2025
        ? `较 2025 年末 ${fmtNum(latestCall.daily / end2025.daily, 1)}× · 原文表述“约”`
        : latestCall.note,
    });
  }
  const host = $("#heroStats");
  if (host) {
    host.innerHTML = stats
      .slice(0, 4)
      .map(
        (s) =>
          `<div class="hero-stat"><div class="hero-stat-label">${esc(s.label)}</div><div class="hero-stat-value">${esc(
            s.value,
          )}${s.small ? `<small>${esc(s.small)}</small>` : ""}</div><div class="hero-stat-sub">${esc(
            s.sub,
          )}</div></div>`,
      )
      .join("");
  }
}

/* --------------------------------------------------------------------------
   Market
   -------------------------------------------------------------------------- */

function shiftMonths(dateStr, months) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

function filterChartPeriod(series, latestDate, period) {
  if (period === "1y") return series;
  const months = period === "3y" ? 36 : 60;
  const cutoff = shiftMonths(latestDate, -months);
  return series.filter((p) => p.date >= cutoff);
}

function renderIndexChart() {
  const host = $("#indexChart");
  const data = state.data;
  if (!host || !data.market?.chart) return;
  const period = state.indexPeriod;
  const latestDate = data.market.asOf;
  const ndxRaw = data.market.chart.ndx?.[period === "1y" ? "daily" : "monthly"] || [];
  const nqRaw = data.market.chart.nqintel?.[period === "1y" ? "daily" : "monthly"] || [];
  const ndx = filterChartPeriod(ndxRaw, latestDate, period);
  const nq = filterChartPeriod(nqRaw, latestDate, period);
  const norm = (points) => {
    if (!points.length) return [];
    const base = points[0].close;
    return points.map((p) => ({ date: p.date, value: (p.close / base) * 100 }));
  };
  const series = [
    { name: "纳指100", points: norm(ndx), style: "1", area: true },
    { name: "AI 纳指 · NQINTEL", points: norm(nq), style: "2" },
  ];
  makeLineChart(host, {
    width: 760,
    height: 350,
    series,
    yLabel: "区间首日 = 100",
    ariaLabel: `${period === "1y" ? "1 年" : period === "3y" ? "3 年" : "5 年"}纳指100与AI纳指归一化走势`,
    formatYTick: (v) => fmtNum(v, 0),
    formatTipValue: (v) => fmtNum(v, 1),
  });
  const legend = $("#indexLegend");
  if (legend) {
    const latestOf = (points) => {
      if (!points.length) return null;
      const base = points[0].close;
      return (points[points.length - 1].close / base) * 100;
    };
    legend.innerHTML = `
      <span class="legend-item"><span class="legend-swatch"></span>纳指100</span>
      <span class="legend-item"><span class="legend-swatch legend-swatch-2"></span>AI 纳指 · NQINTEL</span>
      <span class="legend-item" style="color:var(--muted)">以区间首点为 100；${esc(period === "1y" ? "日频" : "月频")}</span>
    `;
    // 图例的“当前值”放在卡片标题的刻度里，避免图例变成另一组数据。
  }
  $$("#indexPeriods button").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.period === period);
  });
}

function renderLiquidity() {
  const liq = state.data.market?.liquidity;
  const host = $("#liquidityGauge");
  const componentsHost = $("#liquidityComponents");
  const noteHost = $("#liquidityNote");
  if (!host) return;
  if (!liq) {
    host.innerHTML = `<div class="chart-empty">上游流动性数据不足</div>`;
    if (componentsHost) componentsHost.innerHTML = "";
    if (noteHost) noteHost.textContent = "";
    return;
  }
  const stress = Number.isFinite(liq.stress) ? clamp(liq.stress, 0, 100) : 0;
  const cx = 160;
  const cy = 163;
  const radius = 122;
  const arc = `M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`;
  const ticks = [0, 33, 66, 100]
    .map((p) => {
      const angle = Math.PI - (p / 100) * Math.PI;
      const x1 = cx + Math.cos(angle) * (radius - 7);
      const y1 = cy - Math.sin(angle) * (radius - 7);
      const x2 = cx + Math.cos(angle) * (radius + 5);
      const y2 = cy - Math.sin(angle) * (radius + 5);
      return `<line class="gauge-ticks" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(
        1,
      )}" y2="${y2.toFixed(1)}"></line>`;
    })
    .join("");
  const wordColor =
    liq.regime === "偏紧" ? "var(--red)" : liq.regime === "舒缓" ? "var(--accent)" : "var(--gold)";
  host.innerHTML = `<div class="gauge-wrap">
    <svg class="gauge-svg" viewBox="0 0 320 205" role="img" aria-label="津梁上游水位 ${Math.round(
      stress,
    )}，${liq.regime}">
      <path class="gauge-track" d="${arc}" pathLength="100"></path>
      <path class="gauge-fill" d="${arc}" pathLength="100" style="stroke-dasharray:${stress} 100"></path>
      ${ticks}
      <text class="gauge-number" x="${cx}" y="${cy - 24}" text-anchor="middle">${Math.round(
        stress,
      )}</text>
      <text class="gauge-unit" x="${cx}" y="${cy + 2}" text-anchor="middle">/ 100</text>
      <text class="gauge-word" x="${cx}" y="${cy + 28}" text-anchor="middle" style="fill:${wordColor}">${esc(
        liq.regime,
      )}</text>
    </svg>
  </div>`;
  if (componentsHost) {
    componentsHost.innerHTML = liq.components
      .map((component) => {
        const pct = Number.isFinite(component.percentile)
          ? clamp(component.percentile, 0, 100)
          : 0;
        let value = "—";
        if (component.key === "vol" || component.key === "drawdown") {
          value = fmtPct(component.value, 1);
        } else if (component.key === "amihud") {
          value = Number.isFinite(component.value) ? component.value.toFixed(5) : "—";
        } else if (component.key === "rate") {
          value = fmtBps(component.value, 0);
        }
        return `<div class="gauge-component" title="${esc(component.label)}：${esc(value)}，过去一年第 ${
          Math.round(pct)
        } 分位">
          <span class="gauge-component-label">${esc(component.label)}</span>
          <div class="gauge-component-track"><div class="gauge-component-fill" style="width:${pct.toFixed(
            1,
          )}%"></div></div>
          <span class="gauge-component-value">${esc(value)} · P${Math.round(pct)}</span>
        </div>`;
      })
      .join("");
  }
  if (noteHost) noteHost.textContent = liq.note;
}

function renderMarketKpis() {
  const data = state.data;
  const host = $("#marketKpis");
  if (!host) return;
  const ndx = data.market?.ndx;
  const nq = data.market?.nqintel;
  const rates = data.market?.rates;
  const liq = data.market?.liquidity;
  const factors = data.market?.factors;
  const cards = [];
  if (ndx) {
    cards.push({
      label: "纳指100 · 最新",
      value: `${fmtNum(ndx.latest, 2)}`,
      sub: `1 日 ${fmtPct(ndx.change1d, 1, true)} · 1 年 ${fmtPct(ndx.return1y, 1, true)}`,
    });
  }
  if (nq) {
    cards.push({
      label: "AI 纳指 · NQINTEL",
      value: `${fmtNum(nq.latest, 2)}`,
      sub: `1 年 ${fmtPct(nq.return1y, 1, true)} · 最大回撤 ${fmtPct(nq.maxDrawdown1y, 1)}`,
    });
  }
  if (rates) {
    cards.push({
      label: "10 年期美债",
      value: `${fmtNum(rates.tenYear, 2)}%`,
      sub: `3 个月 ${fmtBps(rates.change10y3mBps, 0)} · 3M 券 ${fmtNum(rates.threeMonth, 2)}%`,
    });
  }
  if (liq) {
    cards.push({
      label: "QQQ · 20 日均成交额",
      value: `${fmtUsd(liq.avgDollarVolume20d)}`,
      sub: `20 日年化波动 ${fmtPct(liq.vol20, 1)} · 水位 ${Math.round(liq.stress)}/100`,
    });
  }
  host.innerHTML = cards
    .map(
      (c) =>
        `<div class="kpi-card"><div class="kpi-label">${esc(c.label)}</div><div class="kpi-value">${esc(
          c.value,
        )}</div><div class="kpi-sub">${esc(c.sub)}</div></div>`,
    )
    .join("");
}

function renderMarketRisk() {
  const host = $("#marketRiskCard");
  if (!host) return;
  const ndx = state.data.market?.ndx;
  const nq = state.data.market?.nqintel;
  if (!ndx || !nq) {
    host.innerHTML = "";
    return;
  }
  const cells = [
    ["纳指100 · 20 日波动", fmtPct(ndx.vol20, 1), "年化；近 20 个交易日"],
    ["纳指100 · 1 年 VaR95", fmtPct(ndx.var95_1y, 2), "历史模拟，单日损失分位"],
    ["纳指100 · 1 年 ES95", fmtPct(ndx.es95_1y, 2), "尾部 5% 的平均损失"],
    ["纳指100 · 3 年 Sharpe", fmtNum(ndx.sharpe3y, 2), "以 3 个月国库券收益率为无风险利率"],
    ["AI 纳指 · 20 日波动", fmtPct(nq.vol20, 1), "年化；近 20 个交易日"],
    ["AI 纳指 · 1 年 VaR95", fmtPct(nq.var95_1y, 2), "历史模拟，单日损失分位"],
    ["AI 纳指 · 1 年 ES95", fmtPct(nq.es95_1y, 2), "尾部 5% 的平均损失"],
    ["AI 纳指 · 3 年 Sharpe", fmtNum(nq.sharpe3y, 2), "以 3 个月国库券收益率为无风险利率"],
  ];
  host.innerHTML = `<div class="card-head"><div><p class="eyebrow">RISK LEDGER</p><h3>上游风险刻度</h3></div><span class="badge badge-scope">1 年历史 / 3 年夏普</span></div>
    <div class="risk-grid">${cells
      .map(
        ([label, value, note]) =>
          `<div class="risk-cell"><span>${esc(label)}</span><b>${esc(value)}</b><small>${esc(
            note,
          )}</small></div>`,
      )
      .join("")}</div>
    <p class="chart-note">VaR95 与 ES95 来自近一年日收益的历史模拟，不是对未来损失的预测。3 年 Sharpe 使用同一窗口的几何年化收益、年化波动与 3 个月国库券收益率；窗口改变，数值会变。</p>`;
}

function renderFactorCard() {
  const factors = state.data.market?.factors;
  const host = $("#factorCard");
  if (!host) return;
  const block = (label, fit, target) => {
    if (!fit) {
      return `<div class="factor-block"><div class="factor-title"><h4>${esc(
        label,
      )}</h4></div><p class="chart-note">样本不足，未估计。</p></div>`;
    }
    return `<div class="factor-block">
      <div class="factor-title"><h4>${esc(label)}</h4><span class="eyebrow">n=${fit.n} · ${fmtDate(
        fit.fromDate,
      )}–${fmtDate(fit.toDate)}</span></div>
      <div class="factor-grid">
        <div class="factor-cell"><span>β 纳指100</span><b>${fmtNum(fit.betaMarket, 2)}</b></div>
        <div class="factor-cell"><span>β 利率（每 1pp）</span><b>${fmtNum(fit.betaRate, 3)}</b></div>
        <div class="factor-cell"><span>+10bp 利率冲击</span><b>${fmtPct(fit.rateShock10bp, 2, true)}</b></div>
        <div class="factor-cell"><span>R²</span><b>${fmtNum(fit.r2, 2)}</b></div>
      </div>
      <p class="factor-formula">日度 OLS；年化 α ${fmtPct(fit.alphaAnnual, 1, true)}。${
        fit.constituents ? `成分：${esc(fit.constituents.join("、"))}。` : ""
      }${target}</p>
    </div>`;
  };
  host.innerHTML = `<div class="card-head"><div><p class="eyebrow">FACTOR EXPOSURE</p><h3>因子暴露</h3></div><span class="badge badge-scope">描述性，不是因果</span></div>
    ${block("AI 纳指 · NQINTEL", factors?.nqintel, "目标为 NQINTEL 的日收益。")}
    ${block("八家公司等权篮子", factors?.aiBasket, "目标为八家公司日度等权平均收益。")}
    <p class="factor-formula">${esc(factors?.model || "")}<br>${esc(factors?.limits || "")}</p>`;
}

function renderRatesCard() {
  const rates = state.data.market?.rates;
  const liq = state.data.market?.liquidity;
  const host = $("#ratesCard");
  if (!host) return;
  if (!rates) {
    host.innerHTML = `<div class="card-head"><div><p class="eyebrow">DISCOUNT RATE</p><h3>贴现率与流动性</h3></div></div><p class="chart-note">美国财政部收益率数据不可用。</p>`;
    return;
  }
  const rows = [
    ["10 年期美债", `${fmtNum(rates.tenYear, 2)}%`, fmtBps(rates.change10y3mBps, 0) + " / 3个月"],
    ["3 个月国库券", `${fmtNum(rates.threeMonth, 2)}%`, "短期无风险利率代理"],
    ["期限利差（10Y − 3M）", fmtBps(rates.slope * 100, 0), "曲线形态"],
    ["QQQ 20 日均成交额", fmtUsd(liq?.avgDollarVolume20d), "交易流动性代理"],
    ["20 日 / 60 日成交量比", fmtPct(liq?.volumeRatio20to60, 1, true), "量能变化"],
    ["Amihud 非流动性（×10⁹）", liq?.amihud20 != null ? liq.amihud20.toFixed(5) : "—", "20 日中位数"],
  ];
  host.innerHTML = `<div class="card-head"><div><p class="eyebrow">DISCOUNT RATE &amp; LIQUIDITY</p><h3>贴现率与流动性</h3></div></div>
    <div class="readings">${rows
      .map(
        ([label, value, sub]) =>
          `<div class="reading"><span>${esc(label)}<br>${esc(sub)}</span><b>${esc(value)}</b></div>`,
      )
      .join("")}</div>
    <p class="factor-formula">${esc(rates.note)}</p>`;
}

function renderMarket() {
  renderIndexChart();
  renderLiquidity();
  renderMarketKpis();
  renderMarketRisk();
  renderFactorCard();
  renderRatesCard();
  const source = $("#marketSources");
  if (source) {
    source.innerHTML = sourceFoot([
      "src-nasdaq-quote",
      "src-yahoo",
      "src-nqintel-official",
      "src-treasury",
    ]);
  }
}

/* --------------------------------------------------------------------------
   Companies
   -------------------------------------------------------------------------- */

function companyCikUrl(company) {
  return `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(
    company.cik,
  )}&type=10-K&dateb=&owner=include&count=40`;
}

function pctOrDash(value) {
  return Number.isFinite(value) ? fmtPct(value, 1) : "—";
}

function renderCompanyKpis() {
  const data = state.data;
  const agg = data.companies?.aggregate;
  const host = $("#companyKpis");
  if (!host || !agg) return;
  const cards = [
    {
      label: "样本合计市值",
      value: fmtUsd(agg.totalMarketCap),
      sub: `P/S ${fmtNum(agg.priceToSales, 1)}× · ${agg.count} 家`,
    },
    {
      label: "最新财年资本开支",
      value: fmtUsd(agg.totalCapex),
      sub: `占收入 ${fmtPct(agg.capexIntensity, 1)} · 占经营现金流 ${fmtPct(agg.capexToOcf, 1)}`,
    },
    {
      label: "披露研发费用",
      value: fmtUsd(agg.totalRnd),
      sub: `${agg.totalRndDisclosedCount} 家披露；亚马逊未单列`,
    },
    {
      label: "自由现金流合计",
      value: fmtUsd(agg.totalFcf),
      sub: `经营现金流 ${fmtUsd(agg.totalOcf)}`,
    },
    {
      label: "市值 HHI",
      value: fmtNum(agg.hhiMarketCap, 0),
      sub: `CR4 ${fmtPct(agg.cr4MarketCap, 1)} · 样本内`,
    },
    {
      label: "资本开支 CR4",
      value: fmtPct(agg.cr4Capex, 1),
      sub: `收入 CR4 ${fmtPct(agg.cr4Revenue, 1)}`,
    },
  ];
  host.innerHTML = cards
    .map(
      (card) =>
        `<div class="kpi-card"><div class="kpi-label">${esc(card.label)}</div><div class="kpi-value">${esc(
          card.value,
        )}</div><div class="kpi-sub">${esc(card.sub)}</div></div>`,
    )
    .join("");
}

function renderConcentration() {
  const host = $("#concentrationBar");
  const agg = state.data.companies?.aggregate;
  if (!host || !agg) return;
  const hhi = agg.hhiMarketCap;
  const position = Number.isFinite(hhi) ? clamp(hhi / 10000, 0, 1) * 100 : 0;
  host.innerHTML = `<div class="hhi-rail-wrap">
    <div class="hhi-rail">
      <div class="hhi-track">
        <div class="hhi-zone hhi-zone-1" style="flex:0 0 15%"></div>
        <div class="hhi-zone hhi-zone-2" style="flex:0 0 10%"></div>
        <div class="hhi-zone hhi-zone-3" style="flex:1"></div>
        <div class="hhi-marker" style="left:${position.toFixed(2)}%" data-label="HHI ${fmtNum(
          hhi,
          0,
        )}"></div>
      </div>
      <div class="hhi-labels"><span style="flex:0 0 15%">分散</span><span style="flex:0 0 10%">中度</span><span style="flex:1">高度</span></div>
      <p class="chart-note">HHI 阈值：&lt;1500 分散 · 1500–2500 中度 · &gt;2500 高度。它只看这八家样本内部的份额，不是 AI 全行业的集中度。</p>
    </div>
    <div class="concentration-side">
      <div class="concentration-stat"><span>市值 CR4</span><b>${fmtPct(
        agg.cr4MarketCap,
        1,
      )}</b><small>${esc(agg.top4.join(" · "))}</small></div>
      <div class="concentration-stat"><span>资本开支 CR4</span><b>${fmtPct(
        agg.cr4Capex,
        1,
      )}</b><small>投资更集中</small></div>
      <div class="concentration-stat"><span>收入 CR4</span><b>${fmtPct(
        agg.cr4Revenue,
        1,
      )}</b><small>财年截止日不一</small></div>
      <div class="concentration-stat"><span>EV / EBITDA</span><b>${fmtNum(
        agg.evToEbitda,
        1,
      )}×</b><small>混合财年合计</small></div>
    </div>
  </div>`;
}

function renderCompanyList() {
  const host = $("#companyList");
  const list = state.data.companies?.list || [];
  if (!host) return;
  if (!list.length) {
    host.innerHTML = `<div class="chart-empty">公司申报数据不可用</div>`;
    return;
  }
  if (!state.selectedTicker || !list.some((c) => c.ticker === state.selectedTicker)) {
    state.selectedTicker = list[0].ticker;
  }
  host.innerHTML = list
    .map(
      (company, index) =>
        `<button class="company-row ${
          company.ticker === state.selectedTicker ? "is-active" : ""
        }" type="button" role="tab" aria-selected="${
          company.ticker === state.selectedTicker
        }" aria-controls="companyDetail" data-company="${esc(company.ticker)}">
          <span class="company-row-rank">${String(index + 1).padStart(2, "0")}</span>
          <span class="company-row-name">${esc(company.zh)}<small>${esc(company.ticker)} · ${esc(
            company.role,
          )}</small></span>
          <span class="company-row-cap">${esc(fmtUsd(company.marketCap))}</span>
        </button>`,
    )
    .join("");
}

function meterRow(label, value, options = {}) {
  const width =
    Number.isFinite(value) && value > 0 ? clamp(value * 100, 0, 100) : 0;
  const red = Number.isFinite(value) && value < 0;
  const shown = Number.isFinite(value) ? fmtPct(value, 1) : "—";
  return `<div class="meter-row">
    <span class="meter-label">${esc(label)}</span>
    <div class="meter-track"><div class="meter-fill ${red || options.red ? "is-red" : ""}" style="width:${width.toFixed(
      1,
    )}%"></div></div>
    <span class="meter-value">${esc(shown)}</span>
  </div>`;
}

function renderCompanyDetail() {
  const host = $("#companyDetail");
  const list = state.data.companies?.list || [];
  const company = list.find((c) => c.ticker === state.selectedTicker) || list[0];
  if (!host) return;
  if (!company) {
    host.innerHTML = `<div class="chart-empty">暂无可显示的公司</div>`;
    return;
  }
  host.style.setProperty("--company-accent", company.color || "var(--red)");
  const fin = (label, value, sub = "") =>
    `<div class="detail-kpi"><span>${esc(label)}</span><b>${esc(value)}</b>${
      sub ? `<small>${esc(sub)}</small>` : ""
    }</div>`;
  const netDebtLabel = (v) => {
    if (!Number.isFinite(v)) return "—";
    return v < 0 ? `${fmtNum(v / 1e9, 1)} 十亿美元` : `${fmtNum(v / 1e9, 1)} 十亿美元`;
  };
  host.innerHTML = `
    <div class="company-detail-head">
      <div>
        <div class="company-title"><h3>${esc(company.zh)}</h3><span class="ticker">${esc(
          company.ticker,
        )}</span></div>
        <p class="company-role">${esc(company.role)} · ${esc(company.name)}</p>
        <p class="company-filing">FY${esc(company.fiscalYear)} · 截至 ${fmtDate(
          company.periodEnd,
        )} · ${esc(company.form)} · 提交于 ${fmtDate(company.filed)}</p>
      </div>
      <a class="company-sec-link" href="${esc(safeUrl(companyCikUrl(company)))}" target="_blank" rel="noopener noreferrer">SEC 10-K ↗</a>
    </div>
    <div class="detail-kpis">
      ${fin("市值", fmtUsd(company.marketCap), `收盘价 ${fmtNum(company.price, 2)} 美元`)}
      ${fin("年收入", fmtUsd(company.revenue))}
      ${fin("资本开支", fmtUsd(company.capex), `占收入 ${pctOrDash(company.capexIntensity)}`)}
      ${fin("研发费用", company.rnd == null ? "未披露" : fmtUsd(company.rnd), company.rnd == null ? "该公司 10-K 未单列" : `占收入 ${pctOrDash(company.rndIntensity)}`)}
      ${fin("经营现金流", fmtUsd(company.ocf))}
      ${fin("自由现金流", company.freeCashFlow == null ? "—" : fmtUsd(company.freeCashFlow), `FCF 利润率 ${pctOrDash(company.fcfMargin)}`)}
      ${fin("总债务", fmtUsd(company.debt), `债务/权益 ${pctOrDash(company.debtToEquity)}`)}
      ${fin(
        "净债务 / EBITDA",
        customerNetDebt(company),
        company.netDebt < 0 ? "净现金状态" : "EBITDA 为经营利润 + D&A",
      )}
      ${fin(
        "β vs 纳指100",
        fmtNum(company.betaNdx, 2),
        Number.isFinite(company.betaR2) ? `R² ${fmtNum(company.betaR2, 2)}` : "回归拟合度暂未重算",
      )}
    </div>
    <div class="meter-list">
      ${meterRow("毛利率", company.grossMargin)}
      ${meterRow("经营利润率", company.operatingMargin)}
      ${meterRow("净利率", company.netMargin)}
      ${meterRow("资本开支 / 收入", company.capexIntensity)}
      ${meterRow("研发 / 收入", company.rndIntensity)}
      ${meterRow("自由现金流 / 收入", company.fcfMargin)}
    </div>
    <p class="detail-foot">
      市值 = ${fmtDate(company.priceDate)} 收盘价 × 最新财年摊薄股本；股本来自 SEC XBRL。
      毛利率口径：${
        company.grossProfitBasis === "reported"
          ? "10-K 披露"
          : company.grossProfitBasis === "revenue_minus_cost"
            ? "收入 − 销售成本（公司未单列毛利）"
            : "未披露"
      }；D&A 口径：${
        company.daBasis === "reported"
          ? "披露的折旧摊销"
          : company.daBasis === "depreciation_plus_amortization"
            ? "折旧 + 无形资产摊销"
            : "未披露"
      }。各公司财年并不相同。净债务 = 总债务 − 现金及可识别为当期的短期投资；若短投未单列，净债务会被高估。
    </p>`;
}

function customerNetDebt(company) {
  if (!Number.isFinite(company.netDebtToEbitda)) return "—";
  const value = company.netDebtToEbitda;
  return `${fmtNum(value, 2)}×`;
}

function renderCompanies() {
  renderCompanyKpis();
  renderConcentration();
  renderCompanyList();
  renderCompanyDetail();
  const source = $("#companySources");
  if (source) source.innerHTML = sourceFoot(["src-sec", "src-yahoo", "src-nasdaq-quote"]);
}

/* --------------------------------------------------------------------------
   Tokens
   -------------------------------------------------------------------------- */

function renderTokens() {
  const data = state.data;
  const tokens = data.tokens;
  if (!tokens) return;
  const calls = tokens.calls || [];
  const latest = calls[calls.length - 1];
  const latestHost = $("#tokenLatest");
  if (latestHost && latest) {
    latestHost.innerHTML = `<strong>${esc(fmtTokens(latest.daily))}</strong><span>${esc(
      latest.label,
    )} · 日均</span>`;
  }
  const chartHost = $("#tokenChart");
  if (chartHost) {
    makeLineChart(chartHost, {
      width: 760,
      height: 350,
      yType: "log",
      yDomain: [1e11, 1e15],
      yTicks: [
        { value: 1e11, label: "1,000 亿" },
        { value: 1e12, label: "1 万亿" },
        { value: 1e13, label: "10 万亿" },
        { value: 1e14, label: "100 万亿" },
        { value: 1e15, label: "1,000 万亿" },
      ],
      series: [
        {
          name: "日均词元调用量",
          style: "2",
          points: calls.map((c) => ({
            date: c.chartDate || c.date,
            value: c.daily,
            note: c.note,
          })),
          area: true,
        },
      ],
      yLabel: "日均调用量 · 对数刻度",
      formatYTick: (value, tick) => tick?.label || fmtTokens(value),
      formatTipValue: (value) => `${fmtTokens(value)} / 日`,
      lastValueLabel: (value) => fmtTokens(value),
      ariaLabel: "全国日均词元调用量，对数刻度，从 2024 年初到 2026 年 6 月",
    });
  }
  const legend = $("#tokenLegend");
  if (legend) {
    legend.innerHTML = `<span class="legend-item"><span class="legend-swatch legend-swatch-2"></span>日均调用量</span><span class="legend-item" style="color:var(--muted)">纵向为对数刻度，同一段高度代表相同倍数</span>`;
  }

  const growthHost = $("#tokenGrowth");
  if (growthHost) {
    const growth = tokens.growth || {};
    const rows = [
      ["较 2024 年初", `${fmtNum(growth.from2024To2026, 0)}×`, "从 1,000 亿到 500 万亿"],
      ["较 2025 年末", `${fmtNum(growth.from2025EndTo2026Jun, 1)}×`, "约 100 万亿 → 约 500 万亿"],
      ["2026.03 → 06", `${fmtNum(growth.from2026MarTo2026Jun, 1)}×`, "三个月内的跃升"],
    ];
    growthHost.innerHTML = rows
      .map(
        ([label, value, sub]) =>
          `<div class="stat-row"><span>${esc(label)}<br>${esc(sub)}</span><b>${esc(value)}</b></div>`,
      )
      .join("");
  }
  const annualHost = $("#tokenAnnual");
  if (annualHost && tokens.annual2025) {
    annualHost.innerHTML = `<p class="eyebrow">THE 2025 BILL</p><h3>2025 年全年账单</h3>
      <div class="annual-figure">${esc(tokens.annual2025.label)}<small>词元</small></div>
      <p class="chart-note">折合日均约 ${esc(fmtTokens(tokens.annual2025.avgDaily))} / 日。</p>
      <div class="check-line"><i></i><span>${esc(tokens.annual2025.check.detail)}</span></div>`;
  }

  const priceHost = $("#priceRulers");
  if (priceHost) {
    const p = tokens.prices;
    priceHost.innerHTML = `
      <article class="price-card">
        <div class="price-card-label">中国 · 新模型标价（2026）</div>
        <div class="price-card-value">${fmtNum(p.domestic2026Cny, 2)}<small>元 / 百万词元</small></div>
        <div class="price-card-meta"><span class="up">${fmtPct(p.domesticChange, 1, true)}</span> 较 2025 下半年的 ${fmtNum(
          p.domestic2025H2Cny,
          2,
        )} 元</div>
        <div class="price-card-note">信通院“归一化均价”，衡量当期新模型的标价，不等于市场实际支付价。</div>
      </article>
      <article class="price-card">
        <div class="price-card-label">国外 · 典型模型（2026）</div>
        <div class="price-card-value">${fmtNum(p.foreign2026Cny, 1)}<small>元 / 百万词元</small></div>
        <div class="price-card-meta">是国内的 <b>${fmtNum(p.foreignDomesticRatio, 1)}×</b></div>
        <div class="price-card-note">同报告口径，用于看相对价差；不同模型的能力与上下文长度不同，不能简单再相减。</div>
      </article>
      <article class="price-card">
        <div class="price-card-label">全球 · 实际支付价（2026.09）</div>
        <div class="price-card-value">${fmtNum(p.globalActualSepUsd, 2)}<small>美元 / 百万词元</small></div>
        <div class="price-card-meta"><span class="down">${fmtPct(p.globalActualChange, 1, true)}</span> 较 2026 年 5 月的 ${fmtNum(
          p.globalActualMayUsd,
          2,
        )} 美元</div>
        <div class="price-card-note">Silicon Data 按真实用量加权的支付价，与“标价”不是同一把尺子。</div>
      </article>`;
  }
  const priceNote = $("#priceNote");
  if (priceNote) priceNote.textContent = tokens.priceNote;
  const source = $("#tokenSources");
  if (source) {
    source.innerHTML = sourceFoot([
      "src-nda-tokens-2025",
      "src-caict-2026",
      "src-gmw-tokens",
      "src-paper-price",
    ]);
  }
}

/* --------------------------------------------------------------------------
   Relay
   -------------------------------------------------------------------------- */

function renderRelay() {
  const relay = state.data.relay;
  if (!relay) return;
  const jv = relay.jvlang;
  const fb = relay.folkbench;
  const kpiHost = $("#relayKpis");
  if (kpiHost) {
    const cards = [];
    if (jv) {
      cards.push({
        label: "被监测中转站",
        value: fmtNum(jv.total, 0),
        sub: `Jvlang · ${fmtDate(jv.day)} · 可观测下界`,
      });
      cards.push({
        label: "稳定在线",
        value: fmtNum(jv.counts.stable, 0),
        sub: `${fmtPct(jv.stableShare)} · Wilson ${fmtPct(jv.stableWilson.low, 1)}–${fmtPct(
          jv.stableWilson.high,
          1,
        )}`,
      });
      cards.push({
        label: "连续失联预警",
        value: fmtNum(jv.counts.suspectedRunaway, 0),
        sub: "不等于已确认跑路；单次失联≠弃站",
      });
    }
    if (fb) {
      cards.push({
        label: "API 中位倍率",
        value: `${fmtNum(fb.multiplierMedian, 2)}×`,
        sub: `样本 n=${fb.multiplierN} · Bootstrap ${fmtNum(fb.multiplierBootstrapCI?.low, 2)}–${fmtNum(
          fb.multiplierBootstrapCI?.high,
          2,
        )}×`,
      });
    }
    kpiHost.innerHTML = cards
      .map(
        (c) =>
          `<div class="kpi-card"><div class="kpi-label">${esc(c.label)}</div><div class="kpi-value">${esc(
            c.value,
          )}</div><div class="kpi-sub">${esc(c.sub)}</div></div>`,
      )
      .join("");
  }

  const ladderHost = $("#relayLadder");
  if (ladderHost) {
    const ladder = relay.ladder || [];
    const max = Math.max(1, ...ladder.map((x) => Number(x.count) || 0));
    ladderHost.innerHTML = ladder
      .map(
        (row) =>
          `<div class="ladder-row">
            <div class="ladder-label">${esc(row.label)}<small>${esc(row.scope)}</small></div>
            <div class="ladder-track"><div class="ladder-fill" style="width:${((row.count / max) * 100).toFixed(
              1,
            )}%"></div></div>
            <div class="ladder-count">${fmtNum(row.count, 0)}</div>
            <div class="ladder-note">${esc(row.note)}</div>
          </div>`,
      )
      .join("");
  }

  const multHost = $("#multiplierCard");
  if (multHost && fb) {
    const hist = fb.multiplierHistogram || [];
    const maxCount = Math.max(1, ...hist.map((b) => b.count));
    multHost.innerHTML = `<div class="card-head"><div><p class="eyebrow">PUBLISHED API RATE</p><h3>价格倍率分布</h3></div><span class="badge badge-pass">公开报价</span></div>
      <div class="histogram">${hist
        .map(
          (bin) =>
            `<div class="hist-col"><div class="hist-value">${bin.count}</div><div class="hist-bar" style="height:${Math.max(
              4,
              (bin.count / maxCount) * 170,
            ).toFixed(0)}px"></div><div class="hist-label">${esc(bin.label)}</div></div>`,
        )
        .join("")}</div>
      <div class="hist-summary"><span>中位 <b>${fmtNum(fb.multiplierMedian, 2)}×</b></span><span>IQR ${fmtNum(
        fb.multiplierQ1,
        2,
      )}–${fmtNum(fb.multiplierQ3, 2)}×</span><span>范围 ${fmtNum(fb.multiplierMin, 2)}–${fmtNum(
        fb.multiplierMax,
        2,
      )}×</span></div>
      <p class="chart-note">倍率 = 站点报价 ÷ 官方价（官方价 = 1×）。样本为 Folkbench 中可解析的公开倍率；未按成交量或模型重要性加权，且站点并非随机抽样。</p>`;
  }

  const securityHost = $("#securityCard");
  if (securityHost && fb) {
    const hist = fb.securityHistogram || {};
    const total = fb.total || 1;
    const segments = [
      { key: "0", label: "0 级", cls: "security-seg-0", count: hist["0"] || 0 },
      { key: "2", label: "2 级", cls: "security-seg-2", count: hist["2"] || 0 },
      { key: "3", label: "3 级", cls: "security-seg-3", count: hist["3"] || 0 },
      { key: "4", label: "4 级", cls: "security-seg-4", count: hist["4"] || 0 },
      { key: "unknown", label: "未评级", cls: "security-seg-unknown", count: hist.unknown || 0 },
    ].filter((s) => s.count > 0);
    const known = fb.securityKnown || 1;
    const zero = hist["0"] || 0;
    securityHost.innerHTML = `<div class="card-head"><div><p class="eyebrow">DATA-SECURITY LEVELS</p><h3>数据安全等级</h3></div><span class="badge badge-tension">目录披露</span></div>
      <div class="security-bar">${segments
        .map(
          (s) =>
            `<div class="security-seg ${s.cls}" style="width:${((s.count / total) * 100).toFixed(1)}%" title="${s.label}：${s.count} 家"></div>`,
        )
        .join("")}</div>
      <div class="security-legend">${segments
        .map(
          (s) =>
            `<span><i class="${s.key === "0" ? "zero" : s.key === "4" ? "good" : s.key === "unknown" ? "gray" : "gold"}"></i>${s.label} ${s.count}</span>`,
        )
        .join("")}</div>
      <div class="security-callout"><div><b>${fmtPct(zero / known, 1)}</b><span>已评级站点中，数据安全等级为 0 级<br>${zero} / ${known} 家</span></div><small>0 级通常意味着页面缺少<br>可核对的企业主体与售后信息</small></div>
      <p class="chart-note">等级按 Folkbench 数据安全榜口径；仅收录站点没有评级，因此未纳入“已评级”分母。等级越低，能核对的运营主体与售后信息越少。</p>`;
  }

  const aitrustHost = $("#aitrustCard");
  if (aitrustHost) {
    const a = relay.aitrust;
    aitrustHost.innerHTML = `<div class="card-head"><div><p class="eyebrow">BLACK-BOX ASSESSMENT · ${esc(
      a.date,
    )}</p><h3>模型真实性与可用性</h3></div><span class="badge badge-tension">固定样本</span></div>
      <div class="risk-grid">
        <div class="risk-cell"><span>至少一项真实性异常的站点</span><b>${a.sitesWithAuthenticityAnomaly}<small>/ ${a.sitesTested}</small></b><small>${fmtPct(
          a.sitesWithAuthenticityAnomaly / a.sitesTested,
          0,
        )} 的受测站点；涉及 296 个模型—站点组合</small></div>
        <div class="risk-cell"><span>出现不可用组合的站点</span><b>${a.sitesWithUnavailable}<small>/ ${a.sitesTested}</small></b><small>${a.unavailableCombos} / ${
          a.modelSiteCombos
        } 个组合不可用</small></div>
        <div class="risk-cell"><span>隐藏指令注入（组合）</span><b>${a.hiddenInjectionCombos}<small>/${a.modelSiteCombos}</small></b><small>${fmtPct(
          a.hiddenInjectionPct,
          1,
        )} 的组合</small></div>
        <div class="risk-cell"><span>明显延迟异常（组合）</span><b>${a.latencyAnomalyCombos}<small>/${a.modelSiteCombos}</small></b><small>${fmtPct(
          a.latencyAnomalyPct,
          1,
        )} 的组合</small></div>
      </div>
      <p class="chart-note">这是 2026 年 9 月的 100 站黑盒样本，不是 2026 年 12 月的全网结论；“未发现异常”也不等于安全。</p>`;
  }

  const teaserHost = $("#relayMarginTeaser");
  const margins = state.data.margins;
  if (teaserHost && margins) {
    teaserHost.innerHTML = `<div class="card-head"><div><p class="eyebrow">A TENSION IN THE LEDGER</p><h3>利润率的水位</h3></div></div>
      <div class="relay-equation">按样本中位价 ${fmtNum(
        margins.medianMultiplier,
        2,
      )}×，若个案毛利率 ${fmtPct(margins.reported.grossMargin, 0)} 成立，<br>隐含上游成本上限 = <strong>${fmtPct(
        margins.impliedCostCeiling,
        1,
      )} 官方价</strong>。</div>
      <p class="chart-note">如果正规批发价是官方价的 50%–70%，这个成本上限本身就已不可持续。把个案与样本放在一起，我们得到的不是一个“行业利润率”，而是一个需要解释的张力。</p>
      <p style="margin-top:18px"><a class="button" href="#margin">去读利润与吞吐 ↓</a></p>`;
  }
  const note = $("#relayNote");
  if (note) note.textContent = relay.note;
  const source = $("#relaySources");
  if (source) {
    source.innerHTML = sourceFoot([
      "src-jvlang",
      "src-jvlang-history",
      "src-folkbench",
      "src-lmspeed",
      "src-aitrust",
    ]);
  }
}

/* --------------------------------------------------------------------------
   Margins / scenario
   -------------------------------------------------------------------------- */

function renderMargins() {
  const data = state.data;
  const margins = data.margins;
  const host = $("#marginEvidence");
  if (!host || !margins) return;
  const grossMargin = margins.reported.grossMargin;
  const med = margins.medianMultiplier;
  host.innerHTML = `<div class="card-head"><div><p class="eyebrow">TWO LEDGERS, ONE TRADE</p><h3>两本账，同一笔生意</h3></div><span class="badge badge-tension">证据张力</span></div>
    <div class="evidence-ledger">
      <div class="evidence-side"><span>个案 · 投资人观察</span><b class="red">${fmtCny(
        margins.reported.monthlyGmvCny,
      )}<small style="font-size:13px"> / 月</small></b><small>月流水；报道给出的毛利率 “几乎 50%”。出处为匿名投资人，不是审计数字。</small></div>
      <div class="evidence-side"><span>样本 · Folkbench 公开倍率</span><b>${fmtNum(
        med,
        2,
      )}×<small style="font-size:13px"> 官方价</small></b><small>中位数；${
        margins.medianMultiplier != null
          ? `n=${data.relay.folkbench.multiplierN}，Bootstrap 95% CI ${fmtNum(
              data.relay.folkbench.multiplierBootstrapCI?.low,
              2,
            )}–${fmtNum(data.relay.folkbench.multiplierBootstrapCI?.high, 2)}×`
          : ""
      }</small></div>
    </div>
    <div class="margin-formula">
      <p class="eyebrow">THE ARITHMETIC</p>
      <p>隐含上游成本上限 = ${fmtNum(med, 2)}× × (1 − ${fmtPct(grossMargin, 0)}) = <strong>${fmtPct(
        margins.impliedCostCeiling,
        1,
      )} 官方价</strong></p>
      <p>若正规批发成本为 50%–70%：毛利率 = 1 − 成本倍率 ÷ 售价倍率 = <strong>${fmtPct(
        margins.wholesaleScenario.marginAtHighCost,
        0,
      )} 至 ${fmtPct(margins.wholesaleScenario.marginAtLowCost, 0)}</strong></p>
    </div>
    <p class="chart-note">${esc(margins.priceWar.note)} 负毛利是压力测试的结果，不是对具体站点的指控；它只说明“50% 毛利”和“中位低价”不能由同一套正规批发成本同时解释。</p>`;

  const caveat = $("#marginCaveat");
  if (caveat) {
    caveat.innerHTML = `<div class="card-head"><div><p class="eyebrow">WHAT THIS IS NOT</p><h3>这不是定罪</h3></div></div>
      <div class="margin-caveat-list">
        <div class="margin-caveat-item"><b>01 · 倍率不是毛利率</b><span>倍率对应具体模型与分组，且未必按收入加权；“1 − 批发/售价”是压力测试，不是已实现利润。</span></div>
        <div class="margin-caveat-item"><b>02 · 样本不是总体</b><span>公开报价的站点才可被观察；不公开价格、只做私域或已失联的站点可能系统性缺席。</span></div>
        <div class="margin-caveat-item"><b>03 · 成本不只有上游</b><span>支付通道、坏账、客服、合规、获客与账号维护都可能吞掉毛利，报道本身也提到合规会挤压利润。</span></div>
        <div class="margin-caveat-item"><b>04 · 渠道与法律风险</b><span>账号池拆分、逆向接口与数据转售可能违反上游条款；这些风险没有被计入上面的毛算式。</span></div>
        <div class="margin-caveat-item"><b>05 · 个案不是平均</b><span>“月流水 500 万”和“毛利率近 50%”来自同一个投资人观察；我们没有把它当作行业均值，也没有给出行业净利率。</span></div>
      </div>`;
  }
  renderScenarioControls();
  renderScenarioOutputs();
  const source = $("#marginSources");
  if (source) source.innerHTML = sourceFoot(["src-profit-report", "src-folkbench"]);
}

function fmtScenarioValue(key, value) {
  const param = SCENARIO_PARAMS.find((p) => p.key === key);
  return param ? param.format(value) : String(value);
}

function renderScenarioControls() {
  const host = $("#scenarioControls");
  if (!host) return;
  const controls = SCENARIO_PARAMS.map((param) => {
    const value = state.scenario[param.key];
    return `<div class="calc-control">
      <div class="calc-control-head"><label for="scenario-${param.key}">${esc(
        param.label,
      )}</label><output class="calc-control-value" for="scenario-${param.key}" data-value-for="${
        param.key
      }">${esc(fmtScenarioValue(param.key, value))}</output></div>
      <input id="scenario-${param.key}" data-param="${param.key}" type="range" min="${param.min}" max="${
        param.max
      }" step="${param.step}" value="${value}" aria-label="${esc(param.label)}" />
      <div class="calc-control-note">${esc(param.note)}</div>
    </div>`;
  }).join("");
  host.innerHTML = `${controls}
    <div class="preset-row" role="group" aria-label="情景预设">
      <button type="button" class="preset-btn" data-preset="conservative">保守</button>
      <button type="button" class="preset-btn" data-preset="base">基准</button>
      <button type="button" class="preset-btn" data-preset="expansion">扩张</button>
    </div>`;
  markActivePreset();
}

function markActivePreset() {
  const buttons = $$("[data-preset]");
  for (const button of buttons) {
    const preset = SCENARIO_PRESETS[button.dataset.preset];
    if (!preset) continue;
    const matches = SCENARIO_PARAMS.every(
      (param) => Number(state.scenario[param.key]) === Number(preset[param.key]),
    );
    button.classList.toggle("is-active", matches);
  }
}

function scenarioOutputs() {
  const data = state.data;
  const margins = data?.margins;
  const stable = data?.relay?.jvlang?.counts?.stable ?? 0;
  const top = margins?.reported?.monthlyGmvCny ?? 0;
  const s = state.scenario;
  const active = Math.max(1, Math.round(stable * s.monetizedShare));
  const others = Math.max(0, active - 1);
  const monthly = top + others * s.medianGmv * s.tailFactor;
  const annual = monthly * 12;
  const grossProfit = annual * s.grossMargin;
  const opex = annual * s.opexRatio;
  const operatingProfit = grossProfit - opex;
  const topShare = monthly > 0 ? top / monthly : null;
  const annualTokens = annual / 13.46 * 1e6;
  const jobsLow = data?.labor?.china?.directJobs?.low ?? null;
  const jobsHigh = data?.labor?.china?.directJobs?.high ?? null;
  return {
    stable,
    active,
    monthly,
    annual,
    grossProfit,
    opex,
    operatingProfit,
    topShare,
    annualTokens,
    jobsLow,
    jobsHigh,
  };
}

function renderScenarioOutputs() {
  const host = $("#scenarioOutputs");
  if (!host) return;
  const outputs = scenarioOutputs();
  const data = state.data;
  const margins = data?.margins;
  if (!margins) {
    host.innerHTML = `<div class="chart-empty">缺少利润与站点数据</div>`;
    return;
  }
  const tokenDaily = outputs.annualTokens / 365;
  host.innerHTML = `
    <div class="output-cell"><span>年化 GMV</span><b>${esc(fmtCny(outputs.annual))}</b><small>月均 ${esc(
      fmtCny(outputs.monthly),
    )} · 活跃站 ${outputs.active} / ${outputs.stable}</small></div>
    <div class="output-cell"><span>年毛利润</span><b class="green">${esc(
      fmtCny(outputs.grossProfit),
    )}</b><small>假设毛利率 ${fmtPct(state.scenario.grossMargin, 0)}</small></div>
    <div class="output-cell"><span>年经营利润</span><b class="${
      outputs.operatingProfit < 0 ? "red" : "green"
    }">${esc(fmtCny(outputs.operatingProfit))}</b><small>期间费用率 ${fmtPct(
      state.scenario.opexRatio,
      0,
    )}</small></div>
    <div class="output-cell"><span>头部样本占行业 GMV</span><b class="red">${fmtPct(
      outputs.topShare,
      1,
    )}</b><small>单站 ${esc(fmtCny(margins.reported.monthlyGmvCny))} / 月</small></div>
    <div class="calc-output-wide">
      名义词元吞吐（按 ${fmtNum(13.46, 2)} 元/百万词元折算）：<b>${esc(fmtTokens(outputs.annualTokens))} / 年</b> ·
      约 ${esc(fmtTokens(tokenDaily))} / 日。直接就业情景：<b>${
        Number.isFinite(outputs.jobsLow) ? fmtNum(outputs.jobsLow, 0) : "—"
      }–${Number.isFinite(outputs.jobsHigh) ? fmtNum(outputs.jobsHigh, 0) : "—"} 人</b>。
      <br>这只是账面折算：中转站常转售境外模型，均价、税负与真实成交价都不同于全国 13.46 元的标价口径。
    </div>`;
  const footnote = $("#scenarioFootnote");
  if (footnote) {
    footnote.textContent = `模型：年 GMV = [头部单站 500 万元 + (活跃站数 − 1) × 中位月 GMV × 长尾倍数] × 12；活跃站数 = ${outputs.stable} 个稳定站 × 经营比例。头部数值来自单一报道，稳定站数来自 Jvlang；其余参数由你调节。这不是预测，也不是抽样推断。`;
  }
}

/* --------------------------------------------------------------------------
   Labor
   -------------------------------------------------------------------------- */

function renderLabor() {
  const labor = state.data.labor;
  if (!labor) return;
  const china = labor.china;
  const chinaHost = $("#chinaLabor");
  if (chinaHost && china) {
    chinaHost.innerHTML = `<div class="card-head"><div><p class="eyebrow">CHINA · 5TH ECONOMIC CENSUS</p><h3>普查里的信息业</h3></div><span class="badge badge-scope">2023 年末</span></div>
      <div class="china-figures">
        <div class="china-figure"><span>信息传输、软件和信息技术服务业<br>企业法人单位从业人员</span><b>${fmtNum(
          china.infoSectorEnterprisesWan,
          1,
        )}<small>万人</small></b><small>较 2018 年末 <em>+${fmtNum(
          china.infoSectorGrowth2018Pct,
          1,
        )}%</em></small></div>
        <div class="china-figure"><span>企业法人单位数</span><b>${fmtNum(
          china.infoSectorLegalEntitiesWan,
          1,
        )}<small>万个</small></b><small>同口径增长 <em>+${fmtNum(
          china.legalEntityGrowth2018Pct,
          1,
        )}%</em></small></div>
      </div>
      <div class="wage-list">
        <div class="wage-row"><span>城镇非私营单位 · 年平均工资</span><b>${fmtNum(
          china.nonPrivateAvgWage2025Cny,
          0,
        )} 元 <em>+${fmtNum(china.nonPrivateAvgWageGrowth2025Pct, 1)}%</em></b></div>
        <div class="wage-row"><span>城镇私营单位 · 年平均工资</span><b>${fmtNum(
          china.privateAvgWage2025Cny,
          0,
        )} 元 <em>+${fmtNum(china.privateAvgWageGrowth2025Pct, 1)}%</em></b></div>
      </div>
      <p class="chart-note">全国经济普查与工资统计来自国家统计局。工资名义增速未扣除价格因素；“企业法人单位从业人员”不是全社会就业人数。</p>`;
  }

  const info = labor.bls?.series?.find((s) => s.id === "CES5000000001");
  const computer = labor.bls?.series?.find((s) => s.id === "CES6054150001");
  const privateSeries = labor.bls?.series?.find((s) => s.id === "CES0500000001");
  const chartHost = $("#blsChart");
  if (chartHost) {
    const series = [
      {
        name: "信息业",
        style: "1",
        points: (info?.history || []).map((p) => ({ date: p.date, value: p.value })),
      },
      {
        name: "计算机系统设计及相关服务",
        style: "3",
        points: (computer?.history || []).map((p) => ({ date: p.date, value: p.value })),
      },
    ];
    makeLineChart(chartHost, {
      width: 760,
      height: 320,
      series,
      formatYTick: (value) => fmtNum(value, 0),
      formatTipValue: (value) => `${fmtNum(value, 0)} 千人`,
      yLabel: "千人 · 季调",
      ariaLabel: "美国信息业与计算机系统设计就业人数，近 24 个月",
    });
  }
  const legend = $("#blsLegend");
  if (legend) {
    legend.innerHTML = `<span class="legend-item"><span class="legend-swatch"></span>信息业</span><span class="legend-item"><span class="legend-swatch legend-swatch-3"></span>计算机系统设计及相关服务</span>`;
  }
  const statsHost = $("#blsStats");
  if (statsHost) {
    statsHost.innerHTML = `
      <div class="stat-strip-cell"><span>信息业 · ${esc(info?.latestDate || "—")}</span><b>${fmtNum(
        info?.latestThousands,
        0,
      )} 千人</b><small>同比 ${fmtPct(info?.yoy, 1, true)}</small></div>
      <div class="stat-strip-cell"><span>计算机系统设计 · ${esc(
        computer?.latestDate || "—",
      )}</span><b>${fmtNum(computer?.latestThousands, 0)} 千人</b><small>同比 ${fmtPct(
        computer?.yoy,
        1,
        true,
      )}</small></div>
      <div class="stat-strip-cell"><span>信息业占私营就业</span><b>${fmtPct(
        labor.bls?.infoShareOfPrivate,
        2,
      )}</b><small>总私营部门 ${fmtNum(privateSeries?.latestThousands, 0)} 千人</small></div>`;
  }

  const jobsHost = $("#directJobs");
  const jobs = china?.directJobs;
  if (jobsHost && jobs) {
    const maxScale = 2000;
    const low = clamp(((jobs.low || 0) / maxScale) * 100, 0, 100);
    const high = clamp(((jobs.high || 0) / maxScale) * 100, 0, 100);
    jobsHost.innerHTML = `<div class="card-head"><div><p class="eyebrow">DIRECT JOBS · SCENARIO</p><h3>中转站的直接就业</h3></div><span class="badge badge-scope">按 1–5 人 / 稳定站</span></div>
      <div class="jobs-band">
        <div>
          <div class="jobs-figure">${fmtNum(jobs.low, 0)}–${fmtNum(jobs.high, 0)}<small>人</small></div>
          <div class="jobs-bar"><div class="jobs-bar-fill" style="left:${low.toFixed(1)}%;width:${Math.max(
            1,
            high - low,
          ).toFixed(1)}%"></div><div class="jobs-bar-label">0 — 2,000 人</div></div>
          <p class="jobs-note">按 ${fmtNum(jobs.perStableMin, 0)}–${fmtNum(
            jobs.perStableMax,
            0,
          )} 名直接从业者 / 稳定在线站估算；来自 ${fmtNum(
            state.data.relay?.jvlang?.counts?.stable,
            0,
          )} 个稳定站。${esc(jobs.note)}</p>
        </div>
        <div class="jobs-context"><b>${fmtPct(jobs.shareOfCensus.low, 4)}–${fmtPct(
          jobs.shareOfCensus.high,
          3,
        )}<small> · 占信息业普查从业人口</small></b><span>对比 ${fmtNum(
          china.infoSectorEnterprisesWan,
          1,
        )} 万人。这个比例很小，但它是“直接就业”口径，不含外包号池、支付、上游供应商与平台员工。</span></div>
      </div>`;
  }
  const source = $("#laborSources");
  if (source) {
    source.innerHTML = sourceFoot(["src-bls", "src-nbs-census", "src-nbs-wage", "src-jvlang"]);
  }
}

/* --------------------------------------------------------------------------
   Methods, validation, sources
   -------------------------------------------------------------------------- */

function renderMethodSummary() {
  const data = state.data;
  const host = $("#methodSummary");
  if (!host) return;
  const counts = { pass: 0, tension: 0, scope: 0, single: 0 };
  for (const item of data.validation || []) {
    counts[item.verdict] = (counts[item.verdict] || 0) + 1;
  }
  const failures = data.meta?.failures?.length || 0;
  const cached = (data.sources || []).filter((s) => s.status === "cached").length;
  host.innerHTML = `
    <div class="summary-cell"><span>交叉验证通过</span><b>${counts.pass}</b><small>多源数值一致</small></div>
    <div class="summary-cell"><span>证据张力</span><b>${counts.tension}</b><small>口径可解释但尚未统一</small></div>
    <div class="summary-cell"><span>口径差异</span><b>${counts.scope}</b><small>不可相加，不可硬比</small></div>
    <div class="summary-cell"><span>来源条目</span><b>${(data.sources || []).length}</b><small>${
      cached
        ? `${cached} 个来源为缓存恢复`
        : failures
          ? `本次刷新有 ${failures} 项异常`
          : "本次刷新无来源异常"
    }</small></div>`;
}

function renderValidation() {
  const host = $("#validationList");
  const list = state.data.validation || [];
  if (!host) return;
  host.innerHTML = list
    .map((item) => {
      const v = VERDICT[item.verdict] || VERDICT.scope;
      return `<div class="validation-row">
        <div class="validation-main">
          <span class="validation-section">${esc(item.section)}</span><h4>${esc(item.title)}</h4>
          <p class="validation-detail">${esc(item.detail)}</p>
        </div>
        <div class="validation-sources"><div><b>A</b>${esc(item.sourceA)}</div><div><b>B</b>${esc(
          item.sourceB,
        )}</div></div>
        <div class="validation-result">
          <span class="verdict ${v.cls}">${v.label}</span>
          <p class="validation-metric">${esc(item.metric)}</p>
        </div>
      </div>`;
    })
    .join("");
}

function renderSources() {
  const host = $("#sourcesList");
  const sources = state.data.sources || [];
  if (!host) return;
  const groups = [];
  for (const source of sources) {
    let group = groups.find((g) => g.category === source.category);
    if (!group) {
      group = { category: source.category, items: [] };
      groups.push(group);
    }
    group.items.push(source);
  }
  groups.sort((a, b) => {
    const ia = CATEGORY_ORDER.indexOf(a.category);
    const ib = CATEGORY_ORDER.indexOf(b.category);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  host.innerHTML = groups
    .map((group) => {
      const cards = group.items
        .map((source) => {
          const warning = source.status && !["ok", "cached"].includes(source.status);
          const dateText =
            source.date === "live"
              ? source.retrievedAt
                ? `抓取于 ${fmtDateTime(source.retrievedAt)}`
                : "实时抓取"
              : fmtPublicDate(source.date);
          const statusText =
            source.status === "ok"
              ? "已抓取"
              : source.status === "partial"
                ? "部分抓取"
                : source.status === "cached"
                  ? "缓存恢复"
                  : source.status === "error"
                    ? "抓取失败"
                    : dateText;
          return `<article class="source-card">
            <div class="source-card-top">
              <a href="${esc(safeUrl(source.url))}" target="_blank" rel="noopener noreferrer">
                <span class="source-card-title">${esc(source.title)}</span>
              </a>
              <span class="source-status ${warning ? "is-warn" : ""} ${
                source.status === "cached" ? "is-cached" : ""
              }">${esc(
                source.status ? statusText : "公开报告",
              )}</span>
            </div>
            <div class="source-card-meta">${esc(source.publisher || "")} · ${esc(
              source.date === "live" ? dateText : `${fmtPublicDate(source.date)}${source.retrievedAt ? ` · ${fmtDateTime(source.retrievedAt)}` : ""}`,
            )}</div>
            <p class="source-card-note">${esc(source.note || "")}</p>
          </article>`;
        })
        .join("");
      return `<details class="source-group" open>
        <summary><span>${esc(CATEGORY_LABEL[group.category] || group.category)}</span><span class="source-group-count">${group.items.length} 条</span></summary>
        <div class="source-grid">${cards}</div>
      </details>`;
    })
    .join("");
}

function renderMethod() {
  renderMethodSummary();
  renderValidation();
  renderSources();
}

/* --------------------------------------------------------------------------
   All + events + boot
   -------------------------------------------------------------------------- */

function renderAll() {
  const data = state.data;
  if (!data) return;
  state.sourceById = new Map((data.sources || []).map((s) => [s.id, s]));
  renderMeta();
  renderHero();
  renderMarket();
  renderCompanies();
  renderTokens();
  renderRelay();
  renderMargins();
  renderLabor();
  renderMethod();
  state.lastChartWidth = $("#indexChart")?.clientWidth || 0;
}

function redrawChartsIfWidthChanged() {
  if (!state.data) return;
  const host = $("#indexChart");
  const width = host?.clientWidth || 0;
  if (!width || width === state.lastChartWidth) return;
  state.lastChartWidth = width;
  renderIndexChart();
  renderTokens();
  renderLabor();
}

async function loadSnapshot({ quiet = false } = {}) {
  if (!quiet) setLive("读取中", true);
  try {
    const response = await fetch("/api/overview", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.data = await response.json();
    if (!state.selectedTicker) state.selectedTicker = state.data.companies?.list?.[0]?.ticker || null;
    renderAll();
    setLive(
      state.data.meta.recovery
        ? "缓存恢复"
        : state.data.meta.failures?.length
          ? `部分数据 · ${state.data.meta.failures.length}`
          : "已核对",
      false,
    );
  } catch (err) {
    setLive("读取失败", false);
    if (!quiet) {
      showToast(`无法读取快照：${err.message}. 请确认本地服务正在运行。`, "error", 9000);
      const lede = $("#heroLede");
      if (lede) lede.textContent = "数据尚未到达。请检查服务是否运行，或稍后点击“取新数据”。";
      const takeaways = $("#heroTakeaways");
      if (takeaways) takeaways.innerHTML = `<p class="loading-line">没有连接到本地数据服务。</p>`;
    }
  }
}

function bindEvents() {
  const refresh = $("#refreshBtn");
  if (refresh) refresh.addEventListener("click", refreshData);
  const theme = $("#themeBtn");
  if (theme) theme.addEventListener("click", toggleTheme);
  window.addEventListener("scroll", updateScrollProgress, { passive: true });
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    updateScrollProgress();
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(redrawChartsIfWidthChanged, 160);
  });

  const periods = $("#indexPeriods");
  if (periods) {
    periods.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-period]");
      if (!button) return;
      state.indexPeriod = button.dataset.period;
      renderIndexChart();
    });
  }

  const companyList = $("#companyList");
  if (companyList) {
    companyList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-company]");
      if (!button) return;
      state.selectedTicker = button.dataset.company;
      $$(".company-row", companyList).forEach((row) => {
        const active = row.dataset.company === state.selectedTicker;
        row.classList.toggle("is-active", active);
        row.setAttribute("aria-selected", String(active));
      });
      renderCompanyDetail();
    });
  }

  const controls = $("#scenarioControls");
  if (controls) {
    controls.addEventListener("input", (event) => {
      const input = event.target.closest("input[data-param]");
      if (!input) return;
      const key = input.dataset.param;
      state.scenario[key] = Number(input.value);
      const output = controls.querySelector(`[data-value-for="${key}"]`);
      if (output) output.textContent = fmtScenarioValue(key, state.scenario[key]);
      markActivePreset();
      renderScenarioOutputs();
    });
    controls.addEventListener("click", (event) => {
      const button = event.target.closest("[data-preset]");
      if (!button) return;
      const preset = SCENARIO_PRESETS[button.dataset.preset];
      if (!preset) return;
      Object.assign(state.scenario, preset);
      renderScenarioControls();
      renderScenarioOutputs();
    });
  }
}

async function boot() {
  initTheme();
  bindEvents();
  updateScrollProgress();
  await loadSnapshot();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
