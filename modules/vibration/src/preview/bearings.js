import { extension, numericCell, openTable } from './import-tables.js';

export const frequencyNames = ['fi', 'fe', 'ftf', 'bsf', 'bpfi', 'bpfo', 'bdf'];
export const rings = ['inner', 'outer'];
export const frequencyColumns = rings.flatMap(ring => frequencyNames.map(name => ring + '_' + name + '_hz'));
const required = ['manufacturer', 'designation', 'speed_rpm'];
export const bearingHeaders = [...required, ...frequencyColumns, 'limiting_speed_rpm', 'source_sheet', 'source_row'];
const text = value => String(value ?? '').trim().replace(/\s+/g, ' ');
const parseOptional = value => !text(value) || /^(n\.?a\.?|null)$/i.test(text(value)) ? null : numericCell(value);
export const bearingKey = (brand, model) => JSON.stringify([brand.toLowerCase(), model.toLowerCase()]);

export async function readBearings(file, mapping = {}) {
  if (!file || file.size > 2 * 1024 * 1024 || !['xlsx', 'csv'].includes(extension(file.name))) {
    throw new Error('2 MiB хүртэлх CSV эсвэл XLSX сонгоно уу. / Select a CSV or XLSX up to 2 MiB.');
  }
  const table = await openTable(file);
  const sheets = table.sheets.length ? table.sheets.filter(sheet => !sheet.hidden).map(sheet => sheet.name) : [null];
  const groups = new Map();
  let checkedRows = 0;
  for (const sheet of sheets) {
    const rows = table.rows(sheet);
    const header = rows.next().value?.fields;
    if (!header) continue;
    const columns = header.map(value => {
      const name = text(value).toLowerCase();
      return mapping[name] ?? name;
    });
    if (!required.every(key => columns.includes(key)) || !frequencyColumns.some(key => columns.includes(key))) continue;
    if (new Set(columns.filter(Boolean)).size !== columns.filter(Boolean).length) {
      throw new Error((sheet || 'CSV') + ' · Давхардсан багана / Duplicate column.');
    }
    for (const { fields, row } of rows) {
      if (!fields.some(value => text(value))) continue;
      if (++checkedRows > 20_000) throw new Error('20 000 мөр хүртэл. / Limit 20,000 rows.');
      const cell = key => fields[columns.indexOf(key)];
      const brand = text(cell('manufacturer')), model = text(cell('designation'));
      const rpm = numericCell(cell('speed_rpm'));
      const limitRpm = parseOptional(cell('limiting_speed_rpm'));
      const frequencies = Object.fromEntries(rings.map(ring => [ring, Object.fromEntries(frequencyNames.map(name =>
        [name, parseOptional(cell(ring + '_' + name + '_hz'))]))]));
      const values = Object.values(frequencies).flatMap(Object.values);
      const location = (sheet || 'CSV') + ' · ' + row;
      if (!brand || brand.length > 100 || !model || model.length > 160 || !validRpm(rpm)
        || (limitRpm != null && !validRpm(limitRpm)) || values.some(value => value != null && !(value >= 0 && Number.isFinite(value)))
        || !values.some(value => value > 0)) throw new Error(location + ' · Брэнд, загвар, RPM эсвэл Гц утгыг шалгана уу. / Check brand, model, RPM or Hz.');
      const key = bearingKey(brand, model);
      if (!groups.has(key)) groups.set(key, { key, brand, model, limitRpm: null, rows: new Map() });
      const group = groups.get(key);
      if (group.rows.has(rpm) || (limitRpm && group.limitRpm && limitRpm !== group.limitRpm)) {
        throw new Error(location + ' · Загварын RPM мөр давхардсан эсвэл хурдны хязгаар зөрсөн. / Duplicate RPM or conflicting speed limit.');
      }
      group.limitRpm ??= limitRpm;
      group.rows.set(rpm, { rpm, frequencies, sheet: (sheet || text(cell('source_sheet')) || 'CSV').slice(0, 160),
        sourceRow: sheet ? row : (Number(cell('source_row')) > 0 && Number.isSafeInteger(Number(cell('source_row'))) ? Number(cell('source_row')) : row) });
    }
  }
  if (!groups.size) throw new Error('Каталогийн мөр олдсонгүй. Баганын нэрийг загвартай тулгана уу. / Check the template headers.');
  return [...groups.values()].map(group => ({ ...group, rows: [...group.rows.values()].sort((a, b) => a.rpm - b.rpm) }));
}

