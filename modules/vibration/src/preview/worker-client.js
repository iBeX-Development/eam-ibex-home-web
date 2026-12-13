export const workerTimeoutMs = 180_000;

export function calculate(message, { signal, timeout = workerTimeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./dsp.worker.js', import.meta.url), { type: 'module' });
    const error = (code, message) => Object.assign(new Error(message), { code });
    const done = (complete, value) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      worker.terminate();
      complete(value);
    };
    const cancel = () => done(reject, error('WORKER_CANCELED', 'Тооцооллыг цуцалсан. / Calculation cancelled.'));
    const failed = () => done(reject, error('WORKER_INTERRUPTED', 'Тооцоолол тасалдлаа. / Calculation interrupted.'));
    const timer = setTimeout(() => done(reject, error('WORKER_TIMEOUT', 'Тооцоолох хугацаа дууслаа. / Calculation timed out.')), timeout);
    if (signal?.aborted) { cancel(); return; }
    signal?.addEventListener('abort', cancel, { once: true });
    worker.onmessage = ({ data }) => data.issue
      ? done(reject, Object.assign(new Error(data.issue.detail), data.issue))
      : done(resolve, data.result);
    worker.onerror = failed;
    worker.onmessageerror = failed;
    try { worker.postMessage(message); } catch (error) { done(reject, error); }
  });
}
