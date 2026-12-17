import fs from "node:fs/promises";
import path from "node:path";
import {
  buildRelayLab,
  fetchStationDetail,
  parseStationDetail,
  ROOT,
  todayShanghai,
} from "../src/relay-lab.mjs";

const TOP_N = Number(process.env.RELAY_LAB_TOP_N || 30);
const PUBLIC_DATA_DIR = path.join(ROOT, "public", "data");
const started = Date.now();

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

try {
  const lab = await buildRelayLab({ persist: true });
  await fs.mkdir(PUBLIC_DATA_DIR, { recursive: true });
  await fs.writeFile(
    path.join(PUBLIC_DATA_DIR, "relay-lab.json"),
    JSON.stringify(lab, null, 2),
    "utf8",
  );

  const topStations = lab.stations.slice(0, TOP_N);
  const details = {};
  const failures = [];
  await mapLimit(topStations, 4, async (station) => {
    try {
      const raw = await fetchStationDetail(station.slug);
      const parsed = parseStationDetail(raw, lab.official);
      details[station.slug] = {
        ok: true,
        station,
        fetchedAt: new Date().toISOString(),
        ...parsed,
      };
    } catch (err) {
      failures.push({ slug: station.slug, name: station.name, error: err.message });
    }
  });
  const precomputed = {
    generatedAt: new Date().toISOString(),
    today: todayShanghai(),
    source: lab.meta.sources.find((item) => item.id === "jvlang-gemini-best") || null,
    count: Object.keys(details).length,
    failures,
    details,
  };
  await fs.writeFile(
    path.join(PUBLIC_DATA_DIR, "station-details.json"),
    JSON.stringify(precomputed, null, 2),
    "utf8",
  );

  console.log(
    JSON.stringify(
      {
        ok: true,
        generatedAt: lab.meta.generatedAt,
        stations: lab.stations.length,
        officialModels: lab.official.length,
        precomputedDetails: precomputed.count,
        detailFailures: failures.length,
        summary: lab.summary,
        elapsedMs: Date.now() - started,
      },
      null,
      2,
    ),
  );
} catch (err) {
  console.error("REFRESH_RELAY_LAB_FAILED", err);
  process.exitCode = 1;
}
