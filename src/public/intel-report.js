const THEME_KEY = "jinliang-theme";
const PLATFORM_CLASS = {
  小红书: "platform-xhs",
  抖音: "platform-douyin",
  视频号: "platform-video",
  "招聘/代理": "platform-jobs",
  行业观察: "platform-observe",
};
const PLATFORM_COLORS = {
  小红书: "var(--chart-2)",
  抖音: "var(--chart-1)",
  视频号: "var(--chart-3)",
  "招聘/代理": "var(--chart-4)",
  行业观察: "var(--muted)",
};
const STRUCTURAL_TAGS = new Set(["行业观察", "招聘", "API中转", "投流"]);

const $ = (selector, root = document) => root.querySelector(selector);
const state = { data: null, loadedAt: null, staticMode: false };

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function truncate(value, length = 110) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

function fmtDate(value) {
  if (!value) return "—";
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(value));
  } catch {
    return String(value);
  }
}

function fmtDateTime(value) {
  if (!value) return "—";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(value));
  } catch {
    return String(value);
  }
}

function fmtCount(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  if (number >= 10000) {
    return `${(number / 10000).toFixed(number >= 100000 ? 0 : 1).replace(/\.0$/, "")}万`;
  }
  return number.toLocaleString("zh-CN");
}

function interactionTotal(item) {
  const o = item.observed || {};
  return ["likes", "comments", "favorites", "shares"].reduce(
    (sum, key) => sum + (Number.isFinite(Number(o[key])) ? Number(o[key]) : 0),
    0,
  );
}

function platformClass(platform) {
  return PLATFORM_CLASS[platform] || "platform-observe";
}

function platformPill(platform) {
  return `<span class="platform-pill ${platformClass(platform)}">${escapeHtml(platform)}</span>`;
}

function setLive(kind, text) {
  const badge = $("#liveBadge");
  const label = $("#liveText");
  if (badge) {
    badge.classList.toggle("is-busy", kind === "busy");
    badge.classList.toggle("is-error", kind === "error");
  }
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
  }, 3000);
}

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

function updateScrollProgress() {
  const bar = $("#scrollProgress");
  if (!bar) return;
  const doc = document.documentElement;
  const max = doc.scrollHeight - doc.clientHeight;
  bar.style.width = `${max > 0 ? Math.min(100, Math.max(0, (doc.scrollTop / max) * 100)) : 0}%`;
}

async function fetchJson(url) {
  const response = await fetch(url, { cache: "no-store" });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok || payload?.ok === false) {
    throw new Error(payload?.error || `HTTP ${response.status}`);
  }
  return payload;
}

async function loadData() {
  try {
    const data = await fetchJson("/api/intel");
    state.staticMode = false;
    return data;
  } catch (apiError) {
    try {
      const data = await fetchJson("/data/competitor-intel.json");
      state.staticMode = true;
      return data;
    } catch (staticError) {
      throw new Error(`接口与静态快照都不可用（${apiError.message} / ${staticError.message}）`);
    }
  }
}

function statusLabel(status) {
  if (status === "ok") return "正常";
  if (status === "partial") return "部分成功";
  if (status === "error") return "失败";
  if (status === "never") return "尚未运行";
  return status || "尚无记录";
}

function statusClass(status) {
  if (status === "ok") return "is-ok";
  if (status === "partial") return "is-partial";
  if (status === "error") return "is-error";
  return "";
}

