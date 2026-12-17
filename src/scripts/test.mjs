import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { snapshotCoreIssues } from "../src/build-snapshot.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const snapshot = JSON.parse(await fs.readFile(path.join(root, "data", "snapshot.json"), "utf8"));
const html = await fs.readFile(path.join(root, "public", "index.html"), "utf8");
const js = await fs.readFile(path.join(root, "public", "app.js"), "utf8");
const css = await fs.readFile(path.join(root, "public", "styles.css"), "utf8");

let checks = 0;
function check(name, fn) {
  fn();
  checks += 1;
  console.log(`✓ ${name}`);
}

check("品牌名与页面标题一致", () => {
  assert.equal(snapshot.meta.app.fullName, "津梁token经济眼");
  assert.match(html, /<title>津梁token经济眼<\/title>/);
  assert.match(html, /aria-label="津梁token经济眼"/);
  assert.ok(!html.includes("观澜"));
  assert.ok(!js.includes("观澜"));
  assert.ok(!css.includes("观澜"));
});

check("核心数据完整性门槛会拒绝残缺快照", () => {
  assert.deepEqual(snapshotCoreIssues(snapshot), []);
  const broken = structuredClone(snapshot);
  broken.companies.list = [];
  assert.ok(snapshotCoreIssues(broken).includes("公司账本"));
  const noMarket = structuredClone(snapshot);
  noMarket.market.nqintel = null;
  assert.ok(snapshotCoreIssues(noMarket).includes("上游指数"));
});

check("上游行情与流动性指标完整", () => {
  assert.ok(snapshot.market.ndx.latest > 0);
  assert.ok(snapshot.market.ndx.return1y != null);
  assert.ok(snapshot.market.nqintel.latest > 0);
  assert.ok(snapshot.market.ndx.vol20 > 0);
  assert.ok(snapshot.market.ndx.var95_1y >= 0);
  assert.ok(snapshot.market.ndx.es95_1y >= snapshot.market.ndx.var95_1y * 0.9);
  assert.ok(snapshot.market.liquidity.stress >= 0 && snapshot.market.liquidity.stress <= 100);
  assert.ok(snapshot.market.rates.tenYear > 0);
  assert.ok(snapshot.market.factors.nqintel.n > 100);
  assert.ok(snapshot.market.factors.aiBasket.n > 100);
  assert.equal(snapshot.market.factors.aiBasket.constituents.length, 8);
});

check("市场双源核对通过", () => {
  const market = snapshot.market.priceChecks;
  assert.equal(market.length, 3);
  assert.ok(market.every((x) => x.pass));
  assert.ok(market.every((x) => x.maxAbsDiffPct < 0.25));
});

check("八家公司财务、市值与集中度可计算", () => {
  const agg = snapshot.companies.aggregate;
  assert.equal(agg.count, 8);
  assert.equal(snapshot.companies.list.length, 8);
  assert.ok(agg.totalMarketCap > 1e12);
  assert.ok(agg.totalCapex > 1e11);
  assert.ok(agg.hhiMarketCap > 0 && agg.hhiMarketCap < 10000);
  assert.ok(agg.cr4MarketCap > 0 && agg.cr4MarketCap <= 1);
  for (const c of snapshot.companies.list) {
    assert.ok(c.revenue > 0);
    assert.ok(c.marketCap > 0);
    assert.ok(c.price > 0);
    assert.ok(c.debt >= 0);
    if (c.grossProfitBasis === "reported" && c.grossProfit != null && c.costOfRevenue != null) {
      assert.ok(Math.abs(c.revenue - c.costOfRevenue - c.grossProfit) < 1e6 * 3);
    }
  }
  assert.ok(snapshot.companies.priceValidation.pass);
  assert.ok(snapshot.companies.priceValidation.n >= 8);
  if (snapshot.companies.priceValidation.details.length) {
    assert.equal(snapshot.companies.priceValidation.details.length, 8);
  }
});

