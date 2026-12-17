import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildSnapshot,
  ROOT,
  SNAPSHOT_BACKUP_PATH,
  SNAPSHOT_PATH,
  snapshotCoreIssues,
} from "./src/build-snapshot.mjs";
import {
  buildRelayLab,
  fetchStationDetail,
  isSafeStationSlug,
  loadRelayLab,
  parseStationDetail,
} from "./src/relay-lab.mjs";
import {
  applyIntelHarvest,
  createIntelItem,
  deleteIntelItem,
  loadIntelStore,
  probeIntelUrl,
  updateIntelItem,
} from "./src/competitor-intel.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "127.0.0.1";
const REFRESH_INTERVAL_HOURS = Number(process.env.REFRESH_INTERVAL_HOURS || 6);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

let snapshot = null;
let refreshInFlight = null;
let lastRefreshError = null;
let relayLab = null;
let relayLabRefreshInFlight = null;
let lastRelayLabError = null;
const stationDetailCache = new Map();
const STATION_DETAIL_TTL_MS = 10 * 60 * 1000;

async function loadSnapshot() {
  try {
    const raw = await fs.readFile(SNAPSHOT_PATH, "utf8");
    const parsed = JSON.parse(raw);
    const issues = snapshotCoreIssues(parsed);
    if (issues.length) {
      console.warn(`[snapshot] 当前快照缺少核心字段（${issues.join("、")}），尝试回退到上一份完整快照`);
      try {
        const backupRaw = await fs.readFile(SNAPSHOT_BACKUP_PATH, "utf8");
        const backup = JSON.parse(backupRaw);
        if (!snapshotCoreIssues(backup).length) {
          snapshot = backup;
          console.warn("[snapshot] 已加载上一份完整快照");
          return snapshot;
        }
      } catch {
        // 没有上一份完整备份。
      }
    }
    snapshot = parsed;
    return snapshot;
  } catch (err) {
    console.warn("[snapshot] 尚未生成快照，将先刷新一次");
    return null;
  }
}

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.end(body);
}

function errorJson(res, status, message, detail) {
  json(res, status, { ok: false, error: message, detail: detail || null });
}

async function readJsonBody(req, limit = 256 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      const err = new Error("请求体过大");
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const err = new Error("请求体不是合法 JSON");
    err.status = 400;
    throw err;
  }
}

async function refreshSnapshot() {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    lastRefreshError = null;
    const next = await buildSnapshot({ persist: true });
    snapshot = next;
    return snapshot;
  })();
  try {
    return await refreshInFlight;
  } catch (err) {
    lastRefreshError = err.message;
    throw err;
  } finally {
    refreshInFlight = null;
  }
}

async function loadRelayLabData() {
  try {
    relayLab = await loadRelayLab();
    return relayLab;
  } catch (err) {
    return null;
  }
}

async function refreshRelayLab() {
  if (relayLabRefreshInFlight) return relayLabRefreshInFlight;
  relayLabRefreshInFlight = (async () => {
    lastRelayLabError = null;
    const next = await buildRelayLab({ persist: true });
    relayLab = next;
    stationDetailCache.clear();
    return next;
  })();
  try {
    return await relayLabRefreshInFlight;
  } catch (err) {
    lastRelayLabError = err.message;
    throw err;
  } finally {
    relayLabRefreshInFlight = null;
  }
}

async function ensureRelayLab() {
  if (relayLab) return relayLab;
  const loaded = await loadRelayLabData();
  if (loaded) return loaded;
  return refreshRelayLab();
}

