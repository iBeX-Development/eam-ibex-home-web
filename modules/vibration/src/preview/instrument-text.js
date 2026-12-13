import { MAX_BATCH_ITEMS, MAX_SAMPLES, TrialIssue } from './import-limits.js';

const bad = (code, detail, row) => new TrialIssue(code, detail, { row });
const numberPattern = /[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[DE][+-]?\d+)?/gi;
const scalar = value => value.trim() ? Number(value.trim().replace(',', '.').replace(/[dD]/, 'E')) : NaN;
const numberList = value => (value?.match(numberPattern) ?? []).map(scalar);
const axis = value => ({ 1: 'X', 2: 'Y', 3: 'Z' }[Math.abs(value)] ?? '');

function tableOf(parts) {
  return {
    sheets: parts.map(({ name, hint }) => ({ name, hint })),
    metadata: {}, decimalMark: '.',
    rows(name) {
      const part = parts.find(item => item.name === name);
      if (!part) throw bad('SEGMENT_NOT_FOUND', 'Эхийн сегмент олдсонгүй.');
      return part.rows();
    },
  };
}

export function openUff(text) {
  const lines = text.split(/\r\n|\n|\r/);
  const parts = [];
  let pending = null;
  for (let line = 0; line < lines.length; line++) {
    if (lines[line].trim() !== '-1') continue;
    if (pending) {
      const { first, format } = pending;
      pending = null;
      if (format === '58b') throw bad('UFF_BINARY_REQUIRED', 'UFF 58b файлд бинар адаптер эсвэл CSV экспорт шаардлагатай.', first);
      if (format !== '58') continue;
      if (first + 11 >= line) throw bad('UFF_HEADER_INVALID', 'UFF 58 толгой мөр дутуу.', first + 1);
      const functionRow = lines[first + 5];
      const kind = ({ 1: 'waveform', 2: 'spectrum', 9: 'psd', 12: 'spectrum' })[scalar(functionRow.slice(0, 5))];
      const [dataType, count, spacing, start, step] = numberList(lines[first + 6]);
      const xCode = scalar(lines[first + 7].slice(0, 10));
      if (!kind || ![2, 4].includes(dataType) || !Number.isInteger(count) || count < 2 || count > MAX_SAMPLES
          || ![0, 1].includes(spacing) || spacing === 1 && !(step > 0) || xCode !== (kind === 'waveform' ? 17 : 18)) {
        throw bad('UFF_PROFILE_UNSUPPORTED', 'Бодит хугацааны долгион, спектр эсвэл PSD бүхий UFF 58 профайл шаардана.', first + 6);
      }
      const xLabel = lines[first + 7].slice(47, 67).trim().toLowerCase();
      const uLabel = lines[first + 8].slice(47, 67).trim();
      const channel = lines[first].trim();
      const xUnit = kind === 'waveform' ? (xLabel === 'ms' ? 'ms' : 's') : (xLabel === 'khz' ? 'kHz' : 'Hz');
      const rows = function* () {
        yield { row: first + 1, fields: [kind === 'waveform' ? 'Time (' + xUnit + ')' : 'Frequency (' + xUnit + ')',
          (channel && channel !== 'NONE' ? channel : 'CH 1') + (uLabel && uLabel !== 'NONE' ? ' (' + uLabel + ')' : '')] };
        let i = 0, x;
        for (let index = first + 11; index < line; index++) {
          // Data values may be adjacent fixed-width fields with exponential signs.
          const row = lines[index];
          if (row.replace(numberPattern, '').trim()) throw bad('UFF_VALUE_INVALID', 'UFF 58 тоон мөрийг шалгана уу.', index + 1);
          for (const value of numberList(row)) {
            if (spacing === 0 && x === undefined) { x = value; continue; }
            if (i >= count) throw bad('UFF_COUNT_MISMATCH', 'UFF 58 дээжийн тоо толгойтой зөрсөн.', index + 1);
            yield { row: index + 1, fields: [spacing === 0 ? x : start + i * step, value] };
            x = undefined;
            i++;
          }
        }
        if (i !== count || x !== undefined) throw bad('UFF_COUNT_MISMATCH', 'UFF 58 дээжийн тоо толгойтой зөрсөн.', line + 1);
      };
      parts.push({ name: 'UFF 58 · ' + (parts.length + 1), rows,
        hint: { kind, layout: 'csv_simple', timeColumn: 0,
          declaredRateHz: kind === 'waveform' && spacing === 1 ? (xUnit === 'ms' ? 1000 : 1) / step : null,
          timeUnit: kind === 'waveform' ? xUnit : 's', frequencyUnit: kind === 'waveform' ? 'Hz' : xUnit,
          channels: [{ column: 1, axis: axis(scalar(functionRow.slice(51, 55))) }] } });
      if (parts.length > MAX_BATCH_ITEMS) throw bad('BATCH_LIMIT', 'UFF 58 файлд 256 хүртэл функц оруулна.');
      continue;
    }
    const format = lines[line + 1]?.trim().split(/\s+/)[0]?.toLowerCase();
    if (!format || format === '-1') continue;
    pending = { first: line + 2, format };
  }
  if (pending || !parts.length) throw bad('UFF_HEADER_INVALID', 'Бүрэн UFF Dataset 58 функц олдсонгүй.');
  return tableOf(parts);
}