check("词元数据保留原文不确定性，年度量纲自洽", () => {
  assert.equal(snapshot.tokens.calls.length, 5);
  assert.ok(snapshot.tokens.calls.every((c) => c.chartDate));
  assert.ok(snapshot.tokens.annual2025.check.pass);
  assert.ok(Math.abs(snapshot.tokens.annual2025.avgDaily * 365 - snapshot.tokens.annual2025.tokens) < 1);
  assert.ok(snapshot.tokens.growth.from2024To2026 > 4000);
  assert.ok(snapshot.tokens.growth.from2025EndTo2026Jun > 4);
  assert.ok(snapshot.tokens.prices.foreignDomesticRatio > 8);
});

check("中转站统计与统计不确定性", () => {
  const jv = snapshot.relay.jvlang;
  assert.equal(jv.total, 785);
  assert.equal(jv.counts.stable, 357);
  assert.ok(jv.stableWilson.low < jv.stableShare && jv.stableShare < jv.stableWilson.high);
  assert.ok(jv.growthSincePrior > 0);
  const fb = snapshot.relay.folkbench;
  assert.equal(fb.total, 155);
  assert.equal(fb.joined + fb.listedOnly, fb.total);
  assert.ok(fb.multiplierMedian > 0);
  assert.ok(fb.multiplierBootstrapCI.low <= fb.multiplierMedian);
  assert.ok(fb.multiplierBootstrapCI.high >= fb.multiplierMedian);
  assert.equal(snapshot.relay.lmspeed.count, 87);
  assert.ok(snapshot.relay.aitrust.sitesWithAuthenticityAnomaly > 50);
});

check("利润证据链保留张力而没有被伪装成行业均值", () => {
  const m = snapshot.margins;
  assert.ok(m.reported.monthlyGmvCny === 5000000);
  assert.ok(m.medianMultiplier > 0 && m.medianMultiplier < 1);
  assert.ok(m.impliedCostCeiling > 0 && m.impliedCostCeiling < 0.2);
  assert.ok(m.wholesaleScenario.marginAtHighCost < 0);
  assert.ok(snapshot.validation.some((v) => v.verdict === "tension"));
});

check("劳动数据保留口径差异", () => {
  assert.ok(snapshot.labor.china.infoSectorEnterprisesWan === 1506.7);
  assert.ok(snapshot.labor.china.directJobs.low === 357);
  assert.ok(snapshot.labor.china.directJobs.high === 1785);
  assert.ok(snapshot.labor.bls.series.length === 3);
  assert.ok(snapshot.labor.bls.infoShareOfPrivate > 0);
  assert.ok(snapshot.validation.some((v) => v.id === "labor-scope" && v.verdict === "scope"));
});

check("交叉验证簿包含通过、张力、口径差异与单一来源", () => {
  const v = snapshot.validation;
  assert.ok(v.length >= 14);
  const verdicts = new Set(v.map((x) => x.verdict));
  for (const expected of ["pass", "tension", "scope", "single"]) assert.ok(verdicts.has(expected));
  const sourceIds = new Set(snapshot.sources.map((s) => s.id));
  for (const row of v) {
    assert.ok(row.id && row.title && row.metric && row.detail);
    for (const id of row.sourceIds || []) assert.ok(sourceIds.has(id), `missing source ${id}`);
  }
});

check("来源簿有可追溯链接与抓取记录", () => {
  assert.ok(snapshot.sources.length >= 18);
  for (const s of snapshot.sources) {
    assert.ok(s.id && s.title && s.publisher);
    assert.match(s.url, /^https?:\/\//);
    assert.ok(s.category);
    if (s.date === "live") assert.ok(s.retrievedAt);
  }
  assert.ok(Array.isArray(snapshot.meta.failures));
  if (snapshot.meta.recovery) {
    assert.ok(snapshot.sources.some((s) => s.status === "cached"));
  }
});

check("前端包含核心模块与无依赖声明", () => {
  for (const id of [
    "indexChart",
    "liquidityGauge",
    "companyDetail",
    "tokenChart",
    "relayLadder",
    "multiplierCard",
    "scenarioControls",
    "blsChart",
    "validationList",
    "sourcesList",
  ]) {
    assert.ok(html.includes(`id="${id}"`) || js.includes(id));
  }
  assert.ok(!js.includes("https://cdn."));
  assert.ok(css.includes("prefers-reduced-motion"));
});

console.log(`\n${checks} 项检查通过。`);
