import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { aggregate, ensembleScores, evaluateTrees, inputValues, sha256, summarize } from '../src/research/evaluation.js';

const dir = new URL('../public/research/ottawa-v1/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('release.json', dir), 'utf8'));
const { models, splits } = manifest;

test('Ottawa release pins twelve model artifacts and disjoint trials', async () => {
  assert.deepEqual(Object.keys(models).sort(), Array.from({ length: 12 }, (_, i) => 'M' + String(i + 1).padStart(2, '0')));
  assert.deepEqual(['train', 'calibration', 'validation'].map(name => splits[name].length), [18, 9, 9]);
  const trials = Object.values(splits).flat();
  assert.equal(new Set(trials.map(row => row.id)).size, 36);
  assert.equal(new Set(trials.map(row => row.sourceSha256)).size, 36);
  for (const model of Object.values(models)) {
    assert.equal(await sha256(await readFile(new URL(model.file, dir))), model.artifactSha256);
  }
});

test('portable baseline and ensemble compare the same held-out recordings', async () => {
  const tensor = manifest.validationInputs.features;
  const bytes = await readFile(new URL(tensor.file, dir));
  assert.equal(await sha256(bytes), tensor.sha256);
  const values = inputValues(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), tensor.shape);
  const validation = splits.validation;
  const probabilities = [];
  for (const id of ['M01', 'M02', 'M03', 'M11']) {
    const model = models[id];
    const artifact = JSON.parse(await readFile(new URL(model.file, dir), 'utf8'));
    const scores = aggregate(validation, evaluateTrees(artifact, values, tensor.shape), model.config.temperature);
    const observed = summarize(scores, model.kind, model.config.threshold);
    assert.deepEqual(observed.confusion, model.nativeValidation.confusion);
    assert.ok(Math.abs(observed.macroF1 - model.nativeValidation.macroF1) < 1e-10);
    if (id !== 'M11') probabilities.push(scores);
    else assert.equal(observed.auroc, model.nativeValidation.auroc);
  }
  const scores = ensembleScores(validation, probabilities, models.M12.config.weights);
  assert.deepEqual(summarize(scores, 'classification').confusion, models.M12.nativeValidation.confusion);
  assert.throws(() => ensembleScores(validation, [probabilities[0].slice(1), ...probabilities.slice(1)], models.M12.config.weights));
});

test('CWRU release validates separate source groups and replays four-class native results', async () => {
  const { benchmarkPath, validateRelease } = await import('../src/research/releases.js');
  const { acceptsMatBenchmarkCount, isMatBenchmarkCohort, selectSource } = await import('../src/research/source-selection.js');
  const root = new URL('../public/research/cwru-48k-v1/', import.meta.url);
  const entry = JSON.parse(await readFile(new URL('release.json', root), 'utf8'));
  assert.equal(validateRelease(entry, 'CWRU', 'cwru-48k-v1-dev'), entry);
  assert.equal(benchmarkPath('CWRU', entry.id), '/research/cwru-48k-v1/');
  assert.throws(() => benchmarkPath('Ottawa', entry.id));
  assert.deepEqual(Object.keys(entry.models), ['M01', 'M02', 'M03']);
  assert.deepEqual(Object.values(entry.splits).map(part => part.length), [13, 13, 13]);
  assert.equal(new Set(entry.sourceFiles.map(item => item.channelSha256)).size, 39);
  const validation = entry.splits.validation;
  const validationHashes = validation.map(item => item.sourceSha256);
  const fingerprints = entry.sourceFiles.map(item => item.sourceSha256);
  assert.ok(acceptsMatBenchmarkCount(validationHashes.length));
  assert.ok(isMatBenchmarkCohort(validationHashes));
  assert.ok(isMatBenchmarkCohort(fingerprints));
  assert.ok(!isMatBenchmarkCohort(validationHashes.slice(1)));
  assert.equal(selectSource(validationHashes, entry).reason, 'VERIFIED_VALIDATION');
  assert.equal(selectSource(fingerprints, entry).reason, 'VERIFIED_COHORT');
  assert.equal(selectSource(validationHashes.slice(1), entry).reason, 'COHORT_INCOMPLETE');
  assert.equal(selectSource(validationHashes, manifest).reason, 'RELEASE_PENDING');
  const groups = new Map();
  for (const [partition, rows] of Object.entries(entry.splits)) {
    for (const item of rows) {
      assert.equal(groups.get(item.group) ?? partition, partition);
      groups.set(item.group, partition);
    }
  }
  assert.ok(entry.duplicateChannels.some(item => item.occurrences.some(row => row.file === '99.mat')));
  assert.ok(entry.exclusions.some(item => item.file === '174.mat'));
  const tensor = entry.validationInputs.features;
  const bytes = await readFile(new URL(tensor.file, root));
  assert.equal(await sha256(bytes), tensor.sha256);
  const values = inputValues(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), tensor.shape);
  for (const model of Object.values(entry.models)) {
    const artifact = await readFile(new URL(model.file, root));
    assert.equal(await sha256(artifact), model.artifactSha256);
    const predicted = evaluateTrees(JSON.parse(artifact), values, tensor.shape);
    assert.ok(predicted.every(row => row.length === 4));
    const scores = aggregate(validation, predicted, model.config.temperature);
    const result = summarize(scores, 'classification', null, entry.labelOrder.length);
    assert.deepEqual(result.confusion, model.nativeValidation.confusion);
    assert.ok(Math.abs(result.macroF1 - model.nativeValidation.macroF1) < 1e-10);
  }
});
