import { SaxesParser } from 'saxes';
import { MAX_BATCH_ITEMS, MAX_COLUMNS, MAX_EXCEL_ROWS, TrialIssue } from './import-limits.js';
import { openZip, safePath } from './zip.js';

const decoder = new TextDecoder('utf-8', { fatal: true });
const issue = (detail, context) => new TrialIssue('XLSX_INVALID', detail, context);
const local = name => name.slice(name.lastIndexOf(':') + 1);

function xml() {
  const parser = new SaxesParser();
  parser.on('doctype', () => { throw issue('XLSX дотор XML DOCTYPE зөвшөөрөхгүй.'); });
  parser.on('error', () => { throw issue('XLSX-ийн XML бүтэц гэмтсэн байна.'); });
  return parser;
}
function decode(bytes) {
  try { return decoder.decode(bytes); }
  catch { throw issue('XLSX доторх XML UTF-8 кодлолтой байх ёстой.'); }
}
function tags(bytes, callback) {
  const parser = xml();
  parser.on('opentag', ({name, attributes}) => callback(local(name), attributes));
  parser.write(decode(bytes)).close();
}
const workbookPath = 'xl/workbook.xml';
const relPath = 'xl/_rels/workbook.xml.rels';
const stringsPath = 'xl/sharedStrings.xml';

