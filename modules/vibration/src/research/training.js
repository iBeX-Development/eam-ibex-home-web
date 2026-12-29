import { list, get, findIndexed, write, serialize, auditEntry, requireWorkspaceRole, workspaceActor } from '../preview/store.js';
import { isActive } from '../preview/measurement-management.js';
import { referenceSha } from '../preview/measurement-provenance.js';
import { canonicalJson } from '../preview/input-validation.js';
import { requireStorage } from '../preview/storage-budget.js';
import { identifySource } from './source-selection.js';
import { sha256 } from './evaluation.js';
import { algorithms, classes, size, protocol, plan, groupReady, predict, sampleWindows, extract, train, teachingData } from './field-models.js';

export const messages = {
  GROUP_REQUIRED: ['Үйл явдлын дугааргүй IoT бичлэгт биет эсвэл туршилтын бүлгийг оруулж батална уу. Багцын дугаар ашиглахгүй.', 'Confirm a specimen or trial group for IoT captures without an event. Packet IDs cannot be used.'],
  CHECK_LIMITS: ['IoT өгөгдлийн чанарын хязгаарлалтыг нягтална уу.', 'Review the IoT quality limitations before approval.'],
  NO_ROWS: ['Сургалтад ашиглах бичлэгээ сонгоно уу.', 'Select the recordings to train on.'],
  NO_LABEL: ['Сонгосон мөр бүрд төлөв, бие даасан бүлэг, нотолгоог оруулна уу.', 'Supply a condition, group and evidence for each selected record.'],
  TWO_CLASSES: ['Хамгийн багадаа хоёр өөр төлөв сонгоно уу.', 'Select at least two different conditions.'],
  GROUP_COUNT: ['Төлөв бүрд дор хаяж хоёр бие даасан бүлэг хэрэгтэй. Сургалт, шалгалтыг тусгаарлах бичлэг нэмнэ үү.', 'Add independent groups so each condition is represented in both training and validation.'],
  GROUP_OVERLAP: ['Ижил биет, эх файл эсвэл сесст өөр бүлэг оноосон байна.', 'Assign one group per specimen, source and session.'],
  PROFILE: ['Сувгийн чиглэл, нэгж, түүвэрлэлтийн давтамж ижил байх ёстой.', 'Match axis, unit and sample rate.'],
  DUPLICATE: ['Эх файл эсвэл сонгосон долгион давхардлаа. Нэгийг нь үлдээнэ үү.', 'Duplicate source or waveform. Keep one copy.'],
  SHORT: ['Дор хаяж 1 024 жигд дээж хэрэгтэй.', 'At least 1,024 uniform samples required.'],
  BAD_SIGNAL: ['Дохионы утга, тасалдал эсвэл мэдрэгчийн хүрээг шалгана уу.', 'Check signal values, gaps and sensor range.'],
  WAVE: ['Чичиргээний хугацааны долгион шаардлагатай.', 'Requires a vibration waveform.'],
  RESERVED: ['Жишиг үнэлгээ эсвэл нийлэг өгөгдөл', 'Benchmark or simulated data'],
  STALE: ['Эх бичлэг эсвэл шийдвэр өөрчлөгдсөн байна. Жагсаалтаа шинэчилнэ үү.', 'Source or decision changed. Refresh the list.'],
  BAD_MODEL: ['Загварын хувилбар эсвэл хэш зөрлөө.', 'Model version or checksum mismatch.'],
  NOT_APPROVED: ['Хүчинтэй батлагдсан загвар сонгоно уу.', 'Choose a currently approved model.'],
  IN_SAMPLE: ['Сургалт, шалгалтад ороогүй шинэ бичлэг сонгоно уу.', 'Choose a recording outside the training and validation sets.'],
  CRITERIA: ['Босго, ангилал тус бүрийн илрүүлэлт, бодит эхийг шалгана уу.', 'Check the threshold, per-class recall and source.'],
  REASON: ['Шийдвэрийн үндэслэлээ бичнэ үү.', 'Give a reason for the decision.'],
  THRESHOLD: ['Macro F1 босгыг 1–100 хувиар оруулна уу.', 'Set a Macro F1 target between 1 and 100%.'],
  CANCEL: ['Сургалтыг цуцаллаа.', 'Training cancelled.'],
  WORKER: ['Сургалт тасалдлаа. Дахин оролдоно уу.', 'Training stopped. Retry.'],
};
export const reasonText = (e, t) => {
  const msg = e?.message || e;
  return Object.hasOwn(messages, msg) ? t(...messages[msg]) : String(msg);
};
const check = (valid, message) => { if (!valid) throw new Error(message); };
const digest = value => sha256(new TextEncoder().encode(canonicalJson(value)));
const newest = (a,b) => b.createdAt.localeCompare(a.createdAt);
const text = (x, max) => typeof x === 'string' ? x.trim().slice(0, max) : '';
const permitted = c => ['acceleration','velocity','displacement'].includes(c.quantity);
const currentData = async id => {
  const r = await get('records', id);
  check(r && isActive(r), 'STALE');
  return r;
};
function dataIssue(r, c) {
  const src = [r.sourceSha256, r.originalSource?.sha256, r.sourceArchive?.sha256].filter(Boolean);
  if (r.manifest?.iot?.synthetic || r.manifest?.iot?.stream === 'sample' ||
    src.some(key => key === referenceSha || identifySource(key)?.partition === 'validation' || identifySource(key)?.role === 'archive')) return 'RESERVED';
  if (r.signalKind !== 'waveform' || !permitted(c)) return 'WAVE';
  if (r.sampleCount < size) return 'SHORT';
  if (!Number.isFinite(r.sampleRate) || r.sampleRate <= 0 || !r.uniformRanges?.some(x => x.firstSample === 0 && x.sampleCount >= r.sampleCount)
    || r.flags?.some(f => ['CONSTANT_SIGNAL','SENSOR_RANGE_EXCEEDED','SENSOR_RANGE_BOUNDARY','TIMEBASE_IRREGULAR','POSSIBLE_CLIPPING','IOT_QUALITY'].includes(f.code)
      && (f.channelRef == null || String(f.channelRef) === String(c.sourceColumn)))) return 'BAD_SIGNAL';
  return '';
}

