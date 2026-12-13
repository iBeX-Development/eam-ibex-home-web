import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("version 68 keeps My Plan read-only and exposes its stored subscription snapshot", () => {
  const page = read("app/account/page.tsx");
  assert.doesNotMatch(page, /my-package-form/);
  assert.doesNotMatch(page, /saveSubscription/);
  assert.match(page, /Багц сонголт байхгүй/);
  assert.match(page, /my-package-details/);
  assert.match(page, /Багцын хязгаар ба модуль/);
  assert.match(page, /Авсан урамшуулал/);
});


test("the public header exposes a dedicated authenticated My iBeX link", () => {
  const navigation = read("public/navigation-content.js"), session = read("app/api/account/session/route.ts"), css = read("app/globals.css"), header = read("public/concept.html");
  assert.match(navigation, /renderWebsiteAccountIdentity/);
  assert.match(navigation, /loginWrap\.classList\.add\('account-authenticated'\)/);
  assert.match(navigation, /accountLink\.hidden=false/);
  assert.match(header, /class="header-account-avatar" id="headerAccountAvatar"/);
  assert.match(session, /profileImageUrl/);
  assert.match(css, /width:min\(1800px,100%\)/);
  assert.match(css, /\.account-alert\.success\{color:#d6ffe6/);
});
