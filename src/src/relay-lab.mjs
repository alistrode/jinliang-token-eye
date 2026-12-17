import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { requestJson } from "./sources.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, "..");
export const RELAY_LAB_PATH = path.join(ROOT, "data", "relay-lab.json");
export const OFFICIAL_SEED_PATH = path.join(ROOT, "data", "official-prices.json");

export const JVLANG_BEST_URL = "https://jvlangai.com/assets/v2/data/best/gemini-api.json";
export const JVLANG_BEST_PAGE = "https://jvlangai.com/best/gemini-api";
export const JVLANG_STATION_BASE = "https://jvlangai.com/assets/v2/data/station/";
export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
export const DEFAULT_FX_CNY_PER_USD = 7.2;
export const BENCHMARK_CNY_PER_YI = 10;

/**
 * 只保留现役、可公开核对美元价的模型。Gemini 用于监测站内报价的倍率，
 * GPT 用于把便签里的「10 元 / 亿 Token」锚点换算成可比较的单位。
 */
export const OFFICIAL_MODEL_SPECS = [
  { id: "google/gemini-4-neon", vendor: "Google", label: "Gemini 4 Neon" },
  { id: "google/gemini-4-carbon", vendor: "Google", label: "Gemini 4 Carbon" },
  { id: "google/gemini-4-argon", vendor: "Google", label: "Gemini 4 Argon" },
  { id: "google/gemini-4-hydrogen", vendor: "Google", label: "Gemini 4 Hydrogen" },
  { id: "google/gemini-3.8-flash", vendor: "Google", label: "Gemini 3.8 Flash" },
  { id: "google/gemini-3.7-flash", vendor: "Google", label: "Gemini 3.7 Flash" },
  { id: "google/gemini-3.6-flash", vendor: "Google", label: "Gemini 3.6 Flash" },
  { id: "google/gemini-3.5-flash", vendor: "Google", label: "Gemini 3.5 Flash" },
  { id: "google/gemini-3.5-flash-lite", vendor: "Google", label: "Gemini 3.5 Flash Lite" },
  { id: "google/gemini-3.1-pro-preview", vendor: "Google", label: "Gemini 3.1 Pro Preview" },
  { id: "google/gemini-3.1-flash-lite", vendor: "Google", label: "Gemini 3.1 Flash Lite" },
  { id: "google/gemini-3-flash-preview", vendor: "Google", label: "Gemini 3 Flash Preview" },
  { id: "google/gemini-3.1-flash-image", vendor: "Google", label: "Gemini 3.1 Flash Image" },
  { id: "google/gemini-3-pro-image", vendor: "Google", label: "Gemini 3 Pro Image" },
  { id: "google/gemini-2.5-flash-lite", vendor: "Google", label: "Gemini 2.5 Flash Lite" },
  { id: "google/gemini-2.5-pro-preview", vendor: "Google", label: "Gemini 2.5 Pro Preview" },
  { id: "google/gemini-2.5-flash-image", vendor: "Google", label: "Gemini 2.5 Flash Image" },
  { id: "google/gemini-nano-banana-2.1", vendor: "Google", label: "Nano Banana 2.1" },
  { id: "google/gemini-nano-banana-3", vendor: "Google", label: "Nano Banana 3" },
  { id: "openai/gpt-6.3-astra", vendor: "OpenAI", label: "GPT-6.3 Astra" },
  { id: "openai/gpt-6.2-astra", vendor: "OpenAI", label: "GPT-6.2 Astra" },
  { id: "openai/gpt-6.2-sol", vendor: "OpenAI", label: "GPT-6.2 Sol" },
  { id: "openai/gpt-6.1-sol", vendor: "OpenAI", label: "GPT-6.1 Sol" },
  { id: "openai/gpt-6.1-terra", vendor: "OpenAI", label: "GPT-6.1 Terra" },
  { id: "openai/gpt-6-luna", vendor: "OpenAI", label: "GPT-6 Luna" },
];

const dateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function todayShanghai(now = new Date()) {
  return dateFmt.format(now);
}

