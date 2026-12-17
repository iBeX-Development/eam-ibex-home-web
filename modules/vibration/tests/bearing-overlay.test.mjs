import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shallowRef } from 'vue';
import { useBearingOverlay } from '../src/preview/bearing-overlay.js';
import { bearingReference } from '../src/preview/bearings.js';
import { bearingMarkers } from '../src/preview/chart-harmonics.js';
import { browserApi } from '../src/preview/api.js';
import { configureWorkspace, get, list, write } from '../src/preview/store.js';

const model = (id, bpfo) => ({
  id, status: 'active', brand: 'Fixture', model: id, version: 1, limitRpm: 1200,
  rows: [{ rpm: 950, sheet: 'RPM', sourceRow: 26,
    frequencies: { inner: { bpfo }, outer: { bpfo: bpfo + 1 } } }],
});
const first = model('first', 48.079);
const second = model('second', 56.763);
const saved = Object.freeze({ id: 'A', rpm: 950, bearing: bearingReference(first, 950, 'inner') });
const other = Object.freeze({ id: 'B', rpm: 950 });

test('catalogue preview, invalid choices, cancellation and reset keep the original channel intact', () => {
  const channel = shallowRef(saved);
  const release = shallowRef(first);
  const view = useBearingOverlay(channel, release);
  const before = structuredClone(saved);
  view.begin();
  view.choice.value.model = second.id;
  assert.equal(view.preview.value, null); // Earlier catalogue response.
  assert.equal(view.reference.value, saved.bearing);
  release.value = second;
  const lines = bearingMarkers(view.reference.value.markers, { low: 0, high: 120 }, 2);
  assert.deepEqual(lines.map(row => row.hz), [56.763, 113.526]);
  view.cancel();
  assert.equal(view.reference.value, saved.bearing);
  view.begin();
  view.choice.value.model = second.id;
  for (const rpm of ['', 0, 951, 1300]) {
    view.choice.value.rpm = rpm;
    assert.ok(view.preview.value.issue);
    view.apply();
    assert.equal(view.reference.value, saved.bearing);
  }
  view.choice.value.rpm = 950;
  release.value = { ...second, status: 'archived' };
  assert.equal(view.preview.value, null);
  release.value = second;
  view.apply();
  assert.equal(view.changed.value, true);
  assert.equal(view.reference.value.id, second.id);
  view.reset();
  assert.equal(view.reference.value, saved.bearing);
  assert.deepEqual(saved, before);
});

test('each channel has independent references and a channel change discards only the pending selection', () => {
  const channel = shallowRef(saved);
  const release = shallowRef(second);
  const view = useBearingOverlay(channel, release);
  view.begin();
  view.choice.value.model = second.id;
  view.apply();
  channel.value = other;
  assert.equal(view.reference.value, undefined);
  view.begin();
  view.choice.value.model = second.id;
  view.choice.value.ring = 'outer';
  view.apply();
  assert.equal(view.overlayFor('B').markers[0].hz, 57.763);
  view.begin();
  view.choice.value.ring = 'inner';
  channel.value = saved;
  assert.equal(view.choice.value, null);
  assert.equal(view.overlayFor('A').markers[0].hz, 56.763);
  assert.equal(view.overlayFor('B').markers[0].hz, 57.763);
  view.begin();
  view.choice.value.model = first.id;
  release.value = first;
  view.apply();
  assert.equal(view.changed.value, false);
  assert.equal(view.reference.value, saved.bearing);
  assert.equal(view.overlayFor('B').ring, 'outer');
  assert.equal(useBearingOverlay(channel, release).reference.value, saved.bearing);
});

test('peak matching uses the displayed reference without modifying the saved spectrum, evidence or run', async () => {
  configureWorkspace({ workspaceId: '3'.repeat(64), name: 'Test analyst', owner: true, role: 'admin', roles: ['analyst', 'admin'] });
  const run = { id: 'run', status: 'SUCCEEDED', profileId: 'v47-matlab-v1', channels: [{ ...saved, sampleRate: 22050 }],
    evidence: [{ kind: 'peak', channelId: 'A', hz: 56.8, amplitude: 7 }] };
  const vector = { id: 's1', channelId: 'A', analysisId: 'run', method: 'fft', x0: 0, step: 0.2, yUnit: 'm/s²',
    values: new Float64Array(55126) };
  vector.values[284] = 7;
  await write([['bearings', second], ['runs', run], ['series', vector]]);
  const url = '/analyses/run/comparison?seriesId=s1&shaft=0&family=BPFO&bearingOrders=2&viewHigh=120';
  const preview = url + '&referenceId=second&referenceRing=inner&referenceRpm=950';
  const result = await browserApi(preview);
  assert.deepEqual(result.matches.map(row => row.hz), [56.763, 113.526]);
  assert.equal(result.matches[0].peak.amplitude, 7);
  assert.deepEqual((await browserApi(url)).matches.map(row => row.hz), [48.079, 96.158]);
  await assert.rejects(browserApi(preview.replace('950', '951')), { code: 'NOT_FOUND' });
  await assert.rejects(browserApi(preview.replace('/run/', '/different/')), { code: 'NOT_FOUND' });
  assert.deepEqual(await list('runs'), [run]);
  assert.deepEqual(await get('series', 's1'), vector);
});
