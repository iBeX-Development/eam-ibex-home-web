import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { browserApi, readBrowserFile } from '../src/preview/api.js';
import { timestamp } from '../src/preview/input-validation.js';
import { configureWorkspace, databaseVersion, datedPage, get, list, write } from '../src/preview/store.js';
import { analyzeSignals, fftAmplitude, parseMeasurement } from '../src/preview/dsp.js';
import { envelopeSpectrum, morletGrid, orderSpectrum, stftGrid } from '../src/preview/advanced-dsp.js';
import { verifyBenchmarkManifest } from '../src/research/releases.js';
import { createExperiment, readExperiment, retry, wakeExperiments } from '../src/research/experiments.js';
import { aiScopeHash, buildAiDraft } from '../src/preview/report-ai.js';
import { calibrationRangeFlags } from '../src/preview/calibration.js';

const owner = { workspaceId: '1'.repeat(64), owner: true, name: 'Audit Owner', role: 'admin', roles: ['operator', 'analyst', 'admin'] };
configureWorkspace(owner);

const post = (url, body, idempotencyKey) => browserApi(url, { method: 'POST', body, idempotencyKey });
const query = url => browserApi(url);
const point = 'P01-M1';
const rate = 1024;
const base = { name: 'Audit fixture', measuredAt: '2026-12-10T09:00:00+08:00', operatingMode: 'Steady' };
const channel = column => ({ column, name: 'Repeat', axis: 'Radial', unit: 'm/s²' });
const mapping = { kind: 'waveform', format: 'csv', layout: 'csv_simple', timeUnit: 's', declaredRateHz: rate, timeColumn: 0,
  rpm: 600, channels: [channel(1), channel(2)] };
const rows = Array.from({ length: rate }, (_, i) => i / rate + ',' + Math.sin(2 * Math.PI * 30 * i / rate) + ',' + Math.sin(2 * Math.PI * 60 * i / rate));
const fixture = new File(['Time,A,B\n', rows.join('\n')], 'qa.csv');
function formFor(file, manifest, session) {
  const body = new FormData();
  body.set('file', file);
  body.set('manifest', JSON.stringify(manifest));
  if (session) body.set('session', JSON.stringify(session));
  return body;
}
const draft = (measurement = base, key = crypto.randomUUID()) => ({ pointId: point, measurement, key });
async function input(file, manifest, session = draft(), key = crypto.randomUUID()) {
  const result = await post('/imports', formFor(file, manifest, session), key);
  assert.equal(result.status, 'READY',JSON.stringify(result.issue));
  return query('/records/' + result.recordId);
}
function request(reading, methods = ['fft', 'psd', 'waveform']) {
  return { channelIds: reading.channelIds, inputRevisionIds: [reading.inputRevisionId], profileId: 'hann-welch-v1', methods };
}

let workerWait = 0;
globalThis.Worker = class FixtureWorker {
  postMessage(message) {
    this.timer = setTimeout(async () => {
      try {
        const value = message.type === 'IMPORT'
          ? await parseMeasurement(message.file, message.manifest, message.sessionRpm, message.speedFile)
          : analyzeSignals(message.inputs, message.methods, message.bands, message.profileId, message.advanced);
        this.onmessage({ data: { result: value } });
      } catch (issue) { this.onmessage({ data: { issue: { code: issue.code, detail: issue.message, row: issue.row } } }); }
    }, message.type === 'ANALYSIS' ? workerWait : 0);
  }
  terminate() { clearTimeout(this.timer); }
};

test('legacy v6 IndexedDB migrates without losing records and can paginate past concurrent inserts', async () => {
  await new Promise((resolve, reject) => {
    const open = indexedDB.open('full-vibration-trial-1', 6);
    open.onerror = () => reject(open.error);
    open.onupgradeneeded = () => open.result.createObjectStore('audit', { keyPath: 'id' })
      .put({ id: 'legacy-event', createdAt: '2021-01-01T00:00:00Z', name: 'preserved' });
    open.onsuccess = () => { open.result.close(); resolve(); };
  });
  assert.equal((await get('audit', 'legacy-event')).name, 'preserved');
  await write([['audit', { id: 'after', createdAt: '2024-01-01T00:00:00Z' }]]);
  const first = await datedPage('audit', { limit: 1 });
  await write([['audit', { id: 'newer', createdAt: '2025-01-01T00:00:00Z' }]]);
  const second = await datedPage('audit', { limit: 1, cursor: JSON.parse(first.nextCursor) });
  assert.equal(second.items[0].id, 'legacy-event');
});

