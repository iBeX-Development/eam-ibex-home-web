// Local supervised models have a different feature space from the locked releases.
import { fftAmplitude } from '../preview/dsp.js';
import { evaluateTrees, sha256, summarize } from './evaluation.js';

export const algorithms = { forest: 'Random Forest', nearest: 'k-NN', centroid: 'Nearest Centroid' };
export const classes = {
  healthy: ['Хэвийн', 'Healthy'], inner: ['Дотор цагираг', 'Inner race'],
  outer: ['Гадна цагираг', 'Outer race'], ball: ['Өнхрөх биет', 'Rolling element'],
  imbalance: ['Тэнцвэргүйдэл', 'Imbalance'], misalignment: ['Тэнхлэгийн зөрүү', 'Misalignment'],
  looseness: ['Сулрал', 'Looseness'],
};
export const examples = { tone: ['Синус', 'Tone'], harmonic: ['Гармоник', 'Harmonics'], impact: ['Импульс', 'Impulses'] };
export const protocol = 'field-fft-1024-v1';
export const size = 1024;
export const fields = ['RMS', 'P–P', 'Crest', 'Kurtosis', 'Skew', 'ZCR', 'Peak Hz', 'Centroid Hz',
  'B1','B2','B3','B4','B5','B6','B7','B8'];
function check(ok, code) { if (!ok) throw new Error(code); }
function rng(seed) {
  let state = seed;
  return () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296);
}
const mean = a => a.reduce((sum, value) => sum + value, 0) / a.length;
const average = rows => rows[0].map((_, i) => mean(rows.map(row => row[i])));
const distance = (a, b) => a.reduce((d, x, i) => d + (x - b[i]) ** 2, 0);

// Up to eight non-overlapping windows spread across a recording. Always score one recording once.
export function sampleWindows(signal) {
  const count = Math.min(8, Math.floor((signal?.length || 0) / size));
  check(count > 0, 'SHORT');
  const result = new Float64Array(count * size);
  for (let i = 0; i < count; i++) {
    const start = Math.round(i * (signal.length - size) / Math.max(1, count - 1));
    result.set(signal.slice(start, start + size), i * size);
  }
  return result;
}

function vector(values, hz) {
  const center = mean(values);
  const x = values.map(v => v - center);
  const peak = Math.max(...x), low = Math.min(...x);
  const rms = Math.sqrt(mean(x.map(v => v * v)));
  check(rms > 0 && Number.isFinite(rms), 'BAD_SIGNAL');
  const norm = x.map(v => v / rms);
  const { values: spectrum, step } = fftAmplitude(values, hz);
  const bands = Array(8).fill(0);
  let power = 0, weighted = 0, index = 1;
  for (let i = 1; i < spectrum.length; i++) {
    const sq = spectrum[i] ** 2;
    if (spectrum[i] > spectrum[index]) index = i;
    power += sq;
    weighted += i * step * sq;
    bands[Math.floor((i - 1) * 8 / (spectrum.length - 1))] += sq;
  }
  const row = [rms, peak - low, Math.max(peak, -low) / rms, mean(norm.map(v => v ** 4)), mean(norm.map(v => v ** 3)),
    x.reduce((n, v, i) => n + Number(i > 0 && (v >= 0) !== (x[i-1] >= 0)), 0) / (size-1),
    index * step, weighted / power, ...bands.map(v => v / power)];
  check(row.every(Number.isFinite), 'BAD_SIGNAL');
  return row;
}

export async function extract(samples, hz) {
  check(samples.length >= size && samples.length % size === 0 && Number.isFinite(hz) && hz > 0, 'BAD_SIGNAL');
  const rows = [];
  for (let offset = 0; offset < samples.length; offset += size) rows.push(vector(samples.subarray(offset, offset + size), hz));
  return { features: average(rows), signalHash: await sha256(samples) };
}

// Packet and session IDs identify a capture, not an independent trial.
export function groupReady(row) {
  if (!row.iot) return true;
  if (row.groupSource === 'event') return !!row.group?.trim();
  const key = row.group?.trim().toLowerCase();
  return row.groupConfirmed === true && !!key &&
    ![row.packet, row.message, row.session, row.trajectory, row.packet && 'iot-'+row.packet]
      .some(id => id && key === String(id).trim().toLowerCase());
}

