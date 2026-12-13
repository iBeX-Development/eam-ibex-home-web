import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { localProfileDatabase } from "../modules/vibration/scripts/local-profile-db.mjs";

const origin = "https://home.example.invalid";
const owner = { id: "preview-owner", email: "owner@example.invalid" };

test("the Vibration routes use the real Vue bundle and a separate owner workspace", async () => {
  const workerUrl = new URL("../dist/server/index.js?vibration-integration", import.meta.url);
  const { default: worker } = await import(workerUrl.href);
  const env = {
    DB: localProfileDatabase(),
    VIBRATION_SITES_OWNER_EMAIL: owner.email,
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
  };
  const context = { waitUntil() {}, passThroughOnException() {} };
  globalThis.__CLOUDFLARE_TEST_ENV__ = env;
  try {
    const send = async (path, { method = "GET", member, body, requestOrigin = origin } = {}) => {
      const headers = { Origin: requestOrigin };
      if (member) {
        headers["oai-authenticated-user-id"] = member.id;
        headers["oai-authenticated-user-email"] = member.email;
      }
      if (body) headers["Content-Type"] = "application/json";
      return worker.fetch(new Request(origin + path, {
        method, headers, body: body && JSON.stringify(body),
      }), env, context);
    };

    const entry = await send("/vibration");
    assert.equal(entry.status, 307);
    assert.equal(entry.headers.get("Location"), origin + "/vibration/workspace.html");
    const html = await readFile(new URL("../dist/client/vibration/workspace.html", import.meta.url), "utf8");
    assert.match(html, /src="\/vibration\/assets\/index-[^"]+\.js"/);
    assert.match(html, /href="\/vibration\/assets\/index-[^"]+\.css"/);

    const profilePath = "/vibration/api/account";
    assert.equal((await send(profilePath, { method: "POST" })).status, 401);
    assert.equal((await send(profilePath, {
      method: "POST", member: { id: "member", email: "someone@example.invalid" },
    })).status, 401);
    assert.equal((await send(profilePath, {
      method: "POST", member: owner, requestOrigin: "https://elsewhere.invalid",
    })).status, 403);

    const profile = await send(profilePath, { method: "POST", member: owner });
    assert.equal(profile.status, 200);
    const profileBody = await profile.json();
    assert.equal(profileBody.createdAt.length > 0, true);
    assert.deepEqual(profileBody.roles, ["operator", "analyst", "admin"]);
    assert.match(profile.headers.get("Set-Cookie"), /^__Host-ibex_vibration_session=/);
    assert.equal((await send("/api/account/session")).status, 401);

    assert.deepEqual(await (await send(profilePath, {
      method: "PATCH", member: owner, body: { lang: "en", theme: "dark" },
    })).json(), { saved: true });
    const updated = await (await send(profilePath, { method: "POST", member: owner })).json();
    assert.equal(updated.theme, "dark");
    assert.equal(updated.lang, "en");
    assert.equal(updated.workspaceId, profileBody.workspaceId);

    const logout = await send(profilePath + "/sign-out", { method: "POST", member: owner });
    assert.equal(logout.status, 303);
    assert.match(logout.headers.get("Set-Cookie"), /Max-Age=0/);
  } finally {
    delete globalThis.__CLOUDFLARE_TEST_ENV__;
  }
});
