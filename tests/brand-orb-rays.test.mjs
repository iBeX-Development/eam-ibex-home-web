import test from "node:test";
import assert from "node:assert/strict";
import { createBands, createFringe, heartbeat, updateBands } from "../public/brand-orb-rays.js";

test("Both pulses follow the source on all eight beats", () => {
  const bands = createBands();
  const levels = [];
  for (let frame = 0; frame < 288; frame++) {
    const t = frame / 30;
    updateBands(bands, t, t);
    const values = bands.map(b => b.level);
    assert.ok(Math.max(...values) - Math.min(...values) > 0.3);
    assert.ok(bands.every(b => b.level >= 0 && b.level <= 1 && b.root >= 149 && b.root < 163));
    assert.equal(bands[0], bands.at(-1));
    levels.push(values.reduce((sum, v) => sum + v, 0) / values.length);
  }
  for (let start = 0; start < 288; start += 36) {
    assert.ok(levels[start + 5] > levels[start + 11]);
    assert.ok(levels[start + 11] > levels[start + 25]);
  }
  assert.deepEqual(heartbeat(9.6), heartbeat(0));
});

test("A loop doesn't restart the fine ripples", () => {
  const first = updateBands(createBands(), 0, 0);
  const next = updateBands(createBands(), 0, 9.6);
  assert.ok(first.some((band, i) => Math.abs(band.level - next[i].level) > 0.1));
  assert.deepEqual(first.map(b => b.root), next.map(b => b.root));
});

test("Small screens leave room near the side buttons", () => {
  const full = updateBands(createBands(), 5 / 30, 5 / 30);
  const compact = updateBands(createBands(), 5 / 30, 5 / 30, true);
  assert.equal(compact[0].room, full[0].room);
  for (const i of [36, 108]) {
    assert.ok(compact[i].room < 0.5);
    assert.equal(compact[i].root, full[i].root);
  }
});

test("The original face stays unchanged as the fringe moves", () => {
  const w = 480, h = 432;
  const warp = createFringe(w, h);
  const source = new Uint8ClampedArray(w * h * 8);
  for (let i = 0; i < source.length; i++) source[i] = i % 241;
  const frame = source.slice(0, w * h * 4);
  for (let k = 0; k < frame.length; k += 4) frame[k + 3] = source[frame.length + k];
  const original = frame.slice();
  warp(source, frame, updateBands(createBands(), 0.2, 0.2));
  assert.notDeepEqual(frame, original);
  for (let y = 0; y < h; y++) {
    const half = Math.sqrt(149 ** 2 - (y + 0.5 - h / 2) ** 2);
    if (!Number.isFinite(half)) continue;
    const left = 4 * (y * w + Math.ceil(w / 2 - half - 0.5));
    const right = 4 * (y * w + Math.ceil(w / 2 + half - 0.5));
    assert.deepEqual(frame.subarray(left, right), original.subarray(left, right));
  }
});
