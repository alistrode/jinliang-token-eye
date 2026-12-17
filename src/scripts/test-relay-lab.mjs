import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildOfficialByBaseId,
  parseGeminiBest,
  parseOpenRouterPrices,
  parseStationDetail,
  resolveOfficialModel,
} from "../src/relay-lab.mjs";
import {
  benchmarkPerMillion,
  blendPrice,
  calculateFromMultipliers,
  calculateFromQuote,
} from "../public/relay-math.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const lab = JSON.parse(await fs.readFile(path.join(root, "data", "relay-lab.json"), "utf8"));
const publicLab = JSON.parse(await fs.readFile(path.join(root, "public", "data", "relay-lab.json"), "utf8"));
const details = JSON.parse(
  await fs.readFile(path.join(root, "public", "data", "station-details.json"), "utf8"),
);
const gemini4Models = JSON.parse(
  await fs.readFile(path.join(root, "public", "data", "gemini-4-models.json"), "utf8"),
);
const html = await fs.readFile(path.join(root, "public", "relay-lab.html"), "utf8");
const css = await fs.readFile(path.join(root, "public", "relay-lab.css"), "utf8");
const js = await fs.readFile(path.join(root, "public", "relay-lab.js"), "utf8");
const math = await fs.readFile(path.join(root, "public", "relay-math.mjs"), "utf8");

let checks = 0;
function check(name, fn) {
  fn();
  checks += 1;
  console.log(`✓ ${name}`);
}

const neon = lab.official.find((model) => model.id === "google/gemini-4-neon");
const gptSol = lab.official.find((model) => model.id === "openai/gpt-6.2-sol");
const gptAstra = lab.official.find((model) => model.id === "openai/gpt-6.3-astra");

check("官方价包含 Gemini 4 与 GPT 对照，单位正确", () => {
  assert.ok(lab.official.length >= 20);
  assert.ok(neon);
  assert.equal(neon.inputUsdPerM, 3);
  assert.equal(neon.outputUsdPerM, 15);
  assert.ok(gptSol);
  assert.equal(gptSol.inputUsdPerM, 2);
  assert.equal(gptSol.outputUsdPerM, 10);
  assert.ok(gptAstra);
  assert.equal(gptAstra.inputUsdPerM, 8);
});

check("Gemini 站点快照与公开静态快照一致", () => {
  assert.equal(lab.stations.length, 198);
  assert.equal(publicLab.stations.length, 198);
  assert.deepEqual(
    lab.stations.map((station) => station.slug).sort(),
    publicLab.stations.map((station) => station.slug).sort(),
  );
  assert.equal(new Set(lab.stations.map((station) => station.slug)).size, 198);
  assert.equal(lab.summary.stationCount, 198);
  assert.equal(lab.summary.geminiQuoteCount, 12942);
  assert.equal(lab.summary.gemini4StationCount, 76);
  assert.ok(lab.stations.every((station) => station.name && station.host && station.slug));
  assert.ok(lab.stations.every((station) => station.referencePrice == null || station.referencePrice.input >= 0));
});

check("源数据摘要保留重复报价簇（贴牌/共用上游）", () => {
  assert.ok(lab.summary.identicalQuoteClusters >= 1);
  assert.ok(lab.summary.identicalQuoteStations >= 2);
  assert.ok(lab.summary.maxIdenticalQuoteCluster >= 2);
  assert.ok(lab.summary.modelCoverage.some((item) => item.model === "gemini-4-neon"));
});

check("预烘焙详情覆盖前 30 家，可用于静态降级", () => {
  assert.equal(details.count, 30);
  assert.equal(Object.keys(details.details).length, 30);
  assert.ok(details.details["kfcv50-link"]);
  const kfc = details.details["kfcv50-link"];
  assert.ok(kfc.quotes.length > 0);
  assert.ok(kfc.quotes.some((quote) => quote.model === "gemini-2.5-flash-lite"));
});

check("Gemini 4 模型补全映射覆盖审计站，修复榜单前 3 的筛选盲区", () => {
  assert.ok(gemini4Models.count >= 65 && gemini4Models.count <= 76);
  assert.equal(Object.keys(gemini4Models.modelsBySlug).length, gemini4Models.count);
  assert.ok(gemini4Models.modelsBySlug["codelypixverse-com"]?.includes("gemini-4-neon"));
  assert.ok(gemini4Models.modelsBySlug["synthapi-asia"]?.includes("gemini-4-neon"));
  assert.ok(gemini4Models.modelsBySlug["tokendos-com"]?.includes("gemini-4-carbon"));
});

