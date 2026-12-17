import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  INTEL_PATH,
  INTEL_PLATFORMS,
  INTEL_PRIORITIES,
  INTEL_RECORD_TYPES,
  INTEL_STATUSES,
  PRIORITY_INTERVAL_DAYS,
  canonicalizeIntelUrl,
  isIntelDue,
  normalizeIntelItem,
  probeIntelUrl,
} from "../src/competitor-intel.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const store = JSON.parse(await fs.readFile(INTEL_PATH, "utf8"));
const publicStore = JSON.parse(
  await fs.readFile(path.join(root, "public", "data", "competitor-intel.json"), "utf8"),
);
const html = await fs.readFile(path.join(root, "public", "intel-library.html"), "utf8");
const css = await fs.readFile(path.join(root, "public", "intel-radar.css"), "utf8");
const js = await fs.readFile(path.join(root, "public", "intel-radar.js"), "utf8");
const reportHtml = await fs.readFile(path.join(root, "public", "intel-radar.html"), "utf8");
const reportCss = await fs.readFile(path.join(root, "public", "intel-report.css"), "utf8");
const reportJs = await fs.readFile(path.join(root, "public", "intel-report.js"), "utf8");
const agentDoc = await fs.readFile(path.join(root, "docs", "intel-monitor-agent.md"), "utf8");

let checks = 0;
function check(name, fn) {
  fn();
  checks += 1;
  console.log(`✓ ${name}`);
}

async function checkAsync(name, fn) {
  await fn();
  checks += 1;
  console.log(`✓ ${name}`);
}

check("情报库有元数据、条目和平台口径，静态备份与主数据一致", () => {
  assert.ok(store.meta && Array.isArray(store.items) && Array.isArray(store.references));
  assert.equal(store.meta.title, "同行情报台");
  assert.deepEqual(store.meta.platforms, INTEL_PLATFORMS);
  assert.deepEqual(store.meta.statuses, INTEL_STATUSES);
  assert.deepEqual(store.meta.priorities, INTEL_PRIORITIES);
  assert.ok(store.items.length >= 25);
  assert.ok(store.references.length >= 8);
  assert.deepEqual(publicStore.items.map((item) => item.id).sort(), store.items.map((item) => item.id).sort());
  assert.equal(publicStore.meta.updatedAt, store.meta.updatedAt);
});

check("种子覆盖三平台内容、招聘代理与行业观察", () => {
  const platforms = new Set(store.items.map((item) => item.platform));
  for (const platform of ["小红书", "抖音", "招聘/代理", "行业观察"]) {
    assert.ok(platforms.has(platform), `缺少平台：${platform}`);
  }
  const types = new Set(store.items.map((item) => item.recordType));
  assert.ok(types.has("内容"));
  assert.ok(types.has("招聘"));
  assert.ok(types.has("行业观察"));
  assert.ok(store.items.some((item) => item.id === "xhs-apimart-q1"));
  assert.ok(store.items.some((item) => item.id === "dy-free-claude-code"));
  assert.ok(store.items.some((item) => item.id === "job-ai-aggregator-agents"));
  assert.ok(store.items.some((item) => item.id === "obs-sukie-roi"));
  assert.ok(store.items.some((item) => item.id === "obs-agent-55"));
});