export const validRpm = value => Number.isFinite(value) && value > 0;
export function bearingAt(entry, rpm, ring) {
  if (!validRpm(rpm) || !rings.includes(ring)) return { issue: 'rpm' };
  if (entry.limitRpm != null && rpm > entry.limitRpm) return { issue: 'limit' };
  const row = entry.rows.find(candidate => candidate.rpm === rpm);
  if (!row) return { issue: 'missing' };
  const markers = frequencyNames.slice(2).map(name => ({ name: name.toUpperCase(), hz: row.frequencies[ring][name] })).filter(marker => marker.hz > 0);
  if (!markers.length) return { issue: 'ring' };
  return { markers, sheet: row.sheet, sourceRow: row.sourceRow };
}

// Keep only the selected manufacturer's row, never the whole RPM table.
export function bearingReference(entry, rpm, ring) {
  return { id: entry.id, name: entry.brand + ' ' + entry.model, version: entry.version, bundled: entry.bundled,
    source: entry.source, filename: entry.filename, sha256: entry.sha256, url: entry.url, rpm, ring,
    ...bearingAt(entry, rpm, ring) };
}

export function groupedReferences(entries, { min = 0, max, showShaft, showBearing, orders }) {
  const markers = new Map();
  for (const { rpm, bearing, label, color } of entries) {
    const shaft = showShaft && validRpm(rpm)
      ? Array.from({ length: orders }, (_, i) => ({ name: (i + 1) + '×', hz: (i + 1) * rpm / 60, kind: 'shaft' })) : [];
    const catalogue = showBearing ? (bearing?.markers ?? []).map(marker => ({ ...marker, kind: 'bearing' })) : [];
    for (const marker of [...shaft, ...catalogue]) {
      if (marker.hz < min || marker.hz > max) continue;
      const key = marker.hz.toPrecision(10);
      if (!markers.has(key)) markers.set(key, { ...marker, color, labels: new Set(), sources: new Set() });
      const group = markers.get(key);
      group.labels.add(marker.name);
      group.sources.add(label);
      if (marker.kind === 'bearing') group.kind = 'bearing';
    }
  }
  return [...markers.values()].sort((a, b) => a.hz - b.hz).map(group => ({
    ...group, label: [...group.labels].join(' / '), sources: [...group.sources].join(' · '),
  }));
}

// Missing speeds have no certified row. Offer only actual bounding rows for
// the selected ring, never a rounded RPM or extrapolation beyond the table.
export function nearbyReferenceSpeeds(entry,rpm,ring){
  if(!entry?.rows?.length||!validRpm(rpm)||!rings.includes(ring)||entry.status!=='active'||
    (entry.limitRpm!=null&&rpm>entry.limitRpm))return [];
  let lo=0,hi=Infinity;
  for(const r of entry.rows){
    if(r.rpm===rpm)return [];
    if(!validRpm(r.rpm)||(entry.limitRpm!=null&&r.rpm>entry.limitRpm))continue;
    if(!frequencyNames.slice(2).some(k=>r.frequencies?.[ring]?.[k]>0))continue;
    if(r.rpm<rpm)lo=Math.max(lo,r.rpm);
    if(r.rpm>rpm)hi=Math.min(hi,r.rpm);
  }
  return lo&&Number.isFinite(hi)?[lo,hi]:[];
}
