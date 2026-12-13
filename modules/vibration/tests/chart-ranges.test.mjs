import test from 'node:test';
import assert from 'node:assert/strict';
import { axisFields, axisRangeIssue, chartValue, readAxisFields } from '../src/preview/chart-ranges.js';

test('edited and restored chart bounds remain distinct without losing existing zoom precision', () => {
  const range = [-9.809350529132049, 24.00215600182632];
  const fields = axisFields(range);
  assert.deepEqual(fields, ['-9.8093505', '24.002156']);
  assert.deepEqual(readAxisFields(fields, range), range);
  assert.deepEqual(readAxisFields(['−10,25', fields[1]], range), [-10.25, range[1]]);
  assert.notEqual(...axisFields([5, 5 + Number.EPSILON * 4]));
});

test('linear, frequency and logarithmic limits follow their axis domains', () => {
  assert.equal(axisRangeIssue([-9.81, 24]), '');
  assert.equal(axisRangeIssue([-9.81, 24], 'nonnegative'), 'nonnegative');
  assert.equal(axisRangeIssue([0, 120], 'nonnegative'), '');
  assert.equal(axisRangeIssue([0, 120], 'positive'), 'positive');
  assert.equal(axisRangeIssue(readAxisFields(['1e-8', '2e-4']), 'positive'), '');
  assert.equal(axisRangeIssue(readAxisFields(['', '2']), 'positive'), 'number');
  assert.equal(axisRangeIssue(readAxisFields(['0x10', '32'])), 'number');
  assert.equal(axisRangeIssue([5, 3]), 'order');
});

test('point readouts keep the FFT peak and small PSD values distinguishable', () => {
  assert.equal(chartValue(5.03616), '5.03616');
  assert.equal(chartValue(0.000000012345678), '1.23457e-8');
  assert.equal(chartValue(undefined), '—');
});
