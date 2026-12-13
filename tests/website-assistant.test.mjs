import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("admin chrome reserves its own row instead of covering the workspace", () => {
  const css = read("app/globals.css");
  assert.match(css, /\.admin-workspace\s*\{[^}]*display:\s*grid;[^}]*grid-template-rows:/s);
  const sessionBar = css.match(/\.admin-session-bar\s*\{([^}]*)\}/s)?.[1] ?? "";
  assert.match(sessionBar, /position:\s*relative/);
  assert.doesNotMatch(sessionBar, /position:\s*fixed|(?:^|[;\s])bottom\s*:/m);
});
