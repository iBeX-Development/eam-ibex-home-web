#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { startProdServer } from "vinext/server/prod-server";
import { isRetiredAiSetting, validateVpsEnvironment } from "./vps-env.mjs";
import { SECURITY_HEADERS } from "./web-security.mjs";

for (const name of Object.keys(process.env)) {
  if (isRetiredAiSetting(name)) delete process.env[name];
}

process.env.NODE_ENV ??= "production";
validateVpsEnvironment();

const port = Number.parseInt(process.env.PORT || "3000", 10);
const host = process.env.HOST || "0.0.0.0";
const shutdownTimeout = Number.parseInt(process.env.SHUTDOWN_TIMEOUT_MS || "10000", 10);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

const retentionToken = randomUUID();
process.env.IBEX_INTERNAL_RETENTION_TOKEN = retentionToken;

const { server } = await startProdServer({
  port,
  host,
  outDir: join(import.meta.dirname, "dist"),
});

const orbMediaPath = "/brand-orb-planes.mp4";
const orbMediaFile = new URL(`./public${orbMediaPath}`, import.meta.url);

async function serveOrbMedia(request, response) {
  const { size } = await stat(orbMediaFile);
  let start = 0;
  let end = size - 1;
  response.setHeader("Content-Type", "video/mp4");
  response.setHeader("Accept-Ranges", "bytes");
  response.setHeader("Cache-Control", "public, max-age=3600");

  // The runtime's generic static response has no byte-range support for MP4.
  const bounds = request.method === "GET" && !request.headers["if-range"]
    ? /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "")
    : null;
  if (bounds && (bounds[1] || bounds[2])) {
    if (bounds[1]) {
      start = Number(bounds[1]);
      if (bounds[2]) end = Math.min(Number(bounds[2]), end);
    } else {
      start = Math.max(0, size - Number(bounds[2]));
    }
    if (!Number.isSafeInteger(start) || start > end) {
      response.setHeader("Content-Range", `bytes */${size}`);
      response.writeHead(416).end();
      return;
    }
    response.statusCode = 206;
    response.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
  }

  response.setHeader("Content-Length", end - start + 1);
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  await pipeline(createReadStream(orbMediaFile, { start, end }), response);
}

// Cover static assets and early server errors that bypass the route proxy.
const listeners = server.listeners("request");
server.removeAllListeners("request");
server.on("request", (request, response) => {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value);
  if ((request.method === "GET" || request.method === "HEAD") && request.url?.split("?", 1)[0] === orbMediaPath) {
    void serveOrbMedia(request, response).catch((error) => {
      if (response.destroyed) return;
      if (response.headersSent) return response.destroy(error);
      response.removeHeader("Content-Length");
      response.removeHeader("Content-Range");
      response.setHeader("Cache-Control", "no-store");
      response.writeHead(error.code === "ENOENT" ? 404 : 500).end();
    });
    return;
  }
  for (const listener of listeners) listener.call(server, request, response);
});

// Maintenance runs independently of browser activity. The token is ephemeral,
// never logged, and changes at every process start.
let retentionRunning = false;
async function maintainRetention() {
  if (retentionRunning || process.env.NODE_ENV !== "production") return;
  retentionRunning = true;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/internal/retention`, {
      method: "POST", headers: { Authorization: `Bearer ${retentionToken}` }, signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) console.error("[ibex] Data retention returned", response.status);
    await response.body?.cancel();
  } catch { console.error("[ibex] Data retention could not finish; it will retry."); }
  finally { retentionRunning = false; }
}
const retentionTimer = setInterval(() => void maintainRetention(), 3_600_000);
retentionTimer.unref();
void maintainRetention();

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(retentionTimer);
  console.log(`[ibex] ${signal} received; draining HTTP connections.`);

  const forcedExit = setTimeout(() => {
    console.error("[ibex] Graceful shutdown timed out.");
    server.closeAllConnections?.();
    process.exit(1);
  }, shutdownTimeout);
  forcedExit.unref();

  server.closeIdleConnections?.();
  server.close((error) => {
    clearTimeout(forcedExit);
    if (error) {
      console.error("[ibex] HTTP server shutdown failed.", error);
      process.exit(1);
    }
    console.log("[ibex] HTTP server stopped cleanly.");
    process.exit(0);
  });
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));

process.on("unhandledRejection", (error) => {
  console.error("[ibex] Unhandled promise rejection.", error);
});

process.on("uncaughtException", (error) => {
  console.error("[ibex] Uncaught exception.", error);
  void shutdown("uncaughtException");
});