// Never separate files in the same physical group, recording session or trajectory.
export function plan(rows, demo = false) {
  check(rows.length > 0, 'NO_ROWS');
  const valid = demo ? examples : classes;
  const labels = Object.keys(valid).filter(label => rows.some(row => row.label === label));
  const seen = new Set(), signals = new Set(), groups = new Map(), links = new Map();
  const first = rows[0];
  for (const row of rows) {
    check(groupReady(row), 'GROUP_REQUIRED');
    check(Object.hasOwn(valid, row.label) && row.reference?.trim() && row.group?.trim(), 'NO_LABEL');
    check(row.unit === first.unit && row.hz === first.hz && row.axis === first.axis, 'PROFILE');
    check(!seen.has(row.source) && (!row.signalHash || !signals.has(row.signalHash)), 'DUPLICATE');
    seen.add(row.source);
    signals.add(row.signalHash);
    const group = row.group.trim().toLowerCase();
    for (const key of ['session', 'specimen', 'trajectory', 'origin']) {
      if (!row[key]) continue;
      const tag = key + '/' + row[key].toLowerCase();
      check(!links.has(tag) || links.get(tag) === group, 'GROUP_OVERLAP');
      links.set(tag, group);
    }
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(row);
  }
  check(labels.length >= 2, 'TWO_CLASSES');
  const ids = [...groups.keys()].sort();
  const counts = ids.map(id => labels.map(l => groups.get(id).filter(row => row.label === l).length));
  const totals = labels.map((_, j) => counts.reduce((sum, a) => sum + a[j], 0));
  check(labels.every((_, j) => counts.filter(a => a[j]).length >= 2), 'GROUP_COUNT');
  // Select a reproducible, approximately 25% holdout using group labels only, never signal values or model results.
  const random = rng(23);
  let best, loss = Infinity;
  for (let round = 0; round < 96; round++) {
    const order = ids.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const used = new Set(), selected = labels.map(() => 0);
    for (const i of order) {
      const add = counts[i];
      if (add.some((v, j) => selected[j] + v >= totals[j])) continue;
      const improves = add.some((v, j) => v && !selected[j]) ||
        add.reduce((delta, v, j) => delta + Math.abs((selected[j] + v) / totals[j] - .25) - Math.abs(selected[j] / totals[j] - .25), 0) < 0;
      if (improves) {
        used.add(ids[i]);
        add.forEach((v, j) => { selected[j] += v; });
      }
    }
    if (selected.some(v => v === 0)) continue;
    const error = selected.reduce((sum, v, j) => sum + Math.abs(v / totals[j] - .25), 0);
    if (error < loss) { best = used; loss = error; }
  }
  check(best, 'GROUP_COUNT');
  const validation = rows.map(r => best.has(r.group.trim().toLowerCase()));
  return { labels, validation, groups: groups.size, holdout: best.size, train: validation.filter(v => !v).length };
}

// CART trees with bootstrap sampling, random subspaces and Gini splits. The existing forest evaluator reads these nodes.
function forest(xs, ys, k) {
  const random = rng(47);
  const counts = idx => {
    const values = Array(k).fill(0);
    for (const i of idx) values[ys[i]]++;
    return values;
  };
  const impurity = (c, n) => n - c.reduce((s, v) => s + v * v, 0) / n;
  function build(tree, indices, depth) {
    const pos = tree.length, hist = counts(indices), n = indices.length;
    tree.push({ probabilities: hist.map(v => v / n) });
    if (depth >= 10 || hist.includes(n)) return pos;
    const subset = new Set();
    while (subset.size < 4) subset.add(Math.floor(random() * fields.length));
    let best = impurity(hist, n), split;
    for (const feature of subset) {
      const ordered = [...indices].sort((a, b) => xs[a][feature] - xs[b][feature]);
      const left = Array(k).fill(0), right = [...hist];
      for (let i = 0; i < n - 1; i++) {
        const id = ordered[i];
        left[ys[id]]++; right[ys[id]]--;
        if (xs[id][feature] === xs[ordered[i + 1]][feature]) continue;
        const score = impurity(left, i + 1) + impurity(right, n - i - 1);
        if (score < best) {
          best = score;
          split = { feature, threshold: xs[id][feature], ordered, at: i + 1 };
        }
      }
    }
    if (split) {
      const { feature, threshold, ordered, at } = split;
      tree[pos] = [feature, threshold, build(tree, ordered.slice(0, at), depth + 1), build(tree, ordered.slice(at), depth + 1)];
    }
    return pos;
  }
  return { kind: 'forest', classCount: k, trees: Array.from({ length: 48 }, () => {
    const tree = [];
    build(tree, xs.map(() => Math.floor(random() * xs.length)), 0);
    return tree;
  }) };
}