async function relayStationDetail(slug) {
  if (!isSafeStationSlug(slug)) {
    const err = new Error("invalid slug");
    err.status = 400;
    throw err;
  }
  const lab = await ensureRelayLab();
  const station = lab.stations.find((item) => item.slug === slug);
  if (!station) {
    const err = new Error("station not monitored");
    err.status = 404;
    throw err;
  }
  const cached = stationDetailCache.get(slug);
  if (cached && cached.expiresAt > Date.now()) return cached.data;
  const raw = await fetchStationDetail(slug);
  const parsed = parseStationDetail(raw, lab.official);
  const data = {
    ok: true,
    station,
    fetchedAt: new Date().toISOString(),
    ...parsed,
  };
  stationDetailCache.set(slug, { expiresAt: Date.now() + STATION_DETAIL_TTL_MS, data });
  return data;
}

function staticPathFor(urlPathname) {
  const decoded = decodeURIComponent(urlPathname);
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const resolved = path.resolve(PUBLIC_DIR, relative);
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) return null;
  return resolved;
}

async function serveStatic(req, res, urlPathname) {
  const filePath = staticPathFor(urlPathname);
  if (!filePath) return errorJson(res, 403, "forbidden");
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return errorJson(res, 404, "not found");
    const ext = path.extname(filePath).toLowerCase();
    const data = await fs.readFile(filePath);
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Content-Length": data.length,
      "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=60",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    res.end(data);
  } catch (err) {
    errorJson(res, 404, "not found");
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const requestUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = requestUrl.pathname;

    if (pathname === "/api/health" && req.method === "GET") {
      return json(res, 200, {
        ok: true,
        generatedAt: snapshot?.meta?.generatedAt || null,
        today: snapshot?.meta?.today || null,
        failures: snapshot?.meta?.failures || [],
        refreshing: Boolean(refreshInFlight),
        lastRefreshError,
        relayLabGeneratedAt: relayLab?.meta?.generatedAt || null,
        relayLabRefreshing: Boolean(relayLabRefreshInFlight),
        lastRelayLabError,
      });
    }

    if (pathname === "/api/overview" && req.method === "GET") {
      if (!snapshot) return errorJson(res, 503, "snapshot not ready");
      return json(res, 200, snapshot);
    }

    if (pathname === "/api/sources" && req.method === "GET") {
      if (!snapshot) return errorJson(res, 503, "snapshot not ready");
      return json(res, 200, { generatedAt: snapshot.meta.generatedAt, sources: snapshot.sources });
    }

    if (pathname === "/api/relay-lab" && req.method === "GET") {
      try {
        const lab = await ensureRelayLab();
        return json(res, 200, lab);
      } catch (err) {
        return errorJson(res, 503, "relay lab not ready", err.message);
      }
    }

    if (pathname === "/api/relay-lab/station" && req.method === "GET") {
      try {
        const slug = requestUrl.searchParams.get("slug") || "";
        const detail = await relayStationDetail(slug);
        return json(res, 200, detail);
      } catch (err) {
        return errorJson(res, err.status || 502, err.message || "station detail failed");
      }
    }

    if (pathname === "/api/relay-lab/refresh" && req.method === "POST") {
      try {
        if (requestUrl.searchParams.get("wait") === "1") {
          const next = await refreshRelayLab();
          return json(res, 200, {
            ok: true,
            generatedAt: next.meta.generatedAt,
            failures: next.meta.failures,
            stations: next.stations.length,
          });
        }
        if (!relayLabRefreshInFlight) {
          refreshRelayLab().catch((err) => console.error("[relay-lab refresh] 失败", err.message));
        }
        return json(res, 202, { ok: true, refreshing: true });
      } catch (err) {
        console.error("[relay-lab refresh] 失败", err);
        return errorJson(res, 502, "relay refresh failed", err.message);
      }
    }

    if (pathname === "/api/intel" && req.method === "GET") {
      try {
        const store = await loadIntelStore();
        return json(res, 200, store);
      } catch (err) {
        return errorJson(res, 500, "intel store unavailable", err.message);
      }
    }

    if (pathname === "/api/intel/items" && req.method === "POST") {
      try {
        const body = await readJsonBody(req);
        const item = await createIntelItem(body);
        return json(res, 201, { ok: true, item });
      } catch (err) {
        return errorJson(res, err.status || 500, err.message || "create failed");
      }
    }

    const intelItemMatch = /^\/api\/intel\/items\/([^/]+)$/.exec(pathname);
    if (intelItemMatch && (req.method === "PATCH" || req.method === "DELETE")) {
      try {
        const id = decodeURIComponent(intelItemMatch[1]);
        if (req.method === "DELETE") {
          const item = await deleteIntelItem(id);
          return json(res, 200, { ok: true, item });
        }
        const body = await readJsonBody(req);
        const item = await updateIntelItem(id, body);
        return json(res, 200, { ok: true, item });
      } catch (err) {
        return errorJson(res, err.status || 500, err.message || "update failed");
      }
    }

    if (pathname === "/api/intel/probe" && req.method === "POST") {
      try {
        const body = await readJsonBody(req);
        const result = await probeIntelUrl(body?.url);
        return json(res, 200, result);
      } catch (err) {
        return errorJson(res, err.status || 500, err.message || "probe failed");
      }
    }

    if (pathname === "/api/intel/harvest" && req.method === "POST") {
      try {
        const body = await readJsonBody(req, 2 * 1024 * 1024);
        const result = await applyIntelHarvest(body || {});
        return json(res, 200, { ok: true, ...result });
      } catch (err) {
        return errorJson(res, err.status || 500, err.message || "harvest failed");
      }
    }

    if (pathname === "/api/refresh" && req.method === "POST") {
      try {
        if (requestUrl.searchParams.get("wait") === "1") {
          const next = await refreshSnapshot();
          return json(res, 200, {
            ok: true,
            generatedAt: next.meta.generatedAt,
            failures: next.meta.failures,
          });
        }
        if (!refreshInFlight) {
          // 采集通常需要几十秒；后台执行，客户端轮询 /api/health 获取完成状态。
          refreshSnapshot().catch((err) => console.error("[refresh] 失败", err.message));
        }
        return json(res, 202, { ok: true, refreshing: true });
      } catch (err) {
        console.error("[refresh] 失败", err);
        return errorJson(res, 500, "refresh failed", err.message);
      }
    }

    if (pathname.startsWith("/api/")) return errorJson(res, 404, "not found");
    if (req.method !== "GET" && req.method !== "HEAD") return errorJson(res, 405, "method not allowed");
    return await serveStatic(req, res, pathname);
  } catch (err) {
    console.error("[server]", err);
    return errorJson(res, 500, "internal server error");
  }
});