export async function openWorkbook(file) {
  const zip = openZip(new Uint8Array(await file.arrayBuffer()), 1024, 192 * 1024 * 1024);
  const index = new Set(zip.entries.map(entry => entry.name));
  if (!index.has(workbookPath) || !index.has(relPath)) throw issue('XLSX ажлын номын бүтэц олдсонгүй.');
  const meta = zip.read([workbookPath, relPath]);
  const relations = new Map();
  tags(meta.get(relPath), (name, attr) => {
    if (name !== 'Relationship' || !attr.Type?.endsWith('/worksheet') || attr.TargetMode === 'External') return;
    const target = (attr.Target ?? '').replace(/^\//, '');
    const path = target.startsWith('xl/') ? target : 'xl/' + target;
    if (!safePath(path) || !index.has(path) || relations.has(attr.Id)) throw issue('XLSX хуудасны зам буруу байна.');
    relations.set(attr.Id, path);
  });
  const sheets = [];
  let date1904 = false;
  tags(meta.get(workbookPath), (name, attr) => {
    if (name === 'workbookPr') date1904 = ['true', '1'].includes(attr.date1904);
    if (name !== 'sheet') return;
    const id = Object.keys(attr).find(key => key.endsWith(':id'));
    const path = relations.get(attr[id]);
    if (path) sheets.push({ name: attr.name, path, hidden: attr.state === 'hidden' || attr.state === 'veryHidden' });
  });
  if (!sheets.length || sheets.length > MAX_BATCH_ITEMS || new Set(sheets.map(item => item.name)).size !== sheets.length) {
    throw issue('Хуудасгүй, давхар нэртэй эсвэл 256-аас олон хуудастай XLSX байна.');
  }
  let strings;
  function rows(name) {
    const path = sheets.find(item => item.name === name)?.path;
    if (!path) throw issue('Сонгосон XLSX хуудас олдсонгүй.', { path: name });
    if (!strings) strings = index.has(stringsPath) ? sharedStrings(zip.read([stringsPath]).get(stringsPath)) : [];
    return sheetRows(zip.read([path]).get(path), strings, name);
  }
  const info = sheets.find(item => item.name === 'DataInfo');
  if (info && index.has(info.path) && zip.entries.find(item => item.name===info.path).length <= 65_536) {
    const metadata = new Map();
    for (const record of rows(info.name)) metadata.set(record.fields[0]?.trim(), record.fields.slice(1));
    const source = metadata.get('File name')?.[0] ?? '';
    const rate = Number(metadata.get('Sample rate')?.[0]);
    if (/\.dxd$/i.test(source) && rate >= .05 && rate <= 1_000_000) {
      for (const sheet of sheets) {
        if (/^Data\d+(?:-\d+)?$/.test(sheet.name)) {
          sheet.hint = { kind: 'waveform', declaredRateHz: rate, analysisProfile: 'matlab-five-second-v1' };
          if (sheet.name.includes('-')) sheet.hidden = true;
        }
      }
    }
  }
  for (const sheet of sheets) if (['Events','DataInfo','Metadata','Evidence'].includes(sheet.name)) sheet.hidden = true;
  return { sheets, date1904, rows };
}

function sharedStrings(bytes) {
  const parser = xml(), items = [];
  let current = '', reading = false, phonetic = false;
  parser.on('opentag', ({name}) => {
    if (local(name) === 'si') current = '';
    if (local(name) === 'rPh') phonetic = true;
    if (local(name) === 't') reading = !phonetic;
  });
  parser.on('text', value => { if (reading) current += value; });
  parser.on('closetag', ({name}) => {
    if (local(name) === 't') reading = false;
    if (local(name) === 'rPh') phonetic = false;
    if (local(name) === 'si') items.push(current);
  });
  parser.write(decode(bytes)).close();
  return items;
}

function columnIndex(reference) {
  const match = /^([A-Z]{1,3})[1-9]\d*$/.exec(reference ?? '');
  if (!match) return null;
  return [...match[1]].reduce((index, char) => index * 26 + char.charCodeAt(0) - 64, 0) - 1;
}

function* sheetRows(bytes, strings, path) {
  const parser = xml();
  let row = 0, fields = null, column = 0, entry = null, part = null;
  const ready = [];
  parser.on('opentag', ({name, attributes}) => {
    switch (local(name)) {
      case 'row': {
        const index = attributes.r == null ? row + 1 : Number(attributes.r);
        if (!Number.isInteger(index) || index <= row || index > MAX_EXCEL_ROWS) throw issue('XLSX-ийн мөрийн дугаар зөрсөн байна.', { path, row: index });
        row = index;
        fields = [];
        column = 0;
        break;
      }
      case 'c':
        if (fields) {
          const address = columnIndex(attributes.r);
          if (attributes.r && address == null) throw issue('XLSX нүдний хаяг буруу байна.', { path, row });
          column = address ?? column;
          if (column < fields.length) throw issue('XLSX нүдний дараалал зөрсөн байна.', { path, row });
          entry = { kind: attributes.t, value: '', inline: '', formula: false, hasValue: false };
        }
        break;
      case 'v':
        if (entry) { part = 'value'; entry.hasValue = true; }
        break;
      case 't':
        if (entry?.kind === 'inlineStr') part = 'inline';
        break;
      case 'f':
        if (entry) entry.formula = true;
        break;
    }
  });
  parser.on('text', value => { if (entry && part) entry[part] += value; });
  parser.on('closetag', tag => {
    const name = local(tag.name);
    if (name === 'v' || name === 't') part = null;
    if (name === 'c' && entry) {
      let value = entry.value;
      if (entry.formula && (!entry.hasValue || !value.trim() || (entry.kind && entry.kind !== 'n'))) {
        value = '#FORMULA_WITHOUT_NUMERIC_CACHE';
      } else if (entry.kind === 's') {
        const index = /^\d+$/.test(value) ? Number(value) : -1;
        if (index < 0 || index >= strings.length) throw issue('XLSX-ийн текстэн нүдний лавлагаа зөрж байна.', { path, row });
        value = strings[index];
      } else if (entry.kind === 'inlineStr') value = entry.inline;
      else if (entry.kind === 'b' || entry.kind === 'e') value = '#NON_NUMERIC_CELL';
      if (column < MAX_COLUMNS) fields[column] = value;
      column++;
      entry = null;
    }
    if (name === 'row' && fields) {
      if (fields.some(value => value !== '')) ready.push({ row, fields });
      fields = null;
    }
  });
  const stream = new TextDecoder('utf-8', { fatal: true });
  for (let start = 0; start < bytes.length; start += 32_768) {
    let chunk;
    try { chunk = stream.decode(bytes.subarray(start, start + 32_768), { stream: true }); }
    catch { throw issue('XLSX доторх XML UTF-8 кодлолтой байх ёстой.', { path }); }
    parser.write(chunk);
    yield* ready;
    ready.length = 0;
  }
  try { stream.decode(); } catch { throw issue('XLSX доторх XML UTF-8 кодлолтой байх ёстой.', { path }); }
  parser.close();
}