function countBy(items, getter) {
  const map = new Map();
  for (const item of items) {
    const keys = getter(item);
    for (const key of Array.isArray(keys) ? keys : [keys]) {
      if (!key) continue;
      map.set(key, (map.get(key) || 0) + 1);
    }
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN"));
}

function escapeSvg(value) {
  return escapeHtml(value);
}

function makeDonut(container, data, centerLabel) {
  if (!container) return;
  const items = data.filter((item) => item.value > 0);
  const total = items.reduce((sum, item) => sum + item.value, 0);
  if (!total) {
    container.innerHTML = `<div class="chart-empty">暂无可绘制的数据</div>`;
    return;
  }
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const segments = items
    .map((item) => {
      const length = (item.value / total) * circumference;
      const dash = `${length} ${circumference - length}`;
      const segment = `<circle cx="80" cy="80" r="${radius}" fill="none" stroke-width="16" stroke-dasharray="${dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 80 80)" style="stroke:${item.color}"><title>${escapeSvg(
        item.label,
      )}：${escapeSvg(item.value)} 条</title></circle>`;
      offset += length;
      return segment;
    })
    .join("");
  const legend = items
    .map(
      (item) => `<li>
        <span class="donut-dot" style="--dot:${item.color}"></span>
        <span class="donut-label" title="${escapeHtml(item.label)}">${escapeHtml(item.label)}</span>
        <span class="donut-value">${escapeHtml(fmtCount(item.value))}</span>
        <span class="donut-pct">${Math.round((item.value / total) * 100)}%</span>
      </li>`,
    )
    .join("");
  container.innerHTML = `<div class="chart-donut">
    <div class="donut-wrap">
      <svg viewBox="0 0 160 160" role="img" aria-label="${escapeHtml(centerLabel)}">
        <circle cx="80" cy="80" r="${radius}" fill="none" stroke="var(--line)" stroke-width="16"></circle>
        ${segments}
      </svg>
      <div class="donut-center"><strong>${escapeHtml(fmtCount(total))}</strong><span>${escapeHtml(
        centerLabel,
      )}</span></div>
    </div>
    <ul class="donut-legend">${legend}</ul>
  </div>`;
}

function makeBars(container, data, { className = "", format = (value) => value } = {}) {
  if (!container) return;
  const items = data.filter((item) => Number(item.value) > 0);
  if (!items.length) {
    container.innerHTML = `<div class="chart-empty">暂无公开可见的数据</div>`;
    return;
  }
  const max = Math.max(...items.map((item) => Number(item.value)));
  const rows = items
    .map((item) => {
      const width = Math.max(2, Math.round((Number(item.value) / max) * 100));
      return `<div class="bar-row" title="${escapeHtml(item.label)}：${escapeHtml(format(item.value))}">
        <span class="bar-label">${escapeHtml(item.label)}</span>
        <div class="bar-track"><span class="bar-fill" style="width:${width}%"></span></div>
        <span class="bar-value">${escapeHtml(format(item.value))}</span>
      </div>`;
    })
    .join("");
  container.innerHTML = `<div class="bar-chart ${className}">${rows}</div>`;
}

function getMonitor(data) {
  const monitor = data.meta?.monitor || {};
  const runs = Array.isArray(monitor.runs) ? monitor.runs : [];
  const lastRun = runs[0] || null;
  return { ...monitor, runs, lastRun };
}

function renderHero(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  const auto = items.filter((item) => item.autoDiscovered).length;
  const monitor = getMonitor(data);
  const high = items.filter((item) => item.priority === "高" && item.status !== "已归档").length;
  const host = $("#heroStats");
  if (host) {
    host.innerHTML = [
      { label: "收录情报", value: fmtCount(items.length), sub: "初始样本 + 自动采集" },
      { label: "自动采集", value: fmtCount(auto), sub: "由自动巡检写入" },
      { label: "自动巡检", value: fmtCount(monitor.runs.length), sub: "历史运行次数" },
      { label: "高优先", value: fmtCount(high), sub: "值得优先观察的条目" },
    ]
      .map(
        (card) => `<div class="rate-stat">
          <span class="rate-stat-label">${escapeHtml(card.label)}</span>
          <span class="rate-stat-value">${escapeHtml(card.value)}</span>
          <span class="rate-stat-sub">${escapeHtml(card.sub)}</span>
        </div>`,
      )
      .join("");
  }
  const stamp = $("#reportMeta");
  if (stamp) {
    const platforms = new Set(items.map((item) => item.platform));
    const monitorText = monitor.lastRunAt
      ? `上次自动巡检 ${fmtDateTime(monitor.lastRunAt)}`
      : "尚无自动巡检记录";
    stamp.textContent = `情报库更新于 ${fmtDateTime(data.meta?.updatedAt)} · ${items.length} 条情报 · ${
      platforms.size
    } 类平台 · ${auto} 条自动采集 · ${monitorText}`;
  }

  const monitorCard = monitor.lastRun;
  const statusNode = $("#heroAutoStatus");
  if (statusNode) {
    const times = Array.isArray(monitor.scheduleText)
      ? monitor.scheduleText
      : String(monitor.scheduleText || "").match(/\d{1,2}:\d{2}/g) || [];
    statusNode.textContent = times.length ? `${times.length} 次 / 天` : "自动巡检";
  }
  const lastNode = $("#heroLastRun");
  if (lastNode) {
    lastNode.innerHTML = monitor.lastRunAt
      ? `最近巡检：<b>${escapeHtml(fmtDateTime(monitor.lastRunAt))}</b>`
      : "最近巡检：<b>尚未执行</b>";
  }
  const summaryNode = $("#heroRunSummary");
  if (summaryNode) {
    const summary = monitor.lastRun?.candidates != null ? monitor.lastRun : monitorCard;
    if (summary) {
      summaryNode.innerHTML = `候选 ${escapeHtml(summary.candidates)} · 新增 <b>${escapeHtml(
        summary.added,
      )}</b> · 已见 ${escapeHtml(summary.seen)} · 跳过 ${escapeHtml(summary.skipped)}${
        monitor.scheduleText ? `<br />计划：${escapeHtml(monitor.scheduleText)}` : ""
      }`;
    } else {
      summaryNode.textContent = `计划：${monitor.scheduleText || "等待配置"}`;
    }
  }
}

function renderReport(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  const monitor = getMonitor(data);
  const auto = items.filter((item) => item.autoDiscovered);
  const platformCounts = countBy(items, (item) => item.platform);
  const tagCounts = countBy(items, (item) =>
    (item.hookTags || []).filter((tag) => !STRUCTURAL_TAGS.has(tag)),
  );
  const [topPlatformName = "", topPlatformCount = 0] = platformCounts[0] || [];
  const [topTagName = "", topTagCount = 0] = tagCounts[0] || [];
  const topEngagement = items
    .filter((item) => interactionTotal(item) > 0)
    .sort((a, b) => interactionTotal(b) - interactionTotal(a))[0];
  const highSignal = items.filter(
    (item) => item.priority === "高" && /代理|分销|副业|佣金|招聘|销售|转账|0\.1\s*倍率|纯血|55%/.test(
      `${item.title} ${item.offer} ${item.notes}`,
    ),
  ).length;

  const date = $("#reportDate");
  if (date) date.textContent = fmtDate(data.meta?.updatedAt);

  const lead = $("#reportLead");
  if (lead) {
    const platformText = topPlatformName
      ? `<b>${escapeHtml(topPlatformName)}</b> 是目前样本最多的平台（${topPlatformCount} 条，占 ${Math.round(
          (topPlatformCount / Math.max(items.length, 1)) * 100,
        )}%）`
      : "当前还没有足够样本形成平台排序";
    const tagText = topTagName
      ? `最高频的钩子是 <b>${escapeHtml(topTagName)}</b>（${topTagCount} 次）`
      : "钩子标签尚待补充";
    const monitorText = monitor.runs.length
      ? `自动巡检已运行 <b>${monitor.runs.length}</b> 次，最近一次新增 <b>${
          monitor.lastRun?.added ?? 0
        }</b> 条。`
      : "自动巡检尚未产生运行记录。";
    lead.innerHTML = `本期情报库收录 <b>${items.length}</b> 条情报，其中自动采集 <b>${
      auto.length
    }</b> 条。${platformText}；${tagText}。${monitorText}`;
  }

  const points = $("#reportPoints");
  if (points) {
    const lines = [];
    const platformNames = platformCounts
      .slice(0, 4)
      .map(([name, count]) => `${name} ${count}`)
      .join("、");
    if (platformNames) lines.push(`平台结构：${platformNames}。`);
    const topTagsText = tagCounts
      .slice(0, 4)
      .map(([name, count]) => `${name} ${count}`)
      .join("、");
    if (topTagsText) lines.push(`内容钩子：${topTagsText}。`);
    if (topEngagement) {
      lines.push(
        `高互动样本：${topEngagement.title}（公开互动合计 ${fmtCount(
          interactionTotal(topEngagement),
        )}）。`,
      );
    }
    if (highSignal) lines.push(`招聘/代理、低价或强承诺类信号 ${highSignal} 条，需要单独观察合规与品牌风险。`);
    if (monitor.lastRunAt) {
      lines.push(
        `自动巡检：${fmtDateTime(monitor.lastRunAt)} 完成，来源 ${monitor.lastRun?.source || "web_search"}，新增 ${
          monitor.lastRun?.added ?? 0
        } 条。`,
      );
    }
    points.innerHTML = lines.slice(0, 5).map((line) => `<p>${escapeHtml(line)}</p>`).join("");
  }

  const kpis = $("#reportKpis");
  if (kpis) {
    const autoPct = Math.round((auto.length / Math.max(items.length, 1)) * 100);
    const platformCoverage = new Set(items.map((item) => item.platform)).size;
    const jobSignals = items.filter((item) => item.platform === "招聘/代理").length;
    const cards = [
      {
        label: "自动采集占比",
        value: `${autoPct}%`,
        sub: `${auto.length} / ${items.length} 条`,
      },
      {
        label: "平台覆盖",
        value: String(platformCoverage),
        sub: platformCounts.map(([name]) => name).join(" / "),
      },
      {
        label: "最近巡检新增",
        value: String(monitor.lastRun?.added ?? 0),
        sub: monitor.lastRunAt ? fmtDateTime(monitor.lastRunAt) : "尚无巡检",
      },
      {
        label: "招聘/代理信号",
        value: String(jobSignals),
        sub: "值得观察的分销与招聘线索",
      },
    ];
    kpis.innerHTML = `<p class="eyebrow">AT A GLANCE</p><div class="report-kpi-grid">${cards
      .map(
        (card) => `<div class="report-kpi">
          <span class="report-kpi-label">${escapeHtml(card.label)}</span>
          <strong>${escapeHtml(card.value)}</strong>
          <small>${escapeHtml(card.sub)}</small>
        </div>`,
      )
      .join("")}</div>`;
  }

  makeDonut(
    $("#platformChart"),
    platformCounts.map(([name, value]) => ({
      label: name,
      value,
      color: PLATFORM_COLORS[name] || "var(--chart-3)",
    })),
    "条情报",
  );
  makeBars(
    $("#tagChart"),
    tagCounts.slice(0, 8).map(([name, value]) => ({ label: name, value })),
    { format: (value) => String(value) },
  );
  makeDonut(
    $("#sourceChart"),
    [
      { label: "自动采集", value: auto.length, color: "var(--chart-2)" },
      { label: "初始样本", value: items.length - auto.length, color: "var(--chart-3)" },
    ],
    "条情报",
  );
  makeBars(
    $("#engagementChart"),
    items
      .map((item) => ({ label: item.title, value: interactionTotal(item) }))
      .filter((item) => item.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, 6),
    { className: "is-engagement", format: (value) => fmtCount(value) },
  );
}

function renderMonitoring(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  const monitor = getMonitor(data);
  const auto = items.filter((item) => item.autoDiscovered);
  const last = monitor.lastRun;

  const statusHost = $("#monitorStatusBody");
  if (statusHost) {
    if (!last) {
      statusHost.innerHTML = `<p>还没有自动巡检记录。定时任务运行后，这里会显示上次新增、已见和状态。</p>`;
    } else {
      const summary = last;
      statusHost.innerHTML = `
        <div class="monitor-status-line">
          <span><label>最近一次</label><br /><em>${escapeHtml(fmtDateTime(last.at))}</em></span>
          <strong class="${statusClass(last.status)}">${escapeHtml(statusLabel(last.status))}</strong>
        </div>
        <div class="monitor-status-line">
          <span><label>来源</label><br /><em>${escapeHtml(last.source || "web_search")}</em></span>
          <span>${escapeHtml(String(summary.queries?.length || 0))} 个查询</span>
        </div>
        <div class="monitor-status-line">
          <span><label>候选</label><br /><em>${escapeHtml(summary.candidates)} 条</em></span>
          <span>新增 <b>${escapeHtml(summary.added)}</b> · 已见 <b>${escapeHtml(
            summary.seen,
          )}</b> · 跳过 ${escapeHtml(summary.skipped)}</span>
        </div>
        <div class="monitor-status-line">
          <span><label>计划</label><br /><em>${escapeHtml(monitor.scheduleText || "待配置")}</em></span>
          <span>最近新增 <b>${escapeHtml(monitor.lastRunSummary?.added ?? last.added)}</b> 条</span>
        </div>`;
    }
  }

  const coverage = $("#monitorCoverageBody");
  if (coverage) {
    const platforms = [
      ...new Set([...(data.meta?.platforms || []), ...items.map((item) => item.platform)]),
    ];
    coverage.innerHTML = platforms
      .map((platform) => {
        const total = items.filter((item) => item.platform === platform).length;
        const autoCount = auto.filter((item) => item.platform === platform).length;
        return `<div class="coverage-row">
          <span class="coverage-row-left">
            ${platformPill(platform)}
            <span><b>${total}</b> 条<small>自动采集 ${autoCount} 条</small></span>
          </span>
          <strong>${autoCount} / ${total}</strong>
        </div>`;
      })
      .join("");
  }

  const runsBody = $("#monitorRunsBody");
  const runsCount = $("#monitorRunsCount");
  if (runsBody) {
    if (!monitor.runs.length) {
      runsBody.innerHTML = `<tr><td colspan="8" class="report-empty">尚无自动巡检记录。</td></tr>`;
    } else {
      runsBody.innerHTML = monitor.runs
        .slice(0, 12)
        .map(
          (run) => `<tr>
            <td class="mono">${escapeHtml(fmtDateTime(run.at))}</td>
            <td>${escapeHtml(run.source || "—")}</td>
            <td title="${escapeHtml((run.queries || []).join(" | "))}">${escapeHtml(
              String(run.queries?.length || 0),
            )}</td>
            <td class="mono">${escapeHtml(run.candidates ?? 0)}</td>
            <td class="mono">${escapeHtml(run.added ?? 0)}</td>
            <td class="mono">${escapeHtml(run.seen ?? 0)}</td>
            <td class="mono">${escapeHtml(run.skipped ?? 0)}</td>
            <td class="${statusClass(run.status)}">${escapeHtml(statusLabel(run.status))}</td>
          </tr>`,
        )
        .join("");
    }
  }
  if (runsCount) runsCount.textContent = `${monitor.runs.length} 次`;

  const autoHost = $("#autoList");
  if (autoHost) {
    const autoItems = auto
      .slice()
      .sort((a, b) => {
        const ta = new Date(a.firstSeenAt || a.discoveredAt || 0).getTime() || 0;
        const tb = new Date(b.firstSeenAt || b.discoveredAt || 0).getTime() || 0;
        return tb - ta;
      })
      .slice(0, 6);
    if (!autoItems.length) {
      autoHost.innerHTML = `<p class="report-empty">暂时还没有自动发现的条目。下一次自动巡检会在这里写入新发现。</p>`;
    } else {
      autoHost.innerHTML = autoItems
        .map(
          (item) => `<article class="auto-item">
            <div class="auto-platform">${platformPill(item.platform)}</div>
            <div class="auto-main">
              ${
                item.url
                  ? `<a class="auto-title" href="${escapeHtml(
                      item.url,
                    )}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a>`
                  : `<span class="auto-title">${escapeHtml(item.title)}</span>`
              }
              ${item.summary ? `<span class="auto-desc">${escapeHtml(truncate(item.summary, 150))}</span>` : ""}
              <div class="auto-tags">${(item.hookTags || [])
                .slice(0, 4)
                .map((tag) => `<span class="auto-tag">${escapeHtml(tag)}</span>`)
                .join("")}</div>
            </div>
            <div class="auto-meta">${escapeHtml(item.source || "自动发现")}<br />${escapeHtml(
              fmtDate(item.firstSeenAt || item.discoveredAt),
            )}</div>
          </article>`,
        )
        .join("");
    }
  }

  const footer = $("#footerStamp");
  if (footer) footer.textContent = `数据截至 ${fmtDateTime(data.meta?.updatedAt)}`;
}

