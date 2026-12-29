import { checkedAssessment, previewAssessment, checkFrozen } from './standard-report.js';
import { withoutFields } from './metadata.js';
import { requireStorage } from './storage-budget.js';
import { measurementProvenance, referenceSha } from './measurement-provenance.js';
import { checkedIds, decisionEvidence, reviewEvidence } from './review-evidence.js';
import { assessmentStates, historicalEvidence, isConformance } from './standard-assessment.js';
import { canonicalJson, sameFingerprint, timestamp } from './input-validation.js';
import { linkRemeasure } from './remeasure.js';
import { calibrationApplies, calibrationRangeFlags } from './calibration.js';
import { version } from '../build-info.js';
import { advancedMethods, supportedMethods } from './advanced-dsp.js';
import { DEFAULT_BANDS, MAX_FILE_BYTES } from './dsp.js';
import { isMatlab, matlabIssue, recommendedProfile, requiresMeasuredRpm, dspProfileIssues, dspProfileName, V47_FFT, V47_MATLAB, isV47Profile } from './dsp-profiles.js';
import { isActive, requireActive, recordState, recordStates, selectionItem, manageMeasurements } from './measurement-management.js';
import { auditEntry as audit, countIndexed, datedPage, findIndexed, get, list, listIndexed, monitoringStore,
  requireWorkspaceRole, serialize, workspaceActor, write } from './store.js';
import { calculate } from './worker-client.js';
import { TABLE_EXTENSIONS, extension } from './import-tables.js';
import { fileDigest } from './import-batch.js';
import { inspectMigration } from './migration.js';
import { interpretation } from './v47-reference-comparison.js';
import { bearingMarkers, bearingHarmonicLimits, bearingFamilies } from './chart-harmonics.js';
import { bearingReference, validRpm } from './bearings.js';
import { bearingEntry, bearingReferenceFile, referenceList, writeReference, referenceFile } from './references.js';
import { reportAiAttachment, reportAiEvidence } from './report-ai.js';
import { operatingModeKey } from './migration-format.js';

import { catalog, points } from '../measurement-points.js';
import { norm, place } from './equipment.js';
import { createType, equipmentDirectory, equipmentPoints, moveAsset, registerAssets, saveModel, saveInstallation } from './equipment-registry.js';
const profiles = [
  { id: 'hann-welch-v1', version: 1, fftWindow: 'hann-symmetric', welchSamples: 4096 },
  { id: V47_FFT, version: 1, fftWindow: 'rectangular', welchSamples: 4096 },
  { id: V47_MATLAB, version: 1, fftWindow: 'rectangular', welchSamples: 4096 },
  { id: 'matlab-five-second-v1', legacy: true, version: 1, fftWindow: 'rectangular', welchSamples: 4096 },
].map(profile => ({ ...profile, name: dspProfileName(profile.id) }));

const allEquipment = async () => [...catalog, ...await list('equipment')];
const assetById = async id => catalog.find(item => item.id === id) ?? await get('equipment', id);
const pointById = async id => points.find(item => item.id === id) ?? await get('points', id);
async function classified(row) {
  const asset = await assetById(row.equipmentId);
  const edit = await get('taxonomy', row.id);
  return { ...row, manufacturer: edit?.manufacturer ?? row.manufacturer ?? asset?.manufacturer ?? '',
    model: edit?.model ?? row.model ?? asset?.model ?? '', classificationRevision: edit?.revision ?? 0 };
}
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const order = rows => rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
const failure = (message, code, status = 422) => Object.assign(new Error(message), { code, status });
const notFound = () => failure('Бүртгэл олдсонгүй.', 'NOT_FOUND', 404);
function checked(value) {
  if (!value) throw notFound();
  return value;
}
function filled(value, limit) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > limit) throw failure('Тэмдэглэсэн талбарыг зөв бөглөнө үү.', 'FIELD_REQUIRED');
  return text;
}
function page(rows, query) {
  const cursor = pageCursor(query);
  const previous = cursor && rows.findIndex(row => row.id === cursor[1]);
  const start = cursor ? Math.max(0, previous + 1) : Math.max(0, Number(query.get('cursor')) || 0);
  const limit = Math.max(1, Math.min(100, Number(query.get('limit')) || 50));
  const items = rows.slice(start, start + limit);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > start + limit && last ? JSON.stringify([last.createdAt ?? '', last.id]) : null };
}
function pageCursor(query) {
  try {
    const value = JSON.parse(query.get('cursor'));
    return Array.isArray(value) && value.length === 2 && value.every(entry => typeof entry === 'string') ? value : null;
  } catch {
    return null;
  }
}
function indexPage(store, query, match) {
  return datedPage(store, { cursor: pageCursor(query), limit: Math.max(1, Math.min(100, Number(query.get('limit')) || 50)), match });
}
async function sha256(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
}
const textBytes = value => new TextEncoder().encode(value);
const job = (id, type, resultId, issue = null) => {
  const time = now();
  return ['jobs', { id, type, resultId, status: issue ? 'FAILED' : 'SUCCEEDED', issue, createdAt: time, updatedAt: time }];
};
const analysisAttempts = new Map();
const analysisLeaseMilliseconds = 210_000;
const recoverableImportIssues = ['WORKER_INTERRUPTED', 'WORKER_TIMEOUT', 'NotReadableError', 'AbortError', 'STORAGE_CAPACITY'];

async function record(id, revision) {
  const current = checked(await get('records', id));
  if (!revision || revision === current.inputRevisionId) return classified(current);
  const chosen = checked(await get('revisions', revision));
  if (chosen.recordId !== id) throw notFound();
  return chosen.record;
}

async function createSession(pointId, body, key, persist = true) {
  const point = checked(await pointById(pointId));
  const measured = timestamp(body.measuredAt);
  if (!Number.isFinite(measured)) throw failure('Хэмжсэн огноо, цаг хүчинтэй байна уу. / Enter a valid measurement date and time.', 'INVALID_TIMESTAMP');
  const identity = [pointId, body];
  const fingerprint = canonicalJson(identity);
  if (key) {
    const existing = await findIndexed('sessions', 'byRequest', key);
    if (existing) {
      if (!sameFingerprint(existing.fingerprint, identity)) throw failure('Сессийн ижил түлхүүрт өөр өгөгдөл ирлээ. / The session key has different input.', 'IDEMPOTENCY_MISMATCH', 409);
      return existing;
    }
  }
  const task = body.remeasureId ? await remeasureTask(body.remeasureId) : null;
  if (task && !task.targets.some(target => target.pointId === pointId)) {
    throw failure('Даалгаварт заасан хэмжилтийн цэгийг сонгоно уу.', 'REMEASURE_POINT_MISMATCH');
  }
  if (body.remeasureTargetId && !task?.targets.some(target => target.id === body.remeasureTargetId && target.pointId === pointId && !target.recordId)) {
    throw failure('Дахин хэмжих нээлттэй зорилтыг сонгоно уу. / Choose an open repeat-measurement target.', 'REMEASURE_TARGET_MISMATCH');
  }
  const session = { id: uid(), pointId, equipmentId: point.equipmentId, name: filled(body.name, 160),
    measuredAt: new Date(measured).toISOString(), operatingMode: operatingModeKey(filled(body.operatingMode, 160)),
    loadCondition: body.loadCondition?.trim().slice(0, 160) || null, rpm: body.rpm ?? null,
    remeasureId: task?.id ?? null, remeasureTargetId: body.remeasureTargetId ?? null, requestKey: key ?? null, fingerprint, createdAt: now() };
  if (persist) await write([['sessions', session], audit('measurement.session', session.id)]);
  return session;
}

async function importFile(file, manifest, key, original = null, speedFile = null, migrationSession = null, sessionDraft = null) {
  const format = manifest.format ?? extension(file?.name);
  if (!(file instanceof Blob) || !file.name || !TABLE_EXTENSIONS.includes(format)) {
    throw failure('Дэмжигдсэн эх файлыг сонгоно уу.', 'UNSUPPORTED_FILE', 415);
  }
  if (file.size > MAX_FILE_BYTES || speedFile?.size > MAX_FILE_BYTES) {
    throw failure('Эх файл тус бүр 128 MiB хүртэл байна.', 'FILE_TOO_LARGE', 413);
  }
  measurementProvenance(manifest.provenance, manifest);
  const sourceSha256 = await fileDigest(file);
  if (manifest.legacy?.expectedSha256 && manifest.legacy.expectedSha256 !== sourceSha256) {
    throw failure('Эх файл шалгалтын дараа өөрчлөгдсөн байна. / The original file has changed since validation.', 'SOURCE_HASH_MISMATCH', 409);
  }
  const speedSha256 = speedFile ? await fileDigest(speedFile) : null;
  const identity = [sourceSha256, speedSha256, manifest, original?.inputRevisionId ?? null];
  if (sessionDraft) identity.push(sessionDraft);
  const fingerprint = canonicalJson(identity);
  const previous = key ? await findIndexed('imports', 'byRequest', key) : null;
  if (previous) {
    if (!sameFingerprint(previous.fingerprint, identity)) throw failure('Ижил түлхүүртэй импортын агуулга зөрлөө. / The import key has different input.', 'IDEMPOTENCY_MISMATCH', 409);
    if (previous.status === 'VALIDATING') return resumeImport(previous.id);
    if (previous.status !== 'REJECTED' || (!manifest.legacy && !manifest.iot)
      || !recoverableImportIssues.includes(previous.issue?.code)) return previous;
  }
  const stagedSession = sessionDraft
    ? await createSession(sessionDraft.pointId, sessionDraft.measurement, sessionDraft.key, false) : migrationSession;
  const savedSession = manifest.sessionId || stagedSession
    ? await get('sessions', manifest.sessionId || stagedSession.id) : null;
  const session = checked(savedSession ?? stagedSession);
  if (original && session.id !== original.sessionId) throw failure('Хэмжилтийн сесс өөрчлөгдөх боломжгүй. / The measurement session cannot change.', 'SESSION_MISMATCH');
  manifest = { ...manifest, sessionId: session.id };
  const priorAttempt = previous?.status === 'REJECTED' ? previous : null;
  const meta = { id: uid(), jobId: uid(), filename: file.name, sourceSha256, key: key ?? null, fingerprint };
  const pending = { id: meta.id, manifest, file, speedFile, speedSha256, originalRevisionId: original?.inputRevisionId ?? null,
    newSession: savedSession ? null : stagedSession };
  const timestamp = now();
  if (!manifest.legacy) {
    await requireStorage(file.size + (speedFile?.size ?? 0));
    await write([['imports', { ...meta, status: 'VALIDATING', recordId: null }],
      ['pendingImports', pending],
      ['jobs', { id: meta.jobId, type: 'IMPORT', resultId: null, importId: meta.id,
        status: 'RUNNING', createdAt: timestamp, updatedAt: timestamp }]]);
  }
  return completeImport(meta, pending, session, original, priorAttempt);
}

