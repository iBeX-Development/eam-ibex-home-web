import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessmentScope, applicableEvidence } from '../src/preview/standard-assessment.js';
import { decisionEvidence, evidenceFor, reviewEvidence } from '../src/preview/review-evidence.js';
import { measurementProvenance } from '../src/preview/measurement-provenance.js';
import { measurementMetadata } from '../src/preview/export.js';
import { selectedSources } from '../src/research/source-selection.js';

const channel = { id: 'c1', equipmentId: 'u1', equipmentLocation: 'Site', equipmentCode: 'P-01', equipmentCategory: 'pump', pointCode: 'M1', axis: 'Radial',
  pointId: 'P01-M1', sensorId: 'ACC-01', measuredAt: '2026-12-10T01:00:00Z',
  operatingMode: 'Steady', calibrationRef: 'CAL-1', quantity: 'acceleration', unit: 'm/s²',
  calibration: { pointId: 'P01-M1', sensorId: 'ACC-01', unit: 'm/s²', validFrom: '2026-01-01', validBefore: '2027-01-01',
    certificate: { sha256: 'f'.repeat(64) } } };
const band = { id: 'b1', analysisId: 'run1', channelId: 'c1', method: 'psd', kind: 'band', unit: 'm/s²', startHz: 25, endHz: 35, value: 1 };
const run = { id: 'run1', channels: [channel], evidence: [band] };
const reference = { status:'active', createdById:'author', approval:{reviewer:'checker'},
  applicability: assessmentScope({ equipmentId:'u1',pointId:'P01-M1',equipmentLocation:'Site',rpmMode:'all',loadMode:'all', equipment: 'P-01', point: 'M1', axis: 'radial', regime: 'steady',
  quantity: 'acceleration', unit: 'm/s²', startHz: 25, endHz: 35, limit: 2 }) };

test('review and decision evidence use the selected run and channel', () => {
  assert.deepEqual(reviewEvidence([run]), ['b1']);
  assert.throws(() => reviewEvidence([run], ['foreign']), { code: 'INVALID_EVIDENCE' });
  assert.throws(() => evidenceFor([run], ['b1', 'b1']), { code: 'INVALID_EVIDENCE' });
  assert.throws(() => evidenceFor([{ ...run, channels: [] }], ['b1']), { code: 'INVALID_EVIDENCE' });
  assert.throws(() => decisionEvidence([run], { evidenceIds: ['b1'] }, 'APPROVE', []), { code: 'EVIDENCE_REQUIRED' });
  assert.throws(() => decisionEvidence([run, { ...run, id: 'run2' }], { evidenceIds: ['b1'] }, 'APPROVE', ['b1']), { code: 'EVIDENCE_REQUIRED' });
  assert.equal(decisionEvidence([run], { evidenceIds: ['b1'] }, 'APPROVE', ['b1'])[0].row, band);
});

test('standard RMS evidence matches equipment, channel, mode, unit, calibrated reading and band', () => {
  assert.equal(applicableEvidence(reference, [{ run, row: band, channel }]).length, 1);
  for (const change of [{ equipmentCode: 'X', equipmentCategory: 'X' }, { quantity: 'velocity', unit: 'mm/s' },
    { axis: 'Axial' }, { operatingMode: 'Idle' }, { pointCode: 'Other' }, { calibration: null },
    { sensorId: 'ACC-02' }, { measuredAt: '2027-01-01' }, { synthetic: true }, { flags: [{ code: 'IOT_QUALITY', detail: 'IoT · unverified' }] }]) {
    assert.deepEqual(applicableEvidence(reference, [{ run, row: band, channel: { ...channel, ...change } }]), []);
  }
  assert.deepEqual(applicableEvidence(reference, [{ run, row: { ...band, endHz: 36 }, channel }]), []);
  assert.throws(() => assessmentScope({ ...reference.applicability, endHz: 2 }), { code: 'STANDARD_SCOPE_INVALID' });
});

test('import provenance maps source columns and round-trips through metadata export', async () => {
  const fields = measurementProvenance({ specimen_id: 'SPEC-1', fault_label: 'bearing', fault_label_ref: 'OBS-1',
    label_confidence: 'certified_analyst', trajectory_id: 'TRACK-1', failure_event_ref: 'STOP-1' });
  assert.equal(fields.specimenId, 'SPEC-1');
  assert.equal(measurementProvenance({ faultLabel: null }, fields).faultLabel, null);
  const csv = await measurementMetadata({ id: 'm1', filename: 'input.csv', channels: [{ sourceColumn: 1 }], flags: [], manifest: { provenance: fields } }).text();
  const [headers, values] = csv.split('\r\n');
  const cells = Object.fromEntries(headers.split(',').map((label, index) => [label, values.split(',')[index]]));
  assert.equal(cells.specimen_id, '"SPEC-1"');
  assert.equal(cells.fault_label, '"bearing"');
  assert.equal(cells.fault_label_ref, '"OBS-1"');
  assert.equal(cells.label_confidence, '"certified_analyst"');
  assert.equal(cells.trajectory_id, '"TRACK-1"');
  assert.equal(cells.failure_event_ref, '"STOP-1"');
});

test('the validated cohort uses only selected measurement files and reference files', () => {
  const base = { status: 'pending', mapping: { kind: 'waveform' }, include: true };
  const chosen = selectedSources([
    { ...base, sha256: 'yes' }, { ...base, sha256: 'no', include: false },
    { ...base, sha256: 'rpm', mapping: { kind: 'rpm' } }, { sha256: 'archive', status: 'benchmark' },
    { sha256: 'excluded', status: 'benchmark', benchmarkInclude: false }, { sha256: 'provenance', status: 'provenance' },
  ]);
  assert.deepEqual(chosen.map(row => row.sha256), ['yes', 'archive']);
});
