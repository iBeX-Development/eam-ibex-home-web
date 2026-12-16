<script setup>
import IotInputs from '../components/IotInputs.vue';
import { modulePath } from '../module-paths.js';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Activity, Download, FileUp, FolderOpen, RotateCcw } from '@lucide/vue';
import { api, inputDataLabel, operatingModeLabel, issueText, may, pretty, readFile, t } from '../client.js';
import { canonicalJson, timestamp } from '../preview/input-validation.js';
import { fileFromSource, patchBatch, readBatch, stageBatch } from '../preview/import-batch.js';
import { calculate } from '../preview/worker-client.js';
import { createExperiment, readExperiment, wakeExperiments } from '../research/experiments.js';
import { benchmarkRelease } from '../research/releases.js';
import { measurementProvenance } from '../preview/measurement-provenance.js';
import { selectSource, selectedSources } from '../research/source-selection.js';
import ImportMapping from '../components/ImportMapping.vue';

const route = useRoute();
const router = useRouter();
const batch = ref(null);
const revision = ref(null);
const recoveredImport = ref(null);
const activeId = ref('');
const equipment = ref([]);
const points = ref([]);
const sessions = ref([]);
const calibrations = ref([]);
const error = ref('');
const modelError = ref('');
const checking = ref(false);
const importIssue = ref(null);
const mappingPanel = ref(null);
const busy = ref(false);
const previewing = ref(false);
const loading = ref(true);
const progress = ref('');
const dragging = ref(false);
const release = ref(null);
const loadingRelease = ref(false);
const launching = ref(false);
const metadataFields = [
  ['specimenId','Биетийн ID','Specimen ID',160], ['faultLabel','Гэмтлийн шошго','Fault label',80],
  ['labelConfidence','Шошгоны нотолгооны түвшин','Label confidence',100],
  ['faultLabelRef','Шошгоны эх лавлагаа','Label source reference',360],
  ['expertSpectrumNote','Спектрийн шинжээчийн тэмдэглэл','Analyst spectrum note',800],
  ['trajectoryId','Насжилтын цувааны ID','Trajectory ID',160], ['failureEventRef','Гэмтлийн үйл явдлын лавлагаа','Failure event reference',360],
];
const samplePath = modulePath('samples/fft-reference.csv');
const localClock = () => new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ulaanbaatar',
}).format(new Date()).replace(' ', 'T');
const defaults = () => ({
  equipmentId: '', pointId: '', sessionId: '', sessionName: '', measuredAt: localClock(), operatingMode: 'steady',
  loadCondition: '', sensorId: '', sensorMount: '', calibrationRef: '', calibrationId: '',
});
const settings = ref(defaults());
const manual = ref({ time: localClock(), value: '', metric: 'RMS', unit: 'mm/s' });
const row = computed(() => batch.value?.rows.find(item => item.id === activeId.value) ?? null);
const readyCount = computed(() => batch.value?.rows.filter(item => item.status === 'ready').length ?? 0);
const pending = computed(() => batch.value?.rows.filter(item => item.include && item.mapping && !['ready','working'].includes(item.status) && item.mapping.kind !== 'rpm') ?? []);
const ready = computed(() => batch.value?.rows.filter(item => item.status === 'ready') ?? []);
const needsAttention = computed(() => batch.value?.rows.filter(item => item.include && item.status==='rejected'
  || item.status==='error' || item.status==='unsupported') ?? []);
const importStep = computed(() => checking.value || needsAttention.value.length ? 3
  : ready.value.length && !pending.value.length ? 4 : batch.value ? 2 : 1);
const steps = computed(() => [
  t('Файл сонгох', 'Choose files'),
  t('Багана ба нэгж', 'Columns and units'),
  t('Чанарын шалгалт', 'Quality checks'),
  t('Хадгалсан хэмжилт', 'Saved measurements'),
]);
const point = computed(() => points.value.find(candidate => candidate.id === (row.value?.pointId ?? settings.value.pointId)));
watch(() => point.value?.id, async (id, earlier, onCleanup) => {
  let stale = false;
  onCleanup(() => { stale = true; });
  calibrations.value = [];
  if (!id) return;
  try {
    const result = await api('/points/' + id + '/calibrations?limit=100');
    if (!stale) calibrations.value = result.items;
  } catch (issue) { if (!stale) caught(issue); }
});
const modeInput = computed({
  get: () => operatingModeLabel(settings.value.operatingMode),
  set: value => { settings.value.operatingMode = value; },
});

const speedChoices = computed(() => (batch.value?.rows ?? []).filter(item => item.id !== row.value?.id && item.mapping?.kind === 'rpm' && item.sha256));
const attachments = computed(() => batch.value?.rows.filter(item => item.status === 'attachment') ?? []);
const cohort = computed(() => [...new Map(selectedSources(batch.value?.rows ?? []).map(item => [item.sha256, item])).values()]);
const sourceHashes = computed(() => cohort.value.map(item => item.sha256));
const selection = computed(() => selectSource(sourceHashes.value, release.value));
const cohortKey = computed(() => selection.value.eligible.length
  ? JSON.stringify([selection.value.releaseId, selection.value.splitSha256]) : '');
