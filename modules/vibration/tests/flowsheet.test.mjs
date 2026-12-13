import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawFlowsheet } from '../src/flowsheet-layout.js';
import { workflowDetails } from '../src/workflow-details.js';

const box = (left, top, width, height) => ({
  left, top, width, right: left + width, bottom: top + height, x: left + width / 2, y: top + height / 2,
});

test('the AI branch enters the report separately from review and standards on desktop', () => {
  const positions = { ai: box(880, 68, 155, 121), review: box(880, 253, 155, 138),
    report: box(1090, 253, 155, 138), standards: box(1090, 68, 155, 121) };
  const links = drawFlowsheet(positions, 620, false);
  const intoAi = links.find(link => link.to === 'ai');
  const fromAi = links.find(link => link.from === 'ai');
  assert.match(intoAi.path, /^M 957.5 253 L 957.5 192$/);
  assert.match(fromAi.path, /L 1119\.45 250$/);
  assert.notEqual(fromAi.path, links.find(link => link.from === 'standards').path);
  assert.equal(intoAi.motion.duration, fromAi.motion.duration);
  assert.notEqual(intoAi.motion.starts[0], fromAi.motion.starts[0]);
  assert.ok(workflowDetails.review.some(stage => stage.branches?.some(branch => branch.flow === 'ai')));
  assert.equal(workflowDetails.ai.at(-1).flow, 'report');
});

test('on a compact board the optional AI branch has clear lanes and a connected report bypass', () => {
  const { review, ai, report } = { review: box(32, 482, 270, 77), ai: box(32, 582, 270, 77), report: box(32, 682, 270, 77) };
  const links = drawFlowsheet({ review, ai, report }, 970, true);
  const [direct, intoAi, fromAi] = links;
  assert.match(direct.path, /316/);
  assert.match(intoAi.path, /^M 167 559 L 167 579$/);
  assert.match(fromAi.path, /^M 167 659 L 167 679$/);
  assert.equal(intoAi.captionAnchor, 'start');
});
