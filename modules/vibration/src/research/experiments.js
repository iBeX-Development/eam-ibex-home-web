import { get, list, requireWorkspaceRole, serialize, update, workspaceActor, write } from '../preview/store.js';
import { sha256 } from './evaluation.js';
import { canonicalJson } from '../preview/input-validation.js';
import { trainLocally } from './local-training.js';
import { selectSource } from './source-selection.js';
import { benchmarkPath, benchmarkRelease, supportsLocalTraining } from './releases.js';

const STORE = 'experiments';
const WORKERS = 3;
const RETRIES = 5;
const ENSEMBLE = 'M12';
const leaseMs = 150_000;
const mutexName = 'vibration-research-jobs';
const active = new Map();
const subscribers = new Set();
const signal = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
  ? new BroadcastChannel(mutexName) : null;
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
let running;
let rerun = false;

function emit(id) {
  for (const callback of subscribers) callback(id);
}
if (signal) signal.onmessage = ({ data }) => {
  if (subscribers.size && data?.scope === workspaceActor().actorId) emit(data.id);
};
function changed(id) {
  emit(id);
  signal?.postMessage({ id, scope: workspaceActor().actorId });
}
export function subscribe(callback) {
  subscribers.add(callback);
  return () => subscribers.delete(callback);
}

