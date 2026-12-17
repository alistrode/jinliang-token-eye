const PAGE_SIZE_NOTE = "公开信息 + 人工核验";
const THEME_KEY = "jinliang-theme";
const DEFAULT_INTERVALS = { 高: 7, 中: 14, 低: 30 };
const PLATFORM_CLASS = {
  小红书: "platform-xhs",
  抖音: "platform-douyin",
  视频号: "platform-video",
  "招聘/代理": "platform-jobs",
  行业观察: "platform-observe",
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const state = {
  data: null,
  readOnly: false,
  editingId: null,
  probeDone: false,
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function truncate(value, length = 90) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

function fmtDate(iso) {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(iso));
  } catch {
    return String(iso);
  }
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

function toDateInputValue(iso) {
  if (!iso) return "";
  return fmtDate(iso);
}

function dateInputToIso(value) {
  if (!value) return null;
  const date = new Date(`${value}T09:00:00+08:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function nowIso() {
  return new Date().toISOString();
}

function addDaysIso(iso, days) {
  const date = new Date(iso);
  date.setUTCDate(date.getUTCDate() + Number(days || 0));
  return date.toISOString();
}

function fmtInt(value) {
  return Number.isFinite(Number(value)) ? Number(value).toLocaleString("zh-CN") : "—";
}

function fmtCompact(value) {
  if (!Number.isFinite(Number(value))) return null;
  const number = Number(value);
  if (number >= 10000) {
    return `${(number / 10000).toFixed(number >= 100000 ? 0 : 1).replace(/\.0$/, "")}万`;
  }
  return number.toLocaleString("zh-CN");
}

function fmtDateTimeShort(iso) {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

function daysUntil(iso) {
  if (!iso) return null;
  const target = new Date(iso).getTime();
  if (!Number.isFinite(target)) return null;
  return Math.ceil((target - Date.now()) / 86400000);
}

function isActive(item) {
  return item.status !== "已暂停" && item.status !== "已归档";
}

function isDueSoon(item) {
  if (!isActive(item) || !item.nextCheckAt) return false;
  const target = new Date(item.nextCheckAt).getTime();
  return Number.isFinite(target) && target <= Date.now() + 7 * 86400000;
}

function dueLabel(item) {
  if (!isActive(item)) return { text: "不参与提醒", className: "" };
  const days = daysUntil(item.nextCheckAt);
  if (days == null) return { text: "未安排", className: "" };
  if (days < 0) return { text: `已到期 ${Math.abs(days)} 天`, className: "is-due" };
  if (days === 0) return { text: "今天应复查", className: "is-due" };
  return { text: `还有 ${days} 天`, className: days <= 7 ? "is-soon" : "" };
}

function platformClass(platform) {
  return PLATFORM_CLASS[platform] || "platform-observe";
}

function statusClass(status) {
  if (status === "待验证") return "is-pending";
  if (status === "观察中") return "is-observing";
  if (status === "已验证") return "is-verified";
  if (status === "已暂停") return "is-paused";
  if (status === "已归档") return "is-archived";
  return "";
}

function priorityClass(priority) {
  if (priority === "高") return "is-high";
  if (priority === "中") return "is-medium";
  return "is-low";
}

function interactionTotal(item) {
  const observed = item.observed || {};
  return ["likes", "comments", "favorites", "shares"].reduce(
    (sum, key) => sum + (Number.isFinite(Number(observed[key])) ? Number(observed[key]) : 0),
    0,
  );
}

function observedHtml(item) {
  const o = item.observed || {};
  const parts = [];
  for (const [key, label] of [
    ["likes", "赞"],
    ["comments", "评"],
    ["favorites", "藏"],
    ["shares", "转"],
  ]) {
    if (o[key] != null) {
      parts.push(`<span>${label} ${escapeHtml(fmtCompact(o[key]))}</span>`);
    }
  }
  return parts.length ? parts.join("") : `<span class="muted">—</span>`;
}

function statusBadge(item) {
  return `<span class="status-badge ${statusClass(item.status)}">${escapeHtml(item.status)}</span>`;
}

function priorityBadge(item) {
  return `<span class="priority-badge ${priorityClass(item.priority)}">${escapeHtml(item.priority)}优先</span>`;
}

function externalLink(url, label, className = "") {
  if (!url) return "";
  return `<a class="${className}" href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(label)}</a>`;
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
  }, 3600);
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

/* -------------------------------------------------------------------------- */
/* Data                                                                       */
/* -------------------------------------------------------------------------- */

async function fetchJson(url, options) {
  const response = await fetch(url, { cache: "no-store", ...(options || {}) });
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

async function probeUrl(url) {
  const response = await fetch("/api/intel/probe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
    cache: "no-store",
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw new Error(payload?.error || `HTTP ${response.status}`);
  }
  if (!payload || typeof payload !== "object") {
    throw new Error("探测接口返回了意外的内容");
  }
  return payload;
}

async function loadData() {
  try {
    const data = await fetchJson("/api/intel");
    state.readOnly = false;
    return data;
  } catch (apiError) {
    try {
      const data = await fetchJson("/data/competitor-intel.json");
      state.readOnly = true;
      return data;
    } catch (staticError) {
      throw new Error(`接口与静态快照都不可用（${apiError.message} / ${staticError.message}）`);
    }
  }
}

async function reloadData(message) {
  const data = await loadData();
  applyData(data);
  if (message) showToast(message);
}

function applyData(data) {
  state.data = data;
  renderStats(data);
  renderMeta(data);
  populateFilters(data);
  renderFilters();
  renderReferences(data);
  renderWatchTerms(data);
  renderReadOnlyState();
  setLive(state.readOnly ? "static" : "ok", state.readOnly ? "静态只读" : "已同步");
  const title = $("#intelListNotes");
  if (title) {
    title.textContent = state.readOnly
      ? "当前为静态只读快照；要新增/编辑/删除，请通过主服务 http://127.0.0.1:4173/intel-radar.html 访问。"
      : "互动数字是公开页面采样值，未填写的以“—”显示；情报初始状态多为“待验证”，表示内容/账号/链接还需在对应平台内复核。";
  }
}

function renderReadOnlyState() {
  for (const selector of ["#addIntelBtn", "#addHeroBtn", "#reloadBtn"]) {
    const button = $(selector);
    if (button) button.disabled = false;
  }
  for (const selector of ["#addIntelBtn", "#addHeroBtn"]) {
    const button = $(selector);
    if (button) button.hidden = state.readOnly;
  }
}

function renderMeta(data) {
  const meta = data.meta || {};
  const items = Array.isArray(data.items) ? data.items : [];
  const refs = Array.isArray(data.references) ? data.references : [];
  const stamp = $("#intelMeta");
  if (stamp) {
    const latest = items
      .map((item) => item.discoveredAt || item.updatedAt || "")
      .filter(Boolean)
      .sort()
      .at(-1);
    stamp.textContent = `情报库更新于 ${fmtDateTime(meta.updatedAt)}（Asia/Shanghai） · 收录 ${
      items.length
    } 条情报 · ${refs.length} 条平台口径 · 最近入库 ${fmtDateTime(latest)} · ${PAGE_SIZE_NOTE}`;
  }
  const footer = $("#footerStamp");
  if (footer) footer.textContent = `数据截至 ${fmtDateTime(meta.updatedAt)}`;
}

function renderStats(data) {
  const host = $("#intelStats");
  if (!host) return;
  const items = Array.isArray(data.items) ? data.items : [];
  const pending = items.filter((item) => item.status === "待验证").length;
  const dueSoon = items.filter(isDueSoon).length;
  const overdue = items.filter(
    (item) => isActive(item) && item.nextCheckAt && new Date(item.nextCheckAt).getTime() < Date.now(),
  ).length;
  const high = items.filter((item) => item.priority === "高" && item.status !== "已归档").length;
  const platforms = new Map();
  for (const item of items) platforms.set(item.platform, (platforms.get(item.platform) || 0) + 1);
  const platformText = [...platforms.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, count]) => `${name} ${count}`)
    .join(" · ");
  const cards = [
    {
      label: "收录情报",
      value: fmtInt(items.length),
      sub: platformText || "等待入库",
    },
    {
      label: "待验证",
      value: fmtInt(pending),
      sub: "需要人工核实发布者 / 链接 / 证据",
    },
    {
      label: "7 天内复查",
      value: fmtInt(dueSoon),
      sub: `其中已到期 ${fmtInt(overdue)} 条`,
    },
    {
      label: "高优先",
      value: fmtInt(high),
      sub: "用于决定本周先看什么",
    },
  ];
  host.innerHTML = cards
    .map(
      (card) => `<div class="rate-stat">
        <span class="rate-stat-label">${escapeHtml(card.label)}</span>
        <span class="rate-stat-value">${escapeHtml(card.value)}</span>
        <span class="rate-stat-sub">${escapeHtml(card.sub)}</span>
      </div>`,
    )
    .join("");
}

function populateFilters(data) {
  const meta = data.meta || {};
  const items = Array.isArray(data.items) ? data.items : [];
  const setSelect = (selector, values, placeholder) => {
    const select = $(selector);
    if (!select) return;
    const current = select.value;
    select.innerHTML =
      `<option value="">${escapeHtml(placeholder)}</option>` +
      values
        .map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`)
        .join("");
    if (values.includes(current)) select.value = current;
  };
  const unique = (list) => [...new Set(list.filter(Boolean))];
  setSelect(
    "#platformFilter",
    unique([...(meta.platforms || []), ...items.map((item) => item.platform)]),
    "全部平台",
  );
  setSelect(
    "#recordTypeFilter",
    unique([...(meta.recordTypes || []), ...items.map((item) => item.recordType)]),
    "全部类型",
  );
  setSelect(
    "#statusFilter",
    unique([...(meta.statuses || []), ...items.map((item) => item.status)]),
    "全部状态",
  );
  setSelect(
    "#priorityFilter",
    unique([...(meta.priorities || []), ...items.map((item) => item.priority)]),
    "全部优先级",
  );
  const tagCounts = new Map();
  for (const item of items) {
    for (const tag of item.hookTags || []) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
  }
  const tags = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN"))
    .map(([tag]) => tag);
  setSelect("#tagFilter", tags, "全部标签");
}

