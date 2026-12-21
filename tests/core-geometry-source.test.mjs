import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = await readFile(new URL("../public/concept.html", import.meta.url), "utf8");

test("the core and module buttons share a centered, stable coordinate space", () => {
  const coreRule = source.match(/\.core\{[^}]+\}/)?.[0] || "";
  assert.match(coreRule, /transform:translate\(-50%,-50%\)/);
  assert.doesNotMatch(coreRule, /--mx|--my|translate3d/);
  assert.match(source, /cx=core\.offsetLeft,cy=core\.offsetTop/);
  assert.match(source, /id="brandOrb"/);
  assert.match(source, /src="\/brand-orb\.js\?v=93\.1"/);
  assert.match(source, /href="\/brand-orb\.css\?v=93\.1"/);
});

test("the module markers sit nearest the sphere on the rounded inner edge", () => {
  assert.doesNotMatch(source, /id="(?:links|linkRoots)"|function layoutLinks\(/);
  const clamp = source.match(/function clampN\([^\n]+/)?.[0];
  const placement = source.match(/function placeModuleDot\([^\n]+\{[\s\S]*?\n\}/)?.[0];
  assert.ok(clamp && placement);
  const placeDot = runInNewContext(`${clamp}\n${placement}\nplaceModuleDot`, {
    getComputedStyle: () => ({
      borderTopLeftRadius: "16px",
      getPropertyValue: () => "6px",
    }),
  });
  function offset(dx, dy) {
    const properties = new Map();
    placeDot({
      offsetWidth: 140,
      offsetHeight: 52,
      style: { setProperty: (key, value) => properties.set(key, Number.parseFloat(value)) },
    }, dx, dy);
    return [properties.get("--dot-x"), properties.get("--dot-y")];
  }

  assert.deepEqual(offset(0, 220), [0, 21]);
  assert.deepEqual(offset(-250, 0), [-65, 0]);
  const [x, y] = offset(220, 200);
  assert.ok(x > 54 && x < 65 && y > 10 && y < 21);
  assert.deepEqual(offset(-220, 200), [-x, y]);
  assert.deepEqual(offset(220, -200), [x, -y]);
});

test("geometry is recalculated after responsive and font layout changes", () => {
  assert.match(source, /new ResizeObserver\(\(\)=>scheduleGeometry\(false\)\)/);
  assert.match(source, /document\.fonts\?\.ready/);
  assert.match(source, /window\.visualViewport\?\.addEventListener\('resize'/);
  assert.match(source, /window\.addEventListener\('orientationchange'/);
  assert.match(source, /placeModuleDot\(node,dx,dy\)/);
});