test('a second account uses a separate browser database and restricted local routes', async () => {
  const other = await import('../src/preview/store.js?other-account');
  const viewer = { workspaceId: '2'.repeat(64), owner: false, name: 'Viewer', role: 'viewer', roles: [] };
  other.configureWorkspace(viewer);
  assert.deepEqual(await other.list('audit'), []);
  await other.write([['audit', { id: 'viewer-session', createdAt: '2026-12-12T00:00:00Z' }]]);
  assert.equal(await get('audit', 'viewer-session'), undefined);
  assert.throws(() => configureWorkspace(viewer), /Reload the page/);

  configureWorkspace({ ...owner, role: 'viewer', roles: [] });
  try {
    assert.ok(await query('/overview'));
    await assert.rejects(() => query('/admin/status'), { code: 'ACCESS_DENIED' });
    await assert.rejects(() => readBrowserFile('/backup/file'), { code: 'ACCESS_DENIED' });
    await assert.rejects(() => post('/analyses', {}), { code: 'ACCESS_DENIED' });
  } finally { configureWorkspace(owner); }
});

test('date validation rejects normalized invalid months and days', () => {
  assert.ok(Number.isNaN(timestamp('2026-02-30T12:00:00+08:00')));
  assert.ok(Number.isNaN(timestamp('2026-00-10T24:00:00Z')));
  assert.ok(Number.isNaN(timestamp('2026-06-01T09:00:00+12:72')));
  assert.equal(new Date(timestamp('2024-02-29T09:00')).toISOString(), '2024-02-29T01:00:00.000Z');
});

test('invalid import stays rejected without an empty session and retries use canonical payloads', async () => {
  const count = (await list('sessions')).length;
  const badFile = new File(['Time,A,B\n0,error,3\n'], 'invalid.csv');
  const failed = await post('/imports', formFor(badFile, mapping, draft()), 'bad');
  assert.equal(failed.status, 'REJECTED');
  assert.equal((await list('sessions')).length, count);
  const stage = draft();
  const identical = await Promise.all([
    post('/imports', formFor(fixture, mapping, stage), 'same-input'),
    post('/imports', formFor(fixture, Object.fromEntries(Object.entries(mapping).reverse()), stage), 'same-input'),
  ]);
  assert.equal(identical[0].id, identical[1].id);
  assert.equal((await list('sessions')).length, count + 1);
  await assert.rejects(() => post('/imports', formFor(fixture, { ...mapping, rpm: 601 }, stage), 'same-input'), { code: 'IDEMPOTENCY_MISMATCH' });
  await assert.rejects(() => post('/points/' + point + '/sessions', { ...base, measuredAt: '2026-02-30T01:00' }), { code: 'INVALID_TIMESTAMP' });
});