function tagBlock(lines, start, separator) {
  const tags = new Map();
  let special = false;
  for (let i = start; i < lines.length; i++) {
    const [name, ...rest] = lines[i].split(separator);
    const tag = name.trim();
    if (tag === '***Start_Special***') special = true;
    if (tag === '***End_Special***') { special = false; continue; }
    if (special) continue;
    if (tag === '***End_of_Header***') return { tags, end: i };
    if (tag) tags.set(tag, rest);
  }
  throw bad('LVM_HEADER_INVALID', 'LVM-ийн толгой мөр төгсөөгүй байна.', start + 1);
}

export function openLvm(text) {
  const lines = text.split(/\r\n|\n|\r/);
  if (lines[0]?.trim() !== 'LabVIEW Measurement') throw bad('LVM_HEADER_INVALID', 'LabVIEW Measurement толгой мөр олдсонгүй.', 1);
  const separatorRow = lines.slice(1, 60).find(line => /^Separator[,\t]/.test(line));
  const separator = separatorRow?.includes('\t') ? '\t' : separatorRow?.split(',')[1]?.trim() === 'Comma' ? ',' : '\t';
  const head = tagBlock(lines, 1, separator);
  const mode = head.tags.get('X_Columns')?.[0]?.trim() ?? 'One';
  const absolute = head.tags.get('Time_Pref')?.[0]?.trim() === 'Absolute';
  if (!['One','Multi','No'].includes(mode)) throw bad('LVM_HEADER_INVALID', 'LVM X_Columns утгыг шалгана уу.');
  const parts = [];
  for (let start = head.end + 1; start < lines.length;) {
    if (!lines[start]?.trim()) { start++; continue; }
    const { tags, end } = tagBlock(lines, start, separator);
    const size = scalar(tags.get('Channels')?.[0] ?? '');
    const lengths = (tags.get('Samples') ?? []).map(scalar);
    if (!Number.isInteger(size) || size < 1 || size > 8 || lengths.length !== size
      || lengths.some(count => !Number.isInteger(count) || count < 1 || count > MAX_SAMPLES)) {
      throw bad('LVM_PROFILE_UNSUPPORTED', 'LVM сегментэд 1–8 суваг ба дээжийн тоо шаардана.', start + 1);
    }
    const headers = lines[end + 1]?.split(separator);
    const first = end + 2, last = first + Math.max(...lengths);
    if (!headers || last > lines.length || headers.length < (mode === 'Multi' ? 2*size : size + 1)) {
      throw bad('LVM_DATA_INVALID', 'LVM сегментийн багана, мөр дутуу байна.', end + 2);
    }
    for (let c = 0; c < size; c++) {
      const startX = scalar(tags.get('X0')?.[c] ?? '0'), delta = scalar(tags.get('Delta_X')?.[c] ?? '0');
      if (mode === 'No' && !(delta > 0)) throw bad('LVM_TIMEBASE_INVALID', 'X утгагүй LVM-д эерэг Delta_X шаардана.', start + 1);
      const x = mode === 'Multi' ? c*2 : 0, y = mode === 'Multi' ? c*2+1 : c+1;
      const dimension = tags.get('X_Dimension')?.[c]?.trim() || 'Time';
      if (dimension !== 'Time') throw bad('LVM_PROFILE_UNSUPPORTED', 'Энэ LVM профайл хугацааны тэнхлэгтэй байна.', start + 1);
      const name = 'LVM · ' + (parts.length + 1) + ' · ' + (headers[y]?.trim() || 'CH ' + (c+1));
      const rows = function* () {
        yield { row: end + 2, fields: ['Time (s)', headers[y]?.trim() || 'CH ' + (c+1)] };
        for (let row = first; row < first + lengths[c]; row++) {
          const cells = lines[row].split(separator);
          const rawX = mode === 'No' ? startX + (row - first) * delta : scalar(cells[x] ?? 'NaN');
          yield { row: row + 1, fields: [absolute ? rawX - 2082844800 : rawX, scalar(cells[y] ?? 'NaN')] };
        }
      };
      parts.push({ name, rows, hint: { kind: 'waveform', timeColumn: 0, timeUnit: absolute ? 'epoch' : 's', declaredRateHz: delta > 0 ? 1/delta : null } });
      if (parts.length > MAX_BATCH_ITEMS) throw bad('BATCH_LIMIT', 'LVM файлд 256 хүртэл сегмент-сувгийн бичлэг оруулна.');
    }
    start = last;
  }
  if (!parts.length) throw bad('LVM_DATA_INVALID', 'LVM сегмент олдсонгүй.');
  return tableOf(parts);
}