async function completeImport(meta, pending, session, original, priorAttempt = null) {
  const { file, manifest: supplied, speedFile, speedSha256 } = pending;
  const point = checked(await pointById(session.pointId));
  const asset = checked(await assetById(session.equipmentId));
  const sensorId = supplied.sensorId?.trim().slice(0, 160) || point.sensorLabel || null;
  const registered = supplied.calibrationId ? await get('calibrations', supplied.calibrationId) : null;
  const calibration = calibrationApplies(registered, point.id, sensorId, session.measuredAt) ? registered : null;
  const manifest = calibration ? { ...supplied, calibrationRef: calibration.number } : supplied;
  const { sourceSha256 } = meta;
  const finish = [['pendingImports', { id: meta.id }, 'delete'],
    ...(priorAttempt ? [['imports', { ...priorAttempt, key: null }]] : [])];
  let result;
  try {
    result = await calculate({ type: 'IMPORT', file, manifest, sessionRpm: session.rpm, speedFile });
  } catch (error) {
    const issue = { code: typeof error.code === 'string' ? error.code : error.name || 'IMPORT_FAILED', detail: error.message || error.name || 'Боловсруулалт тасалдлаа.', row: error.row, path: error.path, channelRef: error.channelRef };
    const state = { ...meta, issue, status: 'REJECTED', recordId: null };
    await write([['imports', state], job(meta.jobId, 'IMPORT', null, issue), audit('measurement.rejected', meta.id), ...finish]);
    return state;
  }
  const inputRevisionId = uid();
  const channels = result.channels.map(channel => withoutFields(channel,'signal'));
  const qualityFlags = [...result.flags, ...(result.kind === 'waveform' ? calibrationRangeFlags(result.channels, calibration) : [])];
  const synthetic = sourceSha256 === referenceSha || manifest.iot?.synthetic;
  if(Array.isArray(manifest.iot?.flags) && manifest.iot.flags.length){
    qualityFlags.push({code:'IOT_QUALITY',detail:'IoT · '+manifest.iot.flags.slice(0,10).join(', ')});
  }
  const item = {
    id: original?.id ?? uid(), createdAt: original?.createdAt ?? now(),
    inputRevisionId, version: (original?.version ?? 0) + 1, sessionId: session.id, sessionName: session.name,
    pointId: point.id, pointCode: point.code, pointName: point.name, equipmentId: asset.id, equipmentCode: asset.code,
    equipmentLocation: original?.equipmentLocation ?? place(asset),
    bearingSuggestion: original ? original.bearingSuggestion : (point.bearingId ? { id: point.bearingId, name: point.bearingName } : null),
    equipmentName: asset.name, manufacturer: asset.manufacturer, model: asset.model, equipmentCategory: asset.categoryCode, measuredAt: session.measuredAt, operatingMode: session.operatingMode, loadCondition: session.loadCondition,
    sampleCount: result.sampleCount, sampleRate: result.sampleRate, rpm: manifest.iot?.measuredRpm ?? result.rpm, rpmSource: manifest.iot?.rpmSource ?? result.rpmSource,
    signalKind: result.kind, sourceFormat: result.format, amplitudeScale: result.scale, timeOrigin: result.timeOrigin,
    sourcePath: manifest.sourcePath ?? file.name, sheet: manifest.sheet ?? null, importBatchId: manifest.importBatchId ?? null,
    sourceDataset: manifest.sourceDataset ?? null, sourceArchive: manifest.sourceArchive ?? null,
    originalSource: manifest.originalSource ?? null, legacy: original?.legacy ?? manifest.legacy ?? null,
    ...measurementProvenance(manifest.provenance, manifest, original?.manifest?.provenance, original),
    speedSource: speedSha256 ? { sha256: speedSha256, filename: speedFile.name } : null,
    attachments: Array.isArray(manifest.attachments) ? manifest.attachments : [],
    qualityStatus: synthetic || qualityFlags.length ? 'limited' : result.quality,
    qualityNote: synthetic ? 'Нийлэг жишиг дохио. Талбайн хэмжилт, калибровк, баталгаажсан гэмтлийн шошго байхгүй.' : null,
    flags: qualityFlags, allowedAnalyses: result.methods, uniformRanges: result.ranges, manifest,
    shaftName: point.shaftName, shaftId: point.shaftId, sensorLabel: point.sensorLabel,
    sensorId, calibration,
    sensorMount: manifest.sensorMount?.trim().slice(0, 160) || null,
    calibrationRef: manifest.calibrationRef?.trim().slice(0, 160) || null, filename: file.name, sourceSha256, bytes: file.size,
    channels, channelIds: channels.map(channel => channel.id),
  };
  const state = { ...meta, status: 'READY', recordId: item.id, issue: null };
  const entries = [
    ['records', original?.management ? { ...item, management: original.management } : item],
    ['revisions', { id: inputRevisionId, recordId: item.id, record: item }],
    ['signals', { id: inputRevisionId, time: result.time, speedTrace: result.speedTrace, channels: result.channels }],
    ['imports', state], job(meta.jobId, 'IMPORT', item.id), audit('measurement.import', item.id, item.inputRevisionId), ...finish,
    ...(pending.newSession ? [['sessions', pending.newSession], audit('measurement.session', pending.newSession.id)] : []),
  ];
  if (session.remeasureId && !original) {
    entries.push(['remeasure', linkRemeasure(await remeasureTask(session.remeasureId), item, session.remeasureTargetId)]);
  }
  if (!(await get('sources', sourceSha256))) entries.push(['sources', { id: sourceSha256, blob: file, createdAt: now() }]);
  if (speedSha256 && !(await get('sources', speedSha256))) entries.push(['sources', { id: speedSha256, blob: speedFile, createdAt: now() }]);
  const bytes = new Set([result.time.buffer, result.speedTrace?.buffer, ...result.channels.map(channel => channel.signal.buffer)]);
  const signalBytes = [...bytes].reduce((size, buffer) => size + (buffer?.byteLength ?? 0), 0);
  const newSourceBytes = entries.filter(([kind]) => kind === 'sources').reduce((size, [, source]) => size + source.blob.size, 0);
  try {
    await requireStorage(signalBytes + newSourceBytes);
    await write(entries);
    return state;
  } catch (error) {
    if (error.name !== 'QuotaExceededError') throw error;
    const issue = { code: 'STORAGE_CAPACITY', detail: 'Браузерт эх файл ба боловсруулсан цувааг хадгалах зай хүрсэнгүй. / Insufficient storage for the original and processed measurement.' };
    const rejected = { ...meta, issue, status: 'REJECTED', recordId: null };
    await write([['imports', rejected], job(meta.jobId, 'IMPORT', null, issue), audit('measurement.rejected', meta.id), ...finish]);
    return rejected;
  }
}

async function resumeImport(id) {
  const meta = checked(await get('imports', id));
  if (meta.status !== 'VALIDATING') return meta;
  const pending = checked(await get('pendingImports', id));
  const session = checked(await get('sessions', pending.manifest.sessionId) ?? pending.newSession);
  const prior = pending.originalRevisionId ? checked(await get('revisions', pending.originalRevisionId)) : null;
  const original = prior ? requireActive(await record(prior.recordId)) : null;
  if (original && original.inputRevisionId !== pending.originalRevisionId) {
    const issue = { code: 'REVISION_CHANGED', detail: 'Хэмжилтийн хувилбар өөрчлөгдсөн. Одоогийн хувилбарыг нээнэ үү.' };
    const rejected = { ...meta, status: 'REJECTED', issue };
    await write([['imports', rejected], job(meta.jobId, 'IMPORT', null, issue),
      ['pendingImports', { id }, 'delete'], audit('measurement.rejected', id)]);
    return rejected;
  }
  return completeImport(meta, pending, session, original);
}

