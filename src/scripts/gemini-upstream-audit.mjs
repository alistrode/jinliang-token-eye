import fs from "node:fs/promises";
import path from "node:path";
import {
  fetchStationDetail,
  loadRelayLab,
  ROOT,
  todayShanghai,
} from "../src/relay-lab.mjs";

const MODEL_KEYS = ["gemini-4-neon", "gemini-4-carbon", "gemini-4-argon", "gemini-4-hydrogen"];
const RETAIL_NEON = { inputCnyPerM: 2.4, outputCnyPerM: 12, source: "2026-12-10 投稿文案（需以控制台实时价核对）" };
const INPUT_SHARE = 0.7;

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

function blend(input, output) {
  return input * INPUT_SHARE + output * (1 - INPUT_SHARE);
}

const lab = await loadRelayLab();
const officialByBase = new Map(
  lab.official
    .filter((model) => model.vendor === "Google")
    .map((model) => [model.baseId, model]),
);
const targets = lab.stations.filter((station) =>
  station.models.some((model) => MODEL_KEYS.includes(model) || /^gemini-4-/.test(model)),
);

const failures = [];
const rawBySlug = new Map();
await mapLimit(targets, 5, async (station) => {
  try {
    rawBySlug.set(station.slug, await fetchStationDetail(station.slug));
  } catch (err) {
    failures.push({ slug: station.slug, name: station.name, error: err.message });
  }
});

const quotes = [];
const stationSummaries = [];
for (const station of targets) {
  const raw = rawBySlug.get(station.slug);
  if (!raw) continue;
  const rows = Array.isArray(raw.rows) ? raw.rows : [];
  const record = {
    slug: station.slug,
    name: station.name,
    host: station.host,
    rank: station.rank,
    streakDays: station.streakDays,
    observedDays: station.observedDays,
    uptimePct: station.uptimePct,
    geminiQuoteCount: station.geminiQuoteCount,
    detailUrl: station.detailUrl,
    homeUrl: station.homeUrl,
    models: {},
  };
  for (const modelKey of MODEL_KEYS) {
    const official = officialByBase.get(modelKey);
    if (!official) continue;
    const groups = new Map();
    for (const row of rows) {
      if (String(row?.model || "").toLowerCase() !== modelKey) continue;
      if (row?.unit !== "1m_tokens" || row?.currency !== "USD_CREDIT") continue;
      if (row?.status && row.status !== "ok") continue;
      const input = Number(row.input);
      const output = Number(row.output);
      if (!Number.isFinite(input) || !Number.isFinite(output)) continue;
      const group = String(row.group || "default");
      let item = groups.get(group);
      if (!item) {
        item = { group, input, output, rows: 0 };
        groups.set(group, item);
      } else {
        item.rows += 1;
      }
    }
    if (!groups.size) continue;
    const options = [...groups.values()];
    const bestByInput = options.reduce((best, item) =>
      item.input < best.input || (item.input === best.input && item.output < best.output)
        ? item
        : best,
    );
    const bestByBlend = options.reduce((best, item) =>
      blend(item.input, item.output) < blend(best.input, best.output) ? item : best,
    );
    const blendedUsd = blend(bestByInput.input, bestByInput.output);
    const retailBlendedCny = blend(RETAIL_NEON.inputCnyPerM, RETAIL_NEON.outputCnyPerM);
    const hasRetail = modelKey === "gemini-4-neon";
    const result = {
      model: modelKey,
      officialInputUsdPerM: official.inputUsdPerM,
      officialOutputUsdPerM: official.outputUsdPerM,
      officialBlendedUsdPerM: blend(official.inputUsdPerM, official.outputUsdPerM),
      groupCount: options.length,
      cheapestGroup: bestByInput.group,
      inputUsdPerM: bestByInput.input,
      outputUsdPerM: bestByInput.output,
      blendedUsdPerM: blendedUsd,
      inputMultiplier: bestByInput.input / official.inputUsdPerM,
      outputMultiplier: bestByInput.output / official.outputUsdPerM,
      blendMultiplier: blendedUsd / blend(official.inputUsdPerM, official.outputUsdPerM),
      bestBlendGroup: bestByBlend.group,
      bestBlendInputUsdPerM: bestByBlend.input,
      bestBlendOutputUsdPerM: bestByBlend.output,
      blendDifferencePct: (blend(bestByBlend.input, bestByBlend.output) / blendedUsd - 1) * 100,
      breakEvenRechargeCnyPerUsd: hasRetail && blendedUsd > 0 ? retailBlendedCny / blendedUsd : null,
      retailBlendedCny,
      retailNeon: hasRetail ? RETAIL_NEON : null,
    };
    record.models[modelKey] = result;
    quotes.push({
      station: station.name,
      slug: station.slug,
      host: station.host,
      rank: station.rank,
      streakDays: station.streakDays,
      uptimePct: station.uptimePct,
      ...result,
    });
  }
  if (Object.keys(record.models).length) stationSummaries.push(record);
}

