import { modulePath } from '../module-paths.js';
const resource = modulePath('api/v1/research/attempts');
export const nativeTrainingAvailable = () =>
  document.querySelector('meta[name="vibration-research-runtime"]')?.content === 'local-training';

async function request(url, options) {
  const response = await fetch(url, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Training request failed.');
  return body;
}

export async function trainLocally(experiment, job, attempt, baseIds, controller, progress) {
  if (!nativeTrainingAvailable()) throw new Error('This attempt requires the local Python training service.');
  const stateUrl = resource + '/' + attempt.id;
  const stop = () => { void fetch(stateUrl, { method: 'DELETE' }).catch(() => {}); };
  let state;
  try {
    state = await request(resource, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: attempt.id, experimentId: experiment.id, jobId: job.id, modelId: job.modelId,
        lock: experiment.lock, lockSha256: experiment.lockSha256, attempt: attempt.number, baseIds,
      }),
    });
    controller.signal.addEventListener('abort', stop, { once: true });
    if (controller.signal.aborted) { stop(); throw new Error('Training was canceled.'); }
    progress('FIT');
    while (state.state === 'RUNNING' && !controller.signal.aborted) {
      await new Promise(resolve => setTimeout(resolve, 400));
      state = await request(stateUrl, { signal: controller.signal });
    }
    if (state.state !== 'SUCCEEDED') throw new Error(state.error || 'Training did not finish.');
    const trained = state.result;
    const { accuracy, macroF1, macroRecall, confusion, trials, auroc, threshold, durationMs, artifactSha256 } = trained;
    const scores = (trained.validationProbabilities || []).map((score, index) => {
      const { id, label } = experiment.lock.trials[index];
      return { id, label, score };
    });
    return { metrics: { accuracy, macroF1, macroRecall, confusion, trials, auroc, threshold }, scores, durationMs, artifactSha256 };
  } finally {
    controller.signal.removeEventListener('abort', stop);
  }
}