async function runAnalysis(body, previousRun = null) {
  const bands = body.bands ?? DEFAULT_BANDS;
  if (!Array.isArray(bands) || bands.length > 8 || bands.some(pair => !Array.isArray(pair)
    || pair.length !== 2 || !pair.every(Number.isFinite) || pair[0] < 0 || pair[0] >= pair[1])) {
    throw failure('PSD зурвасын доод, дээд хязгаарыг шалгана уу.', 'INVALID_PSD_BANDS');
  }
  const channelIds = checkedIds(body.channelIds, { code: 'ANALYSIS_INPUT_INVALID' });
  const inputRevisionIds = [...new Set(body.inputRevisionIds ?? [])];
  const methods = ['waveform', 'fft', 'psd', 'spectrum', 'imported_psd', 'trend', ...advancedMethods].filter(method => body.methods?.includes(method));
  const envelopeBand = body.advanced?.envelopeBand ?? null;
  if (envelopeBand != null && (!Array.isArray(envelopeBand) || envelopeBand.length !== 2
    || !envelopeBand.every(Number.isFinite) || envelopeBand[0] < 0 || envelopeBand[0] >= envelopeBand[1])) {
    throw failure('Дугтуйн зурвасын хязгаарыг шалгана уу. / Enter a valid envelope filter band.', 'ENVELOPE_BAND');
  }
  const profile = profiles.find(value => value.id === body.profileId);
  if (!profile || !methods.length || !inputRevisionIds.length || inputRevisionIds.length > 6 || channelIds.length > 6) {
    throw failure('Хэмжилт болон DSP профайлаа сонгоно уу.', 'ANALYSIS_INPUT_INVALID');
  }
  const revisions = await Promise.all(inputRevisionIds.map(id => get('revisions', id)));
  const details = revisions.map(item => checked(item).record);
  await Promise.all(details.map(async reading => {
    const latest = requireActive(checked(await get('records', reading.id)));
    if (!previousRun && (latest.pointId !== reading.pointId || latest.equipmentId !== reading.equipmentId)) {
      throw failure('Хэмжилтийн цэг өөрчлөгдсөн. Дахин сонгоно уу. / The measurement point changed. Select the measurement again.', 'REVISION_CHANGED', 412);
    }
  }));
  const channels = [];
  const inputs = [];
  const speedSettings = body.speedSettings ?? [];
  if (body.commonRpm != null && !validRpm(body.commonRpm)) throw failure('Нийтлэг RPM 0-ээс их байна.', 'INVALID_RPM');
  if (!Array.isArray(speedSettings) || speedSettings.length > 6) throw failure('Цувааны тохиргоо буруу байна.', 'INVALID_RPM');
  const bearingUsed = new Map();
  const ranges = body.ranges ?? [];
  for (const channelId of channelIds) {
    const matching = details.filter(item => item.channelIds.includes(channelId));
    if (matching.length !== 1) throw failure('Сувгийн хэмжилтийн хувилбарыг тодорхой сонгоно уу. / Select one input revision for each channel.', 'ANALYSIS_INPUT_INVALID');
    const [reading] = matching;
    const signal = checked(await get('signals', reading.signalRevisionId ?? reading.inputRevisionId));
    const channel = checked(signal.channels.find(c => c.id === channelId));
    const range = ranges.find(r => r.channelId === channelId);
    const first = range?.firstSample ?? 0;
    const count = range?.sampleCount ?? reading.sampleCount;
    const direct = reading.signalKind && reading.signalKind !== 'waveform';
    if (isMatlab(profile.id) && methods.includes('fft')) {
      const issue = (first!==0 || count!==reading.sampleCount) ? 'MATLAB_FULL_RECORD_REQUIRED' : matlabIssue(reading);
      if (issue) throw failure(dspProfileIssues[issue].join(' / '), issue);
    }
    if (isV47Profile(profile.id) && methods.includes('fft') && (first !== 0 || count !== reading.sampleCount)) {
      throw failure(dspProfileIssues.V47_FULL_RECORD_REQUIRED.join(' / '), 'V47_FULL_RECORD_REQUIRED');
    }
    if (methods.some(method => !supportedMethods(reading).includes(method))) {
      throw failure('Сонгосон цуваанд хүссэн шинжилгээ хийх нөхцөл хангагдаагүй. / The selected series do not support the requested analysis.', 'INCOMPATIBLE_SIGNAL_TYPE');
    }
    if (!Number.isInteger(first) || !Number.isInteger(count) || first < 0 || count < (direct ? 1 : 16) || first + count > reading.sampleCount) {
      throw failure('Дээжийн муж хэмжилтийн хүрээнээс хэтэрсэн байна.', 'RANGE_OUT_OF_BOUNDS');
    }
    if (!direct && methods.some(method => method !== 'waveform') && !reading.uniformRanges.some(r =>
      r.firstSample <= first && r.firstSample + r.sampleCount >= first + count)) {
      throw failure('FFT/PSD-д жигд түүвэрлэлтийн муж сонгоно уу.', 'UNIFORM_SEGMENT_REQUIRED');
    }
    const setting = speedSettings.find(row => row.channelId === channelId);
    if (setting?.rpm != null && !validRpm(setting.rpm)) throw failure('Цувааны RPM 0-ээс их байна.', 'INVALID_RPM');
    const rpm = setting?.rpm ?? body.commonRpm ?? (reading.rpm > 0 ? reading.rpm : null);
    if (requiresMeasuredRpm(profile.id,setting?.bearingId) && !validRpm(rpm)) {
      throw failure(dspProfileIssues.V47_RPM_REQUIRED.join(' / '), 'V47_RPM_REQUIRED');
    }
    const rpmSource = setting?.rpm != null ? 'channel_override' : body.commonRpm != null ? 'common_override' : reading.rpmSource;
    let bearing = null;
    if (setting?.bearingId) {
      if (!bearingUsed.has(setting.bearingId)) bearingUsed.set(setting.bearingId, await bearingEntry(setting.bearingId));
      const entry = bearingUsed.get(setting.bearingId);
      if (!entry || entry.status !== 'active') throw failure('Холхивчийн идэвхтэй хувилбар сонгоно уу.', 'BEARING_RELEASE_UNAVAILABLE');
      if (setting.referenceRpm != null && !validRpm(setting.referenceRpm)) throw failure('Лавлах RPM 0-ээс их байна.', 'INVALID_RPM');
      const referenceRpm = setting.referenceRpm ?? rpm;
      bearing = bearingReference(entry, referenceRpm, setting.ring);
    }
    const harmonicsAvailable = validRpm(rpm) && (setting?.rpm != null || body.commonRpm != null || reading.allowedAnalyses.includes('harmonics') || direct);
    inputs.push({ channelId, values: channel.signal.subarray(first, first + count), time: signal.time.subarray(first, first + count),
      rate: reading.sampleRate, unit: channel.unit, scale: reading.amplitudeScale, rpm, harmonics: harmonicsAvailable,
      timeOrigin: reading.timeOrigin, speedTrace: methods.includes('order') ? signal.speedTrace?.subarray(first, first + count) : null });
    channels.push({
      id: channelId, name: channel.name, axis: channel.axis, unit: channel.unit, quantity: channel.quantity,
      revisionId: reading.inputRevisionId, recordId: reading.id, sessionName: reading.sessionName, measuredAt: reading.measuredAt,
      sampleRate: reading.sampleRate, sampleCount: reading.sampleCount, rpm, rpmSource, measuredRpm: reading.rpm, harmonicsAvailable, bearing, version: reading.version,
      qualityStatus: reading.qualityStatus, flags: reading.flags, signalKind: reading.signalKind, amplitudeScale: reading.amplitudeScale, equipmentCode: reading.equipmentCode, equipmentName: reading.equipmentName,
      pointId: reading.pointId, equipmentId: reading.equipmentId, pointCode: reading.pointCode, pointName: reading.pointName,
      equipmentLocation: reading.equipmentLocation, bearingSuggestion: reading.bearingSuggestion,
      equipmentCategory: reading.equipmentCategory, operatingMode: reading.operatingMode, loadCondition: reading.loadCondition,
      calibrationRef: reading.calibrationRef, calibration: reading.calibration,
      synthetic: reading.sourceSha256 === referenceSha || !!reading.manifest?.iot?.synthetic, sourceDataset: reading.sourceDataset ?? null, sensorId: reading.sensorId, sourceColumn: channel.sourceColumn,
      shaftId: reading.shaftId ?? (await pointById(reading.pointId))?.shaftId, shaftName: reading.shaftName, filename: reading.filename, sourceSha256: reading.sourceSha256,
    });
  }
  const fields = [['unit', 'нэгж'], ['quantity', 'хэмжигдэхүүн'], ['shaftId', 'лавлах гол'], ['amplitudeScale', 'амплитудын масштаб']];
  const mismatches = fields.filter(([field]) => new Set(channels.map(channel => channel[field] ?? null)).size > 1).map(([, label]) => label);
  if (mismatches.length) {
    throw failure('Харьцуулалтад зөрсөн талбар: ' + mismatches.join(', ') + '. Ижил хэмжигдэхүүн, нэгж, голтой сувгуудыг сонгоно уу.', 'INCOMPATIBLE_COMPARISON');
  }
  const id = previousRun?.id ?? uid(), jobId = previousRun?.jobId ?? uid();
  const attemptId = uid(), createdAt = previousRun?.createdAt ?? now();
  const attempt = { id: attemptId, number: (previousRun?.attempts?.length ?? 0) + 1, startedAt: now(),
    status: 'RUNNING', leaseUntil: Date.now() + analysisLeaseMilliseconds };
  const attempts = [...(previousRun?.attempts ?? []).map(item => item.status === 'RUNNING'
    ? { ...item, status: 'FAILED', endedAt: now(), issue: { code: 'WORKER_INTERRUPTED' } } : item), attempt];
  const run = { id, jobId, methods, ranges, bands, channels, channelIds, inputRevisionIds,
    profileId: profile.id, profileName: profile.name, profileVersion: profile.version, createdAt,
    status: 'RUNNING', commonRpm: body.commonRpm ?? null, speedSettings, issue: null, series: [], evidence: [],
    request: body, attempts, leaseUntil: attempt.leaseUntil };
  await write([['runs', run], ['jobs', { id: jobId, type: 'ANALYSIS', resultId: id, createdAt, updatedAt: now(),
    status: 'RUNNING', leaseUntil: attempt.leaseUntil }], audit(previousRun ? 'analysis.retry' : 'analysis.create', id, attempt.id)]);
  const controller = new AbortController();
  const promise = completeAnalysis(run, { type: 'ANALYSIS', inputs, methods, bands, profileId: profile.id, advanced: { envelopeBand } }, controller);
  analysisAttempts.set(jobId, { controller, promise, attemptId });
  void promise.then(() => {
    if (analysisAttempts.get(jobId)?.attemptId === attemptId) analysisAttempts.delete(jobId);
  }, () => {
    if (analysisAttempts.get(jobId)?.attemptId === attemptId) analysisAttempts.delete(jobId);
  });
  return { id, jobId };
}

async function completeAnalysis(run, message, controller) {
  let computed, issue;
  try {
    computed = await calculate(message, { signal: controller.signal });
    const bytes = computed.series.reduce((size, series) => size + series.values.byteLength + (series.axis?.byteLength ?? 0), 0);
    await requireStorage(bytes);
  } catch (error) {
    issue = { code: error.code ?? 'DSP_ERROR', detail: error.message };
  }
  return serialize(async () => {
    const latest = await get('runs', run.id);
    if (latest?.status !== 'RUNNING' || latest.attempts.at(-1)?.id !== run.attempts.at(-1).id) return latest;
    const complete = async (problem = null) => {
      const status = problem ? 'FAILED' : 'SUCCEEDED';
      const endedAt = now();
      const series = problem ? [] : computed.series;
      const finished = { ...latest, status, issue: problem, leaseUntil: null,
        attempts: latest.attempts.map((attempt, index) => index === latest.attempts.length - 1
          ? { ...attempt, status, issue: problem, endedAt } : attempt),
        series: series.map(item => withoutFields(item,'values','axis')),
        evidence: problem ? [] : computed.evidence.map(item => ({ ...item, analysisId: latest.id })) };
      await write([['runs', finished], ...series.map(item => ['series', { ...item, analysisId: latest.id,
        maximum: item.xUnit === 'Hz' ? vectorMaximum(item.values) : null }]),
        ['jobs', { id: latest.jobId, type: 'ANALYSIS', resultId: latest.id, status, issue: problem,
          createdAt: latest.createdAt, updatedAt: endedAt }], audit('analysis.' + status.toLowerCase(), latest.id, latest.attempts.at(-1).id)]);
      return finished;
    };
    try { return await complete(issue); }
    catch (problem) {
      if (issue || problem.name !== 'QuotaExceededError') throw problem;
      return complete({ code: 'STORAGE_CAPACITY', detail: 'Цувааг хадгалах зай хүрэлцэхгүй байна. / Insufficient space for the analysis series.' });
    }
  });
}

