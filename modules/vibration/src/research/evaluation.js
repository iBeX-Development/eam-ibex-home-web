const epsilon = 1e-12;

export function softmax(values) {
  const maximum = Math.max(...values);
  const exponentials = values.map(value => Math.exp(value - maximum));
  const sum = exponentials.reduce((total, value) => total + value, 0);
  return exponentials.map(value => value / sum);
}

function routeTree(nodes, row, kind) {
  let value = nodes[0];
  while (Array.isArray(value) && value.length === 4) {
    const [feature, threshold, left, right] = value;
    const lower = kind === 'xgboost' ? row[feature] < threshold : row[feature] <= threshold;
    value = nodes[lower ? left : right];
  }
  return value;
}

export function evaluateTrees(model, values, shape) {
  const [rows, columns] = shape;
  return Array.from({ length: rows }, (_, index) => {
    const row = values.subarray(index * columns, (index + 1) * columns);
    if (model.kind === 'isolation') {
      const depth = model.trees.reduce((total, tree) => total + routeTree(tree, row, model.kind), 0);
      return 2 ** (-depth / (model.trees.length * model.pathNormalization));
    }
    const classes = model.classCount ?? 3;
    const scores = Array(classes).fill(0);
    model.trees.forEach((tree, i) => {
      const leaf = routeTree(tree, row, model.kind);
      if (model.kind === 'forest') {
        (leaf.probabilities ?? leaf).forEach((value, index) => { scores[index] += value; });
      } else {
        scores[i % classes] += leaf;
      }
    });
    return model.kind === 'forest' ? scores.map(value => value / model.trees.length) : softmax(scores);
  });
}

export function aggregate(trials, values, temperature) {
  let index = 0;
  const scores = trials.map(({ id, label, rows }) => {
    const block = values.slice(index, index + rows);
    if (block.length !== rows || !rows) throw new Error('Validation rows do not match the locked trial manifest.');
    index += rows;
    if (typeof block[0] === 'number') {
      return { id, label, score: block.reduce((sum, value) => sum + value, 0) / rows };
    }
    const probabilities = block[0].map((_, i) => block.reduce((sum, row) => sum + row[i], 0) / rows);
    return { id, label, score: softmax(probabilities.map(value => Math.log(Math.max(epsilon, value)) / temperature)) };
  });
  if (index !== values.length) throw new Error('Validation rows do not match the locked trial manifest.');
  return scores;
}

export function ensembleScores(trials, bases, weights) {
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (!bases.length || bases.length !== weights.length || total <= 0 || bases.some(base => base.length !== trials.length)) {
    throw new Error('Ensemble bases are incomplete.');
  }
  return trials.map(({ id, label }, i) => {
    if (bases.some(base => base[i].id !== id || base[i].label !== label || !Array.isArray(base[i].score))) {
      throw new Error('Ensemble inputs differ from the locked validation trials.');
    }
    const score = bases[0][i].score.map((_, j) => bases.reduce((sum, base, k) => sum + base[i].score[j] * weights[k], 0) / total);
    return { id, label, score };
  });
}

export function summarize(scores, kind, threshold, classCount = 3) {
  const anomaly = kind === 'anomaly';
  const classes = anomaly ? 2 : classCount;
  const confusion = Array.from({ length: classes }, () => Array(classes).fill(0));
  scores.forEach(row => {
    const expected = anomaly ? Number(row.label !== 0) : row.label;
    const predicted = anomaly ? Number(row.score >= threshold) : row.score.indexOf(Math.max(...row.score));
    confusion[expected][predicted]++;
  });
  const recalls = [], f1 = [];
  let correct = 0;
  for (let index = 0; index < classes; index++) {
    const tp = confusion[index][index];
    const expected = confusion[index].reduce((sum, value) => sum + value, 0);
    const predicted = confusion.reduce((sum, row) => sum + row[index], 0);
    recalls.push(expected ? tp / expected : 0);
    f1.push(expected + predicted ? 2 * tp / (expected + predicted) : 0);
    correct += tp;
  }
  const metrics = {
    accuracy: correct / scores.length, macroF1: f1.reduce((total, value) => total + value, 0) / classes,
    macroRecall: recalls.reduce((total, value) => total + value, 0) / classes, confusion, recalls, trials: scores.length,
  };
  if (anomaly) {
    const normal = scores.filter(row => row.label === 0);
    const abnormal = scores.filter(row => row.label !== 0);
    let wins = 0;
    for (const positive of abnormal) {
      for (const negative of normal) {
        if (positive.score > negative.score) wins++;
        else if (positive.score === negative.score) wins += .5;
      }
    }
    metrics.auroc = wins / (normal.length * abnormal.length);
    metrics.threshold = threshold;
  }
  return metrics;
}

export async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
}

export async function fetchChecked(url, digest) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Required research asset is unavailable (' + response.status + ').');
  const bytes = await response.arrayBuffer();
  if (await sha256(bytes) !== digest) throw new Error('Research asset SHA-256 differs from the locked input.');
  return bytes;
}

export function inputValues(bytes, dimensions) {
  const count = dimensions.reduce((product, value) => product * value, 1);
  if (bytes.byteLength !== count * 4) throw new Error('Invalid validation tensor length.');
  return new Float32Array(bytes);
}
