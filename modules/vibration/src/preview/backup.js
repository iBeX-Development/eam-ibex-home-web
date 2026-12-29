import { withoutFields } from './metadata.js';
import { canonicalJson } from './input-validation.js';
import { fileDigest } from './import-batch.js';
import { requireStorage } from './storage-budget.js';
import { auditEntry, snapshotRows, stores, write } from './store.js';

const magic = 'VIBDB1\n';
const maxManifest = 64 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const constructors = { Float64Array, Float32Array, Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array };
const fail = (code, mn, en) => Object.assign(new Error(mn + ' / ' + en), { code, status: 422 });
const invalid = () => fail('BACKUP_INVALID', 'Нөөцийн бүтэц эсвэл хэш зөрж байна.', 'The backup format or digest is invalid.');
const headerSize = magic.length + 4 + 64;

function encode(value, parts) {
  if (value instanceof Blob || value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    const type = value instanceof Blob ? 'Blob' : value.constructor.name;
    if (type !== 'Blob' && type !== 'ArrayBuffer' && !Object.hasOwn(constructors, type)) throw invalid();
    const blob = value instanceof Blob ? value : new Blob([value]);
    const index = parts.length;
    parts.push({ blob, type });
    return { $binary: index };
  }
  if (Array.isArray(value)) return value.map(item => encode(item, parts));
  if (value && typeof value === 'object') {
    const fields = Object.entries(value).map(([key, item]) => [key, encode(item, parts)]);
    return Object.hasOwn(value, '$binary') || Object.hasOwn(value, '$object') ? { $object: fields } : Object.fromEntries(fields);
  }
  return value;
}

function decode(value, parts) {
  if (Array.isArray(value)) return value.map(entry => decode(entry, parts));
  if (!value || typeof value !== 'object') return value;
  if (Object.hasOwn(value, '$binary')) {
    if (!Number.isSafeInteger(value.$binary) || !(value.$binary in parts)) throw invalid();
    return parts[value.$binary];
  }
  const entries = Object.hasOwn(value, '$object') ? value.$object : Object.entries(value);
  return Object.fromEntries(entries.map(([key, item]) => [key, decode(item, parts)]));
}

async function encodeRows(rows) {
  const parts = [];
  const data = encode(rows, parts);
  const bins = [];
  for (const { blob, type } of parts) bins.push({ type, mime: blob.type, size: blob.size, sha256: await fileDigest(blob) });
  return { data, bins, parts };
}

export async function createBackup() {
  const { data, bins, parts } = await encodeRows(await snapshotRows());
  const json = new Blob([JSON.stringify({ format: 1, createdAt: new Date().toISOString(), data, bins })]);
  if (json.size > maxManifest) throw fail('BACKUP_MANIFEST_LIMIT', 'Нөөцийн манифест хэт том байна.', 'The backup manifest is too large.');
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, json.size);
  const hash = await fileDigest(json);
  return new Blob([magic, size, encoder.encode(hash), json, ...parts.map(part => part.blob)], { type: 'application/octet-stream' });
}

async function parseBackup(file) {
  const header = new Uint8Array(await file.slice(0, headerSize).arrayBuffer());
  if (header.length !== headerSize || decoder.decode(header.subarray(0, magic.length)) !== magic) throw invalid();
  const length = new DataView(header.buffer).getUint32(magic.length);
  if (!length || length > maxManifest || headerSize + length > file.size) throw invalid();
  const json = file.slice(headerSize, headerSize + length);
  if (await fileDigest(json) !== decoder.decode(header.subarray(magic.length + 4))) throw invalid();
  const manifest = JSON.parse(await json.text());
  if (manifest.format !== 1 || !Array.isArray(manifest.bins)) throw invalid();
  let offset = headerSize + length;
  const parts = [];
  for (const { type, mime, size, sha256 } of manifest.bins) {
    if (!Number.isSafeInteger(size) || size < 0 || offset + size > file.size) throw invalid();
    const blob = file.slice(offset, offset + size, mime);
    if (await fileDigest(blob) !== sha256) throw invalid();
    if (type === 'Blob') parts.push(blob);
    else if (type === 'ArrayBuffer') parts.push(await blob.arrayBuffer());
    else {
      const typed = Object.hasOwn(constructors, type) && constructors[type];
      if (!typed || size % typed.BYTES_PER_ELEMENT) throw invalid();
      parts.push(new typed(await blob.arrayBuffer()));
    }
    offset += size;
  }
  if (offset !== file.size) throw invalid();
  const rows = decode(manifest.data, parts);
  if (!rows || typeof rows !== 'object' || Object.keys(rows).some(name => !stores.includes(name))) throw invalid();
  return { rows, createdAt: manifest.createdAt };
}

