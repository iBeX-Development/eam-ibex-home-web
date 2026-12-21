import { spawn } from "node:child_process";

const port = "3100";
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["dist/standalone/server.js"], {
  env: {
    ...process.env,
    IBEX_RUNTIME: "node",
    IBEX_ALLOW_UNCONFIGURED_STARTUP: "1",
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: port,
  },
  stdio: ["ignore", "pipe", "pipe"],
});

let output = "";
server.stdout.on("data", (chunk) => {
  output += chunk;
});
server.stderr.on("data", (chunk) => {
  output += chunk;
});

async function stop() {
  if (server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([
      new Promise((resolve) => server.once("exit", resolve)),
      new Promise((resolve) => setTimeout(resolve, 2_000)),
    ]);
  }
}

try {
  let response;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (server.exitCode !== null) {
      throw new Error(`VPS server exited before readiness.\n${output}`);
    }
    try {
      response = await fetch(origin, { signal: AbortSignal.timeout(1_000) });
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  if (!response?.ok) {
    throw new Error(`VPS home smoke test failed with status ${response?.status ?? "unreachable"}.\n${output}`);
  }

  const body = await response.text();
  if (!body.includes("iBeX")) {
    throw new Error("VPS home response is missing the expected iBeX marker.");
  }

  const health = await fetch(`${origin}/api/health`, {
    signal: AbortSignal.timeout(1_000),
  });
  assertStatus(health, 200, "health endpoint");
  const healthBody = await health.json();
  if (healthBody.status !== "ok" || healthBody.runtime !== "node") {
    throw new Error(`Unexpected health payload: ${JSON.stringify(healthBody)}`);
  }

  const readiness = await fetch(`${origin}/api/ready`, {
    signal: AbortSignal.timeout(1_000),
  });
  assertStatus(readiness, 503, "fail-closed readiness endpoint");

  for (const path of ["/concept.html", "/api/admin/session", "/organization-preview.html", "/mobile-preview/index.html"]) {
    const response = await fetch(`${origin}${path}`, { signal: AbortSignal.timeout(2_000) });
    const expected = path === "/concept.html" ? 200 : path === "/api/admin/session" ? 401 : 503;
    assertStatus(response, expected, path);
    for (const header of ["x-content-type-options", "permissions-policy", "content-security-policy-report-only"]) {
      if (!response.headers.get(header)) throw new Error(`${path} is missing ${header}`);
    }
    await response.arrayBuffer();
  }

  for (const [path, type] of [
    ["/brand-orb.js?v=93.1", /javascript/],
    ["/brand-orb-rays.js", /javascript/],
    ["/brand-orb.css?v=93.1", /text\/css/],
    ["/brand-orb-poster.png?v=93.1", /image\/png/],
  ]) {
    const asset = await fetch(origin + path, { signal: AbortSignal.timeout(2_000) });
    assertStatus(asset, 200, path);
    if (!type.test(asset.headers.get("content-type")) || !(await asset.arrayBuffer()).byteLength) {
      throw new Error(`Invalid homepage orb asset: ${path}`);
    }
  }

  const orbMedia = await fetch(`${origin}/brand-orb-planes.mp4?v=93.1`, {
    headers: { Range: "bytes=0-511" },
    signal: AbortSignal.timeout(2_000),
  });
  assertStatus(orbMedia, 206, "homepage orb byte range");
  if (orbMedia.headers.get("content-type") !== "video/mp4"
      || !orbMedia.headers.get("content-range")?.startsWith("bytes 0-511/")
      || (await orbMedia.arrayBuffer()).byteLength !== 512) {
    throw new Error("Homepage orb must return a correctly typed 512-byte MP4 range.");
  }

  const vibration = await fetch(`${origin}/vibration`, {
    redirect: "manual", signal: AbortSignal.timeout(2_000),
  });
  assertStatus(vibration, 307, "Vibration entry");
  const location = new URL(vibration.headers.get("location"), origin);
  if (location.href !== `${origin}/vibration/workspace.html`) {
    throw new Error("Vibration entry does not open the same-origin workspace.");
  }
  const workspace = await fetch(location, { signal: AbortSignal.timeout(2_000) });
  assertStatus(workspace, 200, "Vibration workspace");
  if (!/src="\/vibration\/assets\/index-/.test(await workspace.text())) {
    throw new Error("Vibration workspace is missing its built Vue assets.");
  }
  const guest = await fetch(`${origin}/vibration/api/account`, {
    method: "POST", headers: { Origin: origin }, signal: AbortSignal.timeout(2_000),
  });
  assertStatus(guest, 401, "Vibration guest account");
  await guest.body?.cancel();

  const removedPages = [
    "/account/home-ai",
    "/admin/ai",
    "/admin/assistant",
    "/admin/home-ai",
    "/admin/marketing-ai",
    "/ai-lab",
    "/assistant-widget.js",
    "/assistant-widget.css",
  ];
  for (const path of removedPages) {
    const response = await fetch(`${origin}${path}`, { signal: AbortSignal.timeout(2_000) });
    assertStatus(response, 404, path);
    await response.body?.cancel();
  }

  const removedActions = [
    "/api/account/home-ai-history",
    "/api/admin/assistant-knowledge",
    "/api/admin/home-ai-control",
    "/api/admin/home-ai-control/test",
    "/api/admin/marketing-ai-control",
    "/api/admin/marketing-ai-control/test",
    "/api/admin/marketing-ai-drafts",
    "/api/admin/marketing-ai-run",
    "/api/admin/marketing-ai-workspace",
    "/api/agentic/run",
    "/api/assistant/chat",
  ];
  for (const path of removedActions) {
    for (const method of ["GET", "POST"]) {
      const response = await fetch(`${origin}${path}`, { method, signal: AbortSignal.timeout(2_000) });
      assertStatus(response, 404, `${method} ${path}`);
      await response.body?.cancel();
    }
  }

  console.log("VPS smoke test passed: home, health, authentication, readiness, security headers, and removal of AI pages, assets and endpoints.");
} finally {
  await stop();
}

function assertStatus(response, expected, label) {
  if (response.status !== expected) {
    throw new Error(`${label} returned ${response.status}; expected ${expected}.`);
  }
}
