import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("environment names, status, visibility and routes use one published configuration", async () => {
  const model = await read("app/lib/navigation.ts");
  const adapter = await read("public/navigation-content.js");
  const web = await read("app/organization/page.tsx");
  const mobile = await read("app/mobile/page.tsx");
  const worker = await read("worker/index.ts") + await read("app/runtime/web-security.ts");
  const buildConfig = await read("vite.config.ts");

  for (const field of ["nameMn", "nameEn", "descriptionMn", "descriptionEn", "status", "visible", "href"]) {
    assert.match(model, new RegExp(`${field}:`));
  }
  assert.match(adapter, /configuredEnvironments\(config\)/);
  assert.match(adapter, /row\.status==='preview'/);
  assert.match(web, /payload\?\.content\?\.navigation/);
  assert.match(mobile, /payload\?\.content\?\.navigation/);
  assert.match(worker, /protectedEnvironment\(url\.pathname\)/);
  assert.match(worker, /hasActiveAdminSession\(request, env\)/);
  assert.match(worker, /status: 404/);
  assert.match(buildConfig, /run_worker_first/);
  assert.match(buildConfig, /"\/mobile-preview\/\*"/);
  assert.match(web, /adminPreview=1/);
  assert.match(mobile, /adminPreview=1/);
});


test("Privacy v2 consent persists and account deletion still clears historical messages", async () => {
  const consent = await read("app/api/account/privacy-consent/route.ts");
  const deletion = await read("app/api/account/deletion-request/route.ts");

  assert.match(consent, /hasTrustedOrigin\(request\)/);
  assert.match(consent, /privacy_version=\?/);
  assert.match(deletion, /DELETE FROM customer_ai_messages WHERE user_id=\?/);
});