test('report revisions accept only current channel-complete approvals and repeat jobs close distinct channels', async () => {
  const reading = await input(fixture, mapping);
  const called = request(reading);
  await assert.rejects(() => post('/analyses', { ...called, channelIds: [reading.channelIds[0], reading.channelIds[0]] }),
    { code: 'ANALYSIS_INPUT_INVALID' });
  const output = await post('/analyses', called);
  const run = await query('/analyses/' + output.id);
  const evidenceIds = run.channels.map(channel => run.evidence.find(row => row.channelId === channel.id && row.kind === 'peak').id);
  const review = await post('/reviews', { reason: 'Check both', analysisIds: [run.id] });
  const decisionUrl = '/reviews/' + review.id + '/decisions';
  await assert.rejects(() => post(decisionUrl, { decision: 'APPROVE', reason: 'Partial', evidenceIds: evidenceIds.slice(0, 1) }),
    { code: 'EVIDENCE_REQUIRED' });
  const first = await post(decisionUrl, { decision: 'APPROVE', reason: 'First approval', evidenceIds });
  const report = await post('/reports', { title: 'Source', conclusion: 'Test', analysisIds: [run.id], decisionIds: [first.id] });
  const second = await post(decisionUrl, { decision: 'APPROVE', reason: 'Second approval', baseDecisionId: first.id, evidenceIds });
  const options = await query('/reports/approval-options?analyses=' + run.id);
  assert.deepEqual(options.items.map(item => item.id), [second.id]);
  const reportBody = { title: 'Amended', conclusion: 'Test', analysisIds: [run.id], previousVersionId: report.versionId };
  await assert.rejects(() => post('/reports', { ...reportBody, decisionIds: [first.id] }), { code: 'APPROVAL_EVIDENCE_REQUIRED' });
  assert.equal((await post('/reports', { ...reportBody, decisionIds: [second.id] })).version, 2);
  const followUp = await post(decisionUrl, { decision: 'REMEASURE', reason: 'Repeat both', baseDecisionId: second.id });
  await input(fixture, { ...mapping, channels: [channel(1)] }, draft({ ...base, remeasureId: followUp.id }));
  const task = await query('/remeasure/' + followUp.id);
  assert.equal(task.status, 'PENDING');
  assert.equal(task.targets.filter(item => item.recordId).length, 1);
  await input(fixture, { ...mapping, channels: [channel(2)] }, draft({ ...base, remeasureId: followUp.id }));
  const done = await query('/remeasure/' + followUp.id);
  assert.equal(done.status, 'SUCCEEDED');
  assert.equal(new Set(done.targets.map(item => item.channelId)).size, 2);
});

test('report AI reads only the selected approved evidence and verifies attached suggestions', async t => {
  const reading = await input(fixture, mapping);
  const run = await query('/analyses/' + (await post('/analyses', request(reading))).id);
  const extra = await post('/analyses', request(reading));
  const evidenceIds = run.channels.map(channel => run.evidence.find(row => row.channelId === channel.id && row.kind === 'peak').id);
  const review = await post('/reviews', { reason: 'Review', analysisIds: [run.id] });
  const decisionRoute = '/reviews/' + review.id + '/decisions';
  const approved = await post(decisionRoute, { decision: 'APPROVE', reason: 'Approved', evidenceIds });
  const scope = { analysisIds: [run.id], decisionIds: [approved.id] };
  const packet = await post('/reports/ai-evidence', scope);
  assert.deepEqual(packet.references.map(item => item.id), evidenceIds);
  assert.ok(packet.references.every(item => item.analysisId === run.id && item.recordId === reading.id));
  assert.deepEqual(packet.channels.flatMap(item => item.rows).map(row => row.ref), ['E1', 'E2']);
  assert.ok(!JSON.stringify(packet.channels).includes(reading.id));
  await assert.rejects(() => post('/reports/ai-evidence', { ...scope, analysisIds: [run.id, extra.id] }), { code: 'APPROVAL_EVIDENCE_REQUIRED' });
  assert.deepEqual((await query('/reports/approval-options?analysis=' + run.id)).items.map(item => item.id), [approved.id]);
  assert.deepEqual((await query('/reports/approval-options?analysis=' + extra.id)).items, []);
  assert.deepEqual((await query('/reviews?analysis=' + run.id)).items.map(item => item.id), [review.id]);

  const output = { provider: 'openai', providerName: 'OpenAI', model: 'fixture-text', runId: crypto.randomUUID(),
    observations: [{ text: 'Evidence linked.', refs: ['E1', 'E2'] }], limitations: [], nextChecks: [], lang: 'en',
    evidenceHash: 'a'.repeat(64), evidenceCount: 2, createdAt: new Date().toISOString() };
  const ai = buildAiDraft(output, packet.references, scope.analysisIds, scope.decisionIds, 'test-receipt');
  const expectedHash = await aiScopeHash(scope.analysisIds, scope.decisionIds);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/ai/verify');
    const payload = JSON.parse(options.body);
    assert.deepEqual(payload.channels, JSON.parse(JSON.stringify(packet.channels)));
    assert.equal(payload.scopeHash, expectedHash);
    return payload.receipt === ai.receipt ? Response.json(output) : Response.json({ code: 'AI_RECEIPT_INVALID' }, { status: 422 });
  });
  const body = { ...scope, title: 'AI interpretation', conclusion: 'Reviewer text' };
  await assert.rejects(() => post('/reports', { ...body, ai: { ...ai, evidenceIds: [crypto.randomUUID()] } }), { code: 'AI_DRAFT_SCOPE' });
  await assert.rejects(() => post('/reports', { ...body, ai: { ...ai, draftText: 'Altered text' } }), { code: 'AI_RECEIPT_INVALID' });
  await assert.rejects(() => post('/reports', { ...body, ai: { ...ai, receipt: 'altered' } }), { code: 'AI_RECEIPT_INVALID' });
  const saved = await post('/reports', { ...body, ai });
  const version = await query('/reports/' + saved.id);
  assert.equal(version.status, 'DRAFT');
  assert.equal(approved.authorId, owner.workspaceId);
  assert.equal(version.snapshot.author, owner.name);
  assert.equal(version.snapshot.conclusion, 'Reviewer text\n\n' + ai.draftText);
  assert.equal(version.snapshot.ai.runId, ai.runId);
  assert.deepEqual(version.snapshot.ai.evidenceIds, evidenceIds);
  await post('/reports/' + saved.id + '/approvals', { versionId: saved.versionId, decisionId: approved.id });
  assert.equal((await query('/reports/' + saved.id)).approvedById, owner.workspaceId);
  const audit = (await query('/admin/status')).entries.find(entry => entry.name === 'report.approve');
  assert.equal(audit.actorId, owner.workspaceId);
  assert.equal(audit.objectVersion, saved.versionId);
  const updated = await post(decisionRoute, { decision: 'APPROVE', reason: 'Re-approved', evidenceIds, baseDecisionId: approved.id });
  assert.deepEqual((await query('/reports/approval-options?decisions=' + approved.id)).items, []);
  assert.deepEqual((await query('/reports/approval-options?decisions=' + updated.id)).items.map(item => item.id), [updated.id]);
  await assert.rejects(() => post('/reports/ai-evidence', scope), { code: 'APPROVAL_EVIDENCE_REQUIRED' });
  await assert.rejects(() => post('/reports', { ...body, decisionIds: [updated.id], ai }), { code: 'AI_DRAFT_SCOPE' });
});