const experimentId = computed(() => cohortKey.value ? batch.value?.cohortExperiments?.[cohortKey.value] : null);
watch([() => batch.value?.id, () => selection.value.dataset], ([id, dataset], _, onCleanup) => {
  let stale = false;
  onCleanup(() => { stale = true; });
  release.value = null;
  modelError.value = '';
  loadingRelease.value = !!id && !!dataset;
  if (!loadingRelease.value) return;
  void loadBenchmark();
  async function loadBenchmark() {
    try {
      const selectedRelease = await benchmarkRelease(dataset);
      if (stale || !selectedRelease) return;
      const previousId = batch.value.experimentId;
      if (previousId) {
        const previous = await readExperiment(previousId);
        if (stale) return;
        if (previous?.lock.releaseId === selectedRelease.id && previous.lock.splitSha256 === selectedRelease.splitSha256) {
          const key = JSON.stringify([selectedRelease.id, selectedRelease.splitSha256]);
          (batch.value.cohortExperiments ??= {})[key] = previousId;
        }
      }
      release.value = selectedRelease;
    } catch (issue) { if (!stale) modelError.value = message(issue); }
    finally { if (!stale) loadingRelease.value = false; }
  }
});

const selectionMessage = computed(() => ({
  NO_MATCH: t('Энэ хэмжилтэд нийцсэн, баталгаажсан загварын хувилбар одоогоор алга. Боломжтой DSP шинжилгээ ажиллана.', 'No validated model release matches this measurement. Available DSP analysis can proceed.'),
  MIXED_SOURCES: t('Багцад өөр өөр эх байна. Нэг жишиг туршилтад нийцэх эхийг тусад нь сонгоно.', 'This batch contains different sources. Select a single benchmark cohort.'),
  RELEASE_PENDING: t('Эх датасетийг хэшээр танилаа. Гүйцэтгэх жишиг хувилбар баталгаажихыг хүлээж байна.', 'Identified the source by hash. An executable release is pending.'),
  COHORT_INCOMPLETE: t('Эхийг хэшээр танилаа. Энэ датасетийн баталгаажуулалтын эх файлуудыг бүрэн оруулна уу.', 'Source recognized by hash. Import the full validation set for this dataset.'),
  VERIFIED_ARCHIVE: t('Албан Ottawa v1 архивын SHA-256 таарлаа. Түгжсэн D горимын багцыг ашиглана.', 'Official Ottawa v1 archive hash matches. The locked D-profile cohort is used.'),
  VERIFIED_VALIDATION: t('Баталгаажуулалтын эх файлуудын SHA-256 таарлаа.', 'The validation source hashes match.'),
  VERIFIED_COHORT: t('Хэвлэгдсэн багцын бүх эхийн SHA-256 таарлаа. Түгжсэн баталгаажуулалтын бичлэгүүдийг ашиглана.', 'The full source cohort matches. Evaluation uses the locked validation records.'),
}[selection.value.reason]));
const labels = computed(() => ({
  pending: t('Зураглал', 'Mapping'), working: t('Шалгаж байна', 'Validating'), ready: t('Хадгалсан', 'Saved'),
  rejected: t('Засах шаардлагатай', 'Needs correction'), error: t('Засах шаардлагатай', 'Needs correction'),
  unsupported: t('Адаптер шаардлагатай', 'Adapter required'), dataset: t('Жишиг эх', 'Benchmark source'),
  benchmark: t('Жишиг архив', 'Benchmark archive'), provenance: t('Хөрвүүлсэн бичлэгийн эх', 'Conversion source'), attachment: t('Хавсралт', 'Attachment'),
  waveform: t('Долгион', 'Waveform'), spectrum: t('Спектр', 'Spectrum'), psd: 'PSD', trend: t('Тренд', 'Trend'), rpm: 'RPM',
}));
const limits = computed(() => t('128 MiB / файл · 2 000 000 дээж · 256 оролт / багц', '128 MiB / file · 2,000,000 samples · 256 inputs / batch'));
const plain = value => JSON.parse(JSON.stringify(value));
const message = issueText;
function caught(problem) { error.value = message(problem); }
const rowName = item => item.sheet ? item.path + ' · ' + item.sheet : item.path;

