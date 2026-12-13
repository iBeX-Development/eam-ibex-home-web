import { MAX_FILE_BYTES, MAX_COLUMNS, MAX_SAMPLES, TrialIssue } from './import-limits.js';

export const TEXT_EXTENSIONS = ['csv', 'tsv', 'txt', 'asc', 'dat', 'log'];
export const TABLE_EXTENSIONS = [...TEXT_EXTENSIONS, 'xlsx', 'json', 'jsonl', 'ndjson', 'mat', 'lvm', 'uff', 'unv', 'npy', 'npz', 'wav', 'bin', 'raw'];
export const LAYOUTS = ['csv_no_header', 'csv_simple', 'csv_two_headers'];
export const DELIMITERS = [',', ';', '\t', 'space', 'fixed'];
export const KINDS = ['waveform', 'spectrum', 'psd', 'trend'];
export const TIME_UNITS = ['s', 'ms', 'iso', 'excel', 'excel1904', 'epoch'];
export const SIGNAL_UNITS = {
  'm/s²': ['acceleration', 'm/s²', 1], 'm/s^2': ['acceleration', 'm/s²', 1],
  g: ['acceleration', 'm/s²', 9.80665], 'mm/s': ['velocity', 'mm/s', 1],
  'm/s': ['velocity', 'mm/s', 1000], 'µm': ['displacement', 'µm', 1],
  um: ['displacement', 'µm', 1], mm: ['displacement', 'µm', 1000],
  '°C': ['temperature', '°C', 1], rpm: ['speed', 'rpm', 1], A: ['current', 'A', 1],
};
export const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
export const extension = (filename = '') => filename.includes('.') ? filename.toLowerCase().split('.').at(-1) : '';
const fileType = file => extension(file.name) || 'csv';
const issue = (code, detail, context) => new TrialIssue(code, detail, context);

export function numericCell(cell, decimalMark = '.') {
  if (typeof cell === 'number') return cell;
  if (typeof cell !== 'string') return NaN;
  const text = cell.trim();
  if (decimalMark === ',' && text.includes('.')) return NaN;
  const value = decimalMark === ',' ? text.replace(',', '.') : text;
  return decimal.test(value) ? Number(value) : NaN;
}

function decode(bytes, preview) {
  let encoding = 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes, { stream: preview });
    if (text.includes('\u0000')) throw new Error('binary');
    return text;
  } catch { throw issue('TEXT_ENCODING_INVALID', 'UTF-8 эсвэл BOM-той UTF-16 текстэн файл сонгоно уу.'); }
}

export function* delimitedRows(text, delimiter, widths = []) {
  if (delimiter === 'space' || delimiter === 'fixed') {
    if (delimiter === 'fixed' && (!Array.isArray(widths) || !widths.length || widths.length > MAX_COLUMNS
      || widths.some(width => !Number.isInteger(width) || width < 1 || width > 4096))) {
      throw issue('COLUMN_MAPPING', 'Тогтсон өргөнтэй баганын өргөнийг бичнэ үү.');
    }
    const lines = /[^\r\n]*(?:\r\n|\r|\n|$)/g;
    let row = 0, match;
    while ((match = lines.exec(text)) && match[0]) {
      row++;
      const line = match[0].replace(/\r?\n$|\r$/, '');
      if (!line.trim()) continue;
      if (delimiter === 'space') yield { row, fields: line.trim().split(/\s+/) };
      else {
        let offset = 0;
        const fields = widths.map(width => {
          const field = line.slice(offset, offset + width);
          offset += width;
          return field;
        });
        if (line.slice(offset).trim()) throw issue('FIXED_WIDTH_MISMATCH', 'Мөрийн өргөн сонгосон баганаас их байна.', { row });
        yield { row, fields };
      }
    }
    return;
  }
  let fields = [], value = '', quoted = false, closed = false, row = 1, firstLine = 1;
  for (let i = 0; i <= text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === undefined) throw issue('CSV_FORMAT_INVALID', 'Текстийн хашилт хаагдаагүй байна.', { row });
      if (char === '"' && text[i + 1] === '"') { value += char; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else {
        value += char;
        if (char === '\n' || (char === '\r' && text[i + 1] !== '\n')) row++;
      }
    } else if (char === delimiter || char === '\r' || char === '\n' || char === undefined) {
      fields.push(value);
      if (fields.length > MAX_COLUMNS) throw issue('COLUMN_LIMIT', 'Хүснэгт 256 хүртэл баганатай байна.', { row });
      value = '';
      closed = false;
      if (char !== delimiter) {
        if (fields.length > 1 || fields[0].trim()) yield { fields, row: firstLine };
        if (char === '\r' && text[i + 1] === '\n') i++;
        fields = [];
        firstLine = ++row;
      }
    } else if (char === '"' && !value && !closed) {
      quoted = true;
    } else {
      if (closed && !/\s/.test(char)) throw issue('CSV_FORMAT_INVALID', 'Хашилтын дараах баганыг шалгана уу.', { row });
      value += char;
    }
  }
}

