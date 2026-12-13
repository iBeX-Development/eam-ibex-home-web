import { modulePath } from '../module-paths.js';
import { sha256 } from './evaluation.js';

const registry = {
  Ottawa: { id: 'ottawa-v1-dev', path: modulePath('research/ottawa-v1/'), trainLocally: true,
    sha256: 'd48e99c19abb0db5b2f58c284f8a06b0acc769e5674e88d9dbbe2b016dda7176' },
  CWRU: { id: 'cwru-48k-v1-dev', path: modulePath('research/cwru-48k-v1/'),
    sha256: '3638653f5b01bc153caad188a48aad9933fff25ec7ef80f245e1d076906cd038' },
};
const requests = new Map();
export const hasBenchmark = dataset => Object.hasOwn(registry, dataset);
export const supportsLocalTraining = dataset => hasBenchmark(dataset) && !!registry[dataset].trainLocally;

export function benchmarkPath(dataset, releaseId) {
  const entry = hasBenchmark(dataset) && registry[dataset];
  if (!entry || entry.id !== releaseId) throw new Error('The locked benchmark version is unavailable.');
  return entry.path;
}

export function benchmarkRelease(dataset = 'Ottawa') {
  if (!hasBenchmark(dataset)) return Promise.resolve(null);
  if (!requests.has(dataset)) {
    const entry = registry[dataset];
    const request = fetch(entry.path + 'release.json').then(async response => {
      if (!response.ok) throw new Error('Үнэлгээний багц олдсонгүй. / The benchmark package is unavailable.');
      return verifyBenchmarkManifest(await response.arrayBuffer(), dataset);
    }).catch(error => {
      requests.delete(dataset);
      throw error;
    });
    requests.set(dataset, request);
  }
  return requests.get(dataset);
}

export async function verifyBenchmarkManifest(bytes, dataset) {
  const entry = hasBenchmark(dataset) && registry[dataset];
  if (!entry || await sha256(bytes) !== entry.sha256) {
    throw Object.assign(new Error('Үнэлгээний багцын SHA-256 зөрж байна. / The benchmark manifest digest does not match.'), { code: 'RELEASE_INTEGRITY' });
  }
  return validateRelease(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), dataset, entry.id);
}

export function validateRelease(release, dataset, id) {
  const labelOrder = release?.labelOrder;
  const models = Object.entries(release?.models ?? {});
  const trials = release?.splits?.validation;
  const reference = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,125}$/.test(value);
  const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  const validModels = models.every(([id, model]) => /^M(0[1-9]|1[0-2])$/.test(id) && reference(model.file)
    && hash(model.artifactSha256) && model.config && ['classification', 'anomaly'].includes(model.kind)
    && (model.runtime === 'ensemble' ? Array.isArray(model.config.bases) && model.config.bases.length > 0
      && model.config.bases.every(base => base !== id && release.models[base]?.runtime !== 'ensemble' && !!release.models[base])
      : ['trees', 'onnx'].includes(model.runtime) && Object.hasOwn(release.validationInputs ?? {}, model.input)));
  const validInputs = Object.values(release?.validationInputs ?? {}).every(input => reference(input.file) && hash(input.sha256)
    && Array.isArray(input.shape) && input.shape.length >= 2 && input.shape.every(size => Number.isSafeInteger(size) && size > 0)
    && input.shape[0] === trials?.reduce((total, trial) => total + trial.rows, 0));
  if (release?.dataset !== dataset || release?.id !== id || release.protocol?.purpose !== 'integration'
    || !Array.isArray(labelOrder) || labelOrder.length < 2 || new Set(labelOrder).size !== labelOrder.length
    || !Array.isArray(trials) || !trials.length || !trials.every(trial => hash(trial.sourceSha256)
      && Number.isInteger(trial.label) && trial.label >= 0 && trial.label < labelOrder.length && Number.isInteger(trial.rows) && trial.rows > 0)
    || !models.length || !validInputs || !validModels) {
    throw new Error('Invalid ' + dataset + ' benchmark package.');
  }
  return release;
}