const byModel = {};
for (const modelKey of MODEL_KEYS) {
  const list = quotes.filter((item) => item.model === modelKey);
  list.sort((a, b) => a.blendedUsdPerM - b.blendedUsdPerM);
  byModel[modelKey] = {
    count: list.length,
    cheapest: list.slice(0, 20),
    medianBlendedUsdPerM: list.length
      ? list[Math.floor(list.length / 2)].blendedUsdPerM
      : null,
  };
}

const streakValues = targets.map((station) => station.streakDays);
const observedValues = targets.map((station) => station.observedDays);
const uptimeValues = targets.map((station) => station.uptimePct).filter(Number.isFinite);
const audit = {
  generatedAt: new Date().toISOString(),
  today: todayShanghai(),
  scope: "Jvlang Gemini 稳定专区中公开模型含 Gemini 4 系列的站点；按站内美元余额/百万 Token 计算；未计充值比例。",
  retailNeon: RETAIL_NEON,
  inputShare: INPUT_SHARE,
  targets: targets.length,
  fetched: rawBySlug.size,
  failures,
  stability: {
    minStreakDays: Math.min(...streakValues),
    maxStreakDays: Math.max(...streakValues),
    minObservedDays: Math.min(...observedValues),
    maxObservedDays: Math.max(...observedValues),
    minUptimePct: uptimeValues.length ? Math.min(...uptimeValues) : null,
  },
  byModel,
  stations: stationSummaries,
};

await fs.writeFile(
  path.join(ROOT, "data", "gemini-upstream-audit.json"),
  JSON.stringify(audit, null, 2),
  "utf8",
);

const modelsBySlug = {};
for (const station of stationSummaries) {
  const models = Object.keys(station.models);
  if (models.length) modelsBySlug[station.slug] = models;
}
await fs.mkdir(path.join(ROOT, "public", "data"), { recursive: true });
await fs.writeFile(
  path.join(ROOT, "public", "data", "gemini-4-models.json"),
  JSON.stringify(
    {
      generatedAt: audit.generatedAt,
      scope:
        "76 家（Jvlang 稳定榜前 3 个公开模型中含 Gemini 4 系列）逐站详情中实际有 token 报价的 Gemini 4 模型；用于补足榜单只展示前 3 个模型的筛选盲区。",
      count: Object.keys(modelsBySlug).length,
      modelsBySlug,
    },
    null,
    2,
  ),
  "utf8",
);

console.log(
  JSON.stringify(
    {
      ok: true,
      targets: targets.length,
      fetched: rawBySlug.size,
      failures: failures.length,
      stability: audit.stability,
      models: Object.fromEntries(
        MODEL_KEYS.map((key) => [
          key,
          {
            count: byModel[key].count,
            cheapest5: byModel[key].cheapest.slice(0, 5).map((item) => ({
              station: item.station,
              host: item.host,
              group: item.cheapestGroup,
              input: item.inputUsdPerM,
              output: item.outputUsdPerM,
              blendMult: Number(item.blendMultiplier.toFixed(4)),
              breakEvenRecharge:
                item.breakEvenRechargeCnyPerUsd == null
                  ? null
                  : Number(item.breakEvenRechargeCnyPerUsd.toFixed(2)),
            })),
          },
        ]),
      ),
    },
    null,
    2,
  ),
);