function finite(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function medianOf(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function parseOpenRouterPrices(payload) {
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const byId = new Map(rows.map((row) => [row?.id, row]));
  const official = [];
  for (const spec of OFFICIAL_MODEL_SPECS) {
    const row = byId.get(spec.id);
    if (!row) continue;
    const input = finite(Number(row?.pricing?.prompt) * 1e6);
    const output = finite(Number(row?.pricing?.completion) * 1e6);
    if (!Number.isFinite(input) || !Number.isFinite(output)) continue;
    official.push({
      id: spec.id,
      baseId: spec.id.split("/").pop(),
      vendor: spec.vendor,
      label: spec.label,
      inputUsdPerM: Number(input.toFixed(6)),
      outputUsdPerM: Number(output.toFixed(6)),
      contextLength: finite(row?.context_length),
    });
  }
  if (official.length < 5) {
    throw new Error("OpenRouter 返回的官方参考价不足，无法构建倍率台");
  }
  return official;
}

function slugFromDetail(detail) {
  const text = String(detail || "");
  const match = /\/station\/([^/?#]+)/.exec(text);
  return match ? match[1] : null;
}

export function isSafeStationSlug(slug) {
  return typeof slug === "string" && /^[a-z0-9][a-z0-9-]{0,119}$/i.test(slug);
}

export function parseGeminiBest(payload) {
  const entries = Array.isArray(payload?.entries) ? payload.entries : [];
  if (!entries.length) throw new Error("Jvlang Gemini 榜单为空");
  const stations = entries
    .map((entry, index) => {
      const slug = slugFromDetail(entry?.d);
      const price = entry?.rp
        ? {
            input: finite(entry.rp.i),
            output: finite(entry.rp.o),
            currency: entry.rp.c || null,
          }
        : null;
      return {
        rank: finite(entry?.r) ?? index + 1,
        name: String(entry?.n || "未命名站点"),
        host: String(entry?.h || ""),
        slug,
        detailUrl: entry?.d ? `https://jvlangai.com${entry.d}` : null,
        homeUrl: entry?.h ? `https://${entry.h}` : null,
        streakDays: finite(entry?.ok) ?? 0,
        observedDays: finite(entry?.od) ?? 0,
        uptimePct: finite(entry?.up),
        geminiQuoteCount: finite(entry?.zq) ?? 0,
        totalQuoteCount: finite(entry?.tq) ?? 0,
        models: Array.isArray(entry?.mn) ? entry.mn.map(String) : [],
        referencePrice:
          price && Number.isFinite(price.input) && Number.isFinite(price.output) ? price : null,
      };
    })
    .filter((station) => station.name && station.slug);

  const priced = stations.filter(
    (station) =>
      station.referencePrice &&
      station.referencePrice.currency === "USD_CREDIT" &&
      Number.isFinite(station.referencePrice.input),
  );
  const inputValues = priced.map((station) => station.referencePrice.input);
  const modelCounts = new Map();
  for (const station of stations) {
    for (const model of station.models) modelCounts.set(model, (modelCounts.get(model) || 0) + 1);
  }
  const modelCoverage = [...modelCounts.entries()]
    .map(([model, count]) => ({ model, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);
  const gemini4Stations = stations.filter((station) =>
    station.models.some((model) => /^gemini-4-(neon|carbon|argon|hydrogen)/i.test(model)),
  );
  const duplicateGroups = new Map();
  for (const station of stations) {
    if (!station.referencePrice) continue;
    const key = `${station.referencePrice.input}|${station.referencePrice.output}|${station.models
      .slice()
      .sort()
      .join(",")}`;
    duplicateGroups.set(key, (duplicateGroups.get(key) || 0) + 1);
  }
  const duplicateClusters = [...duplicateGroups.values()].filter((count) => count > 1);

  return {
    slug: payload?.slug || "gemini-api",
    stations,
    summary: {
      stationCount: stations.length,
      geminiQuoteCount: stations.reduce((sum, station) => sum + station.geminiQuoteCount, 0),
      totalQuoteCount: stations.reduce((sum, station) => sum + station.totalQuoteCount, 0),
      pricedStationCount: priced.length,
      medianReferenceInputUsd: medianOf(inputValues),
      minReferenceInputUsd: inputValues.length ? Math.min(...inputValues) : null,
      gemini4StationCount: gemini4Stations.length,
      modelCoverage,
      identicalQuoteClusters: duplicateClusters.length,
      identicalQuoteStations: duplicateClusters.reduce((sum, count) => sum + count, 0),
      maxIdenticalQuoteCluster: duplicateClusters.length ? Math.max(...duplicateClusters) : 1,
    },
  };
}

function cleanModelName(raw) {
  let name = String(raw || "")
    .trim()
    .toLowerCase();
  name = name.replace(/^(?:\[[^\]]+\])+/g, "");
  name = name.replace(/^ai_studio\./, "");
  name = name.replace(/^google\//, "");
  name = name.replace(/^models\//, "");
  return name;
}

const VARIANT_SUFFIX = /-(high|low|thinking|nothinking|search|customtools|max|mini|free|\d+k)$/;

/**
 * 将站内模型名尽量映射到 OpenRouter 的现役模型价。精确命中优先；
 * 去掉 high/low/thinking/1k 之类变体后缀后命中时标成 variant，界面会提示是近似。
 */
export function resolveOfficialModel(rawModelName, officialByBaseId) {
  const base = cleanModelName(rawModelName);
  if (!base) return null;
  if (officialByBaseId.has(base)) {
    return { official: officialByBaseId.get(base), match: "exact" };
  }
  let candidate = base;
  for (let i = 0; i < 3; i++) {
    if (!VARIANT_SUFFIX.test(candidate)) break;
    candidate = candidate.replace(VARIANT_SUFFIX, "");
    if (officialByBaseId.has(candidate)) {
      return { official: officialByBaseId.get(candidate), match: "variant" };
    }
  }
  return null;
}

export function buildOfficialByBaseId(officialModels) {
  const map = new Map();
  for (const model of officialModels) {
    map.set(model.baseId.toLowerCase(), model);
  }
  return map;
}

export function parseStationDetail(payload, officialModels) {
  const rows = Array.isArray(payload?.rows) ? payload.rows : [];
  const officialByBaseId = buildOfficialByBaseId(officialModels || []);
  const grouped = new Map();
  let geminiRows = 0;

  for (const row of rows) {
    const model = String(row?.model || "").trim();
    if (!model || !/gemini/i.test(model)) continue;
    geminiRows += 1;
    const input = finite(row?.input);
    const output = finite(row?.output);
    if (!Number.isFinite(input) && !Number.isFinite(output)) continue;
    const unit = row?.unit === "1m_tokens" ? "1m_tokens" : String(row?.unit || "unknown");
    const currency = String(row?.currency || "unknown");
    const key = `${cleanModelName(model)}|${currency}|${unit}`;
    let item = grouped.get(key);
    if (!item) {
      item = {
        model,
        currency,
        unit,
        minInput: null,
        minOutput: null,
        maxInput: null,
        maxOutput: null,
        cheapestGroup: null,
        groups: new Set(),
        okRows: 0,
      };
      grouped.set(key, item);
    }
    if (row?.status && row.status !== "ok") continue;
    item.okRows += 1;
    if (row?.group) item.groups.add(row.group);
    if (Number.isFinite(input)) {
      item.minInput = item.minInput == null ? input : Math.min(item.minInput, input);
      item.maxInput = item.maxInput == null ? input : Math.max(item.maxInput, input);
      if (input === item.minInput) item.cheapestGroup = row.group || item.cheapestGroup;
    }
    if (Number.isFinite(output)) {
      item.minOutput = item.minOutput == null ? output : Math.min(item.minOutput, output);
      item.maxOutput = item.maxOutput == null ? output : Math.max(item.maxOutput, output);
    }
  }

  const quotes = [...grouped.values()]
    .map(({ groups, ...item }) => {
      const resolved = resolveOfficialModel(item.model, officialByBaseId);
      const official = resolved?.official || null;
      const tokenPriced = item.unit === "1m_tokens";
      const multiplier =
        tokenPriced &&
        official &&
        Number.isFinite(official.inputUsdPerM) &&
        official.inputUsdPerM > 0 &&
        Number.isFinite(item.minInput)
          ? {
              input: item.minInput / official.inputUsdPerM,
              output:
                Number.isFinite(item.minOutput) && official.outputUsdPerM > 0
                  ? item.minOutput / official.outputUsdPerM
                  : null,
              match: resolved.match,
            }
          : null;
      return {
        ...item,
        groupCount: groups.size,
        official: official
          ? {
              id: official.id,
              label: official.label,
              inputUsdPerM: official.inputUsdPerM,
              outputUsdPerM: official.outputUsdPerM,
              match: resolved.match,
            }
          : null,
        multiplier,
      };
    })
    .sort((a, b) => {
      const unitRank = (item) => (item.unit === "1m_tokens" ? 0 : 1);
      if (unitRank(a) !== unitRank(b)) return unitRank(a) - unitRank(b);
      const officialRank = (item) =>
        item.official ? (item.official.match === "exact" ? 0 : 1) : 2;
      if (officialRank(a) !== officialRank(b)) return officialRank(a) - officialRank(b);
      const priceRank = (item) => item.multiplier?.input ?? item.minInput ?? Infinity;
      return priceRank(a) - priceRank(b) || a.model.localeCompare(b.model);
    });

  return {
    snapshot: payload?.snapshot || null,
    kind: payload?.kind || null,
    domain: payload?.domain || null,
    totalRows: rows.length,
    geminiRows,
    quotes: quotes.slice(0, 80),
    totalGeminiModels: quotes.length,
  };
}

export async function buildRelayLab({ persist = true } = {}) {
  const generatedAt = new Date().toISOString();
  const failures = [];
  let official = null;
  let officialSource = "OpenRouter 实时";
  try {
    const openRouter = await requestJson(OPENROUTER_MODELS_URL, {
      label: "OpenRouter models",
      timeout: 45000,
    });
    official = parseOpenRouterPrices(openRouter);
  } catch (err) {
    failures.push({ key: "openrouter", error: err.message });
    official = await loadOfficialFallback();
    officialSource = "本地官方价底稿（OpenRouter 本次未取到）";
  }
  const geminiBest = await requestJson(JVLANG_BEST_URL, {
    label: "Jvlang Gemini best",
    timeout: 45000,
  });
  if (officialSource === "OpenRouter 实时") {
    try {
      await fs.mkdir(path.dirname(OFFICIAL_SEED_PATH), { recursive: true });
      await fs.writeFile(
        OFFICIAL_SEED_PATH,
        `${JSON.stringify(
          {
            source: OPENROUTER_MODELS_URL,
            retrievedAt: generatedAt,
            models: official,
          },
          null,
          2,
        )}\n`,
        "utf8",
      );
    } catch (err) {
      failures.push({ key: "official-seed", error: `无法写入官方价底稿：${err.message}` });
    }
  }
  const { stations, summary } = parseGeminiBest(geminiBest);
  const data = {
    meta: {
      generatedAt,
      today: todayShanghai(),
      failures,
      officialSource,
      defaultFxCnyPerUsd: DEFAULT_FX_CNY_PER_USD,
      benchmark: {
        cnyPerYi: BENCHMARK_CNY_PER_YI,
        source: "用户便签 12月18日.odt",
        note: "「GPT 大概是 10 元 / 1 亿 Token」是待核验的成本锚点，不是已核实的供应商报价。",
      },
      sources: [
        {
          id: "jvlang-gemini-best",
          title: "巨浪 AI · Gemini API 稳定低价专区",
          url: JVLANG_BEST_PAGE,
          dataUrl: JVLANG_BEST_URL,
          retrievedAt: generatedAt,
        },
        {
          id: "openrouter-models",
          title: "OpenRouter Models API（官方参考价）",
          url: OPENROUTER_MODELS_URL,
          retrievedAt: generatedAt,
        },
      ],
      scope:
        "监测对象是 Jvlang 当前筛选出的 Gemini 稳定中转站。公开标价单位为站内美元余额 / 百万 Token，未含充值比例、分组条件与模型验真；API 可用性、资金与数据安全需另行核验。",
    },
    official,
    summary,
    stations,
  };
  if (persist) {
    await fs.mkdir(path.dirname(RELAY_LAB_PATH), { recursive: true });
    await fs.writeFile(RELAY_LAB_PATH, JSON.stringify(data, null, 2), "utf8");
  }
  return data;
}

async function loadOfficialFallback() {
  try {
    const raw = await fs.readFile(OFFICIAL_SEED_PATH, "utf8");
    const seed = JSON.parse(raw);
    if (!Array.isArray(seed.models) || seed.models.length < 5) throw new Error("seed too small");
    return seed.models;
  } catch {
    const previous = await loadRelayLab();
    if (Array.isArray(previous.official) && previous.official.length >= 5) return previous.official;
    throw new Error("OpenRouter 官方参考价不可用，且没有本地价格底稿");
  }
}

export async function loadRelayLab() {
  const raw = await fs.readFile(RELAY_LAB_PATH, "utf8");
  return JSON.parse(raw);
}

export async function fetchStationDetail(slug) {
  if (!isSafeStationSlug(slug)) throw new Error("invalid station slug");
  return requestJson(`${JVLANG_STATION_BASE}${slug}.json`, {
    label: `Jvlang station ${slug}`,
    timeout: 60000,
    retries: 1,
  });
}