function describe(r, channelId) {
  const channels = r.channels.filter(permitted);
  const c = channelId ? channels.find(c => c.id === channelId) : channels.find(c => !dataIssue(r,c)) || channels[0];
  const iot = r.manifest?.iot;
  const event = text(iot?.eventId,160);
  return { id: r.id, revision: r.inputRevisionId, version: r.version, name: r.sessionName || r.filename,
    point: r.equipmentCode + ' · ' + r.pointCode, time: r.measuredAt, hz: r.sampleRate, count: r.sampleCount,
    channel: c?.id, channels: channels.map(ch => ({ id: ch.id, name: ch.name, unit: ch.unit, axis: ch.axis, issue: dataIssue(r,ch) })),
    source: r.sourceSha256, session: r.sessionId, origin: r.originalSource?.sha256, trajectory: iot ? event || null : r.trajectoryId,
    ...(iot ? { groupSource:event ? 'event' : 'manual', packet:iot.packetId, message:iot.messageId } : {}),
    specimen: iot && r.specimenId === iot.deviceId ? null : r.specimenId,
    iot: !!iot, device: iot?.registration, sourceDataset: !!r.sourceDataset,
    limited: r.qualityStatus !== 'valid', flags: [...new Set((r.flags || []).map(f => f.code))],
    axis: c?.axis || '—', unit: c?.unit, issue: c ? dataIssue(r,c) : 'WAVE' };
}
// A packet can exist on the server without a measurement in this workspace.
export async function captureState(packet, device) {
  if (!packet.wave) return {status:packet.inputState==='review' || packet.stream==='clock' ? 'review' : 'trend'};
  const imp = await findIndexed('imports','byRequest','iot-'+packet.id);
  const r = imp?.recordId ? await get('records',imp.recordId) : null;
  if (r && !isActive(r)) return { recordId: r.id, status: 'review' };
  if (r && (r.manifest?.iot?.packetId!==packet.id || r.manifest.iot.registration!==device.id ||
    r.sourceSha256!==packet.wave.sha256)) return {status:'review'};
  const recordId = r?.id;
  if (packet.inputState==='review' || packet.stream==='clock') return {recordId,status:'review'};
  if (device.deviceId==='DEMO-01' || packet.stream==='sample' || packet.mode==='SYNTHETIC') return {recordId,status:'RESERVED'};
  if (packet.wave.frames<size) return {recordId,status:'SHORT'};
  if (!r) return {status:'save'};
  const mark = await get('trainingLabels',r.inputRevisionId);
  const info = describe(r, mark?.channel);
  const confirmed = mark && mark.label && mark.reference && groupReady({...info,group:mark.group,groupConfirmed:mark.groupConfirmed});
  return {recordId,status:info.issue || (!confirmed ? info.groupSource==='manual' ? 'confirm' : 'label'
    : info.limited ? 'limited' : 'eligible')};
}