async function readPoints(preferred) {
  const equip = settings.value.equipmentId;
  const result = equip ? (await api('/equipment/' + equip + '/points')).items : [];
  if (settings.value.equipmentId !== equip) return;
  points.value = result;
  settings.value.pointId = result.find(item => item.id === preferred)?.id ?? result[0]?.id ?? '';
  await readSessions(settings.value.sessionId);
}
async function readSessions(preferred) {
  const active = settings.value.pointId;
  const result = active ? (await api('/points/' + active + '/sessions?limit=100')).items : [];
  if (settings.value.pointId !== active) return;
  sessions.value = result;
  settings.value.sessionId = result.some(item => item.id === preferred) ? preferred : '';
}
async function equipmentChanged() {
  settings.value.sessionId = '';
  for (const item of batch.value?.rows ?? []) if (item.status !== 'ready') item.pointId = null;
  await readPoints();
}
async function restore() {
  if (typeof route.query.batch !== 'string') return;
  batch.value = await readBatch(route.query.batch);
  if (!batch.value) throw new Error(t('Хадгалсан импортын багц олдсонгүй.', 'The saved import batch was not found.'));
  activeId.value = batch.value.rows[0]?.id ?? '';
  if (batch.value.settings) settings.value = { ...defaults(), ...batch.value.settings };
  for (const item of batch.value.rows) {
    if (item.status === 'working') {
      item.status = 'pending';
      item.issue = null;
    }
  }
}
async function selectFiles(files) {
  if (!files.length || busy.value || revision.value) return;
  error.value = modelError.value = '';
  busy.value = true;
  progress.value = t('Эх файлыг шалгаж байна…', 'Inspecting source files…');
  try {
    batch.value = await stageBatch(files, (i, n) => {
      progress.value = t('Эх файлыг шалгаж байна', 'Inspecting source file') + ' ' + i + ' / ' + n;
    });
    activeId.value = batch.value.rows.find(item => item.mapping && item.include)?.id ?? batch.value.rows[0]?.id ?? '';
    await router.replace({ path: '/import', query: { ...route.query, example: undefined, batch: batch.value.id } });
    if (!settings.value.sessionName) settings.value.sessionName = t('Хэмжилт', 'Measurement') + ' · ' + settings.value.measuredAt.replace('T', ' ');
  } catch (problem) { caught(problem); }
  finally { busy.value = false; progress.value = ''; }
}
function pick(event) {
  const files = [...event.target.files];
  event.target.value = '';
  return selectFiles(files);
}
async function example() {
  try {
    const response = await fetch(samplePath);
    if (!response.ok) throw new Error(t('Жишиг файл олдсонгүй.', 'Reference file was unavailable.'));
    await selectFiles([new File([await response.blob()], 'fixed_speed_fft.csv', { type: 'text/csv' })]);
    if (row.value?.mapping) row.value.mapping.declaredRateHz = 4096;
  } catch (problem) { caught(problem); }
}
function manualReading() {
  const { time, value, metric, unit } = manual.value;
  if (!time || !metric.trim() || typeof value !== 'number' || !Number.isFinite(value) || !unit) {
    error.value = t('Хэмжсэн цаг, үзүүлэлт, тоон утга ба нэгж оруулна уу.', 'Enter the measurement time, metric, numeric value and unit.');
    return;
  }
  const date = new Date(timestamp(time));
  if (!Number.isFinite(date.valueOf())) {
    error.value = t('Хэмжсэн огноо, цагийг дахин шалгана уу.', 'Check the measurement date and time.');
    return;
  }
  const json = JSON.stringify({ columns: ['Time', metric.trim() + ' (' + unit + ')'], rows: [[date.toISOString(), value]] });
  void selectFiles([new File([json], 'manual-reading.json', { type: 'application/json' })]).then(() => {
    if (!row.value?.mapping || row.value.name !== 'manual-reading.json') return;
    row.value.mapping.kind = 'trend';
    row.value.mapping.timeUnit = 'iso';
    row.value.mapping.channels[0].unit = unit;
    settings.value.measuredAt = time;
  });
}
async function startBenchmark() {
  const active = batch.value, match = selection.value, cohortId = cohortKey.value;
  if (!active?.id || !cohortId || launching.value || loadingRelease.value) return;
  launching.value = true;
  modelError.value = '';
  try {
    const experiment = await createExperiment(match.eligible, { dataset: match.dataset, batchId: active.id, sourceHashes: match.fingerprints });
    (active.cohortExperiments ??= {})[cohortId] = experiment.id;
    await patchBatch(active.id, saved => { (saved.cohortExperiments ??= {})[cohortId] = experiment.id; });
    void wakeExperiments().catch(err => { modelError.value = message(err); });
  } catch (problem) { modelError.value = message(problem); }
  finally { launching.value = false; }
}

function snapshot(item) {
  if (item.originalPath && !item.originalSource) throw new Error(t('Манифестад заасан эх дутуу.', 'Original file required by the manifest is missing.'));
  const current = plain(item.mapping);
  const selectedPoint = points.value.find(value => value.id === (item.pointId || settings.value.pointId));
  const rule = candidate => ({ ...candidate, axis: candidate.axis || selectedPoint?.axis || 'Radial',
    offset: candidate.offset === '' ? null : candidate.offset });
  return { ...current, channels: current.channels.map(rule), rpm: current.rpm || null,
    declaredRateHz: current.declaredRateHz === '' ? null : current.declaredRateHz ?? null,
    firstRow: current.firstRow === '' ? null : current.firstRow, lastRow: current.lastRow === '' ? null : current.lastRow,
    provenance: measurementProvenance(item.provenance, current.provenance),
    sensorId: settings.value.sensorId, sensorMount: settings.value.sensorMount, calibrationRef: current.calibrationRef || settings.value.calibrationRef,
    calibrationId: settings.value.calibrationId || null,
    format: item.format, sourcePath: item.path, sheet: item.sheet, sourceArchive: item.parent ?? null, originalSource: item.originalSource ?? revision.value?.originalSource ?? null,
    sourceDataset: item.source ? { ...item.source } : null, importBatchId: revision.value?.importBatchId ?? batch.value.id,
    attachments: revision.value?.attachments ?? attachments.value.filter(entry => entry.attach).map(({ sha256, name, path }) => ({ sha256, name, path })),
  };
}
async function readPreview() {
  const item = row.value;
  if (!item?.mapping || previewing.value) return;
  previewing.value = true;
  error.value = '';
  try {
    const original = revision.value
      ? new File([await readFile('/records/' + revision.value.id + '/imported')], revision.value.filename)
      : await fileFromSource(item);
    const preview = await calculate({ type: 'INSPECT', file: original, options: plain(item.mapping) });
    const page = preview.items[0];
    if (page.error) throw Object.assign(new Error(page.error.detail), page.error);
    item.header = page.header;
    item.preview = page.preview;
  } catch (problem) { caught(problem); }
  finally { previewing.value = false; }
}