function getFilters() {
  return {
    search: ($("#searchInput")?.value || "").trim().toLowerCase(),
    platform: $("#platformFilter")?.value || "",
    recordType: $("#recordTypeFilter")?.value || "",
    status: $("#statusFilter")?.value || "",
    priority: $("#priorityFilter")?.value || "",
    tag: $("#tagFilter")?.value || "",
    dueSoon: Boolean($("#dueFilter")?.checked),
    sort: $("#sortSelect")?.value || "nextCheck",
  };
}

function filteredItems() {
  const items = Array.isArray(state.data?.items) ? state.data.items : [];
  const filters = getFilters();
  const rows = items.filter((item) => {
    if (filters.platform && item.platform !== filters.platform) return false;
    if (filters.recordType && item.recordType !== filters.recordType) return false;
    if (filters.status && item.status !== filters.status) return false;
    if (filters.priority && item.priority !== filters.priority) return false;
    if (filters.tag && !(item.hookTags || []).includes(filters.tag)) return false;
    if (filters.dueSoon && !isDueSoon(item)) return false;
    if (filters.search) {
      const haystack = [
        item.title,
        item.competitor,
        item.account,
        item.recordType,
        item.platform,
        item.offer,
        item.cta,
        item.summary,
        item.notes,
        item.nextAction,
        item.source,
        ...(item.hookTags || []),
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(filters.search)) return false;
    }
    return true;
  });
  const timestamp = (value) => {
    const t = value ? new Date(value).getTime() : NaN;
    return Number.isFinite(t) ? t : Infinity;
  };
  const priorityRank = { 高: 0, 中: 1, 低: 2 };
  rows.sort((a, b) => {
    if (filters.sort === "discovered") {
      return timestamp(b.discoveredAt) - timestamp(a.discoveredAt);
    }
    if (filters.sort === "priority") {
      return (
        (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9) ||
        timestamp(a.nextCheckAt) - timestamp(b.nextCheckAt)
      );
    }
    if (filters.sort === "engagement") {
      return interactionTotal(b) - interactionTotal(a);
    }
    if (filters.sort === "platform") {
      return (
        String(a.platform).localeCompare(String(b.platform), "zh-CN") ||
        timestamp(a.nextCheckAt) - timestamp(b.nextCheckAt)
      );
    }
    return timestamp(a.nextCheckAt) - timestamp(b.nextCheckAt);
  });
  return rows;
}