async function start() {
  await fs.mkdir(path.join(ROOT, "data"), { recursive: true });
  const loaded = await loadSnapshot();
  if (!loaded) {
    try {
      await refreshSnapshot();
    } catch (err) {
      console.error("[startup] 无法生成初始快照", err);
    }
  }
  const loadedLab = await loadRelayLabData();
  if (!loadedLab) {
    try {
      await refreshRelayLab();
    } catch (err) {
      console.error("[startup] 无法生成倍率台数据", err.message);
    }
  }
  server.listen(PORT, HOST, () => {
    console.log(`津梁token经济眼 正在运行：http://${HOST}:${PORT}`);
    console.log(`快照时间：${snapshot?.meta?.generatedAt || "尚未生成"}`);
    console.log(`倍率台数据：${relayLab?.meta?.generatedAt || "尚未生成"}`);
  });
  if (REFRESH_INTERVAL_HOURS > 0) {
    const ms = REFRESH_INTERVAL_HOURS * 3600 * 1000;
    setInterval(() => {
      console.log(`[timer] 自动刷新（每 ${REFRESH_INTERVAL_HOURS} 小时）`);
      refreshSnapshot().catch((err) => console.error("[timer] 刷新失败", err.message));
      refreshRelayLab().catch((err) => console.error("[timer] 倍率台刷新失败", err.message));
    }, ms).unref?.();
  }
}

start().catch((err) => {
  console.error(err);
  process.exit(1);
});
