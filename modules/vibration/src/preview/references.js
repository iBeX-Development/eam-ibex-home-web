import { withoutFields } from './metadata.js';
import { ruleKey,validatePeriod } from './standard-assessment.js';
import { bindScope, changeStandard } from './standard-workflow.js';
import { bearingKey, readBearings } from './bearings.js';
import { catalogueRows, isV47Bearing, referenceCsv, v47Bearing, v47BearingSummaries } from './catalogue-v47.js';
import { fileDigest } from './import-batch.js';
import { extension } from './import-tables.js';
import { auditEntry as publishAudit, get, list, write, workspaceActor } from './store.js';

const fail = (mn, en) => new Error(mn + ' / ' + en);
const text = (value, max = 240) => (typeof value === 'string' ? value.trim() : '').slice(0, max);

const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const referenceOrder = (a, b) => b.createdAt.localeCompare(a.createdAt);
const statuses = { draft: ['review'], review: ['draft', 'active'], active: ['archived'], archived: [] };
function url(value) {
  if (!value) return '';
  try {
    const target = new URL(value);
    if (['http:', 'https:'].includes(target.protocol) && !target.username && !target.password) return target.href;
  } catch {}
  throw fail('Эхийн холбоос HTTP эсвэл HTTPS байна.', 'Enter an HTTP or HTTPS source URL.');
}

export async function referenceList(kind, status) {
  const local = (await list(kind)).filter(row => !status || row.status === status).sort(referenceOrder);
  if (kind !== 'bearings') return { items: local };
  const items = local.map(entry => ({ ...withoutFields(entry,'catalogue','rows'), rowCount: entry.rows.length,
    speedMin: entry.rows[0]?.rpm, speedMax: entry.rows.at(-1)?.rpm }));
  if (status && status !== 'active') return { items };
  try { return { items: [...await v47BearingSummaries(), ...items] }; }
  catch { return { items, catalogueUnavailable: true }; }
}

export async function bearingEntry(id) {
  return isV47Bearing(id) ? v47Bearing(id) : get('bearings', id);
}