function jsonTable(text, kind) {
  try {
    if (kind !== 'json') {
      let keys;
      const rows = function* () {
        const lines = /[^\r\n]*(?:\r\n|\r|\n|$)/g;
        let row = 0, match;
        while ((match = lines.exec(text)) && match[0]) {
          row++;
          if (!match[0].trim()) continue;
          try {
            const item = JSON.parse(match[0]);
            if (!item || Array.isArray(item) || typeof item !== 'object') throw new Error();
            yield { row: row + 1, fields: keys.map(key => Object.hasOwn(item, key) ? item[key] : '') };
          } catch { throw issue('JSON_ROW_INVALID', 'NDJSON-ийн мөр JSON объект байх ёстой.', { row }); }
        }
      };
      const first = text.trimStart().split(/\r\n|\r|\n/, 1)[0];
      const item = JSON.parse(first);
      if (!item || Array.isArray(item) || typeof item !== 'object') throw new Error();
      keys = Object.keys(item);
      if (!keys.length || keys.length > MAX_COLUMNS) throw new Error();
      return { rows: function* () { yield { row: 1, fields: keys }; yield* rows(); }, metadata: {} };
    }
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed.columns) || !parsed.columns.length || parsed.columns.length > MAX_COLUMNS
      || !parsed.columns.every(name => typeof name === 'string' && name.length <= 256)
      || !Array.isArray(parsed.rows) || parsed.rows.length > MAX_SAMPLES) throw new Error();
    return {
      rows: function* () {
        yield { row: 1, fields: parsed.columns };
        for (const [i, values] of parsed.rows.entries()) {
          if (!Array.isArray(values) || values.length !== parsed.columns.length) {
            throw issue('JSON_ROW_INVALID', 'JSON мөрийн баганын тоо зөрж байна.', { row: i + 2 });
          }
          yield { row: i + 2, fields: values };
        }
      },
      metadata: parsed.metadata && typeof parsed.metadata === 'object' ? parsed.metadata : {},
    };
  } catch {
    throw issue('JSON_FORMAT_INVALID', 'JSON-д columns ба rows, NDJSON-д мөр бүрд объект оруулна уу.');
  }
}

const head = (rows, maximum = 7) => {
  const preview = [];
  for (const row of rows) {
    preview.push(row);
    if (preview.length === maximum) break;
  }
  return preview;
};

function detectDelimiter(text, kind) {
  if (kind === 'tsv') return '\t';
  const sample = text.split(/\r\n|\r|\n/, 8).filter(line => line.trim());
  if (sample.some(line => line.includes('\t'))) return '\t';
  if (sample.some(line => line.includes(';'))) {
    let widths = [];
    try { widths = head(delimitedRows(sample.join('\n'), ';')).map(row => row.fields.length); } catch { /* preview may end mid-record */ }
    if (widths.filter(count => count > 1).length >= Math.min(2, sample.length)) return ';';
  }
  if (sample[0]?.includes(',') || kind === 'csv') return ',';
  return 'space';
}

const norm = value => String(value ?? '').trim();
function inferredUnit(value) {
  const name = norm(value).replaceAll('μ', 'µ');
  if (Object.hasOwn(SIGNAL_UNITS, name)) return name;
  if (/m[ _/]s(?:\^?2|²)|m_s2|m\s*\/\s*s\^?2/i.test(name)) return 'm/s²';
  if (/mm[ _/]s\b/i.test(name)) return 'mm/s';
  if (/m[ _/]s\b/i.test(name)) return 'm/s';
  if (/(?:[\s_[(]|^)g(?:[\s\])]|$)/i.test(name)) return 'g';
  if (/(?:[\s_[(]|^)(µm|um)(?:[\s\])]|$)/i.test(name)) return 'µm';
  if (/°c\b/i.test(name)) return '°C';
  return '';
}
const clockName = /^(?:time\b|time_|t$|timestamp|date|хугацаа|огноо)/iu;
const frequencyName = /^(?:frequency|freq\b|freq_|f_hz|hz$|давтамж)/iu;
const rpmName = /(?:^|[\s_(])rpm(?:$|[\s_)\]])/i;
const indexName = /^(?:sample index|sample_index|index|sample$|дээж)/iu;
const layoutCount = layout => LAYOUTS.indexOf(layout);