function analysisState(row) {
  if (row.status !== 'RUNNING' || !row.leaseUntil || row.leaseUntil > Date.now()) return row;
  return { ...row, status: 'FAILED', issue: { code: 'WORKER_INTERRUPTED',
    detail: 'Тооцоолол тасарсан. Ижил шинжилгээг дахин ажиллуулж болно. / The calculation was interrupted. You can retry it.' } };
}

async function changeAnalysis(id, action) {
  const run = checked(await get('runs', id));
  if (action === 'retry' && run.request && ['FAILED', 'CANCELED'].includes(analysisState(run).status)) return runAnalysis(run.request, run);
  if (action !== 'cancel' || run.status !== 'RUNNING') throw failure('Шинжилгээний одоогийн төлөвт энэ үйлдлийг хийх боломжгүй. / This action is unavailable in the current state.', 'ANALYSIS_STATE', 409);
  const endedAt = now();
  const canceled = { ...run, status: 'CANCELED', leaseUntil: null,
    attempts: run.attempts.map((attempt, index) => index === run.attempts.length - 1 ? { ...attempt, status: 'CANCELED', endedAt } : attempt) };
  await write([['runs', canceled], ['jobs', { id: run.jobId, type: 'ANALYSIS', resultId: run.id, status: 'CANCELED',
    createdAt: run.createdAt, updatedAt: endedAt }], audit('analysis.cancel', run.id, run.attempts.at(-1)?.id)]);
  analysisAttempts.get(run.jobId)?.controller.abort();
  return { id: run.id, jobId: run.jobId };
}

const vectorMaximum = values => values.reduce((max, value) => Math.max(max, value), 0);
const legacyMaxima = new Map();
function trimmedPlot(series, query, v47 = false) {
  const { values, axis, x0, step } = series;
  if (series.format === 'matrix') return { points: [], matrix: {
    values, times: series.times, frequencies: series.frequencies, settings: series.settings,
  } };
  const at = i => axis ? axis[i] : x0 + i * step;
  const seek = (bound, beyond) => {
    if (!Number.isFinite(bound)) return bound === Infinity || beyond && Number.isNaN(bound) ? values.length : 0;
    const tolerance = 16 * Number.EPSILON * Math.max(1, Math.abs(bound));
    const edge = bound + (beyond ? tolerance : -tolerance);
    let a = 0, b = values.length;
    while (a < b) {
      const m = Math.floor((a + b) / 2);
      if (at(m) < edge || (beyond && at(m) === edge)) a = m + 1;
      else b = m;
    }
    return a;
  };
  if (query.has('near') && Number.isFinite(Number(query.get('near'))) && values.length) {
    const target = Number(query.get('near'));
    const upper = Math.min(values.length - 1, seek(target, false));
    const lower = Math.max(0, upper - 1);
    const index = Math.abs(at(upper) - target) < Math.abs(at(lower) - target) ? upper : lower;
    return { points: [[at(index), values[index]]] };
  }
  const begin = query.has('start') ? seek(Number(query.get('start')), false) : 0;
  const end = query.has('end') ? seek(Number(query.get('end')), true) : values.length;
  const limit = Math.min(8000, Math.max(32, Number(query.get('limit')) || 8000));
  const size = Math.max(0, end - begin);
  const view = {};
  if (series.xUnit === 'Hz') {
    view.maximum = series.maximum ?? legacyMaxima.get(series.id);
    if (view.maximum == null) {
      view.maximum = vectorMaximum(values);
      if (legacyMaxima.size >= 128) legacyMaxima.delete(legacyMaxima.keys().next().value);
      legacyMaxima.set(series.id, view.maximum);
    }
    if (['fft', 'spectrum', 'envelope'].includes(series.method)) {
      const low = query.has('viewLow') ? Number(query.get('viewLow')) : -Infinity;
      const high = query.has('viewHigh') ? Number(query.get('viewHigh')) : Infinity;
      const viewFirst = seek(low, false), viewEnd = seek(high, true);
      view.viewMaximum = viewEnd > viewFirst ? (!viewFirst && viewEnd === values.length
        ? view.maximum : vectorMaximum(values.subarray(viewFirst, viewEnd))) : null;
      const first = Math.max(1, viewFirst);
      const last = Math.min(values.length - 1, seek(high, true));
      const peaks = [];
      const peakLimit = v47 ? 12 : 6;
      for (let i = first; i < last; i++) {
        const value = values[i];
        const left = values[i - 1], right = values[i + 1];
        if (!(value > right && (v47 ? value > left : value >= left))
          || (peaks.length === peakLimit && value <= peaks.at(-1).value)) continue;
        peaks.push({ id: series.id + '-' + i, method: series.method, channelId: series.channelId,
          unit: series.yUnit, frequency: at(i), value });
        peaks.sort((a, b) => b.value - a.value);
        if (peaks.length > peakLimit) peaks.pop();
      }
      view.peaks = peaks;
    }
  }
  if (size <= limit) return { ...view, points: Array.from({ length: size }, (_, i) => [at(begin + i), values[begin + i]]) };
  const data = [[at(begin), values[begin]]];
  const bins = Math.floor((limit - 2) / 2);
  for (let bucket = 0; bucket < bins; bucket++) {
    const from = begin + 1 + Math.floor((size - 2) * bucket / bins);
    const to = begin + 1 + Math.floor((size - 2) * (bucket + 1) / bins);
    let min = from, max = from;
    for (let i = from + 1; i < to; i++) {
      if (values[i] < values[min]) min = i;
      if (values[i] > values[max]) max = i;
    }
    for (const i of [...new Set([min, max])].sort((a, b) => a - b)) data.push([at(i), values[i]]);
  }
  data.push([at(end - 1), values[end - 1]]);
  return { ...view, points: data };
}

async function analysisRuns(ids) {
  const runs = (await Promise.all(checkedIds(ids, { code: 'INVALID_ANALYSIS_IDS' }).map(id => get('runs', id)))).map(checked);
  if (runs.some(run => run.status !== 'SUCCEEDED')) {
    throw failure('Дууссан шинжилгээг сонгоно уу. / Select completed analyses.', 'ANALYSIS_UNAVAILABLE');
  }
  return runs;
}
async function createReview(body) {
  const analyses = await analysisRuns(body.analysisIds);
  const evidenceIds = reviewEvidence(analyses, body.evidenceIds);
  const { actor, actorId } = workspaceActor();
  const review = { id: uid(), analysisIds: body.analysisIds, evidenceIds,
    reason: filled(body.reason, 2400), status: 'PENDING', author: actor, authorId: actorId, createdAt: now(), decisions: [] };
  await write([['reviews', review], audit('review.create', review.id)]);
  return review;
}

async function saveDecision(review, body) {
  if (!['APPROVE', 'AMEND', 'REMEASURE'].includes(body.decision)) throw failure('Шийдвэр сонгоно уу.', 'DECISION_REQUIRED');
  if ((review.decisions.at(-1)?.id ?? null) !== (body.baseDecisionId ?? null)) {
    throw failure('Шийдвэрийн түүх шинэчлэгдсэн. Кейсээ дахин нээнэ үү.', 'DECISION_CHANGED', 412);
  }
  const runs = await analysisRuns(review.analysisIds);
  const linked = decisionEvidence(runs, review, body.decision, body.evidenceIds);
  const { actor, actorId } = workspaceActor();
  const decision = { id: uid(), decision: body.decision, reason: filled(body.reason, 3800),
    author: actor, authorId: actorId, createdAt: now(), evidenceIds: linked.map(entry => entry.row.id) };
  review.decisions.push(decision);
  review.status = decision.decision;
  const entries = [['reviews', review], audit('review.' + decision.decision.toLowerCase(), review.id, decision.id)];
  if (decision.decision === 'REMEASURE') {
    const targets = new Map();
    for (const channel of runs.flatMap(run => run.channels)) {
      const reading = await record(channel.recordId, channel.revisionId);
      const key = JSON.stringify([reading.pointId, channel.axis, channel.name, channel.sourceColumn ?? null]);
      if (!targets.has(key)) targets.set(key, { id: key, pointId: reading.pointId, pointCode: reading.pointCode,
        axis: channel.axis, name: channel.name, sourceColumn: channel.sourceColumn ?? null,
        equipmentId: reading.equipmentId, equipmentCode: reading.equipmentCode, sourceRecordIds: [] });
      const target = targets.get(key);
      if (!target.sourceRecordIds.includes(channel.recordId)) target.sourceRecordIds.push(channel.recordId);
    }
    entries.push(['remeasure', { id: decision.id, reviewId: review.id, createdAt: now(),
      status: 'PENDING', reason: decision.reason, targets: [...targets.values()] }]);
  }
  await write(entries);
  return decision;
}

async function remeasureTask(id, known) {
  let task = checked(known ?? await get('remeasure', id));
  const legacy = new Set(task.targets.filter(target => target.recordId && !target.channelId).map(target => target.recordId));
  for (const recordId of legacy) {
    const reading = await get('records', recordId);
    if (reading) task = linkRemeasure(task, reading);
  }
  return task;
}

async function reportLinks(runs, decisionIds, latest = false) {
  const ids = checkedIds(decisionIds, { code: 'INVALID_DECISION_IDS' });
  const cases = await Promise.all(ids.map(id => findIndexed('reviews', 'byDecision', id)));
  const included = new Set(runs.map(run => run.id));
  const links = [];
  for (const [index, id] of ids.entries()) {
    const review = cases[index];
    const decision = review?.decisions.find(item => item.id === id);
    if (!decision || decision.decision !== 'APPROVE' || !review.analysisIds.every(id => included.has(id)) ||
        (latest && (review.status !== 'APPROVE' || review.decisions.at(-1)?.id !== id))) {
      throw failure('Тайланд хамаарах хүчинтэй батлах шийдвэр сонгоно уу. / Select valid approvals for the report analyses.', 'APPROVAL_EVIDENCE_REQUIRED', 409);
    }
    const related = runs.filter(run => review.analysisIds.includes(run.id));
    links.push({ review, decision, evidence: decisionEvidence(related, review, 'APPROVE', decision.evidenceIds) });
  }
  if (runs.some(run => !links.some(link => link.review.analysisIds.includes(run.id)))) {
    throw failure('Хамруулсан шинжилгээ бүрд батлах шийдвэр шаардлагатай. / Each analysis requires an approval.', 'APPROVAL_EVIDENCE_REQUIRED', 409);
  }
  return links;
}

