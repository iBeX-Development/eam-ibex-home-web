import { aggregate, ensembleScores, evaluateTrees, fetchChecked, inputValues, summarize } from './evaluation.js';

self.onmessage = async ({ data }) => {
  const { model, input, baseUrl, bases } = data;
  try {
    const start = performance.now();
    self.postMessage({ stage: 'LOAD' });
    const artifact = await fetchChecked(new URL(model.file, baseUrl), model.artifactSha256);
    let scores;
    if (model.runtime === 'ensemble') {
      const config = JSON.parse(new TextDecoder().decode(artifact));
      scores = ensembleScores(input.trials, config.bases.map(id => bases[id]), config.weights);
    } else {
      const tensor = input.tensors[model.input];
      const bytes = await fetchChecked(new URL(tensor.file, baseUrl), tensor.sha256);
      const values = inputValues(bytes, tensor.shape);
      self.postMessage({ stage: 'EVALUATE' });
      const output = model.runtime === 'trees'
        ? evaluateTrees(JSON.parse(new TextDecoder().decode(artifact)), values, tensor.shape)
        : await (await import('./onnx.js')).evaluateNetwork(artifact, values, tensor.shape);
      scores = aggregate(input.trials, output, model.config.temperature);
    }
    const metrics = summarize(scores, model.kind, model.config.threshold, input.labelOrder?.length);
    if (!Object.values(metrics).filter(value => typeof value === 'number').every(Number.isFinite)) {
      throw new Error('Non-finite evaluation metrics.');
    }
    self.postMessage({ result: { metrics, scores, durationMs: Math.round(performance.now() - start) } });
  } catch (issue) {
    self.postMessage({ error: issue.message || 'Research worker failed.' });
  }
};