function suggest(preview, delimiter, metadata, known) {
  const names = (preview[0]?.fields ?? []).map(norm);
  const second = (preview[1]?.fields ?? []).map(norm);
  let decimalMark = preview.some(line => line.fields.filter(x => typeof x === 'string').some(x => /^-?\d+,\d+(?:[eE][+-]?\d+)?$/.test(x.trim())))
    ? ',' : '.';
  if (delimiter === ',') decimalMark = '.';
  const noHeader = names.length > 0 && names.every(name => Number.isFinite(numericCell(name, decimalMark)));
  const unitsRow = !noHeader && second.filter(Boolean).length > 0 && second.filter(Boolean)
    .every(value => ['s', 'ms', 'hz', 'khz', 'rpm'].includes(value.toLowerCase()) || !!inferredUnit(value));
  const layout = known?.layout ?? (noHeader ? 'csv_no_header' : unitsRow ? 'csv_two_headers' : 'csv_simple');
  const start = layoutCount(layout);
  const headers = start === 0 ? names.map((_, i) => 'CH ' + (i + 1)) : names;
  const frequency = headers.findIndex(name => frequencyName.test(name));
  const time = headers.findIndex(name => clockName.test(name));
  const sampleIndex = headers.findIndex(name => indexName.test(name));
  const speedColumn = headers.findIndex(name => rpmName.test(name));
  const kind = known?.kind ?? (frequency >= 0
    ? (headers.some(x => /\bpsd\b|power spectral|density/i.test(x)) || second.some(x => /²\s*\/\s*Hz/i.test(x)) ? 'psd' : 'spectrum')
    : headers.some(x => /\brms\b|temperature|\btrend\b/i.test(x)) ? 'trend' : speedColumn >= 0 && headers.length === 2 && time >= 0 ? 'rpm' : 'waveform');
  const timeColumn = known?.timeColumn !== undefined ? known.timeColumn
    : frequency >= 0 ? frequency : time >= 0 ? time : sampleIndex >= 0 ? sampleIndex : null;
  let timeUnit = 's';
  if (timeColumn != null && (second[timeColumn]?.toLowerCase() === 'ms' || /(?:^|[_ ([\\/])ms(?:$|[ )\]_])/i.test(headers[timeColumn]))) timeUnit = 'ms';
  if (timeColumn != null && /^\d{4}-\d{2}-\d{2}/.test(norm(preview[start]?.fields[timeColumn]))) timeUnit = 'iso';
  if (metadata.date1904 && kind === 'trend' && timeUnit !== 'iso' && timeColumn != null && /\bdate\b/.test(headers[timeColumn].toLowerCase())) timeUnit = 'excel1904';
  const explicitRate = [known?.declaredRateHz, metadata.sampleRateHz].find(x => Number.isFinite(x) && x > 0);
  const excluded = new Set([timeColumn, speedColumn]);
  const columns = known?.channels?.map(item => item.column)
    ?? (kind === 'rpm' ? [speedColumn] : headers.flatMap((_, i) => excluded.has(i) ? [] : [i]).slice(0, 8));
  const channels = columns.map(column => {
    const hint = known?.channels?.find(item => item.column === column);
    return { column, name: hint?.name ?? headers[column] ?? '', axis: hint?.axis ?? '',
      unit: hint?.unit ?? ((unitsRow ? inferredUnit(second[column]) : '') || inferredUnit(headers[column])),
      ...(hint?.gain != null ? { gain: hint.gain, offset: hint.offset ?? 0 } : {}) };
  });
  const scaleText = headers.concat(second).join(' ');
  const amplitudeScale = kind === 'psd' ? 'density'
    : /\b(?:pk.p[k]?|peak.to.peak)\b/i.test(scaleText) ? 'peak-to-peak'
      : /\brms\b/i.test(scaleText) ? 'RMS' : /\bpeak\b/i.test(scaleText) ? 'peak' : '';
  return { kind, delimiter, decimalMark, layout, timeColumn, speedColumn: kind === 'rpm' || speedColumn < 0 ? null : speedColumn,
    timeUnit: known?.timeUnit ?? timeUnit, declaredRateHz: explicitRate ?? null,
    rpm: Number.isFinite(metadata.rpm) && metadata.rpm > 0 ? metadata.rpm : null, xMode: sampleIndex >= 0 && timeColumn === sampleIndex ? 'index' : timeColumn == null ? 'implicit' : 'column',
    frequencyUnit: known?.frequencyUnit ?? (/\bkhz\b/i.test((headers[frequency] ?? '') + ' ' + (second[frequency] ?? '')) ? 'kHz' : 'Hz'),
    amplitudeScale, densityBasis: /\/\s*kHz\b/i.test(scaleText) ? 'kHz' : 'Hz', channels, analysisProfile: known?.analysisProfile ?? null, requiresCalibration: !!metadata.requiresCalibration };
}

