import FFT from 'fft.js';
import { TrialIssue } from './import-limits.js';

export const advancedMethods = ['envelope', 'stft', 'cwt', 'order'];
const pow2 = n => 2 ** Math.floor(Math.log2(n));
const fail = (code, mn, en) => new TrialIssue(code, mn + ' / ' + en);

export function supportedMethods(record) {
  if (record.signalKind !== 'waveform' || !record.uniformRanges?.length) return record.allowedAnalyses ?? [];
  const synchronized = ['csv', 'paired'].includes(record.rpmSource) && !record.flags?.some(flag => flag.code === 'RPM_INVALID');
  return [...new Set([...record.allowedAnalyses, 'envelope', 'stft', 'cwt', ...(synchronized ? ['order'] : [])])];
}

export function envelopeSpectrum(values, rate, band, amplitude) {
  const size = 2 ** Math.ceil(Math.log2(values.length));
  const fft = new FFT(size);
  const raw = new Float64Array(size);
  const mean = values.reduce((total, value) => total + value, 0) / values.length;
  for (let i = 0; i < values.length; i++) raw[i] = values[i] - mean;
  const spectrum = new Float64Array(2 * size);
  fft.realTransform(spectrum, raw);
  for (let k = 0; k < size; k++) {
    const frequency = k * rate / size;
    const gain = k > size / 2 || (band && (frequency < band[0] || frequency > band[1])) ? 0
      : k === 0 || k === size / 2 ? 1 : 2;
    spectrum[k * 2] *= gain;
    spectrum[k * 2 + 1] *= gain;
  }
  const analytic = new Float64Array(2 * size);
  fft.inverseTransform(analytic, spectrum);
  const envelope = Float64Array.from(values, (_, i) => Math.hypot(analytic[2 * i], analytic[2 * i + 1]));
  return amplitude(envelope, rate);
}

export function stftGrid(values, time, rate, amplitude) {
  const window = Math.min(512, pow2(values.length));
  const last = values.length - window;
  const hop = Math.max(1, window / 4, Math.ceil(last / 95));
  const frames = [];
  for (let i = 0; i <= last; i += hop) frames.push(i);
  if (frames.at(-1) !== last) frames.push(last);
  const frequencies = Array.from({ length: window / 2 + 1 }, (_, bin) => bin * rate / window);
  const grid = new Float64Array(frames.length * frequencies.length);
  frames.forEach((start, index) => grid.set(amplitude(values.subarray(start, start + window), rate).values, index * frequencies.length));
  return { values: grid, times: frames.map(start => time[start] + (window - 1) / (2 * rate)), frequencies, window, hop };
}

export function morletGrid(values, time, rate) {
  const frames = Math.min(72, values.length);
  const centers = Array.from({ length: frames }, (_, i) => Math.round(i * (values.length - 1) / (frames - 1)));
  const bands = 32;
  const low = Math.min(rate * .32, Math.max(rate / 128, 3 * rate / values.length));
  const frequencies = Array.from({ length: bands }, (_, i) => low * (rate * .45 / low) ** (i / (bands - 1)));
  const grid = new Float64Array(frames * bands);
  const mean = values.reduce((total, value) => total + value, 0) / values.length;
  frequencies.forEach((frequency, band) => {
    const scale = 6 * rate / (2 * Math.PI * frequency);
    const radius = Math.ceil(4 * scale);
    const normalization = Math.PI ** -.25 / Math.sqrt(scale);
    const dc = Math.exp(-18);
    const weights = Array.from({ length: 2 * radius + 1 }, (_, i) => {
      const u = (i - radius) / scale;
      const envelope = Math.exp(-u * u / 2) * normalization;
      return [envelope * (Math.cos(6 * u) - dc), -envelope * Math.sin(6 * u)];
    });
    centers.forEach((center, frame) => {
      let real = 0, imaginary = 0;
      const first = Math.max(0, center - radius), last = Math.min(values.length - 1, center + radius);
      for (let i = first; i <= last; i++) {
        const [re, im] = weights[i - center + radius];
        real += re * (values[i] - mean);
        imaginary += im * (values[i] - mean);
      }
      grid[frame * bands + band] = Math.hypot(real, imaginary);
    });
  });
  return { values: grid, times: centers.map(index => time[index]), frequencies };
}

export function orderSpectrum(values, time, rpm, rate, amplitude) {
  if (!rpm || rpm.length !== values.length || rpm.some(value => !Number.isFinite(value) || value <= 0)) {
    throw fail('ORDER_SPEED_REQUIRED', 'Order шинжилгээнд хугацаагаар синхрон, эерэг RPM цуваа шаардлагатай.', 'Order analysis requires a synchronized positive RPM trace.');
  }
  const fastest = rpm.reduce((max, value) => Math.max(value, max), 0);
  const samplesPerRevolution = Math.min(512, pow2(rate * 60 / fastest));
  const phase = new Float64Array(rpm.length);
  for (let i = 1; i < rpm.length; i++) phase[i] = phase[i - 1] + (time[i] - time[i - 1]) * (rpm[i] + rpm[i - 1]) / 120;
  const turns = Math.floor(phase.at(-1));
  if (turns < 4 || samplesPerRevolution < 8) {
    throw fail('ORDER_RESOLUTION', 'Дор хаяж 4 эргэлт, нэг эргэлтэд 8 дээж шаардана.', 'At least four revolutions and eight samples per revolution are required.');
  }
  const angular = new Float64Array(turns * samplesPerRevolution);
  let right = 1;
  for (let i = 0; i < angular.length; i++) {
    const target = i / samplesPerRevolution;
    while (phase[right] < target) right++;
    const fraction = (target - phase[right - 1]) / (phase[right] - phase[right - 1]);
    angular[i] = values[right - 1] + fraction * (values[right] - values[right - 1]);
  }
  return { ...amplitude(angular, samplesPerRevolution), samplesPerRevolution, turns };
}