check("报价换算：KFC V50 的 0.38× 示例可复算", () => {
  const result = calculateFromQuote({
    quoteInput: 0.038,
    quoteOutput: 0.152,
    officialInput: 0.1,
    officialOutput: 0.4,
    inputShare: 0.7,
    rechargeCnyPerUsd: 7.2,
    officialFxCnyPerUsd: 7.2,
    monthlyTokensM: 100,
    benchmarkCnyPerYi: 10,
  });
  assert.ok(Math.abs(result.actualCnyPerM - 0.51984) < 1e-9);
  assert.ok(Math.abs(result.effectiveMultiplier - 0.38) < 1e-9);
  assert.ok(Math.abs(result.actualCnyPerYi - 51.984) < 1e-9);
  assert.ok(Math.abs(result.benchmarkRatio - 5.1984) < 1e-9);
  assert.equal(result.monthlyRevenueCny, null);
  assert.equal(result.grossMarginPct, null);
  assert.ok(Math.abs(result.officialSavingsCny - 84.816) < 1e-9);
});

check("报价换算：售价与毛利仅在填写售价时出现", () => {
  const result = calculateFromQuote({
    quoteInput: 0.038,
    quoteOutput: 0.152,
    officialInput: 0.1,
    officialOutput: 0.4,
    inputShare: 0.7,
    rechargeCnyPerUsd: 7.2,
    officialFxCnyPerUsd: 7.2,
    monthlyTokensM: 100,
    benchmarkCnyPerYi: 10,
    sellingCnyPerYi: 200,
  });
  assert.ok(Math.abs(result.monthlyRevenueCny - 200) < 1e-9);
  assert.ok(Math.abs(result.grossMarginCny - 148.016) < 1e-9);
  assert.ok(Math.abs(result.grossMarginPct - 0.74008) < 1e-9);
});

check("倍率口径：官方直付 = 1×，充值 ¥1/$1 时倍率按比例变化", () => {
  const official = calculateFromMultipliers({
    officialInput: 2,
    officialOutput: 10,
    inputShare: 0.7,
    modelMultiplier: 1,
    groupMultiplier: 1,
    rechargeCnyPerUsd: 7.2,
    officialFxCnyPerUsd: 7.2,
    monthlyTokensM: 100,
    benchmarkCnyPerYi: 10,
  });
  assert.ok(Math.abs(official.effectiveMultiplier - 1) < 1e-9);
  assert.ok(Math.abs(official.actualCnyPerYi - 3168) < 1e-9);
  assert.ok(Math.abs(official.benchmarkRatio - 316.8) < 1e-9);
  const discount = calculateFromMultipliers({
    officialInput: 2,
    officialOutput: 10,
    inputShare: 0.7,
    modelMultiplier: 1,
    groupMultiplier: 0.3,
    rechargeCnyPerUsd: 1,
    officialFxCnyPerUsd: 7.2,
    monthlyTokensM: 100,
    benchmarkCnyPerYi: 10,
  });
  assert.ok(Math.abs(discount.effectiveMultiplier - 0.3 / 7.2) < 1e-9);
});

check("数学辅助函数与边界", () => {
  assert.ok(Math.abs(blendPrice({ input: 2, output: 10 }, 0.7) - 4.4) < 1e-9);
  assert.equal(blendPrice({ input: 2, output: 10 }, 0), 10);
  assert.equal(blendPrice({ input: 2, output: 10 }, 1), 2);
  assert.ok(Math.abs(benchmarkPerMillion(10) - 0.1) < 1e-12);
  assert.match(math, /calculateFromQuote/);
  assert.match(math, /calculateFromMultipliers/);
});

check("解析官方价：只保留配置中的现役模型", () => {
  const payload = {
    data: [
      { id: "google/gemini-4-neon", pricing: { prompt: "0.000003", completion: "0.000015" } },
      { id: "google/gemini-2.5-flash-lite", pricing: { prompt: "0.0000001", completion: "0.0000004" } },
      { id: "google/gemini-4-carbon", pricing: { prompt: "0.000004", completion: "0.00002" } },
      { id: "google/gemini-4-argon", pricing: { prompt: "0.000004", completion: "0.00002" } },
      { id: "google/gemini-4-hydrogen", pricing: { prompt: "0.0000015", completion: "0.0000075" } },
      { id: "google/gemini-3.8-flash", pricing: { prompt: "0.000000825", completion: "0.000004125" } },
      { id: "unrelated/model", pricing: { prompt: "0.000001", completion: "0.000002" } },
    ],
  };
  const official = parseOpenRouterPrices(payload);
  assert.ok(official.length >= 5);
  assert.ok(official.some((model) => model.id === "google/gemini-4-neon" && model.inputUsdPerM === 3));
  assert.ok(!official.some((model) => model.id === "unrelated/model"));
});