export const readExperiment = id => get(STORE, id);
export async function experiments() {
  return (await list(STORE)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const current = job => job.attempts.at(-1);
export const currentAttempt = current;
const note = (stage, detail) => ({ at: now(), stage, ...(detail ? { detail } : {}) });
function makeAttempt(number, state) {
  return { id: uuid(), number, state, queuedAt: now(), startedAt: null, endedAt: null, log: [note(state)] };
}
function dependencies(experiment, job) {
  return job.model.runtime === 'ensemble' ? job.model.config.bases.map(id => experiment.jobs.find(item => item.modelId === id)) : [];
}
function blockReason(experiment, job) {
  const lanes = dependencies(experiment, job);
  if (lanes.some(lane => !lane)) return 'MISSING_BASES';
  if (lanes.some(lane => ['FAILED', 'CANCELED'].includes(current(lane).state))) return 'BASE_FAILED';
  return lanes.some(lane => current(lane).state !== 'SUCCEEDED') ? 'WAITING_BASES' : null;
}

export async function createExperiment(selection, { dataset = 'Ottawa', mode = 'evaluate', seed, batchId = null, sourceHashes = [] } = {}) {
  requireWorkspaceRole('operator');
  const release = await benchmarkRelease(dataset);
  if (!release || mode === 'fit' && !supportsLocalTraining(dataset)) {
    throw new Error('The selected dataset and run mode are not available.');
  }
  const models = [...new Set(selection)].sort();
  if (!models.length || models.some(id => !release.models[id])) throw new Error('Select valid architecture cards.');
  const provenance = batchId ? selectSource(sourceHashes, release) : null;
  if (batchId && (mode !== 'evaluate' || models.some(id => !provenance.eligible.includes(id)))) {
    throw new Error('The imported source does not match this evaluation release.');
  }
  const lock = {
    dataset: release.dataset, version: release.version, releaseId: release.id,
    archiveSha256: release.archiveSha256, splitSha256: release.splitSha256,
    protocol: release.protocol.id, protocolSha256: release.protocol.sha256,
    dsp: release.dsp.id, dspSha256: release.dsp.sha256,
    mode, seed: mode === 'fit' ? seed : release.protocol.seed,
    dataPackHashes: release.dataPackHashes,
    channel: release.dsp.channel, regime: 'A/B train · C calibration · D validation',
    targets: [...new Set(models.map(id => release.models[id].kind))].sort(),
    tensors: release.validationInputs, trials: release.splits.validation,
    models,
    modelWeights: mode === 'evaluate' ? Object.fromEntries(models.map(id => [id, release.models[id].artifactSha256])) : null,
    ...(provenance ? { importBatch: { id: batchId, reason: provenance.reason, fingerprints: provenance.fingerprints } } : {}),
  };
  if (release.dataset !== 'Ottawa') {
    lock.regime = release.protocol.cohort;
    lock.labelOrder = release.labelOrder;
  }
  const lockSha256 = await sha256(new TextEncoder().encode(JSON.stringify(lock)));
  const experiment = {
    id: uuid(), createdAt: now(), lock, lockSha256,
    jobs: models.map(id => ({
      id: uuid(), modelId: id, model: release.models[id], attempts: [makeAttempt(1, id === ENSEMBLE ? 'BLOCKED' : 'QUEUED')],
      reason: null,
    })),
  };
  for (const job of experiment.jobs.filter(item => item.modelId === ENSEMBLE)) {
    job.reason = blockReason(experiment, job);
  }
  const saved = await serialize(async () => {
    const previous = batchId && (await list(STORE)).find(item => item.lock.importBatch?.id === batchId &&
      item.lock.releaseId === release.id && item.lock.splitSha256 === release.splitSha256);
    if (previous) {
      if (JSON.stringify(previous.jobs.map(job => job.modelId)) !== JSON.stringify(experiment.jobs.map(job => job.modelId))) {
        throw new Error('This batch already has a locked set of models for this release and split.');
      }
      return previous;
    }
    await write([[STORE, experiment]]);
    return experiment;
  });
  changed(saved.id);
  return saved;
}

async function mutate(id, change) {
  const result = await update(STORE, id, change);
  if (result) changed(id);
  return result;
}

export async function retry(id, jobId) {
  requireWorkspaceRole('operator');
  const changed = await mutate(id, experiment => {
    const item = experiment.jobs.find(job => job.id === jobId);
    if (!item) return false;
    const attempt = current(item);
    if (!['SUCCEEDED', 'FAILED', 'CANCELED'].includes(attempt.state) || item.attempts.length >= RETRIES) return false;
    item.reason = blockReason(experiment, item);
    item.attempts.push(makeAttempt(item.attempts.length + 1, item.reason ? 'BLOCKED' : 'QUEUED'));
  });
  if (!changed) throw new Error('This job cannot be retried in its current state.');
  return changed;
}

export async function cancel(id, jobId) {
  requireWorkspaceRole('operator');
  const updated = await mutate(id, experiment => {
    const job = experiment.jobs.find(item => item.id === jobId);
    if (!job) return false;
    const attempt = current(job);
    if (!['QUEUED', 'RUNNING', 'BLOCKED'].includes(attempt.state)) return false;
    attempt.state = 'CANCELED';
    attempt.endedAt = now();
    attempt.log.push(note('CANCELED'));
  });
  if (!updated) return;
  const job = updated.jobs.find(item => item.id === jobId);
  active.get(current(job).id)?.abort();
}

async function unblock(id) {
  return mutate(id, experiment => {
    const job = experiment.jobs.find(item => item.modelId === ENSEMBLE);
    if (!job || current(job).state !== 'BLOCKED') return false;
    const reason = blockReason(experiment, job);
    if (reason && reason === job.reason) return false;
    job.reason = reason;
    if (!reason) {
      current(job).state = 'QUEUED';
      current(job).log.push(note('QUEUED'));
    }
  });
}

function runWorker(message, controller, progress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./evaluation.worker.js', import.meta.url), { type: 'module' });
    const abort = () => finish(reject, new Error('Evaluation was canceled.'));
    const finish = (callback, value) => {
      clearTimeout(timeout);
      controller.signal.removeEventListener('abort', abort);
      worker.terminate();
      callback(value);
    };
    const timeout = setTimeout(() => finish(reject, new Error('Evaluation timed out. Retry this model.')), 120_000);
    controller.signal.addEventListener('abort', abort, { once: true });
    if (controller.signal.aborted) { abort(); return; }
    worker.onerror = event => finish(reject, new Error(event.message || 'Evaluation worker could not start.'));
    worker.onmessage = ({ data }) => {
      if (data.stage) progress(data.stage);
      else if (data.result) finish(resolve, data.result);
      else finish(reject, new Error(data.error || 'Evaluation worker ended without a result.'));
    };
    worker.postMessage(message);
  });
}

