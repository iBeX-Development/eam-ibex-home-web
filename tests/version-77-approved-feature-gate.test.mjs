import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("approved feature registry keeps every accepted release contract explicit", () => {
  const registry = JSON.parse(read("APPROVED-FEATURES.json"));
  assert.equal(registry.baseline.siteVersion, 77);
  assert.equal(registry.baseline.commit, "530d57a3b7ecdf4f1fab2bfb9b259619ee7a8116");
  const ids = new Set(registry.features.map((feature) => feature.id));
  for (const id of [
    "V55-HOME-AI-BOUNDARY",
    "V59-AI-CONTROLS",
    "V67-WEB-VERIFICATION-POLICY",
    "V74-PUBLISHED-PROMPT",
    "V75-OPEN-KNOWLEDGE",
    "V76-PROJECT-IMPLEMENTERS",
    "V76-ADMIN-PERMISSIONS",
    "V76-WEB-VERIFICATION",
    "V77-RELEASE-GOVERNANCE",
    "V78-MARKETING-AI-ADMIN",
  ]) assert.ok(ids.has(id), `missing approved feature ${id}`);
  assert.ok(registry.features.every((feature) => feature.mustPreserve.length > 0));
});




test("all approved v76 administration contracts remain present", () => {
  const hub = read("app/admin/page.tsx");
  const admins = read("app/admin/users/page.tsx");
  const users = read("app/admin/site-users/page.tsx");
  const usersRoute = read("app/api/admin/site-users/route.ts");
  assert.match(hub, /mn: "Төсөл хэрэгжүүлэгчид"/);
  assert.match(hub, /permission: "partners\.manage"/);
  assert.match(hub, /permission: "people\.manage"/);
  assert.match(admins, /Бүгдийг сонгох/);
  assert.match(admins, /beforeunload/);
  for (const label of ["Хэрэглэгчид", "Баталгаажуулалтын тохиргоо", "Илгээлтийн түүх"])
    assert.match(users, new RegExp(label));
  assert.match(usersRoute, /WHERE account_status IN \('pending','limited'\)/);
  assert.match(usersRoute, /ORDER BY e\.created_at DESC LIMIT 100/);
});

test("release governance blocks silent feature removal", () => {
  const governance = read("RELEASE-GOVERNANCE.md");
  assert.match(governance, /latest published Site version/);
  assert.match(governance, /No silent removal/);
  assert.match(governance, /exact tested commit/);
  assert.match(governance, /must not be cleared or replaced with a default/);
});
