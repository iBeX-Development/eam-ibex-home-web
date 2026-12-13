import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");



test("The signed-in account identity and its two-item menu are separate controls", async () => {
  const shell = await read("public/concept.html");
  const navigation = await read("public/navigation-content.js");
  const css = await read("public/version-72-stability.css");
  assert.match(shell, /<a class="header-account-link" id="headerAccountLink" href="\/account"/);
  assert.match(shell, /<button class="login login-menu-toggle" id="loginLink"/);
  assert.match(navigation, /accountLink\.hidden=false/);
  assert.match(navigation, /loginLink\.setAttribute\('aria-label',currentLang==='en'\?'Open account menu':'Хэрэглэгчийн цэс нээх'\)/);
  assert.match(css, /grid-template-columns: minmax\(0, 300px\) 46px/);
  assert.doesNotMatch(css, /!important/);
});
