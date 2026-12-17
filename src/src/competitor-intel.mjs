import fs from "node:fs/promises";
import path from "node:path";
import net from "node:net";
import dns from "node:dns/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const INTEL_PATH = path.join(__dirname, "..", "data", "competitor-intel.json");
const PUBLIC_INTEL_PATH = path.join(__dirname, "..", "public", "data", "competitor-intel.json");

export const INTEL_PLATFORMS = ["小红书", "抖音", "视频号", "招聘/代理", "行业观察"];
export const INTEL_RECORD_TYPES = ["内容", "账号", "投放活动", "招聘", "行业观察", "平台规则"];
export const INTEL_STATUSES = ["待验证", "观察中", "已验证", "已暂停", "已归档"];
export const INTEL_PRIORITIES = ["高", "中", "低"];
export const PRIORITY_INTERVAL_DAYS = { 高: 7, 中: 14, 低: 30 };

const EMPTY_OBSERVED = { likes: null, comments: null, favorites: null, shares: null };
const DEFAULT_META = {
  title: "同行情报台",
  subtitle: "把同行的小红书、抖音、视频号动作，变成可验证、可跟进、可归档的情报。",
  version: 1,
  platforms: INTEL_PLATFORMS,
  recordTypes: INTEL_RECORD_TYPES,
  statuses: INTEL_STATUSES,
  priorities: INTEL_PRIORITIES,
  priorityIntervals: PRIORITY_INTERVAL_DAYS,
  tagSuggestions: [
    "求推荐/问答",
    "测评/降本",
    "教程/接入",
    "免费/省钱",
    "拼车/合租",
    "降智/封号",
    "行业揭秘",
    "价格/倍率",
    "合集/推荐",
    "代理招募",
    "直播",
    "评论截流",
    "C端账号",
    "风险/避雷",
    "品牌/权威",
    "行业观察",
    "招聘",
    "私域",
    "账号矩阵",
  ],
  notes:
    "公开信息 + 人工核验。页面互动数为采样值，不是平台后台数据；小红书/抖音页面可能要求登录或 App，自动探测失败时请人工补录。",
};

const DEFAULT_MONITOR_META = {
  enabled: true,
  engine: "harness_scheduled_web_search",
  label: "自动巡检",
  scheduleText: "每天 09:30 / 21:30",
  lastRunAt: null,
  lastRunStatus: "never",
  lastRunSummary: null,
  lastError: null,
  runs: [],
};