check("解析稳定榜：计数、参考价与重复簇", () => {
  const payload = {
    slug: "gemini-api",
    entries: [
      {
        r: 1,
        n: "A",
        h: "a.example",
        d: "/station/a",
        ok: 9,
        od: 9,
        up: 100,
        zq: 10,
        tq: 20,
        mn: ["gemini-4-neon", "gemini-4-carbon"],
        rp: { i: 0.4, o: 2, c: "USD_CREDIT" },
      },
      {
        r: 2,
        n: "B",
        h: "b.example",
        d: "/station/b",
        ok: 9,
        od: 9,
        up: 100,
        zq: 8,
        tq: 17,
        mn: ["gemini-4-neon", "gemini-4-carbon"],
        rp: { i: 0.4, o: 2, c: "USD_CREDIT" },
      },
      {
        r: 3,
        n: "C",
        h: "c.example",
        d: "/station/c",
        ok: 7,
        od: 9,
        up: 94,
        zq: 4,
        tq: 9,
        mn: ["gemini-4-hydrogen"],
        rp: { i: 0.2, o: 1, c: "" },
      },
    ],
  };
  const parsed = parseGeminiBest(payload);
  assert.equal(parsed.stations.length, 3);
  assert.equal(parsed.stations[0].slug, "a");
  assert.equal(parsed.summary.stationCount, 3);
  assert.equal(parsed.summary.geminiQuoteCount, 22);
  assert.equal(parsed.summary.gemini4StationCount, 3);
  assert.equal(parsed.summary.pricedStationCount, 2);
  assert.equal(parsed.summary.medianReferenceInputUsd, 0.4);
  assert.equal(parsed.summary.identicalQuoteClusters, 1);
  assert.equal(parsed.summary.identicalQuoteStations, 2);
});

check("模型名归一化：精确与变体", () => {
  const official = {
    baseId: "gemini-4-neon",
    inputUsdPerM: 3,
    outputUsdPerM: 15,
  };
  const map = new Map([["gemini-4-neon", official]]);
  assert.equal(resolveOfficialModel("gemini-4-neon", map).match, "exact");
  assert.equal(resolveOfficialModel("[官逆]gemini-4-neon-low", map).match, "variant");
  assert.equal(resolveOfficialModel("google/gemini-4-neon", map).match, "exact");
  assert.equal(resolveOfficialModel("gemini-2.5-flash", map), null);
  assert.equal(buildOfficialByBaseId([{ baseId: "gemini-4-neon" }]).has("gemini-4-neon"), true);
});

check("站点明细解析：按同组最低价算倍率，按次不混算", () => {
  const official = [{ id: "google/gemini-4-neon", baseId: "gemini-4-neon", inputUsdPerM: 3, outputUsdPerM: 15 }];
  const raw = {
    snapshot: "2026-12-17",
    rows: [
      {
        model: "gemini-4-neon",
        group: "g1",
        input: 0.3,
        output: 1.5,
        currency: "USD_CREDIT",
        unit: "1m_tokens",
        status: "ok",
      },
      {
        model: "gemini-4-neon",
        group: "g2",
        input: 0.6,
        output: 3,
        currency: "USD_CREDIT",
        unit: "1m_tokens",
        status: "ok",
      },
      {
        model: "gemini-4-neon",
        group: "per-call",
        input: 0.01,
        output: 0,
        currency: "USD_CREDIT",
        unit: "request",
        status: "ok",
      },
      {
        model: "gemini-4-neon",
        group: "bad",
        input: 0.001,
        output: 0.001,
        currency: "USD_CREDIT",
        unit: "1m_tokens",
        status: "error",
      },
    ],
  };
  const parsed = parseStationDetail(raw, official);
  const token = parsed.quotes.find((quote) => quote.unit === "1m_tokens");
  assert.ok(token);
  assert.equal(token.minInput, 0.3);
  assert.equal(token.minOutput, 1.5);
  assert.ok(Math.abs(token.multiplier.input - 0.1) < 1e-9);
  assert.ok(Math.abs(token.multiplier.output - 0.1) < 1e-9);
  const request = parsed.quotes.find((quote) => quote.unit === "request");
  assert.ok(request);
  assert.equal(request.multiplier, null);
  assert.equal(parsed.quotes[0].unit, "1m_tokens");
});

check("倍率台页面结构、无 CDN、可响应式降级", () => {
  for (const id of [
    "rateStats",
    "stationRows",
    "stationSearch",
    "modelFilter",
    "stationDrawer",
    "drawerBody",
    "calcModel",
    "calcOutput",
    "benchmarkTable",
    "refreshBtn",
    "themeBtn",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
  }
  assert.ok(html.includes('type="module" src="/relay-lab.js"'));
  assert.match(js, /\/api\/relay-lab/);
  assert.match(js, /\/data\/relay-lab\.json/);
  assert.match(js, /\/data\/station-details\.json/);
  assert.ok(!js.includes("https://cdn."));
  assert.ok(!html.includes("https://cdn."));
  assert.ok(css.includes("prefers-reduced-motion"));
  assert.ok(css.includes("@media (max-width: 760px)"));
});

console.log(`\n${checks} 项倍率台检查通过。`);
