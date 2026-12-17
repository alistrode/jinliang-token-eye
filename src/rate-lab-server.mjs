import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildRelayLab,
  fetchStationDetail,
  isSafeStationSlug,
  loadRelayLab,
  parseStationDetail,
} from "./src/relay-lab.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.RATE_LAB_PORT || 4180);
const HOST = process.env.HOST || "127.0.0.1";
const REFRESH_INTERVAL_HOURS = Number(process.env.RATE_LAB_REFRESH_HOURS || 6);
const STATION_DETAIL_TTL_MS = 10 * 60 * 1000;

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
};

let lab = null;
let refreshInFlight = null;
let lastRefreshError = null;
const stationDetailCache = new Map();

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

async function loadLab() {
  try {
    lab = await loadRelayLab();
    return lab;
  } catch (err) {
    return null;
  }
}

async function refreshLab() {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    lastRefreshError = null;
    const next = await buildRelayLab({ persist: true });
    lab = next;
    stationDetailCache.clear();
    return next;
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

async function ensureLab() {
  if (lab) return lab;
  const loaded = await loadLab();
  if (loaded) return loaded;
  return refreshLab();
}

async function stationDetail(slug) {
  if (!isSafeStationSlug(slug)) {
    const err = new Error("invalid slug");
    err.status = 400;
    throw err;
  }
  const current = await ensureLab();
  const station = current.stations.find((item) => item.slug === slug);
  if (!station) {
    const err = new Error("station not monitored");
    err.status = 404;
    throw err;
  }
  const cached = stationDetailCache.get(slug);
  if (cached && cached.expiresAt > Date.now()) return cached.data;
  const raw = await fetchStationDetail(slug);
  const parsed = parseStationDetail(raw, current.official);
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
  const relative =
    decoded === "/" ? "relay-lab.html" : decoded === "/rate-lab" ? "relay-lab.html" : decoded.replace(/^\/+/, "");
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
      "Cache-Control": "no-store",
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

    if (pathname === "/api/relay-lab/health" && req.method === "GET") {
      return json(res, 200, {
        ok: true,
        generatedAt: lab?.meta?.generatedAt || null,
        stations: lab?.stations?.length || 0,
        refreshing: Boolean(refreshInFlight),
        lastRefreshError,
      });
    }

    if (pathname === "/api/relay-lab" && req.method === "GET") {
      try {
        const current = await ensureLab();
        return json(res, 200, current);
      } catch (err) {
        return errorJson(res, 503, "relay lab not ready", err.message);
      }
    }

    if (pathname === "/api/relay-lab/station" && req.method === "GET") {
      try {
        const slug = requestUrl.searchParams.get("slug") || "";
        const detail = await stationDetail(slug);
        return json(res, 200, detail);
      } catch (err) {
        return errorJson(res, err.status || 502, err.message || "station detail failed");
      }
    }

    if (pathname === "/api/relay-lab/refresh" && req.method === "POST") {
      try {
        if (requestUrl.searchParams.get("wait") === "1") {
          const next = await refreshLab();
          return json(res, 200, {
            ok: true,
            generatedAt: next.meta.generatedAt,
            failures: next.meta.failures,
            stations: next.stations.length,
          });
        }
        if (!refreshInFlight) {
          refreshLab().catch((err) => console.error("[refresh] 倍率台刷新失败", err.message));
        }
        return json(res, 202, { ok: true, refreshing: true });
      } catch (err) {
        console.error("[refresh] 倍率台刷新失败", err);
        return errorJson(res, 502, "refresh failed", err.message);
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
  const loaded = await loadLab();
  if (!loaded) {
    try {
      await refreshLab();
    } catch (err) {
      console.error("[startup] 无法生成初始倍率台数据", err.message);
    }
  }
  server.listen(PORT, HOST, () => {
    console.log(`津梁 · 倍率台 正在运行：http://${HOST}:${PORT}`);
    console.log(`数据时间：${lab?.meta?.generatedAt || "尚未生成"}`);
  });
  if (REFRESH_INTERVAL_HOURS > 0) {
    const ms = REFRESH_INTERVAL_HOURS * 3600 * 1000;
    setInterval(() => {
      console.log(`[timer] 自动刷新（每 ${REFRESH_INTERVAL_HOURS} 小时）`);
      refreshLab().catch((err) => console.error("[timer] 倍率台刷新失败", err.message));
    }, ms).unref?.();
  }
}

start().catch((err) => {
  console.error(err);
  process.exit(1);
});