async function availableApprovals(query) {
  const requested = new Set(query.get('analyses')?.split(',').filter(Boolean) ?? []);
  const analysis = query.get('analysis');
  const search = query.get('search')?.trim().toLocaleLowerCase();
  const matches = review => review.status === 'APPROVE'
    && review.decisions.at(-1)?.decision === 'APPROVE'
    && (!requested.size || review.analysisIds.every(id => requested.has(id)))
    && (!analysis || review.analysisIds.includes(analysis));
  const row = async review => {
    const decision = review.decisions.at(-1);
    try {
      const runs = await analysisRuns(review.analysisIds);
      decisionEvidence(runs, review, 'APPROVE', decision.evidenceIds);
      const sessions = [...new Set(runs.flatMap(run => run.channels.map(channel => channel.sessionName)))];
      if (search && ![decision.id, review.id, review.reason, decision.reason, decision.author, decision.createdAt, ...sessions]
        .join(' ').toLocaleLowerCase().includes(search)) return null;
      return { id: decision.id, reviewId: review.id, reason: review.reason, decisionReason: decision.reason,
        analysisIds: review.analysisIds, evidenceIds: decision.evidenceIds, createdAt: decision.createdAt, sessions };
    } catch (issue) {
      if (!['ANALYSIS_UNAVAILABLE', 'EVIDENCE_REQUIRED', 'INVALID_EVIDENCE', 'NOT_FOUND'].includes(issue.code)) throw issue;
      return null;
    }
  };

  const ids = [...new Set(query.get('decisions')?.split(',').filter(Boolean) ?? [])].slice(0, 100);
  if (ids.length) {
    const cases = await Promise.all(ids.map(id => findIndexed('reviews', 'byDecision', id)));
    const eligible = await Promise.all(cases.filter((review, index) => review && matches(review)
      && review.decisions.at(-1).id === ids[index]).map(row));
    return page(order(eligible.filter(Boolean)), query);
  }

  const limit = Math.max(1, Math.min(100, Number(query.get('limit')) || 50));
  const items = [];
  let cursor = pageCursor(query);
  do {
    const batch = await datedPage('reviews', { index: 'byApproved', limit: 24, cursor, match: matches });
    for (const item of (await Promise.all(batch.items.map(row))).filter(Boolean)) {
      if (items.length === limit) {
        const { createdAt, id } = items.at(-1);
        return { items, nextCursor: JSON.stringify([createdAt, id]) };
      }
      items.push(item);
    }
    cursor = batch.nextCursor ? JSON.parse(batch.nextCursor) : null;
  } while (cursor);
  return { items, nextCursor: null };
}

function checkLegacyOutcome(assessment, runs, linked, activeReference) {
  if (!isConformance(assessment?.outcome)) return;
  const ids = checkedIds(assessment.evidenceIds);
  const rows = historicalEvidence(activeReference, linked).filter(item => ids.includes(item.row.id));
  if (activeReference?.status !== 'active' || rows.length !== ids.length ||
      runs.some(run => run.channels.some(channel => !rows.some(item => item.run.id === run.id && item.channel.id === channel.id)))) {
    throw failure('Стандартын хамрах хүрээнд таарах, хянасан RMS нотолгоо суваг бүрд шаардлагатай. / Every selected channel requires reviewed RMS evidence within the standard’s scope.',
      'STANDARD_SCOPE_MISMATCH', 409);
  }
  const violates = rows.some(item => item.row.value > activeReference.applicability.limit);
  if (violates !== (assessment.outcome === 'fails')) {
    throw failure('Сонгосон төлөв бүртгэсэн RMS дээд хязгаар болон нотолгоотой зөрж байна. / The selected outcome conflicts with the recorded RMS limit.',
      'STANDARD_OUTCOME_MISMATCH', 409);
  }
}

function reportView(report, size) {
  const version = size ? checked(report.versions.find(v => v.id === size)) : report.versions.at(-1);
  return { id: report.id, createdAt: report.createdAt, title: version.snapshot.title,
    versionId: version.id, version: version.number, status: version.status, approvedAt: version.approvedAt,
    approvedBy: version.approvedBy, approvedById: version.approvedById, snapshotSha256: version.snapshotSha256, snapshot: version.snapshot,
    analysisIds: version.snapshot.analyses.map(a => a.id), decisionIds: version.snapshot.decisions.map(d => d.id),
    versions: [...report.versions].reverse().map(item => withoutFields(item,'snapshot','snapshotSha256')) };
}

async function saveReport(body) {
  const { actor, actorId } = workspaceActor();
  const analyses = await analysisRuns(body.analysisIds);
  const links = await reportLinks(analyses, body.decisionIds, true);
  const decisions = links.map(link => link.decision);
  const report = body.previousVersionId
    ? checked((await list('reports')).find(item => item.versions.at(-1).id === body.previousVersionId))
    : { id: uid(), createdAt: now(), versions: [] };
  let standardAssessment = null;
  if (body.standardAssessment?.automatic || isConformance(body.standardAssessment?.outcome)) {
    const result=await checkedAssessment(body.standardAssessment,analyses,links);
    standardAssessment={...result,recordedAt:now(),recordedBy:actor,recordedById:actorId};
  } else if (body.standardAssessment) {
    const { source, clause, scope, comparison, referenceId, outcome = 'not_assessed', evidenceIds = [] } = body.standardAssessment;
    if (!Object.hasOwn(assessmentStates, outcome)) throw failure('Стандартын төлөв буруу байна. / Invalid assessment status.', 'STANDARD_OUTCOME_INVALID');
    const previousReference = report.versions.at(-1)?.snapshot.standardAssessment?.reference;
    let reference = null;
    if (referenceId) {
      const referenceEntry = await get('standards', referenceId);
      if (referenceEntry?.status === 'active') {
        reference = withoutFields(referenceEntry,'history','key');
      } else if (previousReference?.id === referenceId) reference = previousReference;
      else throw failure('Стандартын идэвхтэй хувилбар сонгоно уу.', 'REFERENCE_UNAVAILABLE');
    }
    standardAssessment = {
      source: filled(reference?.title ? [reference.code, reference.edition, reference.title].join(' · ').slice(0, 180) : source, 180),
      clause: filled(reference?.clause?.slice(0, 100) || clause, 100), scope: filled(scope, 400),
      comparison: filled(comparison, 900), outcome, evidenceIds: isConformance(outcome) ? evidenceIds : [],
      recordedAt: now(), recordedBy: actor, recordedById: actorId, ...(reference ? { referenceId, reference } : {}),
    };

  }
  const ai = body.ai == null ? null : await reportAiAttachment(body.ai, body.analysisIds, body.decisionIds, links);
  const conclusion = ai && typeof body.conclusion === 'string'
    ? [body.conclusion.trim(), ai.draftText].filter(Boolean).join('\n\n') : body.conclusion;
  const snapshot = { title: filled(body.title, 160), conclusion: filled(conclusion, 5000), author: actor, authorId: actorId,
    analyses, decisions, standardAssessment, standardStatus: standardAssessment ? assessmentStates[standardAssessment.outcome][0] : 'Ерөнхий тайлан · Стандартын үнэлгээгүй',
    ...(ai ? { ai } : {}) };
  const snapshotSha256 = await sha256(textBytes(JSON.stringify(snapshot)));
  const version = { id: uid(), number: report.versions.length + 1, status: 'DRAFT', snapshot, snapshotSha256,
    createdAt: now(), approvedAt: null, approvedBy: null };
  report.versions.push(version);
  await write([['reports', report], audit('report.draft', report.id, version.id)]);
  return { id: report.id, versionId: version.id, version: version.number, status: version.status, snapshotSha256 };
}

async function approveReport(report, body) {
  const version = report.versions.at(-1);
  if (version.id !== body.versionId || version.status !== 'DRAFT') {
    throw failure('Сүүлийн ноорог хувилбарыг сонгоно уу.', 'REPORT_NOT_DRAFT', 409);
  }
  const snapshot = version.snapshot;
  if(version.snapshotSha256!==await sha256(textBytes(JSON.stringify(snapshot))))throw failure('Тайлангийн хэш зөрлөө. / Report digest mismatch.','REPORT_DIGEST_MISMATCH');
  const links = await reportLinks(snapshot.analyses, snapshot.decisions.map(item => item.id), true);
  if (!links.some(link => link.decision.id === body.decisionId)) {
    throw failure('Тайлангийн батлах шийдвэр сонгоно уу. / Select an approval linked to the report.', 'APPROVAL_EVIDENCE_REQUIRED', 409);
  }
  if (snapshot.ai) {
    await reportAiAttachment(snapshot.ai, snapshot.analyses.map(run => run.id), snapshot.decisions.map(decision => decision.id), links);
  }
  const assessment = snapshot.standardAssessment;
  if (assessment && !assessment.outcome) {
    throw failure('Стандартын үнэлгээний төлөвийг шинэ хувилбарт бүртгэнэ үү. / Record the assessment status in a new revision.', 'STANDARD_REVIEW_REQUIRED', 409);
  }
  if (isConformance(assessment?.outcome)) {
    await checkedAssessment(assessment,snapshot.analyses,links,{approval:true});
  }
  for (const old of report.versions) if (old.status === 'APPROVED') old.status = 'SUPERSEDED';
  version.status = 'APPROVED';
  version.approvedAt = now();
  const { actor, actorId } = workspaceActor();
  version.approvedBy = actor;
  version.approvedById = actorId;
  await write([['reports', report], audit('report.approve', report.id, version.id)]);
  return { id: report.id, versionId: version.id, status: version.status };
}

