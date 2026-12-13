import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");




test("desktop signed-in header leaves readable space for the full user identity", () => {
  const html = read("public/concept.html");
  const css = read("public/version-72-stability.css");
  const navigation = read("public/navigation-content.js");
  assert.match(html, /class="header-account-link" id="headerAccountLink"/);
  assert.match(navigation, /loginWrap\.classList\.add\('account-authenticated'\)/);
  assert.match(css, /\.login-wrap\.account-authenticated/);
  assert.match(css, /\.header-account-link \.header-account-copy small/);
  assert.doesNotMatch(css, /\.login\.authenticated/);
});