export async function openTable(file, settings = {}, forPreview = false) {
  if (!(file instanceof Blob) || !file.size || file.size > MAX_FILE_BYTES) {
    throw issue('FILE_TOO_LARGE', 'Хоосон бус, 128 MiB хүртэлх эх файл сонгоно уу.');
  }
  const format = settings.format ?? fileType(file);
  if (!TABLE_EXTENSIONS.includes(format)) throw issue('UNSUPPORTED_FILE', 'Энэ форматад баталгаажсан уншигч эсвэл хөрвүүлэлт шаардлагатай.');
  if (format === 'xlsx') {
    const { openWorkbook } = await import('./xlsx-import.js');
    const workbook = await openWorkbook(file);
    return { format, sheets: workbook.sheets, metadata: { date1904: workbook.date1904 },
      rows: (sheet) => workbook.rows(sheet) };
  }
  if (format === 'mat') {
    const { openMat } = await import('./mat-import.js');
    return { ...await openMat(file), format };
  }
  if (format === 'npy' || format === 'npz') {
    const { openNumpy } = await import('./numpy-import.js');
    return { ...await openNumpy(file, format), format };
  }
  if (['lvm', 'uff', 'unv'].includes(format)) {
    const { openUff, openLvm } = await import('./instrument-text.js');
    const text = decode(new Uint8Array(await file.arrayBuffer()), false);
    return { ...(format === 'lvm' ? openLvm(text) : openUff(text)), format };
  }
  if (['wav','raw','bin'].includes(format)) {
    const { openWave, openBinary } = await import('./binary-import.js');
    return { ...await (format === 'wav' ? openWave(file) : openBinary(file, settings)), format };
  }
  const simple = TEXT_EXTENSIONS.includes(format);
  const prefix = forPreview && simple && file.size > 65_536;
  let text = decode(new Uint8Array(await (prefix ? file.slice(0, 65_536) : file).arrayBuffer()), prefix);
  if (prefix) {
    const end = Math.max(text.lastIndexOf('\r'), text.lastIndexOf('\n'));
    if (end >= 0) text = text.slice(0, end);
  }
  if (!simple) {
    const data = jsonTable(text, format);
    return { ...data, format, sheets: [] };
  }
  const delimiter = settings.delimiter ?? detectDelimiter(text, format);
  return { format, delimiter, sheets: [], metadata: {}, rows: () => delimitedRows(text, delimiter, settings.widths) };
}

export async function inspectTable(file, settings = {}, known = null) {
  const table = await openTable(file, settings, true);
  const sheets = table.sheets.length ? table.sheets.map(sheet => sheet.name) : [null];
  const items = [];
  for (const sheet of settings.sheet != null ? [settings.sheet] : sheets) {
    try {
      const rows = table.rows(sheet);
      const preview = head((function* () {
        for (const line of rows) {
          if (line.row >= (settings.firstRow || 1) && line.row <= (settings.lastRow || Infinity)) yield line;
        }
      })());
      if (!preview.length) throw issue('NO_ROWS', 'Унших тоон мөр олдсонгүй.', { path: sheet });
      const hint = table.sheets.find(item => item.name === sheet)?.hint;
      const mapping = suggest(preview, table.delimiter ?? ',', table.metadata, { ...hint, ...known });
      if (table.decimalMark) mapping.decimalMark = table.decimalMark;
      const headerCount = layoutCount(settings.layout ?? mapping.layout);
      const header = preview[0].fields.map((value, i) => headerCount > 0 ? norm(value) || 'CH ' + (i + 1) : 'CH ' + (i + 1));
      items.push({ sheet, mapping: { ...mapping, sheet, ...(settings.raw ? { raw: settings.raw } : {}) }, header, preview,
        hidden: table.sheets.find(item => item.name === sheet)?.hidden ?? false });
    } catch (error) {
      items.push({ sheet, error: { code: error.code, detail: error.detail ?? error.message, row: error.row, path: sheet } });
    }
  }
  return { format: table.format, items };
}