async function storeItem(item) {
  if (!batch.value.id || revision.value) return;
  const raw = plain(item), input = plain(settings.value);
  await patchBatch(batch.value.id, saved => {
    const i = saved.rows.findIndex(candidate => candidate.id === raw.id);
    if (i >= 0) saved.rows[i] = raw;
    saved.settings = input;
    for (const attachment of attachments.value) {
      const found = saved.rows.find(row => row.id === attachment.id);
      if (found) found.attach = !!attachment.attach;
    }
  });
}
function prepared(item) {
  const manifest = snapshot(item);
  if (manifest.kind === 'waveform' && item.speedId && !revision.value) {
    const source = batch.value.rows.find(candidate => candidate.id === item.speedId);
    if (!source?.mapping) throw new Error('RPM файл сонгоно уу.');
    const { channels, ...speed } = plain(source.mapping);
    manifest.speed = { ...speed, column: channels[0]?.column, offsetSeconds: item.speedOffset || 0 };
  }
  if (revision.value?.manifest.speed) manifest.speed = revision.value.manifest.speed;
  return manifest;
}
async function saveRow(item) {
  let manifest = prepared(item);
  const selectedPoint = item.pointId || settings.value.pointId;
  const sessionId = revision.value?.sessionId ?? (selectedPoint === settings.value.pointId ? settings.value.sessionId : '');
  let sessionDraft = null;
  if (!sessionId) {
    const measured = timestamp(settings.value.measuredAt);
    if (!Number.isFinite(measured)) throw new Error(t('Хэмжсэн огноо, цагийг дахин шалгана уу.', 'Check the measurement date and time.'));
    const measuredAt = new Date(measured).toISOString();
    const name = (settings.value.sessionName.trim() + ' · ' + (item.sheet ?? item.name)).slice(0, 160);
    const body = { name, measuredAt, operatingMode: settings.value.operatingMode, loadCondition: settings.value.loadCondition,
      rpm: null, remeasureId: route.query.remeasure, remeasureTargetId: route.query.target };
    const encoded = canonicalJson([selectedPoint, body]);
    if (item.sessionFingerprint !== encoded) {
      item.sessionKey = crypto.randomUUID();
      item.sessionFingerprint = encoded;
    }
    sessionDraft = { pointId: selectedPoint, key: item.sessionKey, measurement: body };
  }
  if (sessionId) manifest = { ...manifest, sessionId };
  const fingerprint = canonicalJson([manifest, item.speedId, sessionDraft]);
  if (item.attemptFingerprint !== fingerprint || item.status === 'rejected') {
    item.attemptKey = crypto.randomUUID();
    item.attemptFingerprint = fingerprint;
  }
  item.issue = null;
  item.status = 'working';
  await storeItem(item);
  let result;
  if (revision.value) {
    result = await api('/records/' + revision.value.id + '/revisions', {
      method: 'POST', idempotencyKey: item.attemptKey, body: { baseRevisionId: revision.value.inputRevisionId, manifest },
    });
  } else {
    const form = new FormData();
    form.set('file', await fileFromSource(item));
    form.set('manifest', JSON.stringify(manifest));
    if (sessionDraft) form.set('session', JSON.stringify(sessionDraft));
    if (manifest.speed) form.set('speedFile', await fileFromSource(batch.value.rows.find(candidate => candidate.id === item.speedId)));
    result = await api('/imports', { method: 'POST', body: form, idempotencyKey: item.attemptKey });
  }
  item.importId = result.id;
  if (result.status === 'READY') {
    item.record = await api('/records/' + result.recordId);
    item.status = 'ready';
  } else {
    item.status = 'rejected';
    item.issue = result.issue;
  }
  await storeItem(item);
}
async function submit() {
  if (busy.value || !pending.value.length) return;
  error.value = '';
  if (!settings.value.pointId || (!settings.value.sessionId && !settings.value.sessionName.trim())) {
    error.value = t('Хэмжилтийн цэг, сессийн нэрээ оруулна уу.', 'Choose a measurement point and enter a session name.');
    return;
  }
  busy.value = checking.value = true;
  const chosen = [...pending.value];
  try {
    for (const [index, item] of chosen.entries()) {
      progress.value = t('Импорт шалгаж байна', 'Validating import') + ' ' + (index + 1) + ' / ' + chosen.length;
      try { await saveRow(item); }
      catch (problem) {
        item.status = 'rejected';
        item.issue = { code: problem.code, detail: message(problem), row: problem.row, path: problem.path };
        await storeItem(item);
      }
    }
    if (chosen.every(item => item.status === 'ready') && !revision.value && !experimentId.value) await startBenchmark();
    if (chosen.some(item => item.status !== 'ready')) {
      activeId.value = chosen.find(item => item.status !== 'ready').id;
      await nextTick();
      importIssue.value?.focus();
    }
  } catch (problem) { caught(problem); }
  finally { busy.value = checking.value = false; progress.value = ''; }
}
async function openIssue(item) {
  activeId.value = item.id;
  await nextTick();
  const issue = item.issue ?? {};
  const field = issue.path === 'declaredRateHz' ? '[data-mapping=rate]'
    : issue.path === 'amplitudeScale' ? '[data-mapping=scale]'
    : issue.code === 'SIGNAL_UNIT_MISSING' ? '[data-mapping=unit]'
    : issue.code === 'AXIS_VALUE_INVALID' ? '[data-mapping=time-unit]' : '';
  const targeted = field && mappingPanel.value?.querySelector(field + (issue.code === 'SIGNAL_UNIT_MISSING'
    && issue.path?.startsWith('columns.') ? '[data-column="' + Number(issue.path.slice(8)) + '"]' : ''));
  (targeted || importIssue.value || mappingPanel.value)?.focus();
}
async function resumeLegacy() {
  busy.value = true;
  try {
    recoveredImport.value = await api('/imports/' + recoveredImport.value.id + '/resume', { method: 'POST' });
  } catch (problem) { caught(problem); } finally { busy.value = false; }
}
async function downloadSource(item) {
  try {
    const file = await fileFromSource(item);
    const href = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = href;
    link.download = item.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  } catch (problem) { caught(problem); }
}
async function openRevision(id) {
  const record = await api('/records/' + id);
  revision.value = record;
  settings.value = { ...settings.value, equipmentId: record.equipmentId, pointId: record.pointId, sessionId: record.sessionId,
    sessionName: record.sessionName, sensorId: record.sensorId, sensorMount: record.sensorMount, calibrationRef: record.calibrationRef,
    calibrationId: record.calibration?.id ?? record.manifest.calibrationId ?? '' };
  await readPoints(record.pointId);
  const file = new File([await readFile('/records/' + id + '/imported')], record.filename);
  const table = await calculate({ type: 'INSPECT', file, options: record.manifest });
  const preview = table.items[0];
  if (preview.error) throw new Error(preview.error.detail);
  const item = {
    id: record.id, path: record.sourcePath ?? record.filename, name: record.filename, size: record.bytes, sha256: record.sourceSha256,
    sheet: record.sheet ?? null, source: record.sourceDataset, parent: record.sourceArchive, format: table.format,
    provenance: measurementProvenance(record.manifest.provenance, record),
    mapping: { ...preview.mapping, ...record.manifest }, preview: preview.preview, header: preview.header, status: 'pending', include: true,
  };
  batch.value = { id: null, rows: [item], archives: [] };
  activeId.value = item.id;
}
onMounted(async () => {
  try {
    if (typeof route.query.importId === 'string') {
      recoveredImport.value = await api('/imports/' + route.query.importId);
      return;
    }
    await restore();
    equipment.value = (await api('/equipment')).items;
    if (typeof route.query.revision === 'string') {
      await openRevision(route.query.revision);
      return;
    }
    settings.value.equipmentId ||= equipment.value.find(item => item.id === route.query.equipment)?.id ?? equipment.value[0]?.id ?? '';
    settings.value.sessionId ||= typeof route.query.sessionId === 'string' ? route.query.sessionId : '';
    await readPoints(settings.value.pointId || route.query.point);
    if (route.query.remeasure && !settings.value.sessionName) settings.value.sessionName = t('Давтан хэмжилт', 'Repeat measurement');
    if (route.query.example === '1' && !batch.value) await example();
  } catch (problem) { caught(problem); }
  finally { loading.value = false; }
});
</script>