async function evaluate(id, jobId) {
  const controller = new AbortController();
  const experiment = await mutate(id, record => {
    const job = record.jobs.find(item => item.id === jobId);
    if (!job || current(job).state !== 'QUEUED') return false;
    const attempt = current(job);
    const reason = blockReason(record, job);
    if (reason) {
      attempt.state = 'BLOCKED';
      job.reason = reason;
      return;
    }
    attempt.state = 'RUNNING';
    attempt.startedAt = now();
    attempt.leaseUntil = Date.now() + leaseMs;
    attempt.log.push(note('RUNNING'));
  });
  if (!experiment) return;
  const job = experiment.jobs.find(item => item.id === jobId);
  const attempt = current(job);
  if (attempt.state !== 'RUNNING') return;
  const lanes = dependencies(experiment, job);
  const baseIds = Object.fromEntries(lanes.map(lane => [lane.modelId, current(lane).id]));
  const bases = Object.fromEntries(lanes.map(lane => [lane.modelId, current(lane).result.scores]));
  const stages = [];
  active.set(attempt.id, controller);
  let completion;
  const renewLease = setInterval(() => {
    void update(STORE, id, entry => {
      const runningAttempt = current(entry.jobs.find(lane => lane.id === jobId));
      if (runningAttempt.id !== attempt.id || runningAttempt.state !== 'RUNNING') {
        controller.abort();
        return false;
      }
      runningAttempt.leaseUntil = Date.now() + leaseMs;
    }).catch(() => controller.abort());
  }, 20_000);
  try {
    const release = await benchmarkRelease(experiment.lock.dataset);
    if (!release || experiment.lock.releaseId !== release.id || experiment.lock.splitSha256 !== release.splitSha256
      || canonicalJson(experiment.lock.trials) !== canonicalJson(release.splits.validation)
      || canonicalJson(job.model) !== canonicalJson(release.models[job.modelId])) {
      throw new Error('Хадгалсан оролт, жин эсвэл шошго одоогийн release-тэй зөрсөн. / Saved inputs, weights or labels differ from the verified release.');
    }
    const progress = stage => stages.push(note(stage));
    const result = experiment.lock.mode === 'fit'
      ? await trainLocally(experiment, job, attempt, baseIds, controller, progress)
      : await runWorker({
        model: job.model, input: experiment.lock, baseUrl: new URL(benchmarkPath(experiment.lock.dataset, experiment.lock.releaseId), location.origin).href, bases,
      }, controller, progress);
    completion = { state: 'SUCCEEDED', result, baseIds };
  } catch (error) {
    completion = { state: 'FAILED', error: error.message };
  } finally {
    clearInterval(renewLease);
    active.delete(attempt.id);
  }
  await mutate(id, record => {
    const item = current(record.jobs.find(lane => lane.id === jobId));
    if (item.id !== attempt.id || item.state !== 'RUNNING') return false;
    Object.assign(item, completion, { endedAt: now() });
    item.log.push(...stages, note(item.state, item.error));
  });
}

async function drain() {
  while (true) {
    const entries = await experiments();
    for (const record of entries) await unblock(record.id);
    const queued = (await experiments()).flatMap(record =>
      record.jobs.filter(item => current(item).state === 'QUEUED').map(item => [record.id, item.id]));
    if (!queued.length) return;
    await Promise.all(queued.slice(0, WORKERS).map(([id, jobId]) => evaluate(id, jobId)));
  }
}

async function recoverAndDrain(exclusive) {
  let nextLease = Infinity;
  for (const entry of await experiments()) {
    await mutate(entry.id, record => {
        const orphans = record.jobs.map(current).filter(attempt => {
          if (attempt.state !== 'RUNNING') return false;
          const until = attempt.leaseUntil ?? Date.parse(attempt.startedAt) + leaseMs;
          if (exclusive || !Number.isFinite(until) || until <= Date.now()) return true;
          nextLease = Math.min(nextLease, until);
          return false;
        });
        if (!orphans.length) return false;
        for (const attempt of orphans) {
          if (record.lock.mode === 'fit') {
            attempt.state = 'QUEUED';
            attempt.log.push(note('QUEUED'));
          } else {
            attempt.state = 'FAILED';
            attempt.endedAt = now();
            attempt.error = 'INTERRUPTED';
            attempt.log.push(note('FAILED', attempt.error));
          }
        }
    });
  }
  await drain();
  clearTimeout(recoveryTimer);
  if (!exclusive && Number.isFinite(nextLease)) {
    recoveryTimer = setTimeout(() => { void wakeExperiments().catch(console.error); }, Math.max(50, nextLease - Date.now() + 50));
  }
}

let recoveryTimer;
export async function wakeExperiments() {
  const { actorId } = requireWorkspaceRole('operator');
  if (running) { rerun = true; return running; }
  const locks = globalThis.navigator?.locks;
  running = (locks ? locks.request(mutexName + ':' + actorId, () => recoverAndDrain(true)) : recoverAndDrain(false))
    .finally(() => {
      running = null;
      if (rerun) {
        rerun = false;
        void wakeExperiments().catch(error => console.error(error));
      }
    });
  return running;
}
