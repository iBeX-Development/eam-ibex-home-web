import { modulePath } from '../module-paths.js';
import { gunzipSync } from 'fflate';
import { bearingKey, frequencyNames, rings } from './bearings.js';

const root = modulePath('bearing-catalog/');
const prefix = 'v47-';
const mime = 'text/csv; charset=utf-8';
const missing = text => new Error(text);
const decoder = new TextDecoder();
let catalogueRequest;
let latestShard;

const metadataNumber = value => value != null && String(value).trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : null;

function sourceUrl(value) {
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {}
  return '';
}

async function fetchAsset(path) {
  const response = await fetch(root + path);
  if (!response.ok) throw missing('Холхивчны каталогийн өгөгдөл уншигдсангүй. / Could not load the bearing catalogue.');
  return response;
}

function catalogue() {
  if (!catalogueRequest) {
    catalogueRequest = fetchAsset('index.json').then(response => response.json()).then(index => {
      const models = new Map(index.models.map(model => [prefix + model.id, model]));
      return { models, summaries: [...models.values()].map(summary) };
    }).catch(error => { catalogueRequest = undefined; throw error; });
  }
  return catalogueRequest;
}

function summary(model) {
  return {
    id: prefix + model.id, key: bearingKey(model.manufacturer, model.designation),
    brand: model.manufacturer, model: model.designation, status: 'active', version: 47, bundled: true,
    rowCount: model.row_count, speedMin: metadataNumber(model.speed_min_rpm), speedStep: metadataNumber(model.speed_step_rpm), speedMax: metadataNumber(model.speed_max_rpm),
    limitRpm: metadataNumber(model.limiting_speed_rpm),
  };
}

function shardRows(shard) {
  if (latestShard?.shard === shard) return latestShard.payload;
  const state = { shard, payload: fetchAsset('shard-' + shard + '.bin').then(response => response.arrayBuffer()).then(buffer => {
    const bytes = new Uint8Array(buffer);
    return JSON.parse(decoder.decode(bytes[0] === 31 && bytes[1] === 139 ? gunzipSync(bytes) : bytes));
  }) };
  latestShard = state;
  state.payload.catch(() => { if (latestShard === state) latestShard = undefined; });
  return state.payload;
}

export const isV47Bearing = id => typeof id === 'string' && /^v47-\d+$/.test(id);
export const v47BearingSummaries = async () => (await catalogue()).summaries;

export function catalogueRows(rows) {
  return rows.map(row => ({
    rpm: row[0],
    frequencies: Object.fromEntries(rings.map((ring, index) => [ring, Object.fromEntries(
      frequencyNames.map((frequency, i) => [frequency, row[1 + index * frequencyNames.length + i]]),
    )])),
    sheet: row[15], sourceRow: Number(row[16]),
  }));
}

export async function v47Bearing(id) {
  const model = (await catalogue()).models.get(id);
  if (!model) return null;
  const source = (await shardRows(model.shard))[model.id];
  if (!Array.isArray(source) || source.length !== model.row_count) {
    throw missing('Холхивчны каталогийн RPM мөрийн тоо зөрүүтэй байна. / The bearing catalogue RPM rows are incomplete.');
  }
  return {
    ...summary(model), source: model.frequency_method, filename: model.source_workbook,
    sha256: model.source_workbook_sha256, url: sourceUrl(model.source_url),
    catalogue: { ...model, source_url: sourceUrl(model.source_url), calculator_url: sourceUrl(model.calculator_url) },
    rows: catalogueRows(source),
  };
}

export function referenceCsv(entry) {
  const header = ['manufacturer', 'designation', 'speed_rpm',
    ...rings.flatMap(ring => frequencyNames.map(name => ring + '_' + name + '_hz')), 'source_sheet', 'source_row'];
  const csv = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  const body = entry.rows.map(row => [entry.brand, entry.model, row.rpm,
    ...rings.flatMap(ring => frequencyNames.map(name => row.frequencies[ring][name])), row.sheet, row.sourceRow]
    .map(csv).join(','));
  const filename = [entry.brand, entry.model].join('_').replace(/[^\p{L}\p{N}_.-]+/gu, '_');
  return { name: filename + '_RPM.csv', blob: new Blob([header.join(',') + '\r\n', body.join('\r\n'), '\r\n'], { type: mime }) };
}