function nowIso() {
  return new Date().toISOString();
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function asString(value, fallback = "") {
  if (value === null || value === undefined) return fallback;
  return String(value).trim();
}

function asBoolean(value) {
  return value === true || value === "true" || value === "1" || value === 1;
}

function asNumberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

function asArray(value) {
  if (Array.isArray(value)) return value.map((item) => asString(item)).filter(Boolean);
  if (typeof value === "string") {
    return value
      .split(/[,，\n]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function uniqueStrings(values, limit = 20) {
  return [...new Set(values.map((value) => asString(value)).filter(Boolean))].slice(0, limit);
}

function parseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function addDays(iso, days) {
  const base = parseDate(iso) || nowIso();
  const date = new Date(base);
  date.setUTCDate(date.getUTCDate() + Number(days || 0));
  return date.toISOString();
}

function parseUrl(value, { allowEmpty = true } = {}) {
  const text = asString(value);
  if (!text) {
    if (allowEmpty) return "";
    throw httpError(400, "请填写链接");
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    throw httpError(400, `链接格式不正确：${text}`);
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw httpError(400, "链接只支持 http/https");
  }
  return url.href;
}

const TRACKING_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "spm",
  "from",
  "share_from",
  "share_source",
  "source",
  "scene",
];

export function canonicalizeIntelUrl(value) {
  const raw = asString(value);
  if (!raw) return "";
  let url;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  url.hash = "";
  for (const key of TRACKING_PARAMS) url.searchParams.delete(key);
  const host = url.hostname.toLowerCase();

  // 小红书：同一篇笔记可能以 /explore/:id、/discovery/item/:id、/item/:id 出现。
  const xhs = url.pathname.match(/\/(?:discovery\/item|explore|item)\/([0-9a-f]+)/i);
  if (/(^|\.)xiaohongshu\.com$/.test(host) && xhs) {
    return `https://www.xiaohongshu.com/discovery/item/${xhs[1]}`;
  }

  // 抖音：精选页、移动分享页、普通视频页指向同一个视频 ID。
  const douyin = url.pathname.match(/\/(?:video|shipin|m\/video)\/(\d+)/);
  if (/(^|\.)douyin\.com$/.test(host) && douyin) {
    return `https://www.douyin.com/video/${douyin[1]}`;
  }

  // 微信公众号：只保留文章身份参数，避免同一篇被不同追踪参数重复录入。
  if (/(^|\.)mp\.weixin\.qq\.com$/.test(host)) {
    const keep = new URLSearchParams();
    for (const key of ["__biz", "mid", "idx", "sn"]) {
      if (url.searchParams.has(key)) keep.set(key, url.searchParams.get(key));
    }
    const pathPart = url.pathname === "/s" ? "" : url.pathname;
    return keep.toString()
      ? `https://mp.weixin.qq.com/s?${keep.toString()}`
      : `https://mp.weixin.qq.com${pathPart}`;
  }

  // 招聘站点：职位身份在路径中，去掉查询参数避免重复。
  if (/(zhaopin|yupao|liepin|zhipin|boss|51job|lagou)\.com$/.test(host)) {
    return `${url.origin}${url.pathname}`;
  }

  url.hostname = host;
  return url.href;
}

function ensureItemDefaults(item) {
  if (!item || typeof item !== "object") return item;
  if (item.autoDiscovered === undefined) item.autoDiscovered = false;
  if (!item.discoveredBy) item.discoveredBy = item.autoDiscovered ? "auto" : "seed";
  if (!item.firstSeenAt) item.firstSeenAt = item.discoveredAt || item.createdAt || null;
  if (item.lastSeenAt === undefined) item.lastSeenAt = null;
  if (!item.monitorQuery) item.monitorQuery = "";
  if (!item.canonicalUrl) item.canonicalUrl = canonicalizeIntelUrl(item.url);
  return item;
}

function parseInterval(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1 || n > 365) {
    throw httpError(400, "检查间隔需为 1–365 天");
  }
  return Math.round(n);
}

export function isIntelDue(item, now = new Date()) {
  if (!item || !item.nextCheckAt) return false;
  if (item.status === "已暂停" || item.status === "已归档") return false;
  const next = new Date(item.nextCheckAt);
  return !Number.isNaN(next.getTime()) && next.getTime() <= now.getTime();
}

export function emptyIntelStore() {
  const generatedAt = nowIso();
  return {
    meta: {
      ...DEFAULT_META,
      monitor: { ...DEFAULT_MONITOR_META },
      seededAt: null,
      updatedAt: generatedAt,
    },
    items: [],
    references: [],
  };
}

function normalizeStore(raw) {
  const store = {
    meta: {
      ...DEFAULT_META,
      ...(raw?.meta || {}),
      platforms: INTEL_PLATFORMS,
      recordTypes: INTEL_RECORD_TYPES,
      statuses: INTEL_STATUSES,
      priorities: INTEL_PRIORITIES,
      priorityIntervals: PRIORITY_INTERVAL_DAYS,
      monitor: {
        ...DEFAULT_MONITOR_META,
        ...(raw?.meta?.monitor || {}),
        runs: Array.isArray(raw?.meta?.monitor?.runs) ? raw.meta.monitor.runs : [],
      },
    },
    items: Array.isArray(raw?.items) ? raw.items.map(ensureItemDefaults) : [],
    references: Array.isArray(raw?.references) ? raw.references : [],
  };
  if (!Array.isArray(store.meta.tagSuggestions) || !store.meta.tagSuggestions.length) {
    store.meta.tagSuggestions = DEFAULT_META.tagSuggestions;
  }
  return store;
}

export async function loadIntelStore() {
  try {
    const raw = await fs.readFile(INTEL_PATH, "utf8");
    return normalizeStore(JSON.parse(raw));
  } catch (err) {
    if (err?.code === "ENOENT") return normalizeStore(emptyIntelStore());
    throw err;
  }
}

let writeQueue = Promise.resolve();

async function saveIntelStore(store) {
  await fs.mkdir(path.dirname(INTEL_PATH), { recursive: true });
  const text = `${JSON.stringify(store, null, 2)}\n`;
  const tempPath = `${INTEL_PATH}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, text, "utf8");
  await fs.rename(tempPath, INTEL_PATH);
  await fs.mkdir(path.dirname(PUBLIC_INTEL_PATH), { recursive: true });
  const publicTempPath = `${PUBLIC_INTEL_PATH}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(publicTempPath, text, "utf8");
  await fs.rename(publicTempPath, PUBLIC_INTEL_PATH);
}

async function mutateIntel(mutator) {
  const run = writeQueue.then(async () => {
    const store = await loadIntelStore();
    const result = await mutator(store);
    store.meta.updatedAt = nowIso();
    await saveIntelStore(store);
    return result;
  });
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function normalizeObserved(input, existing = EMPTY_OBSERVED) {
  const source = input && typeof input === "object" ? input : {};
  return {
    likes: Object.prototype.hasOwnProperty.call(source, "likes")
      ? asNumberOrNull(source.likes)
      : existing.likes ?? null,
    comments: Object.prototype.hasOwnProperty.call(source, "comments")
      ? asNumberOrNull(source.comments)
      : existing.comments ?? null,
    favorites: Object.prototype.hasOwnProperty.call(source, "favorites")
      ? asNumberOrNull(source.favorites)
      : existing.favorites ?? null,
    shares: Object.prototype.hasOwnProperty.call(source, "shares")
      ? asNumberOrNull(source.shares)
      : existing.shares ?? null,
  };
}

export function normalizeIntelItem(input, existing = null, now = nowIso()) {
  const has = (key) => Object.prototype.hasOwnProperty.call(input || {}, key);
  const creating = !existing;
  const item = creating
    ? {
        id: randomUUID(),
        platform: "小红书",
        recordType: "内容",
        competitor: "",
        account: "",
        title: "",
        url: "",
        contentFormat: "",
        hookTags: [],
        offer: "",
        cta: "",
        observed: { ...EMPTY_OBSERVED },
        publishedAt: null,
        status: "待验证",
        priority: "中",
        owner: "",
        nextAction: "",
        notes: "",
        summary: "",
        source: "",
        evidenceUrls: [],
        lastCheckNote: "",
        autoDiscovered: false,
        discoveredBy: "manual",
        firstSeenAt: now,
        lastSeenAt: null,
        monitorQuery: "",
        canonicalUrl: "",
        discoveredAt: now,
        lastCheckedAt: now,
        nextCheckAt: null,
        checkIntervalDays: null,
        createdAt: now,
        updatedAt: now,
      }
    : { ...existing, observed: { ...EMPTY_OBSERVED, ...(existing.observed || {}) } };

  for (const key of [
    "platform",
    "recordType",
    "competitor",
    "account",
    "title",
    "contentFormat",
    "offer",
    "cta",
    "status",
    "priority",
    "owner",
    "nextAction",
    "notes",
    "summary",
    "source",
    "lastCheckNote",
    "discoveredBy",
    "monitorQuery",
  ]) {
    if (has(key)) item[key] = asString(input[key], "");
  }

  if (!item.title) throw httpError(400, "请填写情报标题");
  if (!INTEL_PLATFORMS.includes(item.platform)) {
    throw httpError(400, `平台不合法：${item.platform}`);
  }
  if (!INTEL_RECORD_TYPES.includes(item.recordType)) {
    throw httpError(400, `记录类型不合法：${item.recordType}`);
  }
  if (!INTEL_STATUSES.includes(item.status)) {
    throw httpError(400, `状态不合法：${item.status}`);
  }
  if (!INTEL_PRIORITIES.includes(item.priority)) {
    throw httpError(400, `优先级不合法：${item.priority}`);
  }

  if (has("url") || creating) {
    item.url = parseUrl(input?.url, { allowEmpty: true });
  }
  if (has("autoDiscovered")) item.autoDiscovered = asBoolean(input.autoDiscovered);
  item.canonicalUrl = canonicalizeIntelUrl(item.url);
  if (has("hookTags") || creating) {
    item.hookTags = uniqueStrings(asArray(input?.hookTags), 12);
  }
  if (has("evidenceUrls") || creating) {
    item.evidenceUrls = uniqueStrings(
      asArray(input?.evidenceUrls).map((value) => parseUrl(value, { allowEmpty: false })),
      12,
    );
  }
  if (has("observed") || creating) {
    item.observed = normalizeObserved(input?.observed, item.observed);
  }

  if (has("publishedAt")) item.publishedAt = parseDate(input.publishedAt);
  if (has("discoveredAt") && !creating) item.discoveredAt = parseDate(input.discoveredAt) || item.discoveredAt;
  if (has("lastCheckedAt")) item.lastCheckedAt = parseDate(input.lastCheckedAt) || item.lastCheckedAt;
  if (has("firstSeenAt")) item.firstSeenAt = parseDate(input.firstSeenAt) || item.firstSeenAt || now;
  if (has("lastSeenAt")) item.lastSeenAt = parseDate(input.lastSeenAt);
  if (has("checkIntervalDays")) item.checkIntervalDays = parseInterval(input.checkIntervalDays);

  if (item.checkIntervalDays == null) {
    item.checkIntervalDays = PRIORITY_INTERVAL_DAYS[item.priority] || 14;
  }

  const intervalChanged = has("checkIntervalDays") || has("priority");
  if (has("nextCheckAt")) {
    item.nextCheckAt = parseDate(input.nextCheckAt);
  }
  if (!item.nextCheckAt) {
    const shouldRecompute =
      creating || has("nextCheckAt") || has("lastCheckedAt") || intervalChanged;
    if (shouldRecompute) {
      item.nextCheckAt = addDays(item.lastCheckedAt || now, item.checkIntervalDays);
    }
  }
  if (!item.nextCheckAt) {
    item.nextCheckAt = addDays(item.lastCheckedAt || now, item.checkIntervalDays);
  }

  item.updatedAt = now;
  if (creating) item.createdAt = now;
  return item;
}

export async function createIntelItem(input) {
  return mutateIntel(async (store) => {
    const item = normalizeIntelItem(input, null, nowIso());
    store.items.unshift(item);
    return item;
  });
}

export async function updateIntelItem(id, patch) {
  return mutateIntel(async (store) => {
    const index = store.items.findIndex((item) => item.id === id);
    if (index === -1) throw httpError(404, "情报不存在");
    const next = normalizeIntelItem(patch || {}, store.items[index], nowIso());
    next.id = store.items[index].id;
    next.createdAt = store.items[index].createdAt || next.createdAt;
    store.items[index] = next;
    return next;
  });
}

export async function deleteIntelItem(id) {
  return mutateIntel(async (store) => {
    const index = store.items.findIndex((item) => item.id === id);
    if (index === -1) throw httpError(404, "情报不存在");
    const [removed] = store.items.splice(index, 1);
    return removed;
  });
}

const AUTO_TAG_RULES = [
  [/免费|白嫖|0\s*元|0\s*成本|不要钱/i, "免费/省钱"],
  [/教程|接入|Base\s*URL|WSL2|配置|部署|客户端|一键/i, "教程/接入"],
  [/测评|实测|评测|对比|排名|降本/i, "测评/降本"],
  [/拼车|合租|共享账号|代充|车位/i, "拼车/合租"],
  [/降智|封号|风控|掉智|限制/i, "降智/封号"],
  [/0\.1\s*倍率|倍率|价格|报价|便宜|低价|几毛|省钱/i, "价格/倍率"],
  [/求推荐|推荐|哪家|好用|求指导/i, "求推荐/问答"],
  [/代理|分销|副业|佣金|推广|加盟|销售|收徒/i, "代理招募"],
  [/招聘|招人|岗位|月薪|兼职/i, "招聘"],
  [/API中转|API\s*中转|中转站|聚合平台|模型网关|Token|token/i, "API中转"],
  [/一手号池|号池|纯血|官转|直连/i, "一手号池"],
  [/月入|躺赚|搞钱|二道贩子|暴利|副业/i, "行业揭秘"],
];

const AUTO_RELEVANCE =
  /API|Token|token|中转|模型|Claude|GPT|Codex|Cursor|OpenAI|Anthropic|Gemini|DeepSeek|GLM|Kimi|免费额度|拼车|降智|代理|分销|副业|账号|充值|AI\s*编程|编程工具|订阅|倍率|网关/i;

function cleanIntelUrl(value) {
  const raw = asString(value);
  if (!raw) return "";
  let url;
  try {
    url = new URL(raw);
  } catch {
    return "";
  }
  if (!["http:", "https:"].includes(url.protocol)) return "";
  url.hash = "";
  for (const key of TRACKING_PARAMS) url.searchParams.delete(key);
  return url.href;
}

function autoPlatformFor(url) {
  const host = url.hostname.toLowerCase();
  if (/(^|\.)xiaohongshu\.com$/.test(host) || host.endsWith("xhslink.com")) {
    return { platform: "小红书", recordType: "内容", contentFormat: "图文" };
  }
  if (/(^|\.)douyin\.com$/.test(host) || host.endsWith("iesdouyin.com")) {
    return { platform: "抖音", recordType: "内容", contentFormat: "短视频" };
  }
  if (/(^|\.)mp\.weixin\.qq\.com$/.test(host) || /(^|\.)weixin\.qq\.com$/.test(host)) {
    return { platform: "行业观察", recordType: "行业观察", contentFormat: "文章" };
  }
  if (/(zhaopin|yupao|liepin|zhipin|boss|51job|lagou)\.com$/.test(host)) {
    return { platform: "招聘/代理", recordType: "招聘", contentFormat: "招聘帖" };
  }
  if (/bilibili\.com$|b23\.tv$/.test(host)) {
    return { platform: "行业观察", recordType: "内容", contentFormat: "视频" };
  }
  if (/github\.com$/.test(host)) {
    return { platform: "行业观察", recordType: "行业观察", contentFormat: "开源项目" };
  }
  return { platform: "行业观察", recordType: "行业观察", contentFormat: "文章" };
}

function deriveAutoTags(text) {
  const tags = [];
  for (const [pattern, tag] of AUTO_TAG_RULES) {
    if (pattern.test(text)) tags.push(tag);
  }
  return uniqueStrings(tags, 6);
}

function collectKnownCompetitors(store) {
  const names = new Set();
  for (const item of store.items) {
    if (item.competitor) names.add(item.competitor);
  }
  for (const name of store.meta?.watchTerms?.competitors || []) names.add(name);
  return [...names]
    .flatMap((name) => String(name).split(/\s*\/\s*/))
    .map((name) => name.trim())
    .filter(
      (name) =>
        name &&
        name.length >= 2 &&
        !/未识别|未知|匿名|生态|卖家|代理商|分销商|代理\/|C端|个人|博主|类型/.test(name),
    )
    .sort((a, b) => b.length - a.length);
}

function isGenericAutoTitle(title) {
  return !title || /^(相关视频|读屏标签|热门分类|发现更多|搜索结果?|小红书搜索)/.test(title);
}

function isAutoCandidateRelevant(text, platform) {
  if (!text.trim()) return false;
  if (platform === "招聘/代理") return /API|token|中转|AI|销售|推广|代理|招聘/i.test(text);
  return AUTO_RELEVANCE.test(text);
}

function autoTitleKey(value) {
  const key = asString(value)
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .toLowerCase();
  return key.length >= 8 ? key : "";
}

function prepareAutoCandidate(raw, { knownCompetitors, source, query, now, host }) {
  const originalTitle = asString(raw?.title).slice(0, 300);
  const description = asString(raw?.description ?? raw?.summary ?? raw?.snippet).slice(0, 800);
  const cleanUrl = cleanIntelUrl(raw?.url);
  if (!cleanUrl) return { invalid: "缺少合法链接" };
  const url = new URL(cleanUrl);
  const derived = autoPlatformFor(url);
  const text = `${originalTitle} ${description}`;

  let platform = derived.platform;
  let recordType = derived.recordType;
  if (raw?.platform && INTEL_PLATFORMS.includes(raw.platform)) platform = raw.platform;
  if (raw?.recordType && INTEL_RECORD_TYPES.includes(raw.recordType)) recordType = raw.recordType;
  if (
    (derived.platform === "行业观察" || derived.platform === "视频号") &&
    /视频号|微信视频号/.test(text)
  ) {
    platform = "视频号";
    recordType = "内容";
  }

  let title = originalTitle;
  if (isGenericAutoTitle(title) && description) {
    title = description.split(/[。；;\n]/)[0].slice(0, 90);
  }
  if (!title) return { invalid: "缺少标题" };
  if (!isAutoCandidateRelevant(text || title, platform)) return { skipped: "与 API 中转/竞争者主题无关" };

  const competitor =
    asString(raw?.competitor) ||
    knownCompetitors.find((name) => text.includes(name)) ||
    "未识别（自动发现）";
  const tags = deriveAutoTags(text);
  const highSignal =
    /0\.1\s*倍率|一手号池|纯血|55%|代理|分销|副业|佣金|招聘|销售|封号|降智/.test(text);
  const priority = raw?.priority && INTEL_PRIORITIES.includes(raw.priority) ? raw.priority : highSignal ? "高" : "中";
  const account = asString(raw?.account) || "未识别（自动发现）";
  const sourceLabel = `自动监测（${source}）`;

  return {
    input: {
      platform,
      recordType,
      competitor,
      account,
      title,
      url: cleanUrl,
      contentFormat: derived.contentFormat,
      hookTags: tags,
      offer: description.slice(0, 420),
      cta: "",
      observed: { ...EMPTY_OBSERVED },
      publishedAt: asString(raw?.publishedAt) || null,
      status: "观察中",
      priority,
      owner: "",
      nextAction: "",
      notes: `自动发现：${source}${query ? ` · 查询“${query}”` : ""}；尚未在平台内人工核验。`,
      summary: description,
      source: sourceLabel,
      evidenceUrls: [],
      lastCheckNote: `自动监测 ${String(now).slice(0, 10)}：搜索索引可见（${source}）`,
      checkIntervalDays: 30,
      autoDiscovered: true,
      discoveredBy: source,
      firstSeenAt: now,
      lastSeenAt: now,
      monitorQuery: query || "",
    },
    canonicalUrl: canonicalizeIntelUrl(cleanUrl),
    url: cleanUrl,
  };
}

export async function applyIntelHarvest({
  candidates = [],
  source = "web_search",
  queries = [],
  note = "",
  errors = [],
  runAt = nowIso(),
  durationMs = null,
} = {}) {
  if (!Array.isArray(candidates)) throw httpError(400, "candidates 必须是数组");
  const at = parseDate(runAt) || nowIso();
  const queryList = uniqueStrings(asArray(queries), 30);
  const errorList = asArray(errors).slice(0, 12);
  return mutateIntel(async (store) => {
    const knownCompetitors = collectKnownCompetitors(store);
    const byCanonical = new Map(
      store.items.map((item) => [ensureItemDefaults(item).canonicalUrl, item]).filter(([key]) => key),
    );
    const byTitle = new Map();
    for (const item of store.items) {
      const key = autoTitleKey(item.title);
      if (key) byTitle.set(`${item.platform}|${key}`, item);
    }
    const batchCanonical = new Set();
    const addedItems = [];
    let added = 0;
    let seen = 0;
    let skipped = 0;
    let invalid = 0;

    for (const raw of candidates) {
      if (!raw || typeof raw !== "object") {
        invalid += 1;
        continue;
      }
      const rawHost = (() => {
        try {
          return new URL(asString(raw.url)).hostname;
        } catch {
          return "";
        }
      })();
      const query = asString(raw.query) || queryList[0] || "";
      const prepared = prepareAutoCandidate(raw, {
        knownCompetitors,
        source,
        query,
        now: at,
        host: rawHost,
      });
      if (prepared.invalid) {
        invalid += 1;
        continue;
      }
      if (prepared.skipped) {
        skipped += 1;
        continue;
      }

      const existing = byCanonical.get(prepared.canonicalUrl);
      if (existing) {
        existing.lastSeenAt = at;
        if (existing.autoDiscovered) {
          existing.lastCheckedAt = at;
          existing.lastCheckNote = `自动监测 ${at.slice(0, 10)}：搜索索引可见（${source}）`;
          existing.nextCheckAt = addDays(at, Number(existing.checkIntervalDays) || 30);
        }
        existing.updatedAt = at;
        seen += 1;
        continue;
      }

      const titleKey = autoTitleKey(prepared.input.title);
      const titleExisting = titleKey
        ? byTitle.get(`${prepared.input.platform}|${titleKey}`)
        : null;
      if (titleExisting) {
        titleExisting.lastSeenAt = at;
        if (titleExisting.autoDiscovered) {
          titleExisting.lastCheckedAt = at;
          titleExisting.lastCheckNote = `自动监测 ${at.slice(0, 10)}：搜索索引可见（${source}）`;
          titleExisting.nextCheckAt = addDays(at, Number(titleExisting.checkIntervalDays) || 30);
        }
        titleExisting.updatedAt = at;
        seen += 1;
        continue;
      }
      if (batchCanonical.has(prepared.canonicalUrl)) {
        skipped += 1;
        continue;
      }

      const item = normalizeIntelItem(prepared.input, null, at);
      store.items.unshift(item);
      addedItems.push(item);
      byCanonical.set(prepared.canonicalUrl, item);
      if (titleKey) byTitle.set(`${prepared.input.platform}|${titleKey}`, item);
      batchCanonical.add(prepared.canonicalUrl);
      added += 1;
    }

    const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const status = errorList.length ? (added || seen ? "partial" : "error") : "ok";
    const summary = {
      source,
      at,
      queries: queryList,
      candidates: candidates.length,
      added,
      seen,
      skipped,
      invalid,
      errors: errorList,
      note,
      durationMs,
    };
    const monitor = {
      ...DEFAULT_MONITOR_META,
      ...(store.meta.monitor || {}),
      runs: Array.isArray(store.meta.monitor?.runs) ? store.meta.monitor.runs : [],
    };
    monitor.enabled = true;
    monitor.lastRunAt = at;
    monitor.lastRunStatus = status;
    monitor.lastRunSummary = summary;
    monitor.lastError = errorList[0] || null;
    monitor.runs = [
      {
        id: runId,
        at,
        status,
        source,
        queries: queryList,
        candidates: candidates.length,
        added,
        seen,
        skipped,
        invalid,
        errors: errorList,
        note,
        durationMs,
      },
      ...monitor.runs,
    ].slice(0, 30);
    store.meta.monitor = monitor;
    return {
      added,
      seen,
      skipped,
      invalid,
      addedItems,
      run: monitor.runs[0],
      lastRunAt: at,
      status,
    };
  });
}

function decodeHtml(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/\s+/g, " ")
    .trim();
}

function metaContent(html, key) {
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']*)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${key}["']`, "i"),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(html);
    if (match) return decodeHtml(match[1]);
  }
  return "";
}

function stripTags(value) {
  return decodeHtml(String(value || "").replace(/<[^>]+>/g, " "));
}

function extractEngagement(html) {
  const text = String(html || "");
  const read = (patterns) => {
    for (const pattern of patterns) {
      const match = pattern.exec(text);
      if (match) return Number(match[1]);
    }
    return null;
  };
  return {
    likes: read([/"diggCount":(\d+)/, /"liked_count":"?(\d+)/, /"likeCount":(\d+)/]),
    comments: read([/"commentCount":(\d+)/, /"comment_count":"?(\d+)/]),
    favorites: read([/"collectCount":(\d+)/, /"collected_count":"?(\d+)/, /"favoriteCount":(\d+)/]),
    shares: read([/"shareCount":(\d+)/, /"share_count":"?(\d+)/]),
  };
}

function platformForHost(host) {
  const value = host.toLowerCase();
  if (value.includes("xiaohongshu.com") || value.includes("xhslink.com")) return "小红书";
  if (value.includes("douyin.com")) return "抖音";
  if (value.includes("weixin.qq.com") || value.includes("qq.com")) return "视频号";
  if (value.includes("zhaopin.com") || value.includes("yupao.com")) return "招聘/代理";
  return "其他";
}

function platformHint(host, title, httpStatus) {
  const value = host.toLowerCase();
  if (value.includes("xiaohongshu.com") || value.includes("xhslink.com")) {
    if (/页面不见了|登录|验证|error/i.test(title) || httpStatus === 404) {
      return "小红书匿名环境常返回 404/登录页；请在 App 内人工核对发布者、评论与互动数据。";
    }
    return "小红书页面可能需要登录或 App 渲染；自动抓取只作辅助，互动数据请人工复核。";
  }
  if (value.includes("douyin.com")) {
    return "抖音页面常为 JS 客户端壳，标题/互动数据可能抓不到；请在抖音 App 内人工核实。";
  }
  if (value.includes("weixin.qq.com")) {
    return "公众号文章可能可读；视频号内容通常无公开网页，建议直接从视频号/企微组件核验。";
  }
  return "公开网页抓取结果，仅作辅助；请人工复核内容当前状态。";
}

function isPrivateIp(address) {
  if (!address) return false;
  if (net.isIPv4(address)) {
    const parts = address.split(".").map(Number);
    return (
      parts[0] === 0 ||
      parts[0] === 10 ||
      parts[0] === 127 ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168)
    );
  }
  if (net.isIPv6(address)) {
    const value = address.toLowerCase();
    if (value === "::1" || value === "::") return true;
    if (value.startsWith("fc") || value.startsWith("fd") || value.startsWith("fe80:")) return true;
  }
  return false;
}

async function assertSafeProbeUrl(rawUrl) {
  let url;
  try {
    url = new URL(asString(rawUrl));
  } catch {
    throw httpError(400, "链接格式不正确");
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw httpError(400, "只支持 http/https 链接");
  }
  const host = url.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw httpError(400, "不支持本机或内网地址");
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw httpError(400, "不支持内网 IP");
  } else {
    try {
      const addresses = await dns.lookup(host, { all: true });
      if (addresses.some((entry) => isPrivateIp(entry.address))) {
        throw httpError(400, "不支持解析到内网的地址");
      }
    } catch (err) {
      if (err.status) throw err;
      // DNS 失败交给 fetch 统一报错。
    }
  }
  return url;
}

async function readLimitedText(response, maxBytes = 600000) {
  const reader = response.body?.getReader?.();
  if (!reader) return (await response.text()).slice(0, maxBytes);
  const chunks = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    const keep = value.subarray(0, maxBytes - total);
    chunks.push(Buffer.from(keep));
    total += keep.length;
    if (keep.length < value.length) break;
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function probeIntelUrl(rawUrl) {
  const url = await assertSafeProbeUrl(rawUrl);
  let response;
  try {
    response = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(20000),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7",
      },
    });
  } catch (err) {
    return {
      ok: false,
      error: err?.message || "抓取失败",
      inputUrl: url.href,
      fetchedAt: nowIso(),
    };
  }
  const finalUrl = response.url || url.href;
  const host = (() => {
    try {
      return new URL(finalUrl).hostname;
    } catch {
      return url.hostname;
    }
  })();
  let html = "";
  try {
    html = await readLimitedText(response);
  } catch {
    html = "";
  }
  const title = stripTags(
    metaContent(html, "og:title") ||
      (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] ||
      "",
  ).slice(0, 300);
  const description = stripTags(
    metaContent(html, "og:description") || metaContent(html, "description") || "",
  ).slice(0, 600);
  const engagement = extractEngagement(html);
  const platform = platformForHost(host);
  const hint = platformHint(host, title, response.status);
  return {
    ok: response.ok,
    inputUrl: url.href,
    finalUrl,
    host,
    platform,
    httpStatus: response.status,
    title,
    description,
    engagement,
    platformHint: hint,
    fetchedAt: nowIso(),
    error: response.ok ? null : `HTTP ${response.status}`,
  };
}