function render(data) {
  state.data = data;
  renderHero(data);
  renderReport(data);
  renderMonitoring(data);
  setLive(state.staticMode ? "static" : "ok", state.staticMode ? "静态快照" : "已同步");
  const stamp = $("#reportMeta");
  if (stamp && state.staticMode) {
    stamp.textContent += " · 当前为静态降级快照";
  }
}

async function refresh(showMessage = false) {
  setLive("busy", "读取中");
  try {
    const data = await loadData();
    render(data);
    if (showMessage) showToast("已刷新");
    return true;
  } catch (err) {
    setLive("error", "读取失败");
    const lead = $("#reportLead");
    if (lead) lead.textContent = `读取失败：${err.message}`;
    if (showMessage) showToast(`读取失败：${err.message}`);
    return false;
  }
}

function bindEvents() {
  window.addEventListener("scroll", updateScrollProgress, { passive: true });
  window.addEventListener("resize", updateScrollProgress);
  $("#themeBtn")?.addEventListener("click", toggleTheme);
  $("#reloadBtn")?.addEventListener("click", () => refresh(true));
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh(false);
  });
  setInterval(() => {
    if (!document.hidden) refresh(false);
  }, 5 * 60 * 1000);
}

async function boot() {
  initTheme();
  bindEvents();
  updateScrollProgress();
  await refresh(false);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
