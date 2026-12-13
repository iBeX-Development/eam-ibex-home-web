import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("authenticated account navigation and menu are separate accessible controls", () => {
  const html = read("public/concept.html");
  const navigation = read("public/navigation-content.js");
  const css = read("public/version-72-stability.css");
  const accountLink = html.indexOf('id="headerAccountLink"');
  const menuButton = html.indexOf('id="loginLink"');
  assert.ok(accountLink > -1 && menuButton > accountLink);
  assert.match(html, /id="headerAccountLink" href="\/account"/);
  assert.match(html, /id="loginLink"[^>]+aria-expanded="false"[^>]+aria-controls="loginDropdown"/);
  assert.match(navigation, /loginWrap\.classList\.add\('account-authenticated'\)/);
  assert.match(css, /\.login-wrap\.account-authenticated/);
  assert.doesNotMatch(navigation, /window\.top\.location\.href='\/account'/);
});
