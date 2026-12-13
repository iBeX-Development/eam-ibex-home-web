import { measurementProvenance } from './measurement-provenance.js';
import { requireStorage } from './storage-budget.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { MAX_BATCH_ITEMS, MAX_EXPANDED_BYTES, MAX_FILE_BYTES, TrialIssue } from './import-limits.js';
import { extension, TABLE_EXTENSIONS } from './import-tables.js';
import { acceptsMatBenchmarkCount, identifySource, isMatBenchmarkCohort, OTTAWA_ARCHIVE_BYTES } from '../research/source-selection.js';
import { get, serialize, update, write } from './store.js';
import { calculate } from './worker-client.js';
import { safePath } from './zip.js';

const problem = (code, detail, path) => ({ code, detail, path });
const mappedPaths = new Set(TABLE_EXTENSIONS);
const archives = new Set(['zip','gz','tgz','tar']);
const alwaysRetain = new Set(['pdf', 'docx', 'jpeg', 'jpg', 'png', 'webp', 'mp3', 'mp4']);
const formatHints = {
  xls: 'Excel-ээс XLSX эсвэл CSV болгож хадгална уу.',
  xlsm: 'Excel-ээс XLSX эсвэл CSV болгож хадгална уу.',
  xlsb: 'Excel-ээс XLSX эсвэл CSV болгож хадгална уу.',
  ods: 'Хүснэгтийг XLSX эсвэл CSV болгож хадгална уу.',
  tdms: 'NI сувгийн мета-өгөгдөл бүхий хөрвүүлэлт шаардлагатай.',
  tdm: 'TDM ба TDX файлыг хослуулж NI хэрэгслээс TDMS эсвэл CSV экспортлоно уу.',
  tdx: 'TDM ба TDX файлыг хослуулж NI хэрэгслээс TDMS эсвэл CSV экспортлоно уу.',
  rar: 'Архивыг задалж хавтас эсвэл ZIP-ээр сонгоно уу.',
  '7z': 'Архивыг задалж хавтас эсвэл ZIP-ээр сонгоно уу.',
};

export async function fileDigest(file) {
  const hasher = sha256.create();
  const reader = file.stream().getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return bytesToHex(hasher.digest());
      hasher.update(value);
    }
  } finally { reader.releaseLock(); }
}

export const readBatch = id => get('batches', id);
export const patchBatch = (id, mutator) => update('batches', id, mutator);
export async function fileFromSource(info) {
  const source = await get('sources', info.sha256);
  if (!source) throw new TrialIssue('SOURCE_MISSING', 'Хадгалсан эх файл олдсонгүй.');
  return new File([source.blob], info.name, { type: source.blob.type });
}

function dataHint(source) {
  if (source?.dataset === 'KAIST' && source.role === 'waveform') {
    return { declaredRateHz: 25600, layout: 'csv_simple', timeColumn: null, channels: ['X','Y','X','Y'].map((axis, column) => ({ column, axis, unit: 'g' })) };
  }
  if (source?.dataset === 'Ottawa' && source.trial) return { declaredRateHz: 200000 };
  if (source?.dataset === 'CWRU') {
    const rate = source.sampleRate ?? (source.member.startsWith('12000Hz/') ? 12000 : null);
    if (rate) return { declaredRateHz: rate };
  }
  if (source?.dataset === 'IMS') return { layout: 'csv_no_header', timeColumn: null };
  return null;
}

function issueOf(error, path) {
  return { code: error.code ?? 'IMPORT_FAILED', detail: error.detail ?? error.message, row: error.row, path: error.path ?? path };
}