function assertRows(data) {
  const keys = {};
  for (const name of stores) {
    const collection = data[name] ?? [];
    if (!Array.isArray(collection) || collection.some(row => typeof row?.id !== 'string' || !row.id)) throw invalid();
    keys[name] = new Set(collection.map(row => row.id));
    if (keys[name].size !== collection.length) throw invalid();
  }
  const requireId = (name, id) => { if (!keys[name].has(id)) throw invalid(); };
  const revisions = new Map((data.revisions ?? []).map(row => [row.id, row]));
  function checkSignal(record, id, revisionId) {
    const signalId = record?.signalRevisionId ?? revisionId;
    requireId('signals', signalId);
    if (signalId === revisionId) return;
    const source = revisions.get(signalId);
    if (!source || source.recordId !== id || source.record?.sourceSha256 !== record.sourceSha256 ||
      source.record.signalRevisionId || revisions.get(revisionId)?.record?.signalRevisionId !== signalId) throw invalid();
  }
  for (const row of data.records ?? []) {
    requireId('sessions', row.sessionId);
    requireId('revisions', row.inputRevisionId);
    checkSignal(row, row.id, row.inputRevisionId);
    if (row.management && (!['active','archived','trash'].includes(row.management.state) ||
      !Number.isSafeInteger(row.management.sequence) || row.management.sequence < 1 ||
      typeof row.management.folder !== 'string' || row.management.folder.length > 100 ||
      (row.management.state === 'trash' && !['active','archived'].includes(row.management.priorState)))) throw invalid();
  }
  for (const row of data.revisions ?? []) {
    requireId('records', row.recordId);
    checkSignal(row.record, row.recordId, row.id);
    for (const ref of [row.record?.sourceSha256, row.record?.originalSource?.sha256, row.record?.speedSource?.sha256,
      row.record?.sourceArchive?.sha256, ...(row.record?.attachments ?? []).map(item => item.sha256)].filter(Boolean)) requireId('sources', ref);
  }
  for (const row of data.trainingLabels ?? []) {
    requireId('revisions', row.id);
    requireId('records', row.recordId);
  }
  for (const run of data.trainingRuns ?? []) {
    if (!Array.isArray(run.data?.inputs) || !Array.isArray(run.data.models) || !run.data.inputs.length ||
      run.data.split?.validation?.length !== run.data.inputs.length) throw invalid();
    if (!run.data.demo) for (const input of run.data.inputs) {
      requireId('records', input.id);
      requireId('revisions', input.revision);
    }
  }
  const models = new Map((data.trainingRuns ?? []).map(run => [run.id, run]));
  for (const d of data.modelDecisions ?? []) {
    const run = models.get(d.runId);
    if (!run || run.data.demo || d.hash !== run.hash || !run.data.models.some(m => m.id === d.model)
      || !['approved', 'revoked', 'rejected'].includes(d.state) || !Number.isSafeInteger(d.sequence)) throw invalid();
  }
  for (const row of data.runs ?? []) {
    for (const item of row.series ?? []) requireId('series', item.id);
    for (const id of row.inputRevisionIds ?? []) requireId('revisions', id);
  }
  for (const row of data.reviews ?? []) for (const id of row.analysisIds ?? []) requireId('runs', id);
  for (const row of data.reports ?? []) {
    for (const item of row.versions ?? []) for (const run of item.snapshot?.analyses ?? []) requireId('runs', run.id);
  }
  for (const row of data.calibrations ?? []) requireId('sources', row.certificate?.sha256);
}

async function sameRow(a, b) {
  const [left, right] = await Promise.all([encodeRows(a), encodeRows(b)]);
  return canonicalJson([left.data, left.bins]) === canonicalJson([right.data, right.bins]);
}

function recoveryRow(name, row) {
  if (name === 'reviews') {
    return withoutFields(row,'decisionIds','approvedKey');
  }
  if (['runs', 'jobs'].includes(name) && row.status === 'RUNNING' && row.type !== 'IMPORT' && row.leaseUntil) {
    return { ...row, leaseUntil: 1 };
  }
  if (name === 'experiments') {
    return { ...row, jobs: row.jobs?.map(job => {
      const attempt = job.attempts?.at(-1);
      return attempt?.state === 'RUNNING'
        ? { ...job, attempts: [...job.attempts.slice(0, -1), { ...attempt, leaseUntil: 1 }] } : job;
    }) };
  }
  return row;
}

export async function restoreBackup(file, apply = false) {
  if (!(file instanceof Blob)) throw invalid();
  let backup;
  try { backup = await parseBackup(file); }
  catch { throw invalid(); }
  const current = await snapshotRows();
  const entries = [], merged = {}, conflicts = [];
  let unchanged = 0;
  for (const name of stores) {
    const byId = new Map(current[name].map(row => [row.id, row]));
    const incoming = backup.rows[name] ?? [];
    if (!Array.isArray(incoming) || new Set(incoming.map(row => row?.id)).size !== incoming.length) throw invalid();
    for (const original of incoming) {
      if (typeof original?.id !== 'string' || !original.id) throw invalid();
      const row = recoveryRow(name, original);
      if (name === 'trainingRuns' && (!row.data || await fileDigest(new Blob([canonicalJson(row.data)])) !== row.hash)) throw invalid();
      if (name === 'sources' && (!(row.blob instanceof Blob) || await fileDigest(row.blob) !== row.id)) throw invalid();
      if (byId.has(row.id)) {
        if (await sameRow(recoveryRow(name, byId.get(row.id)), row)) unchanged++;
        else conflicts.push({ store: name, id: row.id });
      } else {
        entries.push([name, row]);
        byId.set(row.id, row);
      }
    }
    merged[name] = [...byId.values()];
  }
  assertRows(merged);
  if (apply && conflicts.length) throw fail('BACKUP_CONFLICT', 'Одоогийн сантай зөрсөн ID байна. Сэргээх үйлдэл хийгдээгүй.', 'Record IDs conflict with the current database. No restore was applied.');
  if (apply && entries.length) {
    let bytes = 0;
    for (const [, row] of entries) {
      const parts = [];
      bytes += new Blob([JSON.stringify(encode(row, parts))]).size + parts.reduce((total, part) => total + part.blob.size, 0);
    }
    await requireStorage(bytes);
    await write([...entries, auditEntry('backup.restore', backup.createdAt)]);
  }
  return { createdAt: backup.createdAt, newRows: entries.length, unchanged, conflicts, applied: apply };
}