export async function inventory() {
  const [records, marks] = await Promise.all([list('records'), list('trainingLabels')]);
  const saved = new Map(marks.map(m => [m.id, m]));
  return records.filter(isActive).sort(newest).map(r => {
    const mark = saved.get(r.inputRevisionId);
    const info = describe(r, mark?.channel);
    const label = text(r.faultLabel,80).toLowerCase();
    return { ...info, label: mark?.label ?? (Object.hasOwn(classes, label) ? label : ''),
      group: info.groupSource === 'manual' && !mark?.groupConfirmed
        ? info.specimen || '' : mark?.group || info.specimen || info.trajectory || (info.iot ? '' : r.sessionId),
      groupConfirmed: mark?.groupConfirmed === true,
      reference: mark?.reference ?? (r.faultLabelRef || r.failureEventRef || ''), saved: !!mark && (info.groupSource !== 'manual' || mark.groupConfirmed === true) };
  });
}
async function checked(row) {
  const r = await currentData(row.id);
  check(r.inputRevisionId === row.revision, 'STALE');
  const info = describe(r, row.channel);
  check(!info.issue, info.issue);
  const { channels, ...base } = info;
  return { ...base, ...(info.iot ? { groupConfirmed:row.groupConfirmed === true } : {}), channelName: channels.find(c => c.id === info.channel).name, group: text(row.group,160),
    label: text(row.label,80), reference: text(row.reference,360) };
}
const markFor = row => ['trainingLabels', { id: row.revision, recordId: row.id, channel: row.channel, label: row.label,
  group: row.group, groupConfirmed: row.groupConfirmed === true, reference: row.reference, updatedAt: new Date().toISOString(), ...workspaceActor() }];
export async function saveLabels(rows) {
  requireWorkspaceRole('operator');
  return serialize(async () => {
    check(rows.length, 'NO_ROWS');
    const saved = await Promise.all(rows.map(checked));
    check(saved.every(groupReady), 'GROUP_REQUIRED');
    check(saved.every(row => Object.hasOwn(classes,row.label) && row.reference && row.group), 'NO_LABEL');
    await write([...saved.map(markFor), ...saved.map(row => auditEntry('training.label', row.id, row.revision))]);
  });
}

