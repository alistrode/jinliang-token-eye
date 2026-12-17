import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { applyIntelHarvest } from "../src/competitor-intel.mjs";

const args = process.argv.slice(2);
const filePath = args.find((arg) => !arg.startsWith("--"));
if (!filePath) {
  console.error(
    "用法：node scripts/intel-auto-ingest.mjs <候选JSON文件> [--source web_search] [--no-api]",
  );
  process.exit(1);
}

const sourceArg = args.find((arg) => arg.startsWith("--source="))?.split("=")[1];
const noApi = args.includes("--no-api");
const rawText = (await fs.readFile(path.resolve(filePath), "utf8"))
  .replace(/^\uFEFF/, "")
  .replace(/^\s*```(?:json)?\s*/i, "")
  .replace(/\s*```\s*$/, "");
const raw = JSON.parse(rawText);
const payload = Array.isArray(raw) ? { candidates: raw } : raw;
if (!Array.isArray(payload.candidates)) {
  console.error("候选 JSON 应为数组，或包含 candidates 数组的对象。");
  process.exit(1);
}
if (sourceArg) payload.source = sourceArg;

const apiBase = process.env.INTEL_API_BASE || "http://127.0.0.1:4173";

async function runViaApi() {
  const response = await fetch(`${apiBase}/api/intel/harvest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000),
  });
  let result = null;
  try {
    result = await response.json();
  } catch {
    result = null;
  }
  if (!response.ok || result?.ok === false) {
    throw new Error(result?.error || `API HTTP ${response.status}`);
  }
  return result;
}

async function runDirect() {
  return applyIntelHarvest(payload);
}

let result;
let mode = "api";
if (noApi) {
  mode = "direct";
  result = await runDirect();
} else {
  try {
    result = await runViaApi();
  } catch (apiError) {
    // 主服务没有运行时，允许直接写文件；写入仍走原子替换与队列。
    console.error(`[intel-auto-ingest] API 不可用，改为直接写入：${apiError.message}`);
    mode = "direct";
    result = await runDirect();
  }
}

console.log(
  JSON.stringify(
    {
      mode,
      source: payload.source || "web_search",
      candidates: payload.candidates.length,
      added: result.added,
      seen: result.seen,
      skipped: result.skipped,
      invalid: result.invalid,
      addedItems: result.addedItems?.map((item) => ({
        id: item.id,
        platform: item.platform,
        title: item.title,
        url: item.url,
      })),
      lastRunAt: result.lastRunAt,
      status: result.status,
    },
    null,
    2,
  ),
);