async function prepareExport(report, body) {
  const view = reportView(report, body.versionId);
  if (body.format === 'pdf' && !view.approvedAt) {
    throw failure('PDF татахын өмнө дүгнэлтээ батална уу.', 'APPROVAL_REQUIRED', 409);
  }
  if (view.snapshotSha256!==await sha256(textBytes(JSON.stringify(view.snapshot)))) {
    throw failure('Тайлангийн хэш зөрлөө. / Report digest mismatch.','REPORT_DIGEST_MISMATCH');
  }
  if (view.approvedAt) {
    const snapshot = view.snapshot;
    const links = await reportLinks(snapshot.analyses, snapshot.decisions.map(item => item.id));
    const assessment = snapshot.standardAssessment;
    if (assessment && !assessment.outcome) {
      throw failure('Энэ тайлангийн стандартын үнэлгээг шинэ хувилбараар баталгаажуулна уу. / Revalidate this report’s standard assessment in a new revision.',
        'STANDARD_REVIEW_REQUIRED', 409);
    }
    if (isConformance(assessment?.outcome)) {
      const evidence=links.flatMap(link=>link.evidence);
      if(assessment.schema===2) checkFrozen(assessment,snapshot.analyses,evidence);
      else checkLegacyOutcome(assessment,snapshot.analyses,evidence,assessment.reference);
    }
  }
  const vectors = (await Promise.all(view.snapshot.analyses.flatMap(run => run.series.map(item => get('series', item.id))))).map(checked);
  const reportData = { ...view, lang: body.lang === 'en' ? 'en' : 'mn' };
  const blob = body.format === 'xlsx' && typeof Worker !== 'undefined'
    ? await calculate({ type: 'EXPORT', format: body.format, report: reportData, vectors })
    : await (await import('./export.js')).makeExport(body.format, reportData, vectors);
  await requireStorage(blob.size);
  const id = uid(), jobId = uid(), name = 'Vibration_' + report.id.slice(0, 8) + '_v' + view.version + '.' + body.format;
  await write([['exports', { id, name, blob, createdAt: now() }], job(jobId, 'EXPORT', id), audit('report.export', report.id, view.versionId)]);
  return { id, jobId };
}

async function exportMeasurements(ids, lang, matlab=false) {
  const requested = [...new Set(ids)];
  if (!requested.length || requested.length > 6) throw failure('Нэгээс зургаан хэмжилт сонгоно уу.', 'EXPORT_SELECTION_INVALID');
  const entries = [];
  const items=await Promise.all(requested.map(id=>record(id)));
  const chosen=matlab ? V47_MATLAB : recommendedProfile(items);
  if(isMatlab(chosen)){
    for(const item of items){
      const problem=matlabIssue(item) || (!item.allowedAnalyses.includes('fft') && 'MATLAB_WAVE_REQUIRED');
      if(problem)throw failure(dspProfileIssues[problem].join(' / '),problem);
    }
  }
  for (const item of items) {
    const method = ['fft', 'spectrum', 'imported_psd', 'trend'].find(value => item.allowedAnalyses.includes(value));
    if (!method) throw failure(item.filename + ': хөрвүүлсэн цуваа үүсгэх нөхцөл хангагдаагүй байна.', 'CONVERSION_UNAVAILABLE');
    const stored = checked(await get('signals', item.signalRevisionId ?? item.inputRevisionId));
    const range = method === 'fft' ? item.uniformRanges.reduce((best, candidate) =>
      !best || candidate.sampleCount > best.sampleCount ? candidate : best, null) : null;
    const from = range?.firstSample ?? 0;
    const to = from + (range?.sampleCount ?? item.sampleCount);
    const inputs = stored.channels.map(channel => ({
      channelId: channel.id, unit: channel.unit, time: stored.time.subarray(from, to), rate: item.sampleRate,
      scale: item.amplitudeScale, values: channel.signal.subarray(from, to),
    }));
    const profileId = chosen;
    const { series } = await calculate({ type: 'ANALYSIS', inputs, methods: [method], bands: [], profileId });
    entries.push({ record: item, vectors: series, range, profileId });
  }
  return { blob: await workbookExport(entries, { lang }), name: 'Vibration_Converted.xlsx' };
}

async function workbookExport(entries, view) {
  if (typeof Worker !== 'undefined') return calculate({ type: 'EXPORT', entries, view });
  return (await import('./export.js')).convertedWorkbook(entries, view);
}

async function exportAnalysis(id, method, query) {
  const run = checked(await get('runs', id));
  const requested = query.has('channels') ? new Set(query.get('channels').split(',').filter(Boolean)) : null;
  const selected = run.series.filter(series => series.method === method && (!requested || requested.has(series.channelId)));
  if (!selected.length) throw notFound();
  if (selected.some(series => series.format === 'matrix')) {
    throw failure('Цаг–давтамжийн хүснэгтийг дүгнэлтийн XLSX-ээр экспортлоно. / Use report XLSX to export time–frequency grids.', 'EXPORT_SELECTION_INVALID');
  }
  const entries = await Promise.all(selected.map(async series => {
    const vector = checked(await get('series', series.id));
    const channel = run.channels.find(channel => channel.id === vector.channelId);
    const source = await record(channel.recordId, channel.revisionId);
    const range = run.ranges?.find(range => range.channelId === channel.id);
    return { record: { ...source, channels: [channel] }, vectors: [vector],
      range, profileId: run.profileId, profileName: run.profileName };
  }));
  const axis = name => {
    const raw = query.get(name);
    const range = raw?.split(',').filter(Boolean).map(Number);
    return range?.length === 2 && range.every(Number.isFinite) && range[0] < range[1] ? range : undefined;
  };
  const log = query.get('log') === '1';
  const y = new Set(selected.map(row => row.yUnit)).size === 1 ? axis('y') : undefined;
  return { blob: await workbookExport(entries, { x: axis('x'), y: log && y?.[0] <= 0 ? undefined : y, log, selection: query.get('selection'), lang: query.get('lang') }),
    name: 'Vibration_' + method + '_' + id.slice(0, 8) + '.xlsx' };
}

function referenceComparison(run, series, query, overlay) {
  const channel = run.channels.find(item => item.id === series.channelId);
  if (!channel || !series.values?.length || series.values.length < 3) return null;
  const x = series.axis ?? Float64Array.from(series.values, (_, i) => series.x0 + i * series.step);
  // The V47 interpreter uses array-returning flatMap for its local peak and gap lists.
  const frequencies = Array.from(x);
  const low = query.has('viewLow') ? Number(query.get('viewLow')) : frequencies[0];
  const high = query.has('viewHigh') ? Number(query.get('viewHigh')) : frequencies.at(-1);
  if (!Number.isFinite(low) || !Number.isFinite(high) || low >= high) return null;
  const bounds = { low, high };
  const nonnegative = key => {
    const value = query.has(key) ? Number(query.get(key)) : NaN;
    return Number.isFinite(value) && value >= 0 ? value : null;
  };
  const rpmTolerance = nonnegative('rpmTolerance');
  const hzTolerance = nonnegative('hzTolerance');
  const limit = Number(query.get('bearingOrders'));
  const families = query.getAll('family').filter(value => bearingFamilies.includes(value));
  const catalogue = overlay ?? channel.bearing;
  const sameRpm = catalogue?.rpm === channel.rpm;
  const manual = bearingFamilies.flatMap(name => {
    const hz = nonnegative(name);
    if (!(hz > 0)) return [];
    const uncertaintyHz = nonnegative(name + 'Tolerance');
    return [{ name, hz, uncertaintyHz, source: (query.get('manualSource') ?? '').slice(0, 150) }];
  });
  const sourceRows = catalogue?.markers ?? (catalogue ? [] : manual);
  const refs = query.get('bearing') !== '0' ? bearingMarkers(sourceRows, bounds,
    bearingHarmonicLimits.includes(limit) ? limit : 5, families)
    .map(row => ({
      ...row, source: row.source ?? catalogue?.source,
      uncertaintyHz: row.uncertaintyHz == null && hzTolerance == null ? null : (row.uncertaintyHz ?? 0) + (hzTolerance ?? 0),
    })) : [];
  const shaftOrder = query.get('shaftOrders');
  const result = interpretation({ id: channel.id, name: channel.name, unit: series.yUnit, rpm: channel.rpm,
    rpm_source: channel.rpmSource, sha256: channel.sourceSha256, is_demo: channel.synthetic,
    spectrum: { x: frequencies, y: series.values, fs: series.method === 'fft' ? channel.sampleRate : null,
      count: series.method === 'fft' ? Math.round(channel.sampleRate / series.step) : null, profile: run.profileId, profileVersion: run.profileVersion } },
  bounds, refs, { rpm: rpmTolerance }, {
    shaft: query.get('shaft') !== '0' && channel.harmonicsAvailable !== false,
    shaftLimit: shaftOrder === 'all' ? 'all' : shaftOrder === '20' ? 20 : 10,
    catalogBased: sameRpm,
  });
  return { matches: result.matches, coverage: result.coverage, ruleVersion: result.ruleVersion };
}

