import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { bearingAt } from '../src/preview/bearings.js';
import { referenceCsv, v47Bearing, v47BearingSummaries } from '../src/preview/catalogue-v47.js';

test('V47 catalogue loads the full index, opens one RPM shard, and preserves both rings and source rows', async test => {
  const requests = [];
  test.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    return new Response(await readFile(new URL('../public' + url, import.meta.url)));
  });
  const models = await v47BearingSummaries();
  assert.deepEqual(requests, ['/bearing-catalog/index.json']);
  assert.equal(models.filter(row => row.brand === 'SKF').length, 1708);
  assert.equal(models.filter(row => row.brand === 'Timken').length, 78);
  assert.equal(models.reduce((total, model) => total + model.rowCount, 0), 1073386);
  assert.ok(models.every(row => !row.rows));
  const skf = models.find(row => row.brand === 'SKF' && row.model === '6211');
  const item = await v47Bearing(skf.id);
  assert.match(requests[1], /^\/bearing-catalog\/shard-\d+\.bin$/);
  assert.equal(requests.length, 2);
  assert.equal((await v47Bearing(skf.id)).rows.length, 601);
  assert.equal(requests.length, 2);
  assert.match(item.sha256, /^[a-f0-9]{64}$/);
  const inner = bearingAt(item, 720, 'inner'), outer = bearingAt(item, 720, 'outer');
  assert.equal(inner.markers.find(row => row.name === 'BPFO').hz, 48.938);
  assert.notEqual(inner.markers.find(row => row.name === 'FTF').hz, outer.markers.find(row => row.name === 'FTF').hz);
  assert.ok(inner.sheet && inner.sourceRow >= 2);
  assert.deepEqual(bearingAt(item, 721, 'inner'), { issue: 'missing' });
  const timken = models.find(row => row.brand === 'Timken' && row.model === '27690-27620-B');
  const model = await v47Bearing(timken.id);
  assert.equal(model.rows.find(row => row.rpm === 720).frequencies.outer.bpfo, null);
  assert.ok(!bearingAt(model, 720, 'outer').markers.some(row => row.name === 'BPFO'));
  const csv = await referenceCsv(item).blob.text();
  assert.match(csv.split('\r\n')[0], /inner_bpfo_hz.*outer_bpfo_hz.*source_sheet,source_row/);
  assert.equal(csv.trimEnd().split('\r\n').length, 602);
  assert.equal(await v47Bearing('v47-999999'), null);
});