function normalized(v, scale) { return v.map((x, i) => (x - scale.mean[i]) / scale.std[i]); }
export function predict(model, features) {
  const x = normalized(features, model.scale);
  check(x.length === fields.length && x.every(Number.isFinite), 'BAD_SIGNAL');
  if (model.id === 'forest') return evaluateTrees(model.params, Float64Array.from(x), [1, x.length])[0];
  if (model.id === 'centroid') {
    const scores = model.params.map(c => 1 / (1 + Math.sqrt(distance(c, x))));
    return scores.map(v => v / (mean(scores) * scores.length));
  }
  check(model.id === 'nearest', 'BAD_MODEL');
  const { xs, ys, k, neighbors } = model.params;
  const votes = Array(k).fill(0);
  xs.map((row, i) => [distance(x, row), ys[i]]).sort((a, b) => a[0] - b[0]).slice(0, neighbors)
    .forEach(([d, y]) => { votes[y] += 1 / (1e-8 + Math.sqrt(d)); });
  return votes.map(v => v / (mean(votes) * votes.length));
}

export function train(rows, demo = false) {
  const split = plan(rows, demo);
  const { labels, validation } = split;
  const learn = rows.filter((_, i) => !validation[i]), held = rows.filter((_, i) => validation[i]);
  const values = learn.map(row => row.features);
  check(values.every(row => row.length === fields.length && row.every(Number.isFinite)), 'BAD_SIGNAL');
  const center = average(values);
  const scale = { mean: center, std: center.map((m, i) => Math.sqrt(mean(values.map(row => (row[i] - m) ** 2))) || 1) };
  const xs = values.map(v => normalized(v, scale)), ys = learn.map(row => labels.indexOf(row.label));
  const k = labels.length;
  const models = Object.keys(algorithms).map(id => {
    const params = id === 'forest' ? forest(xs, ys, k) : id === 'nearest'
      ? { xs, ys, k, neighbors: Math.min(3, xs.length) }
      : labels.map((_, i) => average(xs.filter((row, index) => ys[index] === i)));
    const model = { id, scale, params };
    const scores = held.map(row => ({ label: labels.indexOf(row.label), score: predict(model, row.features) }));
    const metrics = summarize(scores, 'classification', null, k);
    return { ...model, metrics, predictions: scores.map(r => labels[r.score.indexOf(Math.max(...r.score))]) };
  });
  return { split, models };
}

export async function teachingData() {
  const rand = rng(989), rows = [];
  for (const label of Object.keys(examples)) for (let i = 0; i < 8; i++) {
    const f = 28 + rand() * 12, phase = rand() * 6.28;
    const samples = Float64Array.from({length: 4 * size}, (_, j) => {
      const x = 2 * Math.PI * j * f / 2048 + phase;
      const value = Math.sin(x) + .18 * (rand() - .5);
      if (label === 'harmonic') return value + .7 * Math.sin(2 * x) + .3 * Math.cos(3 * x);
      if (label === 'impact') return value + (j % (40 + i) < 2 ? 2.75 : 0);
      return value;
    });
    const source = label + '-' + (i + 1);
    rows.push({ source, group: source, name: source, label, reference: 'sim-v1', axis: 'X', unit: 'm/s²', hz: 2048,
      ...await extract(samples, 2048) });
  }
  return rows;
}