export async function stageBatch(files, notify = () => {}) {
  if (!files.length || files.length > MAX_BATCH_ITEMS) throw new TrialIssue('BATCH_LIMIT', 'Нэг багцад 1–256 эх файл сонгоно уу.');
  const batch = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), rows: [], archives: [], experimentId: null };
  const names = new Set(), staged = new Set();
  let byteCount = 0, entries = 0;
  const entriesToSave = [];
  const profiles = new Map(), digests = new Map(), benchmarkFiles = new Set();
  async function prepareBenchmark(files) {
    if (!acceptsMatBenchmarkCount(files.length) || !files.every(file => extension(file.name) === 'mat' && file.size > 0 && file.size <= MAX_FILE_BYTES)) return;
    for (const file of files) digests.set(file, await fileDigest(file));
    if (isMatBenchmarkCohort(files.map(file => digests.get(file)))) {
      for (const file of files) benchmarkFiles.add(file);
    }
  }
  async function readProfiles(sources, prefix = '') {
    for (const { path, file } of sources) {
      if (file.name !== 'import-manifest.json') continue;
      try {
        if (file.size > 262_144) throw new Error('Манифест 256 KiB хүртэл байна.');
        const info = JSON.parse(await file.text());
        if (info.schemaVersion !== 1 || !Array.isArray(info.files) || info.files.length > MAX_BATCH_ITEMS) {
          throw new Error('Импортын манифестад schemaVersion 1 ба files жагсаалт шаардана.');
        }
        const binding = new Map();
        const directory = prefix + path.slice(0, Math.max(0, path.lastIndexOf('/') + 1));
        for (const entry of info.files) {
          if (!safePath(entry.path) || (entry.speedPath != null && !safePath(entry.speedPath))
            || (entry.sourcePath != null && !safePath(entry.sourcePath))
            || (entry.sha256 != null && !/^[a-f0-9]{64}$/.test(entry.sha256))) throw new Error('Манифестын эх зам эсвэл SHA-256 буруу.');
          const key = directory + entry.path;
          if (binding.has(key) || profiles.has(key)) throw new Error('Файлын зураглал давхардсан байна.');
          binding.set(key, { ...entry, speedPath: entry.speedPath ? directory + entry.speedPath : null,
            sourcePath: entry.sourcePath ? directory + entry.sourcePath : null });
        }
        for (const [path, entry] of binding) profiles.set(path, entry);
      } catch (error) {
        batch.rows.push({ id: crypto.randomUUID(), name: file.name, path: prefix + path, status: 'error', issue: issueOf(error, path) });
      }
    }
  }
  function stageBytes(item, file) {
    if (item.sha256 && !staged.has(item.sha256)) {
      staged.add(item.sha256);
      entriesToSave.push(['sources', { id: item.sha256, blob: file, createdAt: batch.createdAt }]);
    }
  }
  async function stage(file, path, parent = null) {
    const item = { id: crypto.randomUUID(), name: file.name, path, size: file.size, format: extension(file.name), parent, sha256: null };
    try {
      if (++entries > MAX_BATCH_ITEMS) throw new TrialIssue('BATCH_LIMIT', 'Задалсан файлыг оруулаад нэг багцад 256 хүртэл эх байна.');
      if (!safePath(path) || names.has(path)) throw new TrialIssue('PATH_INVALID', 'Давхардсан эсвэл хүчин төгөлдөр бус эх зам байна.');
      names.add(path);
      const candidate = !parent && item.format === 'zip' && file.size === OTTAWA_ARCHIVE_BYTES;
      if (!file.size || (file.size > MAX_FILE_BYTES && !candidate)) throw new TrialIssue('FILE_TOO_LARGE', 'Хоосон бус, 128 MiB хүртэлх файл сонгоно уу.');
      if (!candidate) byteCount += file.size;
      if (byteCount > MAX_EXPANDED_BYTES) throw new TrialIssue('BATCH_SIZE_LIMIT', 'Эх болон задалсан файлын нийлбэр 256 MiB хүртэл байна.');
      item.sha256 = digests.get(file) ?? await fileDigest(file);
      item.source = identifySource(item.sha256);
      const profile = profiles.get(path);
      if (profile?.sha256 && profile.sha256 !== item.sha256) throw new TrialIssue('SOURCE_HASH_MISMATCH', 'Эх файлын SHA-256 манифесттай таарахгүй.', { path });
      if (profile?.role === 'provenance') {
        batch.rows.push({ ...item, status: 'provenance' });
        stageBytes(item, file);
        return;
      }
      if (benchmarkFiles.has(file)) {
        batch.rows.push({ ...item, status: 'benchmark', referenceOnly: true });
        return;
      }
      if (candidate) {
        if (item.source?.role !== 'archive') throw new TrialIssue('UNVERIFIED_ARCHIVE', '128 MiB-ээс том ZIP-ийн Ottawa v1 эх хэш таарсангүй.');
        batch.rows.push({ ...item, status: 'benchmark', referenceOnly: true });
        return;
      }
      if (archives.has(item.format)) {
        if (parent) throw new TrialIssue('NESTED_ARCHIVE', 'Давхар архивыг тусад нь задалж оруулна уу.');
        const members = await calculate({ type: 'ARCHIVE', file });
        if (!members.length) throw new TrialIssue('ARCHIVE_EMPTY', 'Архив дотор файл байхгүй.');
        batch.archives.push(item);
        stageBytes(item, file);
        await readProfiles(members, path + '/');
        await prepareBenchmark(members.map(member => member.file));
        for (const member of members) {
          if (member.file.name !== 'import-manifest.json') await stage(member.file, path + '/' + member.path, item);
        }
        return;
      }
      if (alwaysRetain.has(item.format)) {
        batch.rows.push({ ...item, status: 'attachment' });
        stageBytes(item, file);
        return;
      }
      if (!mappedPaths.has(item.format) && item.source?.dataset !== 'IMS') {
        batch.rows.push({ ...item, status: item.source ? 'dataset' : 'unsupported',
          issue: problem('UNSUPPORTED_FILE', formatHints[item.format] ?? 'Баталгаажсан адаптер эсвэл CSV/XLSX экспорт шаардлагатай.', path) });
        if (item.source) stageBytes(item, file);
        return;
      }
      const options = item.source?.dataset === 'IMS' ? { format: 'txt' } : {};
      if (profile?.raw) { options.format = 'raw'; options.raw = profile.raw; }
      if (profile?.sheet != null) options.sheet = profile.sheet;
      if (profile?.delimiter != null) options.delimiter = profile.delimiter;
      const table = await calculate({ type: 'INSPECT', file, known: { ...dataHint(item.source), ...profile }, options });
      stageBytes(item, file);
      for (const [index, page] of table.items.entries()) {
        if (index && ++entries > MAX_BATCH_ITEMS) {
          batch.rows.push({ ...item, id: crypto.randomUUID(), status: 'error',
            issue: problem('BATCH_LIMIT', 'Хуудас бүрийг оруулаад нэг багцад 256 хүртэл оролт байна.', path) });
          break;
        }
        const mapping = page.mapping ? { ...page.mapping, channels: page.mapping.channels.filter(rule => rule != null), format: table.format,
          ...(profile?.amplitudeScale ? { amplitudeScale: profile.amplitudeScale } : {}),
          ...(profile?.calibrationRef ? { calibrationRef: profile.calibrationRef } : {}) } : null;
        batch.rows.push({ ...item, id: index ? crypto.randomUUID() : item.id, format: table.format,
          sheet: page.sheet, header: page.header, preview: page.preview, mapping, hidden: page.hidden,
          speedPath: profile?.speedPath ?? null, speedOffset: profile?.speedOffsetSeconds ?? null,
          originalPath: profile?.sourcePath ?? null, provenance: measurementProvenance(profile?.provenance, profile),
          status: page.error ? item.source ? 'dataset' : 'error' : 'pending', issue: page.error ?? null,
          include: !!mapping && !page.hidden && mapping.kind !== 'rpm' && !(item.source?.dataset==='Ottawa' && page.sheet==='Channel_2'),
        });
      }
    } catch (error) {
      if (item.source) stageBytes(item, file);
      batch.rows.push({ ...item, status: item.source ? 'dataset' : 'error', issue: issueOf(error, path) });
    }
  }
  await readProfiles(files.map(file => ({ path: file.webkitRelativePath || file.name, file })));
  await prepareBenchmark(files);
  for (const [index, file] of files.entries()) {
    notify(index + 1, files.length);
    if (file.name !== 'import-manifest.json') await stage(file, file.webkitRelativePath || file.name);
  }
  for (const row of batch.rows.filter(item => item.speedPath && item.mapping?.kind === 'waveform')) {
    const matches = batch.rows.filter(item => item.path === row.speedPath && item.mapping?.kind === 'rpm');
    if (matches.length === 1) row.speedId = matches[0].id;
    else {
      row.include = false;
      row.issue = problem('RPM_SOURCE_INVALID', 'Манифестад заасан RPM эхийг хослуулах зураглалаа шалгана уу.', row.speedPath);
    }
  }
  for (const row of batch.rows.filter(item => item.mapping && item.originalPath)) {
    const original = batch.rows.find(item => item.status === 'provenance' && item.path === row.originalPath);
    if (original) row.originalSource = { name: original.name, path: original.path, sha256: original.sha256 };
    else {
      row.include = false;
      row.issue = problem('ORIGINAL_SOURCE_MISSING', 'Манифестад заасан өөрчлөлтгүй эх файлаа багцад хавсаргана уу.', row.originalPath);
    }
  }
  if (!batch.rows.length) throw new TrialIssue('NO_IMPORT_ROWS', 'Багцад оруулах өгөгдлийн файл олдсонгүй.');
  await serialize(async () => {
    const newSources = [];
    for (const entry of entriesToSave) if (!(await get('sources', entry[1].id))) newSources.push(entry);
    await requireStorage(newSources.reduce((size, [, item]) => size + item.blob.size, 0));
    await write([...newSources, ['batches', batch]]);
  });
  return batch;
}
