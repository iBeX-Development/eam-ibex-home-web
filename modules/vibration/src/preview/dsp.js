import FFT from 'fft.js';
import { V47_FFT, V47_MATLAB, isMatlab, matlabLevel } from './dsp-profiles.js';

import { MAX_FILE_BYTES, MAX_SAMPLES, TrialIssue } from './import-limits.js';
import { DELIMITERS, KINDS, LAYOUTS, SIGNAL_UNITS, TIME_UNITS, numericCell, openTable } from './import-tables.js';
import { timestamp } from './input-validation.js';
import { evidenceName } from './evidence-name.js';
import { advancedMethods, envelopeSpectrum, morletGrid, orderSpectrum, stftGrid } from './advanced-dsp.js';

export { MAX_FILE_BYTES, MAX_SAMPLES, TrialIssue };
const methodsForKind = { spectrum: 'spectrum', psd: 'imported_psd', trend: 'trend' };

function median(values) {
  const sorted = Float64Array.from(values).sort();
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const xModes = ['column', 'implicit', 'index'];

function timeValue(cell, manifest, metadata) {
  const unit = manifest.timeUnit;
  if (unit === 'iso') return timestamp(cell, manifest.timezone ?? '+08:00') / 1000;
  const value = numericCell(cell, manifest.decimalMark);
  if (unit === 'excel' || unit === 'excel1904') {
    if (value < 0 || value > 2_958_465) return NaN;
    if (unit === 'excel1904' || metadata.date1904) return (value - 24107) * 86400;
    if (Math.floor(value) === 60) return NaN;
    return (value - (value < 60 ? 25568 : 25569)) * 86400;
  }
  return unit === 'ms' ? value / 1000 : value;
}

function validateMapping(manifest, kind) {
  const { timeColumn, speedColumn, channels: rules, xMode = 'column', declaredRateHz } = manifest;
  if (!xModes.includes(xMode) || ![',', '.'].includes(manifest.decimalMark ?? '.')
    || !DELIMITERS.includes(manifest.delimiter ?? ',') || !TIME_UNITS.includes(manifest.timeUnit ?? 's')
    || !LAYOUTS.includes(manifest.layout) || !Array.isArray(rules) || !rules.length || rules.length > 8
    || (!['waveform', 'rpm'].includes(kind) && xMode !== 'column')) {
    throw new TrialIssue('COLUMN_MAPPING', 'Толгой мөр, тусгаарлагч, тэнхлэг ба дохионы сувгийг шалгана уу.');
  }
  if (xMode !== 'column' && !(Number.isFinite(declaredRateHz) && declaredRateHz > 0)) {
    throw new TrialIssue('SAMPLE_RATE_REQUIRED', 'Хугацааны баганагүй эхэд баталгаатай Fs оруулна уу.', { path: 'declaredRateHz' });
  }
  if (kind === 'spectrum' && !['peak', 'RMS', 'peak-to-peak'].includes(manifest.amplitudeScale)) {
    throw new TrialIssue('AMPLITUDE_SCALE_REQUIRED', 'Спектрийн peak, RMS эсвэл peak-to-peak масштабыг баталгаажуулна уу.', { path: 'amplitudeScale' });
  }
  const channels = rules.map(rule => rule.column);
  const selected = [...channels];
  if (xMode !== 'implicit') selected.push(timeColumn);
  if (speedColumn != null) selected.push(speedColumn);
  if (selected.some(column => !Number.isInteger(column) || column < 0) || new Set(selected).size !== selected.length) {
    throw new TrialIssue('COLUMN_MAPPING', 'Тэнхлэг, RPM ба дохионы сувгийг тусдаа баганад онооно уу.');
  }
  return selected;
}

async function readMappedTable(file, manifest, kind) {
  const selected = validateMapping(manifest, kind);
  const table = await openTable(file, manifest);
  const rows = table.rows(manifest.sheet);
  let first = rows.next().value;
  const from = manifest.firstRow ?? 1, until = manifest.lastRow ?? Infinity;
  if (!Number.isSafeInteger(from) || from < 1 || !(until === Infinity || Number.isSafeInteger(until) && until >= from)) {
    throw new TrialIssue('ROW_RANGE_INVALID', 'Унших мөрийн мужийг шалгана уу.');
  }
  while (first && first.row < from) first = rows.next().value;
  const width = first?.fields.length ?? 0;
  const rightmost = Math.max(...selected);
  if (!first || rightmost >= width) throw new TrialIssue('COLUMN_OUT_OF_BOUNDS', 'Сонгосон багана эхийн толгой мөрөнд олдсонгүй.');
  const header = manifest.layout === 'csv_no_header' ? Array(width).fill('') : first.fields.map(cell => String(cell ?? ''));
  if (manifest.layout !== 'csv_no_header') first = rows.next().value;
  if (manifest.layout === 'csv_two_headers') first = rows.next().value;
  const { xMode = 'column', speedColumn, timeColumn, declaredRateHz } = manifest;
  const frequency = kind === 'psd' || kind === 'spectrum';
  let capacity = 4096, count = 0;
  let axis = new Float64Array(capacity), rowNumbers = new Uint32Array(capacity);
  let data = selected.map(() => new Float64Array(capacity));
  for (let next = first; next && next.row <= until; next = rows.next().value) {
    const { fields, row } = next;
    if (fields.length <= rightmost) throw new TrialIssue('ROW_TOO_SHORT', 'Мөрөнд сонгосон багана дутуу байна.', { row });
    if (count >= MAX_SAMPLES) throw new TrialIssue('ROW_LIMIT', '2 000 000 дээжийн хязгаараас хэтэрсэн байна.', { row });
    if (count === capacity) {
      capacity = Math.min(MAX_SAMPLES, 2 * capacity);
      const grow = values => { const out = new values.constructor(capacity); out.set(values); return out; };
      axis = grow(axis);
      rowNumbers = grow(rowNumbers);
      data = data.map(grow);
    }
    let x = xMode === 'implicit' ? (row - (first?.row ?? row)) / declaredRateHz
      : xMode === 'index' ? numericCell(fields[timeColumn], manifest.decimalMark) / declaredRateHz
        : frequency ? numericCell(fields[timeColumn], manifest.decimalMark) * (manifest.frequencyUnit === 'kHz' ? 1000 : 1)
          : timeValue(fields[timeColumn], manifest, table.metadata);
    if (!Number.isFinite(x) || Math.abs(x) > 1e100 || (frequency && x < 0)
      || (xMode === 'index' && !Number.isSafeInteger(numericCell(fields[timeColumn], manifest.decimalMark)))) {
      throw new TrialIssue('AXIS_VALUE_INVALID', 'Тэнхлэгийн утга, хэлбэр эсвэл нэгж зөрж байна.', { row, path: 'columns.' + (timeColumn + 1) });
    }
    if (count && x <= axis[count - 1]) {
      throw new TrialIssue(frequency ? 'FREQUENCY_AXIS_INVALID' : 'TIMEBASE_INVALID', 'Тэнхлэгийн утга давхардсан эсвэл буурсан байна.', { row });
    }
    axis[count] = x;
    rowNumbers[count] = row;
    for (const [index, column] of selected.entries()) {
      if (column === timeColumn && xMode !== 'implicit') continue;
      const value = numericCell(fields[column], manifest.decimalMark);
      if (!Number.isFinite(value) || Math.abs(value) > 1e100 || (frequency && column !== speedColumn && value < 0)) {
        throw new TrialIssue('NON_NUMERIC_SAMPLE', 'Баганыг шалгана уу. Хэмжилтэд хязгаартай тоон утга шаардлагатай.', { row, path: 'columns.' + (column + 1) });
      }
      data[index][count] = value;
    }
    count++;
  }
  const minimum = kind === 'waveform' ? 16 : kind === 'trend' ? 1 : 2;
  if (count < minimum) throw new TrialIssue('TOO_FEW_SAMPLES', 'Дор хаяж ' + minimum + ' дээж шаардлагатай.');
  return { axis: axis.subarray(0, count), rows: rowNumbers.subarray(0, count), header, format: table.format, requiresCalibration: table.metadata.requiresCalibration,
    columns: new Map(selected.map((column, i) => [column, data[i].subarray(0, count)])) };
}

function normalizeChannels(rules, table, flags, kind, manifest) {
  return rules.map(rule => {
    const unit = Object.hasOwn(SIGNAL_UNITS, rule.unit) && SIGNAL_UNITS[rule.unit];
    if (!unit || (kind !== 'trend' && !['acceleration', 'velocity', 'displacement'].includes(unit[0]))) {
      throw new TrialIssue('SIGNAL_UNIT_MISSING', 'Дохионы физик нэгжийг баталгаажуулна уу.', { path: 'columns.' + (rule.column + 1) });
    }
    const [quantity, canonical, gain] = unit;
    const raw = table.columns.get(rule.column);
    let calibratedGain = 1, calibratedOffset = 0;
    if (table.requiresCalibration) {
      if (!manifest.calibrationRef?.trim() || !Number.isFinite(rule.gain) || rule.gain === 0
        || (rule.offset != null && !Number.isFinite(rule.offset))) {
        throw new TrialIssue('CALIBRATION_REQUIRED', 'Бинар/WAV эхэд калибровкийн лавлагаа, сувгийн масштаб ба нэгж оруулна уу.', { path: 'columns.' + (rule.column + 1) });
      }
      calibratedGain = rule.gain;
      calibratedOffset = rule.offset ?? 0;
    }
    let lo = Infinity, hi = -Infinity, lowCount = 0, highCount = 0;
    if (kind === 'waveform') {
      for (const value of raw) {
        if (value < lo) { lo = value; lowCount = 0; }
        if (value > hi) { hi = value; highCount = 0; }
        if (value === lo) lowCount++;
        if (value === hi) highCount++;
      }
      const channelRef = String(rule.column);
      if (lo === hi) flags.push({ code: 'CONSTANT_SIGNAL', detail: 'Суваг тогтмол утгатай байна.', channelRef });
      else if (Math.max(lowCount, highCount) / raw.length > .10) {
        flags.push({ code: 'POSSIBLE_CLIPPING', detail: 'Дохионы захын утга олноор давтагдсан.', channelRef });
      }
    }
    const factor = kind === 'psd' ? gain ** 2 / (manifest.densityBasis === 'kHz' ? 1000 : 1) : gain;
    return { id: crypto.randomUUID(), name: (rule.name || table.header[rule.column] || ('CH ' + (rule.column + 1))).trim().slice(0, 160),
      axis: rule.axis, quantity, unit: canonical, sourceUnit: rule.unit, sourceScale: factor * calibratedGain, sourceOffset: factor * calibratedOffset, sourceColumn: rule.column,
      signal: Float64Array.from(raw, value => {
        const physical = (value * calibratedGain + calibratedOffset) * factor;
        if (!Number.isFinite(physical) || Math.abs(physical) > 1e100) throw new TrialIssue('SAMPLE_OUT_OF_RANGE', 'Калибровкын дараах утга тооцооны хязгаарт багтаагүй.');
        return physical;
      }) };
  });
}

function timeOrigin(manifest, axis) {
  return ['iso', 'excel', 'excel1904', 'epoch'].includes(manifest.timeUnit) ? new Date(axis[0] * 1000).toISOString() : null;
}

export async function parseMeasurement(file, manifest, sessionRpm, speedFile = null) {
  const kind = manifest.kind ?? 'waveform';
  if (!KINDS.includes(kind)) throw new TrialIssue('SIGNAL_TYPE_INVALID', 'Өгөгдлийн төрлөө сонгоно уу.');
  for (const value of [manifest.rpm, sessionRpm, manifest.declaredRateHz]) {
    if (value != null && (!Number.isFinite(value) || value <= 0)) {
      throw new TrialIssue('INVALID_RATE', 'RPM болон Fs эерэг тоо байх ёстой.');
    }
  }
  const table = await readMappedTable(file, manifest, kind);
  const { axis: time, columns, format } = table;
  const sampleCount = time.length;
  const flags = [], ranges = [];
  const origin = timeOrigin(manifest, time);
  const channels = normalizeChannels(manifest.channels, table, flags, kind, manifest);
  if (kind !== 'waveform') {
    const scale = kind === 'psd' ? 'density' : kind === 'spectrum' ? manifest.amplitudeScale : manifest.amplitudeScale || 'value';
    return { channels, time: kind === 'trend' ? time.map(value => value - time[0]) : time,
      timeOrigin: origin, sampleCount, sampleRate: null, kind, format, scale, ranges,
      rpm: manifest.rpm ?? sessionRpm ?? null, rpmSource: manifest.rpm ? 'manual' : sessionRpm ? 'session' : null,
      flags, methods: [methodsForKind[kind]], quality: flags.length ? 'limited' : 'valid' };
  }
  const differences = new Float64Array(sampleCount - 1);
  for (let i = 0; i < differences.length; i++) differences[i] = time[i + 1] - time[i];
  const actualRate = 1 / median(differences);
  const nominal = manifest.declaredRateHz ?? actualRate;
  const rate = Math.abs(Math.round(nominal) - nominal) < .00001 * nominal ? Math.round(nominal) : nominal;
  if (Math.abs(actualRate - rate) > .02 * actualRate) {
    throw new TrialIssue('SAMPLE_RATE_MISMATCH', 'Оруулсан Fs нь хэмжилтийн Fs-ээс 2%-иас их зөрж байна.', { path: 'declaredRateHz' });
  }
  if (rate < .05 || rate > 1e6) throw new TrialIssue('RATE_OUT_OF_RANGE', 'Түүвэрлэх давтамж 0.05–1 000 000 Гц байх ёстой.');
  let start = 0, badRow = null, irregular = 0, gaps = 0;
  for (let i = 0; i < differences.length; i++) {
    const delta = differences[i];
    if (Math.abs(delta * rate - 1) <= .02) continue;
    if (i + 1 - start >= 16) ranges.push({ firstSample: start, sampleCount: i + 1 - start });
    start = i + 1;
    badRow ??= table.rows[i + 1];
    irregular++;
    if (delta * rate > 1.5) gaps++;
  }
  if (sampleCount - start >= 16) ranges.push({ firstSample: start, sampleCount: sampleCount - start });
  if (irregular) flags.push({ code: 'TIMEBASE_IRREGULAR', detail: 'Хугацааны завсар жигд бус. FFT/PSD-д жигд хэсгийг хэрэглэнэ.', row: badRow, count: irregular, gaps });
  let speedTrace = manifest.speedColumn == null ? null : columns.get(manifest.speedColumn);
  if (speedFile) {
    if (speedTrace || !manifest.speed) throw new TrialIssue('RPM_MAPPING_INVALID', 'RPM-д нэг эх цуваа сонгоно уу.');
    const speed = manifest.speed;
    const paired = await readMappedTable(speedFile, {
      ...speed, channels: [{ column: speed.column }], speedColumn: null,
    }, 'rpm');
    const offset = speed.offsetSeconds ?? 0;
    if (!Number.isFinite(offset) || paired.axis.length !== sampleCount
      || paired.axis.some((value, i) => Math.abs(value + offset - time[i]) > .02 / rate)) {
      throw new TrialIssue('RPM_TIMEBASE_MISMATCH', 'RPM файлын хугацаа болон дээжийг дохиотой тааруулна уу.', { path: speedFile.name });
    }
    speedTrace = paired.columns.get(speed.column);
  }
  let rpm = manifest.rpm ?? sessionRpm ?? null;
  let rpmSource = manifest.iot?.rpmSource ?? (manifest.rpm != null ? 'manual' : sessionRpm != null ? 'session' : null);
  if (speedTrace) {
    const source = speedTrace;
    const speed = source.filter(x => x > 0);
    if (speed.length !== source.length) flags.push({ code: 'RPM_INVALID', detail: 'RPM баганад тэг эсвэл сөрөг хурд байна.' });
    if (speed.length) {
      rpm = median(speed);
      rpmSource = speedFile ? 'paired' : 'csv';
      let minimum = Infinity, maximum = -Infinity;
      for (const value of speed) { minimum = Math.min(minimum, value); maximum = Math.max(maximum, value); }
      if (maximum - minimum > .02 * rpm) flags.push({ code: 'RPM_VARIATION', detail: 'RPM 2%-иас их өөрчлөгдсөн.' });
    }
  }
  if (manifest.iot?.measuredRpm===0) flags.push({ code: 'RPM_ZERO', detail: 'Мэдрэгч 0 RPM бүртгэсэн. Эргэлтийн гармоник тооцохгүй. / Sensor reported 0 RPM. Shaft harmonics are unavailable.' });
  else if (!rpm) flags.push({ code: 'RPM_UNAVAILABLE', detail: 'Гармоник ашиглахын тулд RPM оруулна уу.' });
  const methods = ['waveform'];
  if (ranges.length) {
    methods.push('fft', 'psd');
    if (rpm && !flags.some(flag => ['RPM_VARIATION', 'RPM_INVALID'].includes(flag.code))) methods.push('harmonics');
  }
  return { channels, time: time.map(value => value - time[0]), timeOrigin: origin,
    speedTrace, kind, format, scale: null, sampleRate: rate, sampleCount, rpm, rpmSource, flags, ranges, methods, quality: flags.length ? 'limited' : 'valid' };
}

// Bluestein preserves the FFT bin width for sample counts that are not powers of two.
function squaredSpectrum(samples) {
  const n = samples.length;
  const half = Math.floor(n / 2) + 1;
  const power = 2 ** Math.ceil(Math.log2(n));
  if (power === n) {
    const fft = new FFT(n);
    const spectrum = new Float64Array(2 * n);
    fft.realTransform(spectrum, samples);
    return Float64Array.from({ length: half }, (_, k) => spectrum[2 * k] ** 2 + spectrum[2 * k + 1] ** 2);
  }
  const m = 2 ** Math.ceil(Math.log2(2 * n - 1));
  const fft = new FFT(m);
  const signal = new Float64Array(2 * m);
  const chirp = new Float64Array(2 * m);
  for (let k = 0; k < n; k++) {
    const angle = Math.PI * (k * k % (2 * n)) / n;
    const real = Math.cos(angle), imaginary = Math.sin(angle);
    signal[2 * k] = samples[k] * real;
    signal[2 * k + 1] = -samples[k] * imaginary;
    chirp[2 * k] = real;
    chirp[2 * k + 1] = imaginary;
    if (k) {
      chirp[2 * (m - k)] = real;
      chirp[2 * (m - k) + 1] = imaginary;
    }
  }
  const a = new Float64Array(2 * m);
  const b = new Float64Array(2 * m);
  fft.transform(a, signal);
  fft.transform(b, chirp);
  for (let k = 0; k < 2 * m; k += 2) {
    signal[k] = a[k] * b[k] - a[k + 1] * b[k + 1];
    signal[k + 1] = a[k] * b[k + 1] + a[k + 1] * b[k];
  }
  fft.inverseTransform(a, signal);
  // The last chirp multiplication has unit magnitude.
  return Float64Array.from({ length: half }, (_, k) => a[2 * k] ** 2 + a[2 * k + 1] ** 2);
}

const sum = values => values.reduce((total, value) => total + value, 0);
const positiveWeight = (index, n) => index === 0 || (n % 2 === 0 && index === n / 2) ? 1 : 2;
const hann = (n, periodic) => Float64Array.from({ length: n }, (_, i) =>
  .5 - .5 * Math.cos(2 * Math.PI * i / (periodic ? n : n - 1)));

export function fftAmplitude(samples, rate) {
  const n = samples.length;
  const window = hann(n, false);
  const mean = sum(samples) / n;
  const scale = 1 / sum(window);
  return { step: rate / n, values: squaredSpectrum(samples.map((value, i) => (value - mean) * window[i]))
    .map((sq, i) => Math.sqrt(sq) * positiveWeight(i, n) * scale) };
}

export { V47_FFT, V47_MATLAB, isV47Profile } from './dsp-profiles.js';

function rectangularAmplitude(samples, rate, count, doubleNyquist) {
  const mean = sum(samples) / samples.length;
  const prepared = Float64Array.from(samples.subarray(0, count), value => value - mean);
  return { step: rate / count, values: squaredSpectrum(prepared)
    .map((value, i) => Math.sqrt(value) * (doubleNyquist && i > 0 ? 2 : positiveWeight(i, count)) / count) };
}

// The MATLAB worksheet doubles every positive bin, including Nyquist.
export function matlabAmplitude(samples, rate) {
  const count = Math.round(rate * 5);
  if (count < 16 || count > samples.length || Math.abs(rate * 5 - count) > 1e-7) {
    throw new TrialIssue('MATLAB_WINDOW_REQUIRED', 'MATLAB профайлд жигд түүвэрлэсэн бүтэн 5 секунд, бүхэл дээжийн тоо шаардана.');
  }
  return rectangularAmplitude(samples, rate, count, true);
}

function spectrumAmplitude(samples, rate, profile) {
  if (isMatlab(profile)) return matlabAmplitude(samples, rate);
  if (profile === V47_FFT) return rectangularAmplitude(samples, rate, samples.length, false);
  return fftAmplitude(samples, rate);
}

export function welchDensity(samples, rate) {
  const n = Math.min(4096, samples.length);
  const step = n - Math.floor(n / 2);
  const window = hann(n, true);
  const scale = 1 / (rate * sum(window.map(x => x * x)));
  const values = new Float64Array(Math.floor(n / 2) + 1);
  let segments = 0;
  for (let start = 0; start + n <= samples.length; start += step) {
    const segment = samples.subarray(start, start + n);
    const mean = sum(segment) / n;
    const squares = squaredSpectrum(segment.map((value, i) => (value - mean) * window[i]));
    for (let i = 0; i < squares.length; i++) values[i] += squares[i] * positiveWeight(i, n) * scale;
    segments++;
  }
  return { values: values.map(value => value / segments), step: rate / n };
}

function closestPeaks(values) {
  const candidates = [];
  let top = 0;
  for (let i = 1; i < values.length; i++) top = Math.max(top, values[i]);
  const threshold = Math.max(top * .003, 1e-30);
  for (let i = 1; i + 1 < values.length; i++) {
    if (values[i] >= threshold && values[i] > values[i - 1] && values[i] >= values[i + 1]) candidates.push(i);
  }
  return candidates.sort((a, b) => values[b] - values[a]).slice(0, 12);
}

export const DEFAULT_BANDS = [[25, 35], [55, 65]];

function describeImported(input, method, bands, add) {
  const { values, time, unit, scale } = input;
  const xUnit = method === 'trend' ? 's' : 'Hz';
  const yUnit = method === 'imported_psd' ? '(' + unit + ')²/Hz' : [unit, scale === 'value' ? '' : scale].filter(Boolean).join(' ');
  const step = time.length > 1 ? (time.at(-1) - time[0]) / (time.length - 1) : null;
  const uniform = step != null && time.every((value, i) => !i || Math.abs(value - time[i - 1] - step) <= step * .0001);
  if (method === 'spectrum') {
    const peaks = closestPeaks(values);
    for (const k of peaks) add(method, 'peak', 'Оргил', values[k], yUnit, { frequency: time[k] });
    if (!peaks.length) {
      const k = maximumIndex(values);
      add(method, 'spectrum_max', '', values[k], yUnit, { frequency: time[k] });
    }
  } else if (method === 'imported_psd' && uniform && time[0] === 0) {
    add(method, 'overall', 'Нийт RMS', Math.sqrt(sum(values) * step), unit);
    for (const [lo, hi] of bands) {
      const begin = Math.ceil(lo / step - 1e-8), end = Math.floor(hi / step + 1e-8);
      if (hi <= time.at(-1) && begin <= end) add(method, 'band', lo + '–' + hi + ' Гц RMS',
        Math.sqrt(sum(values.subarray(begin, end + 1)) * step), unit, { startHz: lo, endHz: hi });
    }
  } else if (method === 'imported_psd') {
    const k = maximumIndex(values);
    add(method, 'psd_max', '', values[k], yUnit, { frequency: time[k] });
  } else if (method === 'trend') {
    const maximum = maximumIndex(values);
    const minimum = values.reduce((best, value, i) => value < values[best] ? i : best, 0);
    for (const [kind, index] of [['latest', values.length - 1], ['minimum', minimum], ['maximum', maximum]]) {
      const origin = Date.parse(input.timeOrigin);
      add(method, kind, '', values[index], yUnit, { timeSeconds: time[index],
        timeAt: Number.isFinite(origin) ? new Date(origin + time[index] * 1000).toISOString() : null });
    }
  }
  return { values, axis: time, x0: time[0], step: uniform ? step : null, xUnit, yUnit, pointCount: values.length };
}

const maximumIndex = values => values.reduce((best, value, i) => value > values[best] ? i : best, 0);

export function analyzeSignals(inputs, methods, bands = DEFAULT_BANDS, profile = 'hann-welch-v1', advanced = {}) {
  const series = [], evidence = [];
  for (const input of inputs) {
    const { channelId, unit, values, time, rate, rpm, harmonics } = input;
    const add = (method, kind, label, value, resultUnit, extras = {}) => {
      const row = { id: crypto.randomUUID(), channelId, method, kind, label, value, unit: resultUnit,
        frequency: null, startHz: null, endHz: null, ...extras };
      evidence.push({ ...row, label: evidenceName(row) });
    };
    for (const method of methods) {
      if (['spectrum', 'imported_psd', 'trend'].includes(method)) {
        series.push({ ...describeImported(input, method, bands, add), id: crypto.randomUUID(), channelId, method });
        continue;
      }
      if (advancedMethods.includes(method)) {
        const { channelId, values, time, rate, speedTrace, unit } = input;
        if (method === 'stft' || method === 'cwt') {
          const { values: matrix, times, frequencies, ...settings } = method === 'stft'
            ? stftGrid(values, time, rate, fftAmplitude) : morletGrid(values, time, rate);
          const yUnit = method === 'cwt' ? unit + ' · |CWT|' : unit + ' peak';
          series.push({ id: crypto.randomUUID(), channelId, method, xUnit: 's', yUnit, format: 'matrix',
            values: matrix, times, frequencies, settings, pointCount: matrix.length });
          const k = maximumIndex(matrix);
          add(method, 'map_max', '', matrix[k], yUnit, { timeSeconds: times[Math.floor(k / frequencies.length)], frequency: frequencies[k % frequencies.length] });
        } else {
          const band = advanced.envelopeBand ?? null;
          if (method === 'envelope' && band && band[1] > rate / 2) {
            throw new TrialIssue('ENVELOPE_BAND', 'Дугтуйн зурвас Найквистын давтамжаас их байна. / The envelope band exceeds Nyquist.');
          }
          const result = method === 'envelope'
            ? envelopeSpectrum(values, rate, band, fftAmplitude) : orderSpectrum(values, time, speedTrace, rate, fftAmplitude);
          const yUnit = unit + ' peak';
          series.push({ id: crypto.randomUUID(), channelId, method, xUnit: method === 'order' ? 'order' : 'Hz', yUnit,
            x0: 0, pointCount: result.values.length, ...result, ...(method === 'envelope' ? { band } : {}) });
          const peaks = closestPeaks(result.values);
          for (const bin of peaks.length ? peaks : [maximumIndex(result.values)]) {
            add(method, method === 'order' ? 'order_peak' : 'peak', '', result.values[bin], yUnit,
              method === 'order' ? { order: bin * result.step } : { frequency: bin * result.step });
          }
        }
        continue;
      }
      const result = method === 'fft' ? spectrumAmplitude(values, rate, profile)
        : method === 'psd' ? welchDensity(values, rate) : { values, step: 1 / rate };
      const xUnit = method === 'waveform' ? 's' : 'Hz';
      const yUnit = { waveform: unit, fft: unit + ' peak', psd: '(' + unit + ')²/Hz' }[method];
      series.push({ ...result, id: crypto.randomUUID(), channelId, method, xUnit, yUnit,
        x0: method === 'waveform' ? time[0] : 0, axis: method === 'waveform' ? time : null, pointCount: result.values.length });
      if (method === 'fft' && isMatlab(profile)) {
        const fft=series.at(-1);
        const level=matlabLevel(fft);
        if (level!=null) fft.matlabR=level;
      }
      if (method === 'fft') {
        const peaks = closestPeaks(result.values);
        for (const k of peaks) add(method, 'peak', 'Оргил', result.values[k], yUnit, { frequency: k * result.step });
        if (!peaks.length) {
          const k = maximumIndex(result.values);
          add(method, 'spectrum_max', '', result.values[k], yUnit, { frequency: k * result.step });
        }
        if (harmonics && rpm) for (let order = 1; order <= 4; order++) {
          const frequency = order * rpm / 60;
          if (frequency <= result.step * (result.values.length - 1)) {
            add(method, 'harmonic', order + '×', result.values[Math.round(frequency / result.step)], yUnit, { frequency });
          }
        }
      } else if (method === 'psd') {
        add(method, 'overall', 'Нийт RMS', Math.sqrt(sum(result.values) * result.step), unit);
        for (const [lo, hi] of bands) {
          const begin = Math.ceil(lo / result.step), end = Math.min(result.values.length - 1, Math.floor(hi / result.step));
          if (hi <= (result.values.length - 1) * result.step && begin <= end) add(method, 'band', lo + '–' + hi + ' Гц RMS',
            Math.sqrt(sum(result.values.subarray(begin, end + 1)) * result.step), unit, { startHz: lo, endHz: hi });
        }
      } else if (method === 'waveform') {
        const rms = Math.sqrt(values.reduce((total, value) => total + value ** 2, 0) / values.length);
        add(method, 'waveform_rms', '', rms, unit, { dc: 'included' });
      }
    }
  }
  return { series, evidence };
}