async function routeRead(group, id, action, query) {
  if (group === 'storage' && id === 'inspect') return (await import('./storage-maintenance.js')).temporaryStorage();
  const search = query.get('search')?.trim().toLocaleLowerCase();
  const matches = (...fields) => !search || fields.join(' ').toLocaleLowerCase().includes(search);
  if (group === 'points' && action === 'calibrations') return page(order(await listIndexed('calibrations', 'byPoint', id)), query);
  if (group === 'equipment-directory') return equipmentDirectory();
  if (group === 'equipment') {
    if (action === 'detail') return checked(await assetById(id));
    const rows = id ? await equipmentPoints(id) : await allEquipment();
    if (action === 'options' || query.get('options') === '1') return { items: rows };
    return page(rows, query);
  }
  if (group === 'bearings' && id && !action) return checked(await bearingEntry(id));
  if (group === 'bearings' || group === 'standards') return referenceList(group, query.get('status'));
  if (group === 'points' && action === 'sessions') return page(order(await listIndexed('sessions', 'byPoint', id)), query);
  if (group === 'dsp-profiles') return page(profiles, query);
  if (group === 'imports') return checked(await get('imports', id));
  if (group === 'remeasure') return id ? remeasureTask(id) : page(order(await Promise.all((await list('remeasure')).map(task => remeasureTask(task.id, task)))), query);
  if (group === 'jobs') {
    if (id) return analysisState(checked(await get('jobs', id)));
    const result = await indexPage('jobs', query);
    return { ...result, items: result.items.map(analysisState) };
  }
  if (group === 'overview') {
    const states = await Promise.all(['QUEUED', 'RUNNING', 'CANCEL_REQUESTED'].map(state => listIndexed('jobs', 'byStatus', state)));
    return { records: (await list('records')).filter(isActive).length, active: states.flat().filter(row => analysisState(row).status !== 'FAILED').length,
      pending: await countIndexed('reviews', 'byStatus', 'PENDING') };
  }
  if (group === 'records') {
    if (id === 'folder-options' && !action) {
      const names = (await list('records')).map(row => row.management?.folder).filter(Boolean);
      return { items: [...new Set(names)].sort((a,b) => a.localeCompare(b)) };
    }
    if (id && ['classification-history', 'history'].includes(action)) {
      const rows = await listIndexed('classificationHistory', 'byRecord', id);
      return page(order(action === 'history' ? rows : rows.filter(row => !row.kind)), query);
    }
    if (id) return record(id, query.get('inputRevisionId'));
    const state = query.get('state') || 'active';
    if (!recordStates.includes(state)) throw failure('Хэмжилтийн төлөв буруу байна. / Invalid measurement state.', 'INVALID_RECORD_STATE');
    const filter = { equipmentId: 'equipmentId', pointId: 'pointId', sessionId: 'sessionId', quality: 'qualityStatus' };
    const joinTaxonomy = new Map((await list('taxonomy')).map(row => [row.id, row]));
    const assets = new Map((await allEquipment()).map(row => [row.id, row]));
    const decorate = row => {
      const edit = joinTaxonomy.get(row.id), asset = assets.get(row.equipmentId);
      return { ...row, manufacturer: edit?.manufacturer ?? row.manufacturer ?? asset?.manufacturer ?? '',
        model: edit?.model ?? row.model ?? asset?.model ?? '', classificationRevision: edit?.revision ?? 0 };
    };
    const visible = row => Object.entries(filter)
      .every(([key, name]) => !query.has(key) || query.get(key) === row[name])
      && (!query.has('from') || row.measuredAt >= query.get('from'))
      && (!query.has('before') || row.measuredAt < query.get('before'))
      && matches(row.id, row.filename, row.sessionName, row.measuredAt, row.equipmentCode, row.equipmentLocation, row.pointCode, row.pointName,
        row.manufacturer, row.model, row.management?.folder, ...row.channels.map(channel => channel.axis));
    if (query.get('includeFolders') === '0' && !query.has('folder') && !query.has('collection') && query.get('manage') !== '1') {
      const result = await indexPage('records', query, row => recordState(row) === state && visible(decorate(row)));
      return { ...result, items: result.items.map(decorate), folders: [] };
    }
    const index = [['sessionId', 'bySession'], ['pointId', 'byPoint'], ['equipmentId', 'byEquipment']].find(([key]) => query.has(key));
    const source = index ? await listIndexed('records', index[1], query.get(index[0])) : await list('records');
    const matching = source.map(decorate).filter(visible);
    const counts = { active: 0, archived: 0, trash: 0 };
    for (const row of matching) counts[recordState(row)]++;
    const filtered = order(matching.filter(row => recordState(row) === state));
    const collections = new Map();
    for (const row of filtered) {
      const name = row.management?.folder ?? '';
      collections.set(name, (collections.get(name) || 0) + 1);
    }
    const folders = new Map();
    for (const row of filtered) {
      for (const axis of new Set(row.channels.map(channel => channel.axis))) {
        const id = JSON.stringify([row.manufacturer, row.model, row.equipmentId, row.pointId, axis]);
        if (!folders.has(id)) folders.set(id, { id, path: [row.manufacturer, row.model, row.equipmentCode, row.pointCode, axis], count: 0 });
        folders.get(id).count++;
      }
    }
    const folder = folders.get(query.get('folder'));
    let results = filtered;
    if (query.has('folder')) {
      const parts = folder && JSON.parse(folder.id);
      results = filtered.filter(row => folder && row.manufacturer === parts[0] && row.model === parts[1]
        && row.equipmentId === parts[2] && row.pointId === parts[3] && row.channels.some(channel => channel.axis === parts[4]));
    }
    if (query.has('collection')) results = results.filter(row => (row.management?.folder ?? '') === query.get('collection'));
    return { ...page(results, query), folders: [...folders.values()], counts, total: results.length,
      collections: [...collections].map(([name,count]) => ({ name, count })),
      ...(query.get('manage') === '1' ? { selection: results.map(selectionItem) } : {}) };
  }
  if (group === 'analyses') {
    if (action === 'series' || action === 'comparison') {
      const series = checked(await get('series', query.get('seriesId')));
      if (series.analysisId !== id) throw notFound();
      const spectral = ['fft', 'spectrum'].includes(series.method);
      const run = spectral && !query.has('near') ? checked(await get('runs', id)) : null;
      const v47 = isV47Profile(run?.profileId);
      // Read saved bins for peak matching independently of the chart's sampled traces.
      if (action === 'comparison') {
        if (!v47 || run.status !== 'SUCCEEDED') throw notFound();
        let overlay;
        if (query.has('referenceId')) {
          const target = run.channels.find(channel => channel.id === series.channelId);
          if (!target || !validRpm(target.rpm)) throw notFound();
          const entry = checked(await bearingEntry(query.get('referenceId')));
          if (entry.status !== 'active') throw notFound();
          overlay = bearingReference(entry, Number(query.get('referenceRpm')), query.get('referenceRing'));
          if (overlay.issue) throw notFound();
        }
        return referenceComparison(run, series, query, overlay);
      }
      const plot = trimmedPlot(series, query, v47);
      if (v47 && query.get('reference') === '1') plot.comparison = referenceComparison(run, series, query);
      return { ...plot, originalCount: series.pointCount, xUnit: series.xUnit, yUnit: series.yUnit };
    }
    if (id) return analysisState(checked(await get('runs', id)));
    const result = await indexPage('runs', query);
    return { ...result, items: result.items.map(analysisState) };
  }
  if (group === 'reviews') {
    if (!id) {
      const analysis = query.get('analysis');
      return indexPage('reviews', query, row => (!analysis || row.analysisIds.includes(analysis))
        && matches(row.id, row.reason, row.author, row.createdAt, row.status));
    }
    const review = checked(await get('reviews', id));
    if (action === 'decisions') return { decisions: review.decisions };
    const remeasureTasks = await Promise.all((await listIndexed('remeasure', 'byReview', id)).map(task => remeasureTask(task.id, task)));
    return { ...review, remeasureTasks, analyses: (await Promise.all(review.analysisIds.map(run => get('runs', run)))).map(checked) };
  }
  if (group === 'reports') {
    if (id === 'standard-preview') {
      const runs=await analysisRuns((query.get('analyses')||'').split(','));
      const links=await reportLinks(runs,(query.get('decisions')||'').split(','),true);
      return previewAssessment(runs,links);
    }
    if (id === 'approval-options') return availableApprovals(query);
    if (id) return reportView(checked(await get('reports', id)), query.get('versionId'));
    const result = await indexPage('reports', query, item => matches(item.id, item.createdAt, item.versions.at(-1)?.snapshot.title));
    return { ...result, items: result.items.map(item => {
      const last = item.versions.at(-1);
      return { id: item.id, createdAt: item.createdAt, title: last.snapshot.title, status: last.status, version: last.number };
    }) };
  }
  if (group === 'monitoring' && id === 'history') {
    const history = new Map();
    for (const summary of order(await list(monitoringStore))) {
      for (const row of summary.rows) {
        const key = JSON.stringify([row.group, row.recordId]);
        if (!history.has(key)) history.set(key, row);
      }
    }
    return { items: [...history.values()].sort((a, b) => a.time.localeCompare(b.time)) };
  }
  if (group === 'admin' && id === 'status') {
    return { version, identity: 'ChatGPT Sites', store: 'IndexedDB', entries: (await datedPage('audit', { limit: 30 })).items };
  }
  throw notFound();
}