export async function inspectBearingFile(file, mapping) {
  try { return await readBearings(file, mapping); }
  catch (problem) {
    if (!file?.size || file.size > 2 * 1024 * 1024 || extension(file.name) !== 'xlsx' || Object.keys(mapping).length
      || !problem.message.includes('Каталогийн мөр олдсонгүй.')) throw problem;
  }
  // The V47 importer also understands the manufacturer's native SKF workbook layout.
  const { parseBearingImport } = await import('./v47-catalogue/bearing-data.mjs');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let start = 0; start < bytes.length; start += 16384) binary += String.fromCharCode(...bytes.subarray(start, start + 16384));
  const models = await parseBearingImport({ filename: file.name, base64: btoa(binary), source: file.name.slice(0, 240) });
  return models.map(({ rows, ...catalogue }) => ({
    key: bearingKey(catalogue.manufacturer, catalogue.designation), brand: catalogue.manufacturer, model: catalogue.designation,
    limitRpm: catalogue.limiting_speed_rpm ?? null, catalogue, rows: catalogueRows(rows),
  }));
}
export async function writeReference(kind, id, action, body) {
  if (id && action === 'status') {
    const current = await get(kind, id);
    if (!current || !statuses[current.status].includes(body.status)) throw fail('Төлөвийн шилжилт буруу байна.', 'Invalid status transition.');
    if (kind === 'standards') return changeStandard(current,body);
    const time = now();
    const superseded = body.status === 'active' ? (await list(kind)).filter(item => item.key === current.key && item.status === 'active') : [];
    const next = { ...current, status: body.status, updatedAt: time,
      history: [...current.history, { status: body.status, time }] };
    await write([[kind, next], publishAudit(kind + '.' + next.status, id),
      ...superseded.flatMap(item => [[kind, { ...item, status: 'archived', updatedAt: time,
        history: [...item.history, { status: 'archived', time }] }], publishAudit(kind + '.archived', item.id)])]);
    return next;
  }
  if (id || action) throw fail('Үйлдэл олдсонгүй.', 'Unknown reference action.');
  if (kind === 'bearings') return saveBearings(body);
  return saveStandard(body);
}
async function saveBearings(body) {
  const file = body.get('file'), source = text(body.get('source'));
  if (!source) throw fail('Каталогийн эхийг оруулна уу.', 'Enter the catalogue source.');
  const sourceUrl = url(text(body.get('url'), 2000));
  let mapping;
  try { mapping = JSON.parse(body.get('mapping') || '{}'); } catch { throw fail('Багана зураглал буруу.', 'Invalid header mapping.'); }
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) throw fail('Багана зураглал буруу.', 'Invalid header mapping.');
  const groups = await inspectBearingFile(file, mapping);
  const sha256 = await fileDigest(file);
  const saved = await list('bearings');
  const createdAt = now();
  const next = [], duplicates = [];
  for (const group of groups) {
    const versions = saved.filter(item => item.key === group.key);
    const match = versions.find(item => item.sha256 === sha256 && item.source === source && item.url === sourceUrl
      && item.filename === file.name && JSON.stringify(item.rows) === JSON.stringify(group.rows));
    if (match) { duplicates.push(match); continue; }
    const version = 1 + Math.max(0, ...versions.map(item => item.version));
    next.push({ ...group, id: uid(), version, status: 'draft', source, sha256, url: sourceUrl, filename: file.name,
      createdAt, updatedAt: createdAt, history: [{ status: 'draft', time: createdAt }] });
  }
  if (next.length) await write([['sources', { id: sha256, blob: file }],
    ...next.flatMap(item => [['bearings', item], publishAudit('bearings.import', item.id)])]);
  return { items: next.concat(duplicates), duplicates: duplicates.length };
}
const allowedFileTypes = {
  pdf: 'application/pdf', png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', webp: 'image/webp',
  csv: 'text/csv', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
async function saveStandard(form) {
  const row = JSON.parse(form.get('metadata'));
  const entry = Object.fromEntries(['title', 'code', 'edition', 'clause', 'metric', 'unit', 'equipment', 'regime', 'band', 'rule', 'rights','publisher','replacesId','validFrom','validThrough']
    .map(key => [key, text(row[key], key === 'rule' ? 1000 : 240)]));
  validatePeriod(entry);
  entry.url = url(text(row.url, 2000));
  entry.applicability = await bindScope({...entry,applicability:row.applicability});
  if(entry.applicability) {
    const a=entry.applicability;
    Object.assign(entry,{metric:a.quantity,unit:a.unit,equipment:a.equipment,regime:a.regime,band:a.startHz+'–'+a.endHz+' Hz'});
  }
  if (['title', 'code', 'edition', 'clause', 'metric', 'unit', 'equipment', 'regime'].some(key => !entry[key])) {
    throw fail('Дугаар, хэвлэл, заалт, хэмжигдэхүүн, нэгж, төхөөрөмж, горимыг бөглөнө үү.', 'Complete the document identity and measurement scope.');
  }
  const file = form.get('file');
  let attachment = null;
  if (file?.size) {
    const mime = Object.hasOwn(allowedFileTypes, extension(file.name)) && allowedFileTypes[extension(file.name)];
    if (!mime || file.size > 20 * 1024 * 1024 || !entry.rights) {
      throw fail('Хавсралт 20 MiB хүртэл, зөвшөөрлийн үндэслэлтэй байна.', 'Use a supported attachment up to 20 MiB with a rights statement.');
    }
    attachment = { name: file.name, sha256: await fileDigest(file), mime };
  }
  if (!entry.url && !attachment) throw fail('Эхийн холбоос эсвэл зөвшөөрсөн хавсралт оруулна уу.', 'Add a source URL or authorized attachment.');
  const key = ruleKey(entry);
  const versions = (await list('standards')).filter(item => item.key === key);
  const {actorId,actor}=workspaceActor();
  if(entry.replacesId && !versions.some(item=>item.id===entry.replacesId && item.status==='active')) {
    throw fail('Зөвхөн ижил хүрээтэй идэвхтэй хувилбарыг орлуулна.','Only an active revision with the same scope may be replaced.');
  }
  const issued = versions.find(item => item.status!=='archived' && item.createdById===actorId && Object.entries(entry).every(([field, value]) => field === 'applicability' ? JSON.stringify(item[field] ?? null) === JSON.stringify(value) : item[field] === value)
    && (item.attachment?.sha256 ?? null) === (attachment?.sha256 ?? null));
  if (issued) return issued;
  const createdAt = now();
  const stored = { ...entry, schema:2,createdById:actorId,createdBy:actor,id: uid(), key, version: 1 + Math.max(0, ...versions.map(item => item.version)), attachment,
    status: 'draft', createdAt, updatedAt: createdAt, history: [{ status: 'draft', time: createdAt,actorId,actor }] };
  await write([['standards', stored], publishAudit('standards.create', stored.id),
    ...(attachment ? [['sources', { id: attachment.sha256, blob: file }]] : [])]);
  return stored;
}

export async function referenceFile(kind, id) {
  const row = await get(kind, id);
  const sha = kind === 'bearings' ? row?.sha256 : row?.attachment?.sha256;
  const stored = sha ? await get('sources', sha) : null;
  if (!stored) throw fail('Эх файл олдсонгүй.', 'Source file unavailable.');
  return kind === 'bearings' ? { blob: stored.blob, name: row.filename }
    : { blob: new Blob([stored.blob], { type: row.attachment.mime }), name: row.attachment.name };
}

export async function bearingReferenceFile(id) {
  const entry = await bearingEntry(id);
  if (!entry) throw fail('Холхивчны загвар олдсонгүй.', 'Bearing model unavailable.');
  return referenceCsv(entry);
}