function renderFilters() {
  const rows = filteredItems();
  renderRows(rows);
  renderQueue();
  const count = $("#intelRowCount");
  if (count) {
    const total = state.data?.items?.length || 0;
    count.textContent = `显示 ${fmtInt(rows.length)} / ${fmtInt(total)} 条情报`;
  }
}

function tagsHtml(tags) {
  const list = Array.isArray(tags) ? tags : [];
  if (!list.length) return `<span class="intel-tag is-extra">暂无标签</span>`;
  const visible = list.slice(0, 4);
  const extra = list.length - visible.length;
  return visible
    .map((tag) => `<span class="intel-tag">${escapeHtml(tag)}</span>`)
    .join("") + (extra > 0 ? `<span class="intel-tag is-extra">+${extra}</span>` : "");
}

function rowActionsHtml(item) {
  if (state.readOnly) {
    return `<span class="intel-record-type">只读</span>`;
  }
  return `<div class="intel-row-actions">
    <button class="button" type="button" data-action="edit" data-id="${escapeHtml(item.id)}">编辑</button>
    <button class="button" type="button" data-action="check" data-id="${escapeHtml(item.id)}">标记检查</button>
    <button class="button is-danger" type="button" data-action="delete" data-id="${escapeHtml(item.id)}">删除</button>
  </div>`;
}

function intelRowHtml(item) {
  const due = dueLabel(item);
  const titleInner = item.url
    ? externalLink(item.url, item.title, "intel-title-link")
    : `<span class="intel-title-text">${escapeHtml(item.title)}</span>`;
  const preview =
    item.nextAction
      ? `下一步：${item.nextAction}`
      : item.summary
        ? item.summary
        : item.notes
          ? item.notes
          : "";
  const published = item.publishedAt ? `发布 ${fmtDate(item.publishedAt)}` : "";
  const lastChecked = item.lastCheckedAt ? `检查 ${fmtDate(item.lastCheckedAt)}` : "";
  return `<tr data-id="${escapeHtml(item.id)}">
    <td data-label="平台">
      <div class="intel-cell">
        <span class="platform-pill ${platformClass(item.platform)}">${escapeHtml(item.platform)}</span>
        <span class="intel-record-type">${escapeHtml(item.recordType)}</span>
      </div>
    </td>
    <td data-label="竞品 / 账号">
      <div class="intel-cell">
        <span class="competitor-main">${escapeHtml(item.competitor || "未识别")}</span>
        <span class="competitor-sub">${escapeHtml(item.account || "—")}</span>
      </div>
    </td>
    <td data-label="情报内容">
      <div class="intel-cell">
        ${titleInner}
        ${preview ? `<span class="intel-subnote">${escapeHtml(truncate(preview, 110))}</span>` : ""}
        <div class="intel-tags">${
          item.autoDiscovered ? '<span class="intel-tag is-extra">自动采集</span>' : ""
        }${tagsHtml(item.hookTags)}</div>
      </div>
    </td>
    <td data-label="钩子与承接">
      <div class="intel-cell">
        <span class="offer-line">${escapeHtml(item.offer || "—")}</span>
        ${item.cta ? `<span class="cta-line">承接：${escapeHtml(item.cta)}</span>` : ""}
      </div>
    </td>
    <td data-label="观察互动">
      <div class="intel-cell">
        <span class="engagement-line">${observedHtml(item)}</span>
        <span class="published-line">${escapeHtml([published, lastChecked].filter(Boolean).join(" · ") || "尚未采样")}</span>
      </div>
    </td>
    <td data-label="状态 / 优先级">
      <div class="intel-cell">
        <div class="status-line">${statusBadge(item)}</div>
        <div class="priority-line">${priorityBadge(item)}</div>
        ${item.owner ? `<span class="next-check-hint">负责人：${escapeHtml(item.owner)}</span>` : ""}
      </div>
    </td>
    <td data-label="下次检查">
      <span class="next-check ${due.className === "is-due" ? "is-due" : ""}">${escapeHtml(fmtDate(item.nextCheckAt))}</span>
      <span class="next-check-hint">${escapeHtml(due.text)}</span>
    </td>
    <td data-label="操作">${rowActionsHtml(item)}</td>
  </tr>`;
}