// A generic edit can change mapping but cannot clear the original packet flags.
export async function refreshIotEvidence(recordId,baseRevisionId,packet,certificate) {
  requireWorkspaceRole('operator');
  return serialize(async()=>{
    const original=requireActive(await record(recordId));
    if(original.inputRevisionId!==baseRevisionId)throw failure('Хэмжилтийг дахин нээнэ үү. / Reopen this measurement.','REVISION_CHANGED',412);
    const capture=original.manifest?.iot;
    if(!capture || capture.packetId!==packet.id || capture.registration!==packet.device ||
       original.sourceSha256!==packet.wave?.sha256)throw failure('IoT багц зөрсөн. / Packet mismatch.','PACKET_CONFLICT',409);
    const flags=packet.resolved ? capture.flags.filter(f=>f!=='sequence_gap') : capture.flags;
    const manifest={...original.manifest,iot:{...capture,flags},...(certificate?{calibrationId:certificate}:{})};
    const source=checked(await get('sources',original.sourceSha256));
    const file=new File([source.blob],original.filename,{type:source.blob.type});
    const speed=original.speedSource?new File([checked(await get('sources',original.speedSource.sha256)).blob],original.speedSource.filename):null;
    return importFile(file,manifest,'iot-review-'+baseRevisionId,original,speed);
  });
}
async function routeWrite(group, id, action, body, idempotencyKey) {
  if (group === 'storage' && id === 'clean') return (await import('./storage-maintenance.js')).temporaryStorage(true);
  if (group === 'backup' && ['inspect', 'restore'].includes(id)) {
    const { restoreBackup } = await import('./backup.js');
    return restoreBackup(body.get('file'), id === 'restore');
  }
  if (group === 'migration' && ['inspect', 'apply'].includes(id)) {
    const { entries, storage } = await inspectMigration(body, pointById);
    if (id === 'apply') for (const { view, key, file, item, source, fingerprint, mapping, session } of entries) {
      if (view.status !== 'ready') continue;
      try {
        const savedSession = await createSession(item.pointId, session, 'v47-session:' + key + ':' + fingerprint, false);
        const imported = await importFile(file, { ...mapping, sessionId: savedSession.id,
          legacy: { key, source, id: item.legacyId, fingerprint, expectedSha256: item.sha256 } }, 'v47-file:' + key + ':' + fingerprint, null, null, savedSession);
        view.status = imported.status === 'READY' ? 'imported' : imported.issue?.code === 'STORAGE_CAPACITY' ? 'quota_exceeded' : 'rejected';
        view.recordId = imported.recordId;
        view.detail = imported.issue?.detail || imported.issue?.code;
      } catch (issue) {
        view.status = issue.name === 'QuotaExceededError' ? 'quota_exceeded' : 'rejected';
        view.detail = issue.message || issue.name || 'Хадгалалт тасалдлаа. / Import interrupted.';
      }
    }
    return { items: entries.map(entry => entry.view), storage };
  }
  if (group === 'bearings' || group === 'standards') return writeReference(group, id, action, body);
  if (group === 'equipment-types') return createType(body);
  if (group === 'equipment-models') return saveModel(body);
  if (group === 'equipment-batch') return registerAssets(body.rows);
  if (group === 'equipment' && !id) return (await registerAssets([body],body.saveAsModel===true))[0];
  if (group === 'equipment' && id && action === 'installation') return saveInstallation(id,body);
  if (group === 'equipment' && id && action === 'location') return moveAsset(id,body);
  if (group === 'equipment' && id && action === 'points') {
    const asset = checked(await assetById(id));
    const code = filled(body.code, 40);
    if ((await equipmentPoints(id)).some(item => norm(item.code) === norm(code))) throw failure('Цэгийн код давхардсан. / Duplicate point code.', 'DUPLICATE_POINT');
    const shaftName = filled(body.shaftName, 100);
    const point = { id: uid(), equipmentId: id, code, name: filled(body.name, 120), axis: filled(body.axis, 40),
      shaftName, shaftId: asset.id + '/' + shaftName.toLowerCase(), sensorLabel: body.sensorLabel?.trim().slice(0, 100) };
    await write([['points', point], audit('point.create', point.id)]);
    return point;
  }
  if (group === 'records' && id === 'manage' && !action) {
    return manageMeasurements(body, { assetById, pointById, classified });
  }
  if (group === 'records' && id && action === 'classification') {
    const row = requireActive(await record(id));
    if (body.baseRevision !== row.classificationRevision) throw failure('Ангиллын шинэ хувилбарыг дахин нээнэ үү.', 'REVISION_CHANGED', 412);
    const label = value => typeof value === 'string' ? value.trim().slice(0, 100) : '';
    const entry = { id, manufacturer: label(body.manufacturer), model: label(body.model), revision: row.classificationRevision + 1 };
    await write([['taxonomy', entry], ['classificationHistory', { id: uid(), recordId: id, revision: entry.revision,
      previous: { manufacturer: row.manufacturer, model: row.model }, next: { manufacturer: entry.manufacturer, model: entry.model },
      reason: typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '', ...workspaceActor(), createdAt: now() }],
    audit('measurement.classification', id, entry.revision)]);
    return entry;
  }
  if (group === 'points' && action === 'sessions') return createSession(id, body, idempotencyKey);
  if (group === 'points' && action === 'calibrations') {
    const point = checked(await pointById(id));
    const input = JSON.parse(body.get('calibration'));
    const file = body.get('certificate');
    const validFrom = timestamp(input.validFrom), validThrough = timestamp(input.validThrough);
    if (!Number.isFinite(validFrom) || !Number.isFinite(validThrough) || validThrough < validFrom
      || !Number.isFinite(input.min) || !Number.isFinite(input.max) || input.min >= input.max
      || !['m/s²', 'mm/s', 'µm', '°C', '%'].includes(input.unit)
      || !(file instanceof Blob) || !file.size || file.size > 20 * 1024 * 1024 || extension(file.name) !== 'pdf'
      || await file.slice(0, 5).text() !== '%PDF-') {
      throw failure('Хугацаа, хэмжих хүрээ, нэгж ба 20 MiB хүртэлх PDF гэрчилгээг шалгана уу. / Check validity dates, sensor range, unit and a PDF certificate up to 20 MiB.', 'CALIBRATION_INVALID');
    }
    const number = filled(input.number, 160), sensorId = filled(input.sensorId, 160);
    const sha256 = await fileDigest(file);
    const entry = { id: uid(), pointId: point.id, sensorId, number, unit: input.unit, min: input.min, max: input.max,
      validFrom: new Date(validFrom).toISOString(), validBefore: new Date(validThrough + 86_400_000).toISOString(),
      certificate: { sha256, name: file.name }, createdAt: now() };
    const previous = (await list('calibrations')).find(item => item.pointId === id && item.sensorId === sensorId &&
      item.number === number && item.certificate.sha256 === sha256 && item.validFrom === entry.validFrom &&
      item.validBefore === entry.validBefore && item.min === entry.min && item.max === entry.max && item.unit === entry.unit);
    if (previous) return previous;
    await requireStorage(file.size);
    await write([['calibrations', entry], ['sources', { id: sha256, blob: file }], audit('calibration.create', entry.id)]);
    return entry;
  }
  if (group === 'imports' && id && action === 'resume') return resumeImport(id);
  if (group === 'imports') return importFile(body.get('file'), JSON.parse(body.get('manifest')), idempotencyKey, null,
    body.get('speedFile'), null, body.has('session') ? JSON.parse(body.get('session')) : null);
  if (group === 'records' && action === 'revisions') {
    const original = requireActive(await record(id));
    if (original.manifest?.iot) {
      body.manifest = { ...body.manifest, iot: original.manifest.iot, sensorId: original.sensorId, rpm: original.manifest.rpm };
    }
    if (original.inputRevisionId !== body.baseRevisionId) throw failure('Шинэ хувилбараа дахин нээнэ үү.', 'REVISION_CHANGED', 412);
    const source = checked(await get('sources', original.sourceSha256));
    const speedFile = original.speedSource ? new File(
      [checked(await get('sources', original.speedSource.sha256)).blob], original.speedSource.filename,
    ) : null;
    return importFile(new File([source.blob], original.filename, { type: source.blob.type }), body.manifest, idempotencyKey, original, speedFile);
  }
  if (group === 'analyses') return id ? changeAnalysis(id, action) : runAnalysis(body);
  if (group === 'reviews') return id ? saveDecision(checked(await get('reviews', id)), body) : createReview(body);
  if (group === 'reports') {
    if (!id) return saveReport(body);
    if (id === 'ai-evidence') {
      const analyses = await analysisRuns(body.analysisIds);
      return reportAiEvidence(await reportLinks(analyses, body.decisionIds, true));
    }
    const report = checked(await get('reports', id));
    if (action === 'approvals') return approveReport(report, body);
    if (action === 'exports') return prepareExport(report, body);
  }
  throw notFound();
}

function routeRole(group, id, action, method) {
  if (['admin', 'backup', 'storage', 'migration'].includes(group)) return 'admin';
  if (method === 'GET') return;
  if (['bearings', 'standards', 'equipment','equipment-types','equipment-models','equipment-batch'].includes(group) || (group === 'points' && action === 'calibrations')) return 'admin';
  if ((group === 'reports' && action !== 'exports') || (group === 'reviews' && id)) return 'analyst';
  if (['imports', 'records', 'analyses', 'points', 'reviews'].includes(group)) return 'operator';
}

export async function browserApi(route, { method = 'GET', body, idempotencyKey } = {}) {
  const [path, params = ''] = route.split('?');
  const [, group, id, action] = path.split('/');
  try {
    requireWorkspaceRole(routeRole(group, id, action, method));
    if (method === 'GET') return await routeRead(group, id, action, new URLSearchParams(params));
    if (method === 'POST') {
      const result = await serialize(() => routeWrite(group, id, action, body, idempotencyKey));
      if (group === 'analyses' && !id && !body.background) {
        const finished = await analysisAttempts.get(result.jobId)?.promise ?? await get('runs', result.id);
        if (finished?.issue) throw failure(finished.issue.detail, finished.issue.code);
      }
      return result;
    }
    throw notFound();
  } catch (error) {
    if (error.name === 'QuotaExceededError') throw failure('Браузерийн хадгалах зай хүрэлцэхгүй байна. / Insufficient browser storage.', 'STORAGE_CAPACITY', 507);
    if (error.name === 'SecurityError') throw failure('Энэ цонх хадгалах эрхгүй байна. Sites холбоосыг тусдаа таб дээр нээнэ үү. / Open the site in a separate tab to use browser storage.', 'STORAGE_ACCESS', 403);
    throw error;
  }
}

export async function readBrowserFile(route) {
  const [path, params] = route.split('?');
  const [, group, id, kind] = path.split('/');
  requireWorkspaceRole(group === 'backup' ? 'admin' : undefined);
  if (group === 'backup' && id === 'file') {
    const { createBackup } = await import('./backup.js');
    return { blob: await createBackup(), name: 'iBeX_Vibration_' + new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ulaanbaatar' }).format(new Date()) + '.vibbackup' };
  }
  if (group === 'bearings' && kind === 'csv') return bearingReferenceFile(id);
  if (group === 'calibrations' && kind === 'certificate') {
    const calibration = checked(await get('calibrations', id));
    const stored = checked(await get('sources', calibration.certificate.sha256));
    return { blob: stored.blob, name: calibration.certificate.name };
  }
  if (group === 'bearings' || group === 'standards') return referenceFile(group, id);
  if (group === 'analysis-xlsx') return exportAnalysis(id, kind, new URLSearchParams(params));
  if (group === 'measurement-xlsx') return exportMeasurements(id?.split(',').filter(Boolean) ?? [], new URLSearchParams(params).get('lang'), new URLSearchParams(params).get('mode')==='matlab');
  if (group === 'exports') {
    const item = checked(await get('exports', id));
    return { blob: item.blob, name: item.name };
  }
  if (group === 'records') {
    const item = await record(id);
    if (kind === 'original' && item.originalSource) {
      return { blob: checked(await get('sources', item.originalSource.sha256)).blob, name: item.originalSource.name };
    }
    if (kind === 'original' || kind === 'imported') return { blob: checked(await get('sources', item.sourceSha256)).blob, name: item.filename };
    if (kind === 'speed' && item.speedSource) {
      return { blob: checked(await get('sources', item.speedSource.sha256)).blob, name: item.speedSource.filename };
    }
    if (kind === 'archive' && item.sourceArchive) {
      return { blob: checked(await get('sources', item.sourceArchive.sha256)).blob, name: item.sourceArchive.name };
    }
    if (kind === 'attachment') {
      const attachment = checked(item.attachments?.find(value => value.sha256 === route.split('/')[4]));
      return { blob: checked(await get('sources', attachment.sha256)).blob, name: attachment.name };
    }
    if (kind === 'metadata') {
      const { measurementMetadata } = await import('./export.js');
      return { blob: measurementMetadata({
        ...item,
        equipmentCategory: item.equipmentCategory ?? (await assetById(item.equipmentId))?.categoryCode,
        shaftId: item.shaftId ?? (await pointById(item.pointId))?.shaftId,
        qualityStatus: item.sourceSha256 === referenceSha ? 'limited' : item.qualityStatus,
        qualityNote: item.qualityNote ?? (item.sourceSha256 === referenceSha ? 'Нийлэг жишиг дохио. Талбайн хэмжилт биш.' : null),
      }, new URLSearchParams(params).get('lang')), name: 'metadata.csv' };
    }
  }
  throw notFound();
}