check("日期、枚举、URL 与观察数据格式合法", () => {
  const ids = new Set();
  for (const item of store.items) {
    assert.ok(item.id && !ids.has(item.id), `id 重复或缺失：${item.id}`);
    ids.add(item.id);
    assert.ok(item.title, `标题缺失：${item.id}`);
    assert.ok(INTEL_PLATFORMS.includes(item.platform), `平台非法：${item.id}`);
    assert.ok(INTEL_RECORD_TYPES.includes(item.recordType), `类型非法：${item.id}`);
    assert.ok(INTEL_STATUSES.includes(item.status), `状态非法：${item.id}`);
    assert.ok(INTEL_PRIORITIES.includes(item.priority), `优先级非法：${item.id}`);
    assert.ok(Array.isArray(item.hookTags), `hookTags 非数组：${item.id}`);
    assert.ok(item.url === "" || /^https?:\/\//.test(item.url), `URL 非法：${item.id}`);
    for (const key of ["discoveredAt", "lastCheckedAt", "nextCheckAt"]) {
      assert.ok(!Number.isNaN(new Date(item[key]).getTime()), `${key} 非法：${item.id}`);
    }
    assert.ok(item.checkIntervalDays >= 1 && item.checkIntervalDays <= 365, `周期非法：${item.id}`);
    for (const key of ["likes", "comments", "favorites", "shares"]) {
      const value = item.observed?.[key];
      assert.ok(value == null || (Number.isInteger(value) && value >= 0), `互动数非法：${item.id}`);
    }
    for (const evidence of item.evidenceUrls || []) {
      assert.match(evidence, /^https?:\/\//, `证据链接非法：${item.id}`);
    }
  }
});

check("平台口径卡来源齐全、都有链接和可读的说明", () => {
  for (const ref of store.references) {
    assert.ok(ref.id && ref.title && ref.url && ref.note, `口径卡字段缺失：${ref.id || "?"}`);
    assert.match(ref.url, /^https?:\/\//);
    assert.ok(
      ["小红书", "抖音", "视频号", "跨平台"].includes(ref.platform),
      `口径卡平台非法：${ref.id}`,
    );
  }
  assert.ok(store.references.some((ref) => ref.id === "xhs-qualification"));
  assert.ok(store.references.some((ref) => ref.id === "video-wechat-beans"));
});

check("新增条目：按优先级设置默认检查周期，必填/枚举校验生效", () => {
  const created = normalizeIntelItem(
    {
      platform: "抖音",
      recordType: "内容",
      title: "测试条目",
      priority: "高",
      hookTags: "测试, 免费/省钱",
      observed: { likes: "100" },
    },
    null,
    "2026-12-17T12:00:00.000Z",
  );
  assert.equal(created.checkIntervalDays, PRIORITY_INTERVAL_DAYS.高);
  assert.match(created.id, /^[0-9a-f-]{36}$/);
  assert.equal(created.observed.likes, 100);
  assert.equal(created.observed.comments, null);
  assert.deepEqual(created.hookTags, ["测试", "免费/省钱"]);
  assert.equal(
    new Date(created.nextCheckAt).getTime() - new Date(created.lastCheckedAt).getTime(),
    7 * 86400000,
  );
  assert.throws(
    () => normalizeIntelItem({ platform: "微博", recordType: "内容", title: "x" }),
    /平台不合法/,
  );
  assert.throws(() => normalizeIntelItem({ platform: "抖音", recordType: "内容", title: "" }), /标题/);
  assert.throws(
    () => normalizeIntelItem({ platform: "抖音", recordType: "内容", title: "x", url: "javascript:alert(1)" }),
    /http\/https/,
  );
  assert.throws(
    () => normalizeIntelItem({ platform: "抖音", recordType: "内容", title: "x", checkIntervalDays: 0 }),
    /检查间隔/,
  );
});

check("更新条目保留 id / createdAt，补丁字段生效", () => {
  const original = normalizeIntelItem(
    { platform: "小红书", recordType: "内容", title: "旧标题", priority: "中" },
    null,
    "2026-12-16T12:00:00.000Z",
  );
  const updated = normalizeIntelItem(
    { owner: "A", title: "新标题", status: "观察中" },
    original,
    "2026-12-17T12:00:00.000Z",
  );
  assert.equal(updated.id, original.id);
  assert.equal(updated.createdAt, original.createdAt);
  assert.equal(updated.title, "新标题");
  assert.equal(updated.owner, "A");
  assert.equal(updated.status, "观察中");
  assert.equal(updated.checkIntervalDays, original.checkIntervalDays);
});

check("到期判断会忽略已暂停/已归档条目", () => {
  const now = new Date("2026-12-17T12:00:00.000Z");
  assert.equal(isIntelDue({ status: "观察中", nextCheckAt: "2026-12-16T12:00:00.000Z" }, now), true);
  assert.equal(isIntelDue({ status: "观察中", nextCheckAt: "2026-12-18T12:00:00.000Z" }, now), false);
  assert.equal(isIntelDue({ status: "已暂停", nextCheckAt: "2026-12-16T12:00:00.000Z" }, now), false);
  assert.equal(isIntelDue({ status: "已归档", nextCheckAt: "2026-12-16T12:00:00.000Z" }, now), false);
});

check("页面与脚本接线齐全：导航、筛选、抽屉、CRUD、导出、平台口径", () => {
  assert.match(html, /<title>情报明细库 · 津梁<\/title>/);
  assert.ok(html.includes('id="intelRows"'));
  assert.ok(html.includes('id="intelDrawer"'));
  assert.ok(html.includes('id="queueList"'));
  assert.ok(html.includes('id="referenceList"'));
  assert.ok(html.includes('href="/intel-radar.html"') || html.includes('href="/relay-lab.html"'));
  assert.match(html, /<script type="module" src="\/intel-radar\.js">/);
  assert.ok(html.includes('/data/competitor-intel.json') === false, "静态快照由 JS 回退加载，不应硬编码");
  for (const endpoint of [
    "/api/intel",
    "/api/intel/items",
    "/api/intel/probe",
    "method: \"PATCH\"",
    "method: \"DELETE\"",
  ]) {
    assert.ok(js.includes(endpoint), `JS 缺少接口：${endpoint}`);
  }
  assert.ok(js.includes("/data/competitor-intel.json"), "JS 应保留静态只读回退");
  assert.ok(js.includes("exportCsv"));
  assert.ok(js.includes("exportJson"));
  assert.ok(js.includes("isDueSoon"));
  assert.ok(css.includes(".intel-table"));
  assert.ok(css.includes("@media (max-width: 760px)"));
  assert.ok(css.includes(".intel-drawer"));
});

await checkAsync("探测端点拒绝本机/内网目标", async () => {
  await assert.rejects(() => probeIntelUrl("http://127.0.0.1:4173/api/health"), /本机|内网|不支持/);
  await assert.rejects(() => probeIntelUrl("http://localhost:4173/"), /本机|内网|不支持/);
  await assert.rejects(() => probeIntelUrl("file:///C:/Windows/win.ini"), /http\/https/);
});

await checkAsync("首页与倍率台都提供情报台入口", async () => {
  const main = await fs.readFile(path.join(root, "public", "index.html"), "utf8");
  const lab = await fs.readFile(path.join(root, "public", "relay-lab.html"), "utf8");
  assert.ok(main.includes('href="/intel-radar.html"'));
  assert.ok(lab.includes("intel-radar.html"));
});

check("URL 规范化：同一篇内容的不同入口归并为同一 key", () => {
  assert.equal(
    canonicalizeIntelUrl("https://www.xiaohongshu.com/explore/69e1dc41000000001a031751?xsec_token=abc#1"),
    "https://www.xiaohongshu.com/discovery/item/69e1dc41000000001a031751",
  );
  assert.equal(
    canonicalizeIntelUrl("https://jingxuan.douyin.com/m/video/7627319689932457984?previous_page=app_code_link"),
    "https://www.douyin.com/video/7627319689932457984",
  );
  assert.equal(
    canonicalizeIntelUrl("https://mp.weixin.qq.com/s?__biz=MzTest&mid=1&idx=2&sn=abc&scene=1"),
    "https://mp.weixin.qq.com/s?__biz=MzTest&mid=1&idx=2&sn=abc",
  );
});

check("自动采集字段与巡检历史已落盘", () => {
  assert.ok(store.meta.monitor, "缺少 meta.monitor");
  assert.ok(Array.isArray(store.meta.monitor.runs) && store.meta.monitor.runs.length >= 1);
  assert.ok(store.meta.monitor.lastRunAt);
  const autoItems = store.items.filter((item) => item.autoDiscovered);
  assert.ok(autoItems.length >= 1, "至少应有一条自动采集情报");
  for (const item of autoItems) {
    assert.equal(item.discoveredBy, "web_search");
    assert.ok(item.canonicalUrl);
    assert.ok(item.firstSeenAt);
    assert.ok(item.lastSeenAt);
  }
  assert.ok(
    store.items.every(
      (item) =>
        typeof item.autoDiscovered === "boolean" &&
        typeof item.discoveredBy === "string" &&
        typeof item.canonicalUrl === "string",
    ),
    "所有条目都应带自动采集字段",
  );
});

await checkAsync("自动入库脚本与巡检说明已就位", async () => {
  const script = await fs.readFile(path.join(root, "scripts", "intel-auto-ingest.mjs"), "utf8");
  assert.ok(script.includes("/api/intel/harvest"));
  assert.ok(script.includes("applyIntelHarvest"));
  assert.ok(agentDoc.includes("web_search"));
  assert.ok(agentDoc.includes("intel-auto-ingest.mjs"));
  assert.ok(agentDoc.includes("data/harvests"));
});

check("综合报告页以报告和图表为主，明细库单独保留", () => {
  assert.match(reportHtml, /<title>同行情报简报 · 津梁<\/title>/);
  assert.ok(reportHtml.includes('id="reportLead"'));
  assert.ok(reportHtml.includes('id="platformChart"'));
  assert.ok(reportHtml.includes('id="tagChart"'));
  assert.ok(reportHtml.includes('id="sourceChart"'));
  assert.ok(reportHtml.includes('id="engagementChart"'));
  assert.ok(reportHtml.includes('id="monitorStatus"'));
  assert.ok(reportHtml.includes('id="monitorRuns"'));
  assert.ok(reportHtml.includes('id="autoList"'));
  assert.ok(reportHtml.includes("/intel-report.js"));
  assert.ok(reportHtml.includes("/intel-library.html"));
  assert.ok(!reportHtml.includes('id="intelRows"'), "报告页不应再以明细表为主");
  assert.ok(reportCss.includes(".report-chart-grid"));
  assert.ok(reportCss.includes(".chart-donut"));
  assert.ok(reportCss.includes(".bar-chart"));
  assert.ok(reportJs.includes("makeDonut"));
  assert.ok(reportJs.includes("renderMonitoring"));
  assert.ok(reportJs.includes("/api/intel"));
  assert.ok(reportJs.includes("autoDiscovered"));
  assert.ok(html.includes("情报明细库"));
  assert.ok(html.includes('href="/intel-radar.html"'));
});

console.log(`\n同行情报台：${checks} 项检查通过`);
