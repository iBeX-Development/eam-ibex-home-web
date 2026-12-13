import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("release registry retains the V77 governance baseline and historical R1-R8 identifier", () => {
  const registry = JSON.parse(read("APPROVED-FEATURES.json"));
  assert.equal(registry.baseline.siteVersion, 77);
  assert.equal(registry.baseline.commit, "530d57a3b7ecdf4f1fab2bfb9b259619ee7a8116");
  assert.ok(registry.features.some(feature => feature.id === "V79-MARKETING-AI-R1-R8"));
});