function renderRows(rows) {
  const tbody = $("#intelRows");
  if (!tbody) return;
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="8" class="table-empty">没有符合条件的情报。试试清空筛选或换一个关键词。</td></tr>`;
    return;
  }
  tbody.innerHTML = rows.map(intelRowHtml).join("");
}

function renderQueue() {
  const host = $("#queueList");
  const count = $("#queueCount");
  if (!host) return;
  const items = (state.data?.items || [])
    .filter((item) => isActive(item) && item.nextCheckAt && isDueSoon(item))
    .sort((a, b) => new Date(a.nextCheckAt).getTime() - new Date(b.nextCheckAt).getTime());
  const dueCount = items.filter(
    (item) => new Date(item.nextCheckAt).getTime() <= Date.now(),
  ).length;
  if (count) {
    count.textContent = items.length
      ? `已到期 ${fmtInt(dueCount)} 条 · 7 天内 ${fmtInt(items.length)} 条`
      : "未来 7 天暂无复查任务";
  }
  if (!items.length) {
    host.innerHTML = `<div class="queue-empty">接下来 7 天没有必须复查的情报。可以在情报库里调整检查周期，或先写几条新情报。</div>`;
    return;
  }
  const shown = items.slice(0, 8);
  host.innerHTML = shown
    .map((item) => {
      const due = dueLabel(item);
      const isDue = due.className === "is-due";
      const title = item.url
        ? externalLink(item.url, item.title, "queue-card-title")
        : `<span class="queue-card-title">${escapeHtml(item.title)}</span>`;
      return `<article class="queue-card ${isDue ? "is-due" : "is-upcoming"}">
        <div class="queue-card-head">
          <span class="platform-pill ${platformClass(item.platform)}">${escapeHtml(item.platform)}</span>
          <span class="next-check ${isDue ? "is-due" : ""}">${escapeHtml(fmtDate(item.nextCheckAt))} · ${escapeHtml(
            due.text,
          )}</span>
        </div>
        ${title}
        <div class="queue-card-meta">
          <span>${escapeHtml(item.competitor || "未识别")}</span>
          <span>${escapeHtml(item.recordType)}</span>
          <span>${escapeHtml(item.status)}</span>
          ${item.owner ? `<span>负责人：${escapeHtml(item.owner)}</span>` : ""}
        </div>
        <div class="queue-card-actions">
          ${
            state.readOnly
              ? ""
              : `<button class="button" type="button" data-action="check" data-id="${escapeHtml(item.id)}">标记检查</button>
                 <button class="button" type="button" data-action="edit" data-id="${escapeHtml(item.id)}">编辑</button>`
          }
          ${item.url ? externalLink(item.url, "打开来源 ↗", "button") : ""}
        </div>
      </article>`;
    })
    .join("");
  if (items.length > shown.length) {
    host.insertAdjacentHTML(
      "beforeend",
      `<div class="queue-empty">还有 ${fmtInt(items.length - shown.length)} 条 7 天内应复查，请在情报库用“只看 7 天内应复查”查看全部。</div>`,
    );
  }
}

function renderReferences(data) {
  const host = $("#referenceList");
  if (!host) return;
  const refs = Array.isArray(data.references) ? data.references : [];
  if (!refs.length) {
    host.innerHTML = `<p class="footnote">暂无平台口径卡。</p>`;
    return;
  }
  host.innerHTML = refs
    .map(
      (ref) => `<article class="ref-card">
        <span class="platform-pill ${platformClass(ref.platform)}">${escapeHtml(ref.platform || "平台")}</span>
        ${externalLink(ref.url, ref.title, "ref-card-title")}
        ${ref.note ? `<p>${escapeHtml(ref.note)}</p>` : ""}
        ${ref.url ? `<span class="ref-link">${escapeHtml(ref.url)}</span>` : ""}
      </article>`,
    )
    .join("");
}

function renderWatchTerms(data) {
  const host = $("#watchTerms");
  const box = $("#watchBox");
  if (!host) return;
  const watch = data.meta?.watchTerms;
  if (!watch || (!watch.keywords?.length && !watch.accounts?.length && !watch.competitors?.length)) {
    if (box) box.hidden = true;
    return;
  }
  if (box) box.hidden = false;
  const groups = [
    ["关键词", watch.keywords || []],
    ["建议关注的账号", watch.accounts || []],
    ["竞品 / 类型", watch.competitors || []],
  ];
  host.innerHTML = groups
    .filter(([, values]) => values.length)
    .map(
      ([label, values]) => `<div class="watch-group">
        <p class="watch-group-title">${escapeHtml(label)}</p>
        <div class="watch-chips">
          ${values
            .map(
              (value) =>
                `<button class="watch-chip" type="button" data-copy="${escapeHtml(value)}">${escapeHtml(
                  value,
                )}</button>`,
            )
            .join("")}
        </div>
      </div>`,
    )
    .join("");
}

/* -------------------------------------------------------------------------- */
/* CRUD                                                                       */
/* -------------------------------------------------------------------------- */

async function markChecked(id) {
  if (state.readOnly) return;
  const item = state.data?.items?.find((row) => row.id === id);
  if (!item) return;
  const interval =
    Number(item.checkIntervalDays) ||
    Number(state.data.meta?.priorityIntervals?.[item.priority]) ||
    DEFAULT_INTERVALS[item.priority] ||
    14;
  const now = nowIso();
  const next = addDaysIso(now, interval);
  try {
    await fetchJson(`/api/intel/items/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lastCheckedAt: now, nextCheckAt: next }),
    });
    await reloadData(`已记录检查；下次复查 ${fmtDate(next)}`);
  } catch (err) {
    showToast(`标记失败：${err.message}`);
  }
}