async function featureRow(row) {
  const revision = await get('revisions', row.revision);
  const signal = await get('signals', revision?.record?.signalRevisionId ?? row.revision);
  const data = signal?.channels.find(c => c.id === row.channel);
  check(data?.signal?.length === row.count && data.unit === row.unit, 'BAD_SIGNAL');
  return { ...row, ...await extract(sampleWindows(data.signal), row.hz) };
}
function cancelled(signal) { check(!signal?.aborted, 'CANCEL'); }
async function compute(rows, demo, signal) {
  cancelled(signal);
  if (typeof Worker === 'undefined') {
    if (demo) rows = await teachingData();
    return { rows, ...train(rows, demo) };
  }
  const worker = new Worker(new URL('./field.worker.js', import.meta.url), { type: 'module' });
  let stop, timer;
  try {
    return await new Promise((resolve, reject) => {
      stop = () => reject(new Error('CANCEL'));
      signal?.addEventListener('abort', stop, { once:true });
      worker.onmessage = e => e.data.error ? reject(new Error(e.data.error)) : resolve(e.data);
      timer = setTimeout(() => reject(new Error('WORKER')),180000);
      worker.onmessageerror = worker.onerror = () => reject(new Error('WORKER'));
      worker.postMessage({ rows, demo });
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    worker.terminate();
  }
}

export async function fitWorkspace({ name, rows, demo = false, threshold = 80, signal, onProgress = () => {} }) {
  const actor = requireWorkspaceRole('operator');
  check(Number.isFinite(threshold) && threshold >= 1 && threshold <= 100, 'THRESHOLD');
  const records = [];
  if (!demo) {
    const locked = (await Promise.all(rows.map(checked))).sort((a,b) => a.source.localeCompare(b.source));
    plan(locked);
    for (const row of locked) {
      cancelled(signal);
      records.push(await featureRow(row));
      onProgress(records.length);
    }
  }
  const result = await compute(records, demo, signal);
  cancelled(signal);
  const { split, models } = result;
  const inputs = result.rows.map(({features, ...row}) => row);
  const datasetHash = await digest({protocol, inputs, split});
  const data = { protocol, demo, threshold, datasetHash, inputs, split, models };
  const hash = await digest(data);
  return serialize(async () => {
    cancelled(signal);
    for (const row of records) check((await currentData(row.id)).inputRevisionId === row.revision, 'STALE');
    const existing = (await list('trainingRuns')).find(item => item.hash === hash && item.name === text(name,100));
    if (existing) return existing;
    const row = { id:crypto.randomUUID(), name:text(name,100), createdAt:new Date().toISOString(), ...actor, data, hash };
    await requireStorage(JSON.stringify(row).length * 3);
    cancelled(signal);
    await write([...records.map(markFor), ['trainingRuns', row], auditEntry(demo ? 'training.demo' : 'training.fit', row.id, hash)]);
    return row;
  });
}

export async function registry() {
  const [runs, decisions] = await Promise.all([list('trainingRuns'),list('modelDecisions')]);
  const map = new Map();
  const {actorId} = workspaceActor();
  for (const entry of decisions) {
    if (entry.actorId !== actorId) continue;
    if (!map.has(entry.runId)) map.set(entry.runId, []);
    map.get(entry.runId).push(entry);
  }
  return runs.sort(newest).map(item => ({ ...item, decisions: (map.get(item.id) || []).sort((a,b) => b.sequence - a.sequence) }));
}
export function state(run, id) {
  return run.decisions.find(item => item.model === id && item.hash === run.hash)?.state || 'pending';
}
export function passes(data, model) {
  return !data.demo && data.inputs.every(groupReady) && model.metrics.macroF1 * 100 >= data.threshold && model.metrics.recalls.every(v => v > 0);
}
async function verify(run) {
  check(run?.data?.protocol === protocol && await digest(run.data) === run.hash, 'BAD_MODEL');
}
export async function decide(id, modelId, action, reason, expected, limitsReviewed = false) {
  const actor = requireWorkspaceRole('analyst');
  return serialize(async () => {
    const run = (await registry()).find(r => r.id === id);
    await verify(run);
    const model = run.data.models.find(m => m.id === modelId);
    check(!!model && Object.hasOwn(algorithms, modelId) && !run.data.demo, 'BAD_MODEL');
    const prior = state(run, modelId);
    check(prior === expected && (prior === 'approved' ? action === 'revoked'
      : prior === 'pending' && ['approved','rejected'].includes(action)), 'STALE');
    if (action === 'approved') {
      check(passes(run.data, model), 'CRITERIA');
      if (run.data.inputs.some(row => row.iot && row.limited)) check(limitsReviewed === true, 'CHECK_LIMITS');
    }
    const note = text(reason, 600);
    check(note, 'REASON');
    const record = { id:crypto.randomUUID(), runId:id, hash:run.hash, model:modelId, sequence:run.decisions.length+1,
      state:action, reason:note, limitsReviewed:action === 'approved' && limitsReviewed === true, createdAt:new Date().toISOString(), ...actor };
    await write([['modelDecisions', record], auditEntry('model.' + action, id, modelId)]);
    return record;
  });
}
export function compatible(run, row) {
  const { inputs } = run.data;
  const channel = row.channels?.find(c => c.id === row.channel);
  if (!channel || channel.issue || channel.axis !== inputs[0].axis || channel.unit !== inputs[0].unit ||
    row.hz !== inputs[0].hz) return false;
  const same = (a,b) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
  return !inputs.some(input => same(input.group,row.group) || same(input.specimen,row.specimen) || input.source === row.source || input.session === row.session ||
    (row.origin && input.origin === row.origin) || same(input.trajectory,row.trajectory));
}

export async function applyModel(id, modelId, input) {
  requireWorkspaceRole('analyst');
  const run = (await registry()).find(r => r.id === id);
  await verify(run);
  const model = run.data.models.find(m => m.id === modelId);
  check(model && passes(run.data, model) && state(run, modelId) === 'approved', 'NOT_APPROVED');
  const row = await checked(input);
  const source = await currentData(row.id);
  const mark = await get('trainingLabels', row.revision);
  check(compatible(run, {...describe(source, row.channel), group:mark?.group}), 'IN_SAMPLE');
  const x = await featureRow(row);
  check(!run.data.inputs.some(record => record.signalHash === x.signalHash), 'IN_SAMPLE');
  const scores = predict(model, x.features);
  const choice = scores.indexOf(Math.max(...scores));
  const fresh = (await registry()).find(r => r.id === id);
  check(fresh?.hash === run.hash && state(fresh, modelId) === 'approved', 'NOT_APPROVED');
  check((await currentData(row.id)).inputRevisionId === row.revision, 'STALE');
  const tied = scores.filter(v => Math.abs(v - scores[choice]) < 1e-10).length > 1;
  return { label:tied ? null : run.data.split.labels[choice], scores, labels:run.data.split.labels,
    limited: row.limited || run.data.inputs.some(item => item.limited), channel:row.channelName,
    time:row.time, point:row.point, name:row.name };
}