<template>
  <section class="stack import-page">
    <header class="page-head">
      <div><h1>{{ revision ? t('Импортын зураглал засах', 'Revise import mapping') : t(...inputDataLabel) }}</h1>
        <p>{{ t('Эх файл, дохионы төрөл, суваг ба нэгжийг шалгаж хадгална.', 'Inspect the source, signal type, channels and units before saving.') }}</p></div>
      <div class="row"><RouterLink class="btn small" to="/iot">{{ t('IoT холболт','IoT connections') }}</RouterLink><RouterLink class="btn" to="/measurements">{{ t('Хэмжилтүүд', 'Measurements') }}</RouterLink></div>
    </header>
    <IotInputs v-if="!revision&&!recoveredImport"/>
    <div v-if="error" class="flash error" role="alert">{{ error }}</div>
    <div v-if="!may('operator')" class="flash error">{{ t('Импорт хийх эрх шаардлагатай.', 'Import permission is required.') }}</div>
    <div v-else-if="recoveredImport" class="panel stack">
      <h2>{{ recoveredImport.filename }}</h2>
      <p v-if="recoveredImport.issue" class="flash error">{{ recoveredImport.issue.detail }}</p>
      <RouterLink v-if="recoveredImport.recordId" class="btn primary import-compact-button" :to="'/measurements/'+recoveredImport.recordId">{{ t('Хэмжилт нээх', 'Open measurement') }}</RouterLink>
      <button v-if="recoveredImport.status==='VALIDATING'" class="btn import-compact-button" :disabled="busy" @click="resumeLegacy"><RotateCcw :size="15"/>{{ t('Импорт үргэлжлүүлэх', 'Resume import') }}</button>
      <a class="btn import-compact-button" href="#/import" @click="recoveredImport=null">{{ t('Шинэ импорт', 'New import') }}</a>
    </div>
    <template v-else>
      <ol v-if="!revision" class="import-progress" :aria-label="t('Импортын явц', 'Import progress')">
        <li v-for="(step, index) in steps" :key="index" :aria-current="importStep===index + 1 ? 'step' : undefined">
          <span>{{ index + 1 }}</span>{{ step }}
        </li>
      </ol>
      <article v-if="!revision" class="panel stack compact import-source" :class="{dragging}" @dragover.prevent="dragging=true" @dragleave="dragging=false" @drop.prevent="dragging=false; selectFiles([...$event.dataTransfer.files])">
        <div class="row spread">
          <div><h2>{{ t('Эх өгөгдөл', 'Source data') }}</h2><p class="muted">CSV, TSV, XLSX, MAT, UFF, LVM, NPY, ZIP · {{ limits }}</p></div>
          <div class="row">
            <label class="btn primary input-button"><FileUp :size="16"/>{{ t('Файл сонгох', 'Choose files') }}<input type="file" multiple :disabled="busy || loading" @change="pick"></label>
            <label class="btn input-button"><FolderOpen :size="16"/>{{ t('Хавтас сонгох', 'Choose folder') }}<input type="file" webkitdirectory multiple :disabled="busy || loading" @change="pick"></label>
            <button class="btn" :disabled="busy || loading" @click="example">{{ t('Жишиг CSV сонгох', 'Select reference CSV') }}</button>
          </div>
        </div>
        <p v-if="progress" class="flash info" role="status">{{ progress }}</p>
        <details>
          <summary>{{ t('Гараар хэмжилт бүртгэх', 'Enter a measurement manually') }}</summary>
          <div class="fields">
            <label class="field"><span>{{ t('Хэмжсэн цаг · UTC+08', 'Measured time · UTC+08') }}</span><input v-model="manual.time" type="datetime-local"></label>
            <label class="field"><span>{{ t('Үзүүлэлт', 'Metric') }}</span><input v-model.trim="manual.metric" maxlength="80" placeholder="RMS"></label>
            <label class="field"><span>{{ t('Утга', 'Value') }}</span><input v-model.number="manual.value" type="number" step="any"></label>
            <label class="field"><span>{{ t('Нэгж', 'Unit') }}</span><select v-model="manual.unit"><option>mm/s</option><option>m/s²</option><option>g</option><option>µm</option><option>rpm</option><option>°C</option><option>A</option></select></label>
          </div>
          <button class="btn small" :disabled="busy" @click="manualReading">{{ t('Урьдчилж харах', 'Preview reading') }}</button>
        </details>
        <details>
          <summary>{{ t('Дэмжих оролт', 'Supported inputs') }}</summary>
          <div class="stack compact">
            <p>{{ t('Шууд импорт', 'Direct import') }} · CSV, TSV, TXT, ASC, DAT, XLSX, JSON, NDJSON, MAT, UFF/UNV, LVM, NPY/NPZ, WAV, BIN/RAW, ZIP, GZIP/TAR.</p>
            <p>{{ t('Хөрвүүлж оруулах', 'Convert before importing') }} · TDMS, MAT v7.3/HDF5, Parquet/Arrow, FLAC, {{ t('хуучин Excel болон багажийн тусгай формат.', 'legacy Excel and vendor-specific formats.') }}</p>
            <p>{{ t('Хавсралт', 'Attachments') }} · PDF, DOCX, JPEG, PNG, WebP, MP3, MP4.</p>
          </div>
        </details>
      </article>

      <section v-if="needsAttention.length" class="flash warn import-alert" role="region" :aria-label="t('Засах оролтууд', 'Inputs needing attention')">
        <h2>{{ t('Шалгах оролт', 'Inputs needing attention') }} · {{ needsAttention.length }}</h2>
        <button v-for="item in needsAttention" :key="item.id" type="button" class="btn small" @click="openIssue(item)">{{ rowName(item) }}</button>
      </section>

      <div v-if="batch" class="import-grid">
        <aside class="panel stack compact import-list">
          <div class="row spread"><h2>{{ t('Багцын оролт', 'Batch inputs') }}</h2><span class="pill blue">{{ readyCount }} / {{ batch.rows.length }}</span></div>
          <div class="import-rows">
            <div v-for="item in batch.rows" :key="item.id" class="import-row" :class="{selected: activeId===item.id}">
              <input v-if="item.mapping && item.mapping.kind!=='rpm'" v-model="item.include" type="checkbox" :disabled="busy || launching || item.status==='ready'" @change="storeItem(item).catch(caught)" :aria-label="t('Импортод хамруулах ', 'Include ') + rowName(item)">
              <input v-if="['benchmark','dataset'].includes(item.status)" type="checkbox" :checked="item.benchmarkInclude!==false" :disabled="busy || launching"
                :aria-label="t('Жишигт хамруулах ', 'Include in benchmark ') + rowName(item)" @change="item.benchmarkInclude=$event.target.checked; storeItem(item).catch(caught)">
              <input v-if="item.status==='attachment'" v-model="item.attach" type="checkbox" :disabled="busy" :aria-label="t('Хэмжилтэд хавсаргах ', 'Attach to measurements ') + item.name">
              <button type="button" class="import-row-name" :title="rowName(item)" :aria-pressed="activeId===item.id" @click="activeId=item.id">
                <strong>{{ item.name }}<template v-if="item.sheet"> · {{ item.sheet }}</template></strong>
                <small>{{ labels[item.status] }}<template v-if="item.mapping"> · {{ labels[item.mapping.kind] }}</template><template v-if="item.source"> · {{ item.source.dataset }}</template></small>
              </button>
            </div>
          </div>
          <a class="btn small import-compact-button" :href="samplePath" download="fixed_speed_fft.csv"><Download :size="15"/>{{ t('Жишиг CSV татах', 'Download reference CSV') }}</a>
        </aside>

        <article v-if="row" ref="mappingPanel" class="panel stack" tabindex="-1">
          <header class="panel-title">
            <h2>{{ row.name }}<template v-if="row.sheet"> · {{ row.sheet }}</template></h2>
            <button v-if="row.sha256 && !row.referenceOnly && !revision && !['unsupported','error'].includes(row.status)" class="btn small" @click="downloadSource(row)"><Download :size="15"/>{{ t('Эх файл', 'Source file') }}</button>
          </header>
          <div v-if="row.source" class="row"><span class="pill blue">{{ row.source.dataset }}</span><span class="muted">{{ row.source.member }}</span></div>
          <p v-if="row.path!==row.name" class="muted import-path">{{ row.path }}</p>
          <div v-if="row.issue" ref="importIssue" tabindex="-1" :class="['flash', row.status==='dataset' ? 'warn' : 'error']" role="status">
            {{ row.issue.detail }}<template v-if="row.issue.row"> · {{ t('Мөр', 'Row') }} {{ row.issue.row }}</template><template v-if="row.issue.path"> · {{ row.issue.path }}</template>
          </div>
          <template v-if="row.status==='ready'">
            <p>{{ pretty(row.record.sampleCount) }} {{ t('дээж', 'samples') }}<template v-if="row.record.sampleRate"> · {{ pretty(row.record.sampleRate) }} Hz</template> · {{ row.record.allowedAnalyses.join(' / ').toUpperCase() }}</p>
            <div v-for="flag in row.record.flags" :key="flag.code + (flag.channelRef ?? '')" class="flash warn">{{ flag.detail }}</div>
            <div class="row">
              <RouterLink class="btn primary" :to="{path:'/analysis',query:{records:row.record.id,run:'1'}}"><Activity :size="16"/>{{ t('Шинжилгээнд нээх', 'Open in analysis') }}</RouterLink>
              <RouterLink class="btn" :to="'/measurements/' + row.record.id">{{ t('Бичлэг нээх', 'Open record') }}</RouterLink>
            </div>
          </template>
          <template v-else-if="row.mapping">
            <fieldset class="mapping-fields" :disabled="busy || previewing">
              <ImportMapping :key="row.id" :row="row" :point-axis="point?.axis" @refresh="readPreview"/>
              <div v-if="row.mapping.kind==='waveform' && speedChoices.length && !revision" class="fields">
                <label class="field"><span>{{ t('Дагалдах RPM файл', 'Companion RPM file') }}</span>
                  <select v-model="row.speedId" :disabled="row.mapping.speedColumn != null">
                    <option :value="null">—</option><option v-for="speed in speedChoices" :key="speed.id" :value="speed.id">{{ rowName(speed) }}</option>
                  </select>
                </label>
                <label v-if="row.speedId" class="field"><span>{{ t('RPM цагийн зөрүү · s', 'RPM time offset · s') }}</span><input v-model.number="row.speedOffset" type="number" step="any" placeholder="0"></label>
              </div>
              <label v-if="!revision && !settings.sessionId" class="field"><span>{{ t('Энэ файлын хэмжилтийн цэг', 'Measurement point for this file') }}</span>
                <select v-model="row.pointId"><option :value="null">{{ t('Багцын цэг', 'Batch point') }}</option><option v-for="p in points" :key="p.id" :value="p.id">{{ p.code }} · {{ p.name }}</option></select>
              </label>
            </fieldset>
          </template>
          <p v-else-if="row.status==='attachment'" class="muted">{{ t('Хавсаргах бичлэгүүдээ багцаас сонгоно уу.', 'Select measurements in the batch to link this attachment.') }}</p>
          <code v-if="row.sha256" class="import-hash">SHA-256 · {{ row.sha256 }}</code>
          <details v-if="row.mapping && row.mapping.kind!=='rpm'">
            <summary>{{ t('Биет ба гэмтлийн нотолгоо','Specimen and fault provenance') }}</summary>
            <div class="fields three">
              <label v-for="[key,mn,en,max] in metadataFields" :key="key" class="field"><span>{{ t(mn,en) }}</span>
                <input :value="row.provenance?.[key] ?? ''" :maxlength="max" :disabled="busy || row.status==='ready'"
                  @input="(row.provenance ??= {})[key]=$event.target.value" @change="storeItem(row).catch(caught)">
              </label>
            </div>
          </details>
        </article>
      </div>

      <article v-if="batch && (pending.length || ready.length)" class="panel stack">
        <header class="panel-title"><h2>{{ t('Төхөөрөмж ба хэмжилтийн сесс', 'Equipment and measurement session') }}</h2></header>
        <fieldset class="mapping-fields" :disabled="busy || !!revision">
          <div class="fields three">
            <label class="field"><span>{{ t('Төхөөрөмж', 'Equipment') }}</span><select v-model="settings.equipmentId" @change="equipmentChanged().catch(caught)"><option v-for="asset in equipment" :key="asset.id" :value="asset.id">{{ asset.name }}</option></select></label>
            <label class="field"><span>{{ t('Хэмжилтийн цэг', 'Measurement point') }}</span><select v-model="settings.pointId" @change="readSessions().catch(caught)"><option v-for="p in points" :key="p.id" :value="p.id">{{ p.code }} · {{ p.name }}</option></select></label>
            <label class="field"><span>{{ t('Сесс', 'Session') }}</span><select v-model="settings.sessionId"><option value="">{{ t('Шинэ сесс', 'New session') }}</option><option v-for="session in sessions" :key="session.id" :value="session.id">{{ session.name }}</option></select></label>
            <template v-if="!settings.sessionId">
              <label class="field"><span>{{ t('Сессийн нэр', 'Session name') }}</span><input v-model.trim="settings.sessionName" maxlength="115"></label>
              <label class="field"><span>{{ t('Хэмжсэн цаг · UTC+08', 'Measured time · UTC+08') }}</span><input v-model="settings.measuredAt" type="datetime-local"></label>
              <label class="field"><span>{{ t('Ажиллагааны горим', 'Operating mode') }}</span><input v-model.trim="modeInput" maxlength="160"></label>
              <label class="field"><span>{{ t('Ачааллын нөхцөл', 'Load condition') }}</span><input v-model.trim="settings.loadCondition" maxlength="160"></label>
            </template>
          </div>
        </fieldset>
        <details>
          <summary>{{ t('Мэдрэгч ба калибровк', 'Sensor and calibration') }}</summary>
          <div class="fields three">
            <label class="field"><span>{{ t('Мэдрэгчийн ID', 'Sensor ID') }}</span><input v-model.trim="settings.sensorId" maxlength="160"></label>
            <label class="field"><span>{{ t('Мэдрэгчийн бэхэлгээ', 'Sensor mounting') }}</span><input v-model.trim="settings.sensorMount" maxlength="160"></label>
            <label class="field"><span>{{ t('Бүртгэлтэй калибровк', 'Registered calibration') }}</span>
              <select v-model="settings.calibrationId" @change="settings.sensorId = calibrations.find(item => item.id === settings.calibrationId)?.sensorId || settings.sensorId">
                <option value="">{{ t('Гэрчилгээ сонгоогүй', 'No certificate selected') }}</option>
                <option v-for="item in calibrations" :key="item.id" :value="item.id">{{ item.sensorId }} · {{ item.number }} · {{ item.min }} – {{ item.max }} {{ item.unit }}</option>
              </select>
            </label>
            <label class="field"><span>{{ t('Калибровкийн тэмдэглэл', 'Calibration note') }}</span><input v-model.trim="settings.calibrationRef" maxlength="160"></label>
          </div>
        </details>
        <div class="row">
          <button v-if="pending.length" class="btn primary" :disabled="busy || previewing" @click="submit"><FileUp :size="16"/>{{ revision ? t('Хувилбар хадгалах', 'Save revision') : t('Сонгосныг шалгаж хадгалах', 'Validate and save selected') }} · {{ pending.length }}</button>
          <RouterLink v-if="ready.length>1" class="btn" :to="{path:'/analysis',query:{records:ready.slice(0,6).map(x=>x.record.id).join(',')}}"><Activity :size="16"/>{{ t('Шинжилгээнд хамт нээх', 'Open together in analysis') }}</RouterLink>
        </div>
      </article>

      <article v-if="batch && !revision" class="panel stack compact">
        <div class="row spread"><h2>{{ t('Датасет ба загварын сонголт', 'Dataset and model selection') }}</h2><span v-if="selection.dataset" class="pill blue">{{ selection.dataset }} · {{ selection.version }}</span></div>
        <p v-if="loadingRelease" role="status">{{ t('Сонгосон эхийн үнэлгээний багцыг шалгаж байна…','Checking the selected evaluation release…') }}</p>
        <p v-else>{{ selectionMessage }}</p>
        <details v-if="cohort.length">
          <summary>{{ t('Үнэлгээнд шалгасан эх файл','Sources checked for evaluation') }} · {{ cohort.length }}</summary>
          <div v-for="entry in cohort" :key="entry.sha256" class="row"><span>{{ entry.path }}</span><small class="mono">{{ entry.sha256 }}</small></div>
        </details>
        <p v-if="selection.eligible.length && !experimentId" class="muted">{{ t('Систем тохирох загваруудыг сонгосон. Хэмжилтийг хадгалахад үнэлгээ эхэлнэ. Жишиг файлыг эндээс шууд үнэлж болно.', 'The system selected eligible models. Evaluation starts after saving measurements. Run benchmark-only files here.') }}</p>
        <p v-if="modelError" class="flash warn">{{ modelError }}</p>
        <div class="row">
          <RouterLink v-if="experimentId" class="btn primary" :to="{path:'/research',query:{experiment:experimentId,tab:'experiments'}}">{{ t('Туршилтын үр дүн', 'Experiment results') }} · {{ selection.eligible.length }}</RouterLink>
          <button v-else-if="selection.eligible.length" class="btn primary" type="button" :disabled="busy || launching" @click="startBenchmark">{{ t('Жишиг үнэлгээ эхлүүлэх','Start benchmark evaluation') }} · {{ selection.eligible.length }}</button>
          <RouterLink v-else-if="selection.dataset" class="btn" :to="{path:'/research',query:{dataset:selection.dataset,tab:'datasets'}}">{{ t('Датасетийн төлөв', 'Dataset status') }}</RouterLink>
        </div>
      </article>
    </template>
  </section>
</template>