async function removeItem(id) {
  if (state.readOnly) return;
  const item = state.data?.items?.find((row) => row.id === id);
  if (!item) return;
  if (!window.confirm(`确定删除这条情报？\n\n${item.title}`)) return;
  try {
    await fetchJson(`/api/intel/items/${encodeURIComponent(id)}`, { method: "DELETE" });
    await reloadData("已删除");
  } catch (err) {
    showToast(`删除失败：${err.message}`);
  }
}

/* -------------------------------------------------------------------------- */
/* Drawer & form                                                              */
/* -------------------------------------------------------------------------- */

function defaultNextDate(priority = "中") {
  const days = DEFAULT_INTERVALS[priority] || 14;
  return toDateInputValue(addDaysIso(nowIso(), days));
}

function optionHtml(values, selected) {
  return values
    .map(
      (value) =>
        `<option value="${escapeHtml(value)}" ${value === selected ? "selected" : ""}>${escapeHtml(
          value,
        )}</option>`,
    )
    .join("");
}

function buildFormHtml(item) {
  const data = state.data;
  const meta = data.meta || {};
  const fields = [
    "platform",
    "recordType",
    "competitor",
    "account",
    "title",
    "url",
    "contentFormat",
    "hookTags",
    "offer",
    "cta",
    "observed",
    "publishedAt",
    "status",
    "priority",
    "owner",
    "nextAction",
    "notes",
    "summary",
    "source",
    "evidenceUrls",
    "lastCheckNote",
    "discoveredAt",
    "lastCheckedAt",
    "nextCheckAt",
    "checkIntervalDays",
  ];
  const values = {};
  for (const key of fields) values[key] = item?.[key];
  const isEdit = Boolean(item);
  const platform = values.platform || "小红书";
  const recordType = values.recordType || "内容";
  const priority = values.priority || "中";
  const status = values.status || "待验证";
  const observed = values.observed || {};
  const publishedDate = toDateInputValue(values.publishedAt);
  const nextDate = toDateInputValue(values.nextCheckAt) || defaultNextDate(priority);
  const interval =
    values.checkIntervalDays ||
    meta.priorityIntervals?.[priority] ||
    DEFAULT_INTERVALS[priority] ||
    14;
  return `<form class="intel-form" id="intelForm" novalidate>
    <p class="intel-form-hint">
      ${
        isEdit
          ? `入库于 ${fmtDateTime(values.discoveredAt)} · 上次检查 ${fmtDateTime(
              values.lastCheckedAt,
            )} · ID ${escapeHtml(item.id)}`
          : "新增一条同行动作。先保存，再在监测队列里按周期复查。"
      }
    </p>

    <fieldset class="intel-fieldset">
      <legend>基础信息 <small>平台 / 类型 / 账号 / 来源</small></legend>
      <div class="intel-form-grid">
        <label class="intel-field">
          <span>平台</span>
          <select name="platform">${optionHtml(meta.platforms || [], platform)}</select>
        </label>
        <label class="intel-field">
          <span>记录类型</span>
          <select name="recordType">${optionHtml(meta.recordTypes || [], recordType)}</select>
        </label>
        <label class="intel-field">
          <span>竞品 / 品牌</span>
          <input name="competitor" type="text" value="${escapeHtml(values.competitor || "")}" placeholder="例如 APIMart / 未识别" />
        </label>
        <label class="intel-field">
          <span>账号 / 发布者</span>
          <input name="account" type="text" value="${escapeHtml(values.account || "")}" placeholder="例如 技术爬爬虾（52.7 万粉）" />
        </label>
        <label class="intel-field full">
          <span>标题 <em>必填</em></span>
          <input name="title" type="text" required value="${escapeHtml(values.title || "")}" placeholder="这条内容/动作说了什么" />
        </label>
        <label class="intel-field full">
          <span>内容链接</span>
          <div class="intel-inline">
            <input name="url" type="url" value="${escapeHtml(values.url || "")}" placeholder="https://…" />
            <button class="button" type="button" id="probeBtn">探测公开页</button>
          </div>
        </label>
        <p class="intel-probe-result" id="probeResult" hidden></p>
        <label class="intel-field">
          <span>内容形式</span>
          <input name="contentFormat" type="text" value="${escapeHtml(values.contentFormat || "")}" placeholder="图文 / 短视频 / 直播 / 招聘帖" />
        </label>
        <label class="intel-field">
          <span>发布日期</span>
          <input name="publishedAt" type="date" value="${escapeHtml(publishedDate)}" />
        </label>
      </div>
    </fieldset>

    <fieldset class="intel-fieldset">
      <legend>钩子与承接 <small>同行说了什么 / 用户下一步去哪</small></legend>
      <div class="intel-form-grid">
        <label class="intel-field full">
          <span>钩子标签 <em>逗号分隔</em></span>
          <input name="hookTags" type="text" value="${escapeHtml((values.hookTags || []).join(", "))}" placeholder="免费/省钱, 教程/接入, 降智/封号" />
        </label>
        <label class="intel-field full">
          <span>Offer / 钩子</span>
          <textarea name="offer" placeholder="例如 0.1 倍率；注册送额度；拼车 6.8 元/月；免费 Claude Code 平替">${escapeHtml(
            values.offer || "",
          )}</textarea>
        </label>
        <label class="intel-field">
          <span>承接 / CTA</span>
          <input name="cta" type="text" value="${escapeHtml(values.cta || "")}" placeholder="评论 / 私信 / 企微 / 主页置顶 / 站点链接" />
        </label>
        <label class="intel-field">
          <span>来源 / 首次发现方式</span>
          <input name="source" type="text" value="${escapeHtml(values.source || "")}" placeholder="公开搜索索引 / 抖音视频页 / 招聘页 / 访谈" />
        </label>
        <label class="intel-field full">
          <span>摘要 / 描述</span>
          <textarea name="summary" placeholder="用自己的话写一句：这条内容在讲什么、为什么值得记录">${escapeHtml(
            values.summary || "",
          )}</textarea>
        </label>
        <label class="intel-field full">
          <span>证据链接 <em>每行一个</em></span>
          <textarea name="evidenceUrls" placeholder="https://…（第三方检测、原报道、平台规则等）">${escapeHtml(
            (values.evidenceUrls || []).join("\n"),
          )}</textarea>
        </label>
      </div>
    </fieldset>

    <fieldset class="intel-fieldset">
      <legend>观察数据 <small>没有公开数据就留空，不要估算</small></legend>
      <div class="intel-form-grid">
        <div class="intel-observed">
          <label class="intel-field">
            <span>赞</span>
            <input name="observed.likes" type="number" min="0" step="1" value="${observed.likes ?? ""}" placeholder="—" />
          </label>
          <label class="intel-field">
            <span>评论</span>
            <input name="observed.comments" type="number" min="0" step="1" value="${observed.comments ?? ""}" placeholder="—" />
          </label>
          <label class="intel-field">
            <span>收藏</span>
            <input name="observed.favorites" type="number" min="0" step="1" value="${observed.favorites ?? ""}" placeholder="—" />
          </label>
          <label class="intel-field">
            <span>转发</span>
            <input name="observed.shares" type="number" min="0" step="1" value="${observed.shares ?? ""}" placeholder="—" />
          </label>
        </div>
      </div>
    </fieldset>

    <fieldset class="intel-fieldset">
      <legend>监测管理 <small>状态 / 下一步 / 复查节奏</small></legend>
      <div class="intel-form-grid">
        <label class="intel-field">
          <span>状态</span>
          <select name="status">${optionHtml(meta.statuses || [], status)}</select>
        </label>
        <label class="intel-field">
          <span>优先级</span>
          <select name="priority">${optionHtml(meta.priorities || [], priority)}</select>
        </label>
        <label class="intel-field">
          <span>负责人</span>
          <input name="owner" type="text" value="${escapeHtml(values.owner || "")}" placeholder="可选" />
        </label>
        <label class="intel-field">
          <span>下次检查日期</span>
          <input name="nextCheckAt" type="date" value="${escapeHtml(nextDate)}" />
        </label>
        <label class="intel-field">
          <span>检查间隔 <em>天</em></span>
          <input name="checkIntervalDays" type="number" min="1" max="365" step="1" value="${escapeHtml(interval)}" />
        </label>
        <label class="intel-field">
          <span>最近检查说明</span>
          <input name="lastCheckNote" type="text" value="${escapeHtml(values.lastCheckNote || "")}" placeholder="人工/探测结果" />
        </label>
        <label class="intel-field full">
          <span>下一步动作</span>
          <input name="nextAction" type="text" value="${escapeHtml(values.nextAction || "")}" placeholder="下次复查时要做什么" />
        </label>
        <label class="intel-field full">
          <span>笔记</span>
          <textarea name="notes" placeholder="自己的判断、证据、风险提醒">${escapeHtml(values.notes || "")}</textarea>
        </label>
      </div>
    </fieldset>

    <div class="intel-form-actions">
      <button class="button button-primary" type="submit">保存情报</button>
      <button class="button" type="button" id="cancelFormBtn">取消</button>
      <span class="form-spacer"></span>
      ${
        isEdit
          ? `<button class="button is-danger" type="button" id="deleteFormBtn" data-id="${escapeHtml(
              item.id,
            )}">删除</button>`
          : ""
      }
    </div>
  </form>`;
}

function openDrawer(item = null) {
  if (state.readOnly) {
    showToast("当前是静态只读快照，不能新增或编辑。");
    return;
  }
  state.editingId = item?.id || null;
  state.probeDone = false;
  const title = $("#drawerTitle");
  const sub = $("#drawerSub");
  if (title) title.textContent = item ? "编辑情报" : "新增情报";
  if (sub) {
    sub.textContent = item ? "更新观察、证据、状态或下一次复查时间。" : "把一条同行动作变成可核验、可复查的记录。";
  }
  const body = $("#drawerBody");
  if (body) body.innerHTML = buildFormHtml(item);
  const drawer = $("#intelDrawer");
  const backdrop = $("#drawerBackdrop");
  if (drawer) {
    drawer.hidden = false;
    drawer.setAttribute("aria-hidden", "false");
  }
  if (backdrop) backdrop.hidden = false;
  document.body.classList.add("drawer-open");
  bindForm(item);
}

function closeDrawer() {
  state.editingId = null;
  state.probeDone = false;
  const drawer = $("#intelDrawer");
  const backdrop = $("#drawerBackdrop");
  if (drawer) {
    drawer.hidden = true;
    drawer.setAttribute("aria-hidden", "true");
  }
  if (backdrop) backdrop.hidden = true;
  document.body.classList.remove("drawer-open");
}

function formValue(form, name) {
  return form.elements?.namedItem(name)?.value ?? "";
}

function splitList(value) {
  return String(value || "")
    .split(/[,，\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function numberOrNull(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const number = Number(raw);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : null;
}

function readFormPayload(form) {
  return {
    platform: formValue(form, "platform"),
    recordType: formValue(form, "recordType"),
    competitor: formValue(form, "competitor").trim(),
    account: formValue(form, "account").trim(),
    title: formValue(form, "title").trim(),
    url: formValue(form, "url").trim(),
    contentFormat: formValue(form, "contentFormat").trim(),
    hookTags: splitList(formValue(form, "hookTags")),
    offer: formValue(form, "offer").trim(),
    cta: formValue(form, "cta").trim(),
    observed: {
      likes: numberOrNull(formValue(form, "observed.likes")),
      comments: numberOrNull(formValue(form, "observed.comments")),
      favorites: numberOrNull(formValue(form, "observed.favorites")),
      shares: numberOrNull(formValue(form, "observed.shares")),
    },
    publishedAt: dateInputToIso(formValue(form, "publishedAt")),
    status: formValue(form, "status"),
    priority: formValue(form, "priority"),
    owner: formValue(form, "owner").trim(),
    nextAction: formValue(form, "nextAction").trim(),
    notes: formValue(form, "notes").trim(),
    summary: formValue(form, "summary").trim(),
    source: formValue(form, "source").trim(),
    evidenceUrls: splitList(formValue(form, "evidenceUrls")),
    lastCheckNote: formValue(form, "lastCheckNote").trim(),
    checkIntervalDays: numberOrNull(formValue(form, "checkIntervalDays")),
    nextCheckAt: dateInputToIso(formValue(form, "nextCheckAt")),
  };
}

function bindForm(item) {
  const form = $("#intelForm");
  if (!form) return;
  const prioritySelect = form.elements?.namedItem("priority");
  const intervalInput = form.elements?.namedItem("checkIntervalDays");
  const nextInput = form.elements?.namedItem("nextCheckAt");
  if (!item && prioritySelect && intervalInput) {
    prioritySelect.addEventListener("change", () => {
      const days = DEFAULT_INTERVALS[prioritySelect.value] || 14;
      intervalInput.value = String(days);
      if (nextInput) nextInput.value = toDateInputValue(addDaysIso(nowIso(), days));
    });
  }
  const probeButton = $("#probeBtn");
  if (probeButton) {
    probeButton.addEventListener("click", async () => {
      const url = formValue(form, "url").trim();
      const result = $("#probeResult");
      if (!url) {
        showToast("先填链接，再探测。");
        return;
      }
      probeButton.disabled = true;
      const original = probeButton.textContent;
      probeButton.textContent = "探测中…";
      try {
        const data = await probeUrl(url);
        if (result) {
          result.hidden = false;
          result.classList.toggle("is-error", !data.ok && !data.title);
          const pieces = [];
          if (data.platformHint) pieces.push(data.platformHint);
          if (data.httpStatus) pieces.push(`HTTP ${data.httpStatus}`);
          if (data.title) pieces.push(`标题：${data.title}`);
          if (data.description) pieces.push(`描述：${truncate(data.description, 160)}`);
          if (!data.ok && data.error) pieces.push(`错误：${data.error}`);
          result.textContent = pieces.join(" · ") || "未取到可用信息，请人工核实。";
        }
        state.probeDone = true;
        const titleInput = form.elements?.namedItem("title");
        const summaryInput = form.elements?.namedItem("summary");
        const lastCheckInput = form.elements?.namedItem("lastCheckNote");
        const usableTitle = data.title && !/页面不见了|登录|验证|error/i.test(data.title) ? data.title : "";
        if (titleInput && !titleInput.value.trim() && usableTitle) titleInput.value = usableTitle;
        if (summaryInput && !summaryInput.value.trim() && data.description) summaryInput.value = data.description;
        for (const key of ["likes", "comments", "favorites", "shares"]) {
          const input = form.elements?.namedItem(`observed.${key}`);
          if (input && !input.value && data.engagement?.[key] != null) {
            input.value = String(data.engagement[key]);
          }
        }
        if (lastCheckInput) {
          lastCheckInput.value = `探测 ${fmtDate(nowIso())} · HTTP ${data.httpStatus || "失败"} · ${
            data.ok ? "公开页可访问" : "公开页未取到"
          }`;
        }
        showToast(
          data.ok
            ? "探测完成：已取到的字段已填入空位，请人工核对。"
            : "探测未成功；平台可能需要登录/App，请人工核实。",
        );
      } catch (err) {
        if (result) {
          result.hidden = false;
          result.classList.add("is-error");
          result.textContent = `探测失败：${err.message}`;
        }
        showToast(`探测失败：${err.message}`);
      } finally {
        probeButton.disabled = false;
        probeButton.textContent = original;
      }
    });
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const payload = readFormPayload(form);
    if (!payload.title) {
      showToast("标题必填。");
      form.elements?.namedItem("title")?.focus();
      return;
    }
    try {
      const editing = Boolean(state.editingId);
      if (state.editingId) {
        await fetchJson(`/api/intel/items/${encodeURIComponent(state.editingId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      } else {
        await fetchJson("/api/intel/items", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      }
      closeDrawer();
      await reloadData(editing ? "已保存修改" : "已新增情报");
    } catch (err) {
      showToast(`保存失败：${err.message}`);
    }
  });
  $("#cancelFormBtn")?.addEventListener("click", closeDrawer);
  $("#deleteFormBtn")?.addEventListener("click", async (event) => {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    if (!window.confirm("确定删除这条情报？此操作不可撤销。")) return;
    try {
      await fetchJson(`/api/intel/items/${encodeURIComponent(id)}`, { method: "DELETE" });
      closeDrawer();
      await reloadData("已删除");
    } catch (err) {
      showToast(`删除失败：${err.message}`);
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Export                                                                     */
/* -------------------------------------------------------------------------- */

function csvCell(value) {
  const text = Array.isArray(value) ? value.join("; ") : String(value ?? "");
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function downloadText(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function exportCsv() {
  const rows = filteredItems();
  const header = [
    "id",
    "平台",
    "记录类型",
    "竞品/品牌",
    "账号/发布者",
    "标题",
    "链接",
    "内容形式",
    "钩子标签",
    "Offer/钩子",
    "承接/CTA",
    "点赞",
    "评论",
    "收藏",
    "转发",
    "发布日期",
    "状态",
    "优先级",
    "负责人",
    "下一步动作",
    "下次检查",
    "检查间隔天数",
    "备注",
    "摘要",
    "来源",
    "证据链接",
    "最近检查说明",
  ];
  const csv = [
    header,
    ...rows.map((item) => [
      item.id,
      item.platform,
      item.recordType,
      item.competitor,
      item.account,
      item.title,
      item.url,
      item.contentFormat,
      (item.hookTags || []).join("; "),
      item.offer,
      item.cta,
      item.observed?.likes ?? "",
      item.observed?.comments ?? "",
      item.observed?.favorites ?? "",
      item.observed?.shares ?? "",
      item.publishedAt ? fmtDate(item.publishedAt) : "",
      item.status,
      item.priority,
      item.owner,
      item.nextAction,
      item.nextCheckAt ? fmtDate(item.nextCheckAt) : "",
      item.checkIntervalDays ?? "",
      item.notes,
      item.summary,
      item.source,
      (item.evidenceUrls || []).join("; "),
      item.lastCheckNote,
    ]),
  ]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
  downloadText(
    `competitor-intel-${fmtDate(nowIso())}.csv`,
    `\ufeff${csv}\r\n`,
    "text/csv;charset=utf-8",
  );
  showToast(`已导出 ${rows.length} 条（当前筛选）`);
}

function exportJson() {
  if (!state.data) return;
  downloadText(
    `competitor-intel-backup-${fmtDate(nowIso())}.json`,
    JSON.stringify(state.data, null, 2),
    "application/json;charset=utf-8",
  );
  showToast("已导出完整 JSON 备份");
}

/* -------------------------------------------------------------------------- */
/* Events                                                                     */
/* -------------------------------------------------------------------------- */

function bindEvents() {
  window.addEventListener("scroll", updateScrollProgress, { passive: true });
  window.addEventListener("resize", updateScrollProgress);
  $("#themeBtn")?.addEventListener("click", toggleTheme);
  $("#reloadBtn")?.addEventListener("click", async () => {
    setLive("busy", "读取中");
    try {
      const data = await loadData();
      applyData(data);
      showToast("已从服务端重新读取");
    } catch (err) {
      setLive("error", "读取失败");
      showToast(`读取失败：${err.message}`);
    }
  });
  for (const selector of ["#addHeroBtn", "#addIntelBtn"]) {
    $(selector)?.addEventListener("click", () => openDrawer(null));
  }
  $("#exportCsvBtn")?.addEventListener("click", exportCsv);
  $("#exportJsonBtn")?.addEventListener("click", exportJson);
  $("#searchInput")?.addEventListener("input", renderFilters);
  for (const selector of [
    "#platformFilter",
    "#recordTypeFilter",
    "#statusFilter",
    "#priorityFilter",
    "#tagFilter",
    "#sortSelect",
    "#dueFilter",
  ]) {
    $(selector)?.addEventListener("change", renderFilters);
  }
  $("#clearFiltersBtn")?.addEventListener("click", () => {
    for (const selector of [
      "#searchInput",
      "#platformFilter",
      "#recordTypeFilter",
      "#statusFilter",
      "#priorityFilter",
      "#tagFilter",
    ]) {
      const el = $(selector);
      if (el) el.value = "";
    }
    const due = $("#dueFilter");
    if (due) due.checked = false;
    const sort = $("#sortSelect");
    if (sort) sort.value = "nextCheck";
    renderFilters();
  });
  $("#intelRows")?.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const id = button.dataset.id;
    const item = state.data?.items?.find((row) => row.id === id);
    if (button.dataset.action === "edit" && item) openDrawer(item);
    if (button.dataset.action === "check") markChecked(id);
    if (button.dataset.action === "delete") removeItem(id);
  });
  $("#queueList")?.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const id = button.dataset.id;
    const item = state.data?.items?.find((row) => row.id === id);
    if (button.dataset.action === "edit" && item) openDrawer(item);
    if (button.dataset.action === "check") markChecked(id);
  });
  $("#watchTerms")?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-copy]");
    if (!button) return;
    try {
      await navigator.clipboard.writeText(button.dataset.copy || "");
      showToast(`已复制：${button.dataset.copy}`);
    } catch {
      showToast("复制失败，请手动选择文字。");
    }
  });
  $("#intelDrawer")?.addEventListener("click", (event) => {
    if (event.target.closest("#drawerClose")) closeDrawer();
  });
  $("#drawerBackdrop")?.addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$("#intelDrawer")?.hidden) closeDrawer();
  });
}

async function boot() {
  initTheme();
  bindEvents();
  updateScrollProgress();
  setLive("busy", "读取中");
  try {
    const data = await loadData();
    applyData(data);
  } catch (err) {
    setLive("error", "读取失败");
    const tbody = $("#intelRows");
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="8" class="table-empty">情报库暂时读取失败：${escapeHtml(
        err.message,
      )}。请确认主服务 http://127.0.0.1:4173 正在运行。</td></tr>`;
    }
    const queue = $("#queueList");
    if (queue) queue.innerHTML = `<div class="queue-empty">读取失败。</div>`;
    showToast("情报库读取失败。");
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