test('trend has review evidence and background job cancellation is durable and retryable', async () => {
  const reading = await input(new File(['s,value\n0,1\n1,5\n2,2'], 'trend.csv'), { ...mapping, kind: 'trend', declaredRateHz: null, channels: [channel(1)] });
  const { id } = await post('/analyses', request(reading, ['trend']));
  const run = await query('/analyses/' + id);
  assert.deepEqual(Object.fromEntries(run.evidence.map(row => [row.kind, row.value])), { latest: 2, minimum: 1, maximum: 5 });
  const review = await post('/reviews', { reason: 'Trend', analysisIds: [id] });
  await post('/reviews/' + review.id + '/decisions', { reason: 'Trend agrees', decision: 'APPROVE' });
  workerWait = 200;
  try {
    const result = await post('/analyses', { ...request(reading, ['trend']), background: true });
    assert.equal((await query('/jobs/' + result.jobId)).status, 'RUNNING');
    await post('/analyses/' + result.id + '/cancel');
    assert.equal((await query('/analyses/' + result.id)).status, 'CANCELED');
    workerWait = 0;
    assert.equal((await post('/analyses/' + result.id + '/retry')).jobId, result.jobId);
    for (let i = 0; i < 30; i++) {
      const done = await query('/analyses/' + result.id);
      if (done.status === 'SUCCEEDED') {
        assert.deepEqual(done.attempts.map(item => item.status), ['CANCELED', 'SUCCEEDED']);
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('Analysis did not complete after retry');
  } finally { workerWait = 0; }
});

test('a backup can restore in a clean IndexedDB, preserves typed values, and rejects altered data atomically', async () => {
  const pending = { id: 'interrupted-run', createdAt: new Date().toISOString(), status: 'RUNNING', leaseUntil: Date.now() + 60000 };
  await write([['runs', pending], ['jobs', { ...pending, id: 'interrupted-job', type: 'ANALYSIS', resultId: pending.id }]]);
  const saved = await readBrowserFile('/backup/file');
  const snapshotCount = (await query('/overview')).records;
  const backupForm = blob => { const form = new FormData(); form.set('file', blob, saved.name); return form; };
  const noChange = await post('/backup/inspect', backupForm(saved.blob));
  assert.equal(noChange.newRows, 0);
  assert.equal(noChange.conflicts.length, 0);
  const original = globalThis.indexedDB;
  const { IDBFactory } = await import('fake-indexeddb');
  // A new module context is unnecessary: version change closes the original store connection.
  await new Promise((resolve, reject) => {
    const open = original.open('full-vibration-trial-1', databaseVersion + 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => { open.result.close(); resolve(); };
  });
  globalThis.indexedDB = new IDBFactory();
  const bad = new Blob([saved.blob.slice(0, -1), new Uint8Array([0xff])]);
  await assert.rejects(() => post('/backup/restore', backupForm(bad)), { code: 'BACKUP_INVALID' });
  assert.equal((await query('/overview')).records, 0);
  const restored = await post('/backup/restore', backupForm(saved.blob));
  assert.ok(restored.newRows > snapshotCount);
  assert.equal((await query('/overview')).records, snapshotCount);
  const repeated = await post('/backup/inspect', backupForm(saved.blob));
  assert.equal(repeated.newRows, 0);
  assert.deepEqual(repeated.conflicts, []);
  assert.equal((await get('runs', pending.id)).leaseUntil, 1);
  await write([['runs', { ...pending, status: 'FAILED' }]]);
  const conflict = await post('/backup/inspect', backupForm(saved.blob));
  assert.ok(conflict.conflicts.some(item => item.store === 'runs' && item.id === pending.id));
  assert.equal((await query('/admin/status')).entries.find(entry => entry.name === 'backup.restore').actorId, owner.workspaceId);
  const reading = (await list('records')).find(row => row.signalKind === 'waveform');
  assert.ok((await get('signals', reading.inputRevisionId)).channels[0].signal instanceof Float64Array);
  assert.equal(await (await readBrowserFile('/records/' + reading.id + '/original')).blob.text(), await fixture.text());
});

test('verified release bytes bind all validation labels and arrays', async () => {
  const original = await readFile(new URL('../public/research/ottawa-v1/release.json', import.meta.url));
  const verified = await verifyBenchmarkManifest(original, 'Ottawa');
  assert.equal(Object.keys(verified.models).length, 12);
  verified.splits.validation[0].label = (verified.splits.validation[0].label + 1) % 3;
  await assert.rejects(() => verifyBenchmarkManifest(new TextEncoder().encode(JSON.stringify(verified)), 'Ottawa'), { code: 'RELEASE_INTEGRITY' });
});

test('without Web Locks a lost base model explains why M12 waits and can be retried independently', async () => {
  const raw = await readFile(new URL('../public/research/ottawa-v1/release.json', import.meta.url));
  const fetcher = globalThis.fetch, worker = globalThis.Worker;
  globalThis.fetch = async () => new Response(raw);
  globalThis.location = new URL('http://localhost/');
  try {
    const experiment = await createExperiment(['M01', 'M02', 'M03', 'M12']);
    const [base, second, third, ensemble] = experiment.jobs;
    Object.assign(base.attempts[0], { state: 'RUNNING', leaseUntil: 1 });
    for (const job of [second, third]) Object.assign(job.attempts[0], { state: 'SUCCEEDED', result: { scores: [] } });
    await write([['experiments', experiment]]);
    await wakeExperiments();
    let value = await readExperiment(experiment.id);
    assert.equal(value.jobs[0].attempts[0].error, 'INTERRUPTED');
    assert.equal(value.jobs[3].reason, 'BASE_FAILED');
    globalThis.Worker = class EvaluationWorker {
      postMessage() { queueMicrotask(() => this.onmessage({ data: { result: { scores: [], metrics: {} } } })); }
      terminate() {}
    };
    await retry(experiment.id, base.id);
    await wakeExperiments();
    value = await readExperiment(experiment.id);
    assert.equal(value.jobs[0].attempts.at(-1).state, 'SUCCEEDED');
    assert.equal(value.jobs[1].attempts.length, 1);
    assert.equal(value.jobs[2].attempts.length, 1);
    assert.equal(value.jobs[3].id, ensemble.id);
    assert.equal(value.jobs[3].attempts[0].state, 'SUCCEEDED');
  } finally {
    globalThis.fetch = fetcher;
    globalThis.Worker = worker;
    delete globalThis.location;
  }
});

test('instrument certificates are scoped to a point, affect quality, and separate historical trends', async () => {
  const certificates = [];
  for (const number of ['QA-CAL-A', 'QA-CAL-B']) {
    const body = new FormData();
    body.set('calibration', JSON.stringify({ number, sensorId: 'QA-ACC', unit: 'm/s²', min: -10, max: 10,
      validFrom: '2026-01-01', validThrough: '2026-12-31' }));
    body.set('certificate', new File(['%PDF-1.7\n', number], number + '.pdf', { type: 'application/pdf' }));
    certificates.push(await post('/points/' + point + '/calibrations', body));
  }
  for (const certificate of certificates) {
    const reading = await input(fixture, { ...mapping, calibrationId: certificate.id, sensorId: 'QA-ACC', channels: [channel(1)] });
    assert.equal(reading.calibration.id, certificate.id);
    assert.ok(!reading.flags.some(flag => flag.code === 'CALIBRATION_UNVERIFIED'));
    await post('/analyses', request(reading, ['psd']));
  }
  const history = (await query('/monitoring/history')).items.filter(item => item.sensor === 'QA-ACC');
  assert.equal(history.length, 2);
  assert.equal(new Set(history.map(item => item.group)).size, 2);
  const expired = await input(fixture, { ...mapping, calibrationId: certificates[0].id, sensorId: 'QA-ACC' },
    draft({ ...base, measuredAt: '2027-01-02' }));
  assert.equal(expired.calibration, null);
  assert.ok(expired.flags.some(item => item.code === 'CALIBRATION_UNVERIFIED'));
});

test('time-frequency methods and order spectra recover known synthetic components', () => {
  const n = 4096;
  const time = Float64Array.from({ length: n }, (_, i) => i / rate);
  const amplitude = (frequency, t) => Math.sin(2 * Math.PI * frequency * t);
  const carrier = time.map(t => (1 + .3 * amplitude(16, t)) * amplitude(200, t));
  const envelope = envelopeSpectrum(carrier, rate, [170, 230], fftAmplitude);
  const peak = values => values.reduce((best, value, i) => value > values[best] ? i : best, 0);
  assert.equal(peak(envelope.values) * envelope.step, 16);
  const waveform = time.map(t => amplitude(64, t));
  const stft = stftGrid(waveform, time, rate, fftAmplitude);
  assert.equal(stft.frequencies[peak(stft.values) % stft.frequencies.length], 64);
  const cwt = morletGrid(waveform, time, rate);
  assert.ok(Math.abs(cwt.frequencies[peak(cwt.values) % cwt.frequencies.length] - 64) < 10);
  const rpm = time.map(t => 420 + 42 * t);
  const signal = time.map(t => amplitude(3, 7 * t + .35 * t * t));
  const order = orderSpectrum(signal, time, rpm, rate, fftAmplitude);
  assert.ok(Math.abs(peak(order.values) * order.step - 3) < .01);
  assert.throws(() => orderSpectrum(signal, time, null, rate, fftAmplitude), { code: 'ORDER_SPEED_REQUIRED' });
  const dcTone = analyzeSignals([{ channelId: 'c', unit: 'm/s²', rate, time, values: time.map(t => 10 + Math.SQRT2 * amplitude(64, t)) }], ['waveform', 'psd']).evidence;
  assert.ok(Math.abs(dcTone[0].value - Math.sqrt(101)) < 1e-6);
  assert.ok(Math.abs(dcTone.find(row => row.kind === 'overall').value - 1) < 1e-6);
  assert.equal(calibrationRangeFlags([{ sourceColumn: 1, unit: 'm/s²', signal: Float64Array.of(-1, 0, 2) }], { unit: 'm/s²', min: -1, max: 1 })[0].code, 'SENSOR_RANGE_EXCEEDED');
});

test('V47 profiles enforce measured RPM and MATLAB sampling, with windowed reference evidence', async () => {
  const reading = await input(fixture, { ...mapping, rpm: undefined, channels: [channel(1)] });
  const body = { ...request(reading, ['fft']), profileId: 'v47-rectangular-v1' };
  await assert.rejects(post('/analyses', body), { code: 'V47_RPM_REQUIRED' });
  const supplied = { ...body, commonRpm: 600 };
  await assert.rejects(post('/analyses', { ...supplied, profileId: 'v47-matlab-v1' }), { code: 'V47_SAMPLE_RATE_REQUIRED' });

  const { id } = await post('/analyses', supplied);
  const saved = await query('/analyses/' + id);
  assert.equal(saved.status, 'SUCCEEDED');
  const params = new URLSearchParams({ seriesId: saved.series[0].id, reference: '1', viewLow: '25', viewHigh: '35',
    rpmTolerance: '0', bearing: '0' });
  const { comparison, peaks } = await query('/analyses/' + id + '/series?' + params);
  const third = comparison.matches.find(match => match.name === '3×');
  assert.equal(third.status, 'matched');
  assert.equal(third.peak.hz, 30);
  assert.equal(third.tolerance, 0.5);
  assert.ok(Math.abs(peaks[0].value - 1) < 1e-12);

  params.set('bearing', '1');
  params.set('shaft', '0');
  params.set('FTF', '30.1');
  params.set('BPFO', '30.2');
  params.set('FTFTolerance', '0');
  params.set('BPFOTolerance', '0');
  params.append('family', 'FTF');
  params.append('family', 'BPFO');
  const { comparison: overlap } = await query('/analyses/' + id + '/series?' + params);
  assert.deepEqual(overlap.matches.slice(0, 2).map(match => match.status), ['ambiguous', 'ambiguous']);
});

test('previous measurement mappings keep the same import identity across schema names', async () => {
  const digest = await crypto.subtle.digest('SHA-256', await fixture.arrayBuffer());
  const sha256 = Buffer.from(digest).toString('hex');
  const requestFor = schema => {
    const form = new FormData();
    form.set('manifest', new File([JSON.stringify({
      schema, source: 'Previous workshop',
      records: [{ legacyId: 'previous-import-1', filename: fixture.name, pointId: point,
        sha256, measuredAt: base.measuredAt, sessionName: 'Previous reading', mapping }],
    })], 'mapping.json'));
    form.append('source', fixture);
    return form;
  };
  const first = await post('/migration/apply', requestFor('ibex-v47-measurements-v1'));
  assert.equal(first.items[0].status, 'imported');
  const modern = await post('/migration/apply', requestFor('ibex-measurements-v1'));
  assert.equal(modern.items[0].status, 'existing');
  assert.equal(modern.items[0].recordId, first.items[0].recordId);
  const { blob } = await readBrowserFile('/records/' + first.items[0].recordId + '/metadata?lang=en');
  assert.match(await blob.text(), /Operating mode not recorded/);
});


test('monitoring persists separate summaries by source and preserves comparable operating modes', async () => {
  const context = { id: 'source-separation', recordId: 'reading', revisionId: 'source-revision', measuredAt: '2026-12-12T00:00:00Z',
    name: 'Radial-Z', axis: 'Radial', unit: 'm/s²', pointId: 'source-separation', sampleRate: 1024, operatingMode: 'Тогтвортой' };
  const reading = (id, modifications) => ({ id, status: 'SUCCEEDED', createdAt: context.measuredAt, profileId: 'hann-welch-v1',
    channels: [{ ...context, ...modifications }], evidence: [{ value: 2, channelId: context.id, unit: context.unit, kind: 'overall', method: 'psd' }] });
  await write([
    ['revisions', { id: context.revisionId, record: { sourceDataset: { dataset: 'Benchmark', version: 'v1' } } }],
    ['runs', reading('legacy-dataset', { recordId: 'old-dataset' })],
    ['runs', reading('current-dataset', { sourceDataset: { dataset: 'Benchmark', version: 'v2' }, recordId: 'new-dataset' })],
    ['runs', reading('synthetic', { synthetic: true, sourceDataset: null, recordId: 'synthetic' })],
    ['runs', reading('measurement', { sourceDataset: null, recordId: 'measurement', operatingMode: 'Steady' })],
  ]);
  const groups = (await query('/monitoring/history')).items.filter(row => row.recordId.endsWith('dataset') || ['synthetic', 'measurement'].includes(row.recordId));
  assert.equal(new Set(groups.map(row => row.group)).size, 4);
  assert.deepEqual(groups.map(row => [row.source, row.datasetVersion]).sort(),
    [['dataset', 'v1'], ['dataset', 'v2'], ['measurement', null], ['synthetic', null]]);
  assert.ok(groups.every(row => row.regime === 'steady'));
});

test('approval options page through the latest eligible decisions in a large history', async () => {
  const run = (await list('runs')).find(run => run.status === 'SUCCEEDED' && run.channels?.length === 2
    && run.channels.every(channel => run.evidence.some(row => row.channelId === channel.id && row.kind === 'peak')));
  const evidenceIds = run.channels.map(channel => run.evidence.find(row => row.channelId === channel.id && row.kind === 'peak').id);
  await write(Array.from({ length: 76 }, (_, index) => {
    const id = String(index).padStart(3, '0');
    const createdAt = new Date(Date.UTC(2026, 11, 9, 0, index)).toISOString();
    const status = index % 4 === 0 ? 'AMEND' : 'APPROVE';
    return ['reviews', { id: 'page-review-' + id, reason: 'Pagination fixture', analysisIds: [run.id], evidenceIds, createdAt, status,
      decisions: [{ id: 'page-decision-' + id, decision: status, createdAt, evidenceIds }] }];
  }));
  const expected = Array.from({ length: 76 }, (_, index) => index).filter(index => index % 4 !== 0).reverse()
    .map(index => 'page-decision-' + String(index).padStart(3, '0'));
  const collected = [];
  let cursor = null;
  do {
    const params = new URLSearchParams({ limit: '11', search: 'Pagination fixture', analysis: run.id });
    if (cursor) params.set('cursor', cursor);
    const page = await query('/reports/approval-options?' + params);
    assert.ok(page.items.length > 0 && page.items.length <= 11);
    collected.push(...page.items.map(item => item.id));
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(collected, expected);
});

test('5-second MATLAB FFT works without RPM, bearing reference still needs measured RPM',async()=>{
  const { V47_MATLAB, matlabLevel, matlabIssue, recommendedProfile }=await import('../src/preview/dsp-profiles.js');
  const hz=22050, n=hz*5, sample=Float32Array.from({length:n},(_,i)=>Math.sin(2*Math.PI*30*i/hz));
  const channels=[{column:0,axis:'X',unit:'m/s²',name:'X',gain:1,offset:0}];
  const r=await input(new File([sample],'five.bin'),{calibrationRef:'Test signal',kind:'waveform',format:'bin',layout:'csv_simple',sheet:'Signal',
    timeUnit:'s',xMode:'implicit',declaredRateHz:hz,channels,raw:{type:'f32',endian:'little',frames:n,sampleRateHz:hz,channels}});
  const body={...request(r,['fft']),profileId:V47_MATLAB};
  const saved=await query('/analyses/'+(await post('/analyses',body)).id);
  assert.equal(saved.status,'SUCCEEDED');
  assert.ok(Math.abs(saved.series[0].matlabR-Math.sqrt(2))<1e-6);
  await assert.rejects(post('/analyses',{...body,speedSettings:[{channelId:r.channelIds[0],bearingId:'ref'}]}),{code:'V47_RPM_REQUIRED'});
  const hinted={...r,manifest:{analysisProfile:'matlab-five-second-v1'}};
  assert.equal(recommendedProfile([hinted]),V47_MATLAB);
  assert.equal(recommendedProfile([hinted,{...hinted,sampleRate:25600}]),'hann-welch-v1');
  assert.equal(matlabIssue({...hinted,sampleCount:n-1}),'MATLAB_WINDOW_REQUIRED');
  assert.equal(matlabIssue({...hinted,uniformRanges:[]}),'MATLAB_FULL_RECORD_REQUIRED');
  const values=new Float64Array(55126);
  values[0]=100;values[1]=2;values[10000]=7;values[10001]=3;values[10002]=100;
  const vector={method:'fft',values,x0:0,step:.2};
  assert.equal(matlabLevel(vector),Math.sqrt(3*4+2*49+3*9));
  assert.equal(matlabLevel({...vector,method:'psd'}),null);
});
