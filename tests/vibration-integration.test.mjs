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
    BUCKET: { put: async () => ({}), delete: async () => undefined },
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

    const iot = "/vibration/api/iot/";
    const management = (action, body) => send(iot + action, { method: "POST", body, member: owner });
    assert.equal((await send(iot + "list", {method:"POST", body:{}})).status, 401);
    const registration = await management("register", {
      deviceId:"test-01",gatewayId:"test-gw",name:"Sensor",period:60,equipmentId:"P-01",
      equipment:"P-01",pointId:"P01-M1",point:"M1"
    });
    assert.equal(registration.status,201);
    const {key,id} = await registration.json();
    const uplink = () => worker.fetch(new Request(origin + iot + "v1/uplinks", {
      method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+key},
      body:JSON.stringify({device_id:"test-01",message_id:"p1",measured_at:new Date(0).toISOString(),temperature_c:30})
    }),env,context);
    assert.equal((await uplink()).status,201);
    assert.equal((await uplink()).status,200);
    assert.equal((await (await management("history",{id})).json()).packets.length,1);
    const incoming = await (await management("inputs",{device:id})).json();
    assert.equal(incoming.total,1);
    assert.equal(incoming.items[0].packet.stream,'history');
    assert.equal(incoming.items[0].packet.values.temperature,30);
    assert.equal(incoming.items[0].sensor.binding.point.id,'P01-M1');
    // The Flowsheet uses the same scoped feed as Inputs & Data.
    assert.deepEqual(await (await management("inputs",{countOnly:true})).json(),{total:1,waves:0});
    assert.equal((await (await management("inputs",{devices:["other",id],kind:"trend"})).json()).total,1);
    assert.equal((await (await management("inputs",{devices:["other","none"]})).json()).total,0);
    assert.equal((await (await management("inputs",{since:new Date().toISOString()})).json()).total,0);
    assert.equal((await management("inputs",{devices:["invalid id"]})).status,422);
    assert.equal((await management("disable",{id})).status,200);
    assert.equal((await uplink()).status,401);

    const logout = await send(profilePath + "/sign-out", { method: "POST", member: owner });
    assert.equal(logout.status, 303);
    assert.match(logout.headers.get("Set-Cookie"), /Max-Age=0/);
  } finally {
    delete globalThis.__CLOUDFLARE_TEST_ENV__;
  }
});

test("virtual and live Vibration are separate, reachable build entries", async () => {
  const base = new URL("../dist/client/vibration/", import.meta.url);
  const live = await readFile(new URL("workspace.html", base), "utf8");
  const virtual = await readFile(new URL("virtual.html", base), "utf8");
  assert.doesNotMatch(live, /ibex-environment/);
  assert.match(virtual, /name="ibex-environment" content="virtual"/);
  assert.match(virtual, /connect-src 'none'/);
  assert.match(virtual, /src="\/vibration\/assets\/virtual-[^"]+\.js"/);
  for (const page of [virtual, live]) {
    for (const [, file] of page.matchAll(/(?:href|src)="\/vibration\/(assets\/[^"]+)"/g)) {
      const content = await readFile(new URL(file, base));
      assert.ok(content.length > 0, file);
    }
  }
});
