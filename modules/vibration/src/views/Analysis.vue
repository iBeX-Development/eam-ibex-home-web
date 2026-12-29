<script setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Plus } from '@lucide/vue';
import { api, downloadFile, formatTime, inputDataLabel, issueText, may, metricLabel, prefs, pretty, profileLabel, t } from '../client.js';
import WorkspaceTabs from '../components/WorkspaceTabs.vue';
import SpectrumPlot from '../components/SpectrumPlot.vue';
import SpectrumAxis from '../components/SpectrumAxis.vue';
import TimeFrequencyPlot from '../components/TimeFrequencyPlot.vue';
import WrappedSelect from '../components/WrappedSelect.vue';
import { bearingFamilies, bearingHarmonicLimits, bearingMarkers, shaftMarkers } from '../preview/chart-harmonics.js';
import { axisFields, axisRangeIssue, chartValue, readAxisFields } from '../preview/chart-ranges.js';
import ReferenceSpeeds from '../components/ReferenceSpeeds.vue';
import { bearingAt, validRpm } from '../preview/bearings.js';
import { useBearingOverlay } from '../preview/bearing-overlay.js';
import { DEFAULT_BANDS } from '../preview/dsp.js';
import { dspProfileIssues, isMatlab, matlabIssue, requiresMeasuredRpm, recommendedProfile, isV47Profile } from '../preview/dsp-profiles.js';
import { advancedMethods, supportedMethods } from '../preview/advanced-dsp.js';
import { applicableEvidence, assessmentPlan, issueLabels } from '../preview/standard-assessment.js';
import StatusPill from '../components/StatusPill.vue';
import BearingModelPicker from '../components/BearingModelPicker.vue';
import V47Icon from '../components/V47Icon.vue';

const route = useRoute();
const router = useRouter();
const id = typeof route.params.id === 'string' ? route.params.id : '';
const palettes = {
  light: ['#1764ef', '#18a990', '#dc8c30', '#8754df', '#d3497f', '#0385b3'],
  dark: ['#79a8ff', '#6fdac2', '#ffc47a', '#c9a6ff', '#ff9fc2', '#75d0f4'],
};
const presets = [[0, 100], [0, 250], [80, 90]];
const lineModes = {
  smooth: ['lines', 'spline', 'Гөлгөр шугам', 'Smooth line'],
  'smooth-marker': ['lines+markers', 'spline', 'Гөлгөр + тэмдэг', 'Smooth with markers'],
  line: ['lines', 'linear', 'Шулуун шугам', 'Straight line'],
  'line-marker': ['lines+markers', 'linear', 'Шулуун + тэмдэг', 'Straight with markers'],
  marker: ['markers', 'linear', 'Зөвхөн тэмдэг', 'Markers only'],
};
const exampleSource = 'https://engineering.case.edu/bearingdatacenter/bearing-information';
const exampleOrders = [
  { name: '1×', order: 1 }, { name: 'FTF', order: .39828 }, { name: 'BPFO', order: 3.5848 },
  { name: 'BPFI', order: 5.4152 }, { name: 'BSF', order: 2.35675 }, { name: 'BDF', order: 4.7135 },
];
const records = ref([]);
const selected = ref([]);
const runSelection = ref([]);
const profiles = ref([]);
const savedRuns = ref([]);
const profileOverride = ref('');
const profileId = computed({
  get: () => profileOverride.value || recommendedProfile(selected.value.map(item=>item.record)),
  set: value => { profileOverride.value = value; },
});
const focusChannel = ref('');
const recordFilter = ref('');
const recordCursor = ref(null);
const findingRecords = ref(false);
const current = ref(null);
const error = ref('');
const waiting = ref(false);
const busy = ref(true);
const reviewBusy = ref(false);
const exporting = ref(false);
const exportScope = ref('visible');
const inspectedChannel = ref('');
const inspectedX = ref('');
const inspectedPoint = ref(null);
const selecting = ref(false);
const recordSelect = ref(null);
const evidenceKind = ref('peak');
const plotted = ref([]);
const visibleMethod = ref('fft');
const advancedPicks = ref([]);
const envelopeLow = ref('');
const envelopeHigh = ref('');
const matrixChannel = ref('');
const checked = ref([]);
const hidden = reactive({});
const showHarmonics = ref(false);
const showBearings = ref(true);
const orders = ref(10);
const bearingLimit = ref(5);
const families = ref([...bearingFamilies]);
const focusedShaft = ref('');
const showExample = ref(false);
const exampleRpm = ref(720);
const exampleInput = ref(720);
const exampleError = ref(false);
const manualReference = reactive(Object.fromEntries(bearingFamilies.map(name => [name, { hz: '', tolerance: '' }])));
const manualSource = ref('');
const rpmTolerance = ref('');
const frequencyTolerance = ref('');
const standards = ref([]);
const standardLoad = ref('idle');
const exampleValues = computed(() => exampleOrders.map(({ name, order }) => ({ name, hz: exampleRpm.value / 60 * order })));
const lineStyle = ref('smooth');
const peakChannel = ref('');
const focusedPoint = ref(null);
const hoveredPoint = ref(null);
const yScale = ref('linear');
const commonRpm = ref('');
const bearings = ref([]);
const bearingSeries = ref('');
const bearingItem = computed(() => selected.value.find(item => item.channelId === bearingSeries.value) ?? selected.value[0]);
const pickedBearingChannel = computed({
  get: () => bearingItem.value?.channelId ?? '',
  set: id => { bearingSeries.value = id; },
});
const seriesOptions = computed(() => selected.value.map(item => {
  const channel = item.record.channels.find(row => row.id === item.channelId);
  return { value: item.channelId, label: [...new Set([item.record.sessionName, item.record.equipmentCode,
    channel?.name, channel?.axis].filter(Boolean))].join(' · ') };
}));
const bearingRelease = ref(null);
const referenceChannel = computed(() => current.value?.channels.find(channel => channel.id === pickedBearingChannel.value));
const {
  choice: catalogueChoice, preview: cataloguePreview, reference: displayReference, changed: referenceChanged,
  overlayFor, begin: beginCatalogue, apply: applyCatalogue, cancel: cancelCatalogue, reset: resetCatalogue,
} = useBearingOverlay(referenceChannel, bearingRelease);
const catalogueButton = ref(null);
const cataloguePanel = ref(null);
async function openCatalogue() {
  beginCatalogue();
  if (!bearings.value.length) void loadBearings();
  await nextTick();
  cataloguePanel.value?.focus({ preventScroll: true });
  cataloguePanel.value?.scrollIntoView?.({ block: 'nearest' });
}
async function finishCatalogue(apply) {
  if (apply) applyCatalogue();
  else cancelCatalogue();
  await nextTick();
  catalogueButton.value?.focus({ preventScroll: true });
}
const catalogueLoading = ref(true);
const catalogueError = ref('');
const bearingLoading = ref(false);
const bearingError = ref('');
const pendingCatalogue = ref(!id && typeof route.query.bearing === 'string' && route.query.bearing ? {
  bearingId: route.query.bearing,
  ring: route.query.ring === 'outer' ? 'outer' : 'inner',
  referenceRpm: validRpm(Number(route.query.referenceRpm)) ? Number(route.query.referenceRpm) : '',
} : null);

async function loadBearings() {
  catalogueLoading.value = true;
  catalogueError.value = '';
  try {
    const result = await api('/bearings?status=active');
    bearings.value = result.items;
    if (result.catalogueUnavailable) catalogueError.value = t('Холхивчны каталог уншигдсангүй.', 'Could not load the bearing catalogue.');
  } catch (error) { catalogueError.value = error.message; }
  finally { catalogueLoading.value = false; }
}

let bearingDetailRun = 0;
async function loadBearingDetail(entryId) {
  const run = ++bearingDetailRun;
  const active = () => !closed && run === bearingDetailRun;
  bearingRelease.value = null;
  bearingLoading.value = Boolean(entryId);
  bearingError.value = '';
  if (!entryId) return;
  try {
    const entry = await api('/bearings/' + entryId);
    if (!active()) return;
    if (entry.status === 'active') bearingRelease.value = entry;
    else bearingError.value = t('Каталогийн идэвхтэй хувилбар сонгоно уу.', 'Choose an active catalogue release.');
  } catch (error) { if (active()) bearingError.value = error.message; }
  finally { if (active()) bearingLoading.value = false; }
}
watch(() => id ? catalogueChoice.value?.model : bearingItem.value?.bearingChoice, loadBearingDetail);
const bearingChannelName = computed(() => bearingItem.value?.record.channels.find(row => row.id === bearingItem.value.channelId)?.name);
const attachedBearing = computed(() => bearings.value.find(row => row.id === bearingItem.value?.bearingId));
const unappliedBearing = computed(() => selected.value.some(row => row.bearingChoice && row.bearingChoice !== row.bearingId));
const rpmAt = item => item.rpm === '' ? commonRpm.value === '' ? item.record.rpm : commonRpm.value : item.rpm;
const bearingPreview = computed(() => {
  const item = bearingItem.value, release = bearingRelease.value;
  return item && release ? bearingAt(release, item.referenceRpm === '' ? rpmAt(item) : item.referenceRpm, item.ring) : null;
});
const rpmOrigin = source => ({
  channel_override: t('Цуваанд оруулсан', 'Series override'),
  common_override: t('Нийтлэгээр оруулсан', 'Common RPM'),
  manual: t('Оролтын маягт', 'Import form'),
  session: t('Хэмжилтийн сесс', 'Measurement session'),
  csv: t('Хурдны суваг', 'Speed channel'),
  paired: t('Дагалдах RPM файл', 'Companion RPM file'),
}[source] ?? source ?? '—');
const referenceIssue = code => ({
  rpm: t('Лавлах RPM оруулна уу.', 'Enter a reference RPM.'),
  limit: t('RPM нь үйлдвэрлэгчийн хязгаараас их байна.', 'RPM exceeds the manufacturer limit.'),
  missing: t('Энэ RPM-д каталогийн яг тохирох мөр алга.', 'No exact catalogue row for this RPM.'),
  ring: t('Сонгосон цагирагт лавлах давтамж алга.', 'No reference frequencies for the selected ring.'),
}[code] ?? '');
const ringName = ring => ring === 'outer' ? t('Гадна цагираг', 'Outer ring') : t('Дотор цагираг', 'Inner ring');

const showMarkers = ref(true);
const chartEl = ref(null);
const fullscreen = ref(false);
const fullscreenButton = ref(null);
const settingsOpen = ref(false);
const settingsButton = ref(null);
const settingsClose = ref(null);
const pickerButton = ref(null);
async function showSettings(open) {
  if (!open) cancelCatalogue();
  settingsOpen.value = open;
  await nextTick();
  (open ? settingsClose.value : settingsButton.value)?.focus({ preventScroll: true });
}
const deactivated = [];
let fullscreenRequest = false;
const axisIssue = reactive({ x: '', y: '' });
const axisError = computed(() => {
  const messages = {
    number: t('Доод, дээд хязгаарт тоо оруулна уу.', 'Enter a number for both limits.'),
    order: t('Дээд хязгаар доод хязгаараас их байна.', 'The upper limit must be greater than the lower limit.'),
    nonnegative: t('Доод давтамж 0 Гц буюу түүнээс их байна.', 'The lower frequency must be at least 0 Hz.'),
    positive: t('Логарифм тэнхлэгийн хязгаар 0-ээс их байна.', 'Logarithmic limits must be greater than zero.'),
  };
  return { x: messages[axisIssue.x] ?? '', y: messages[axisIssue.y] ?? '' };
});
const bandInput = ref(DEFAULT_BANDS.map(pair => pair.join('–')).join(', '));
const windows = reactive({});
const axisRange = ref({});
const fields = reactive({ xMin: '', xMax: '', yMin: '', yMax: '' });
let timer;
let closed = false;
let plotEpoch = 0;
const displayMethods = ['fft', 'psd', 'waveform', 'spectrum', 'imported_psd', 'trend', ...advancedMethods];
const labels = computed(() => ({ waveform: t('Долгион', 'Waveform'), fft: 'FFT', psd: 'PSD',
  spectrum: t('Эх спектр', 'Imported spectrum'), imported_psd: t('Эх PSD', 'Imported PSD'), trend: t('Тренд', 'Trend'),
  envelope: t('Дугтуйн спектр', 'Envelope spectrum'), stft: 'STFT', cwt: 'CWT · Morlet', order: 'Order' }));
const absoluteTime = computed(() => visibleMethod.value === 'trend');
const methods = computed(() => current.value?.methods ?? ['waveform','fft','psd']);
const plotTabs = computed(() => displayMethods.filter(id => methods.value.includes(id)).map(id => ({
  id, label: labels.value[id],
})));
const evidenceTabs = computed(() => [
  { id: 'peak', label: t('Оргил', 'Peaks') },
  { id: 'harmonic', label: t('Гармоник', 'Harmonics') },
  { id: 'band', label: t('Зурвас', 'Bands') },
]);
const activeChannels = computed(() => current.value?.channels ?? selected.value.map(item => ({
  ...item.record, ...item.record.channels.find(channel => channel.id === item.channelId),
})));
const uniqueText = (values, digits) => [...new Set(values.filter(value => value != null))]
  .map(value => digits == null ? value : pretty(value, digits)).join(' / ') || '—';
const rpmText = computed(() => uniqueText(current.value ? activeChannels.value.map(channel => channel.rpm) : selected.value.map(rpmAt), 1));
const rateText = computed(() => uniqueText(activeChannels.value.map(channel => channel.sampleRate), 2));
const unitText = computed(() => uniqueText(activeChannels.value.map(channel => channel.unit)));
const shaftText = computed(() => uniqueText(activeChannels.value.map(channel => channel.shaftName)));
const qualityKinds = computed(() => [...new Set(activeChannels.value.map(channel => channel.qualityStatus).filter(Boolean))]);
const isReference = computed(() => activeChannels.value.some(channel => channel.filename === 'fixed_speed_fft.csv' ||
  channel.flags?.some(flag => flag.code === 'REFERENCE_ONLY')));
const activeProfile = computed(() => profileLabel(current.value?.profileId ?? profileId.value, current.value?.profileName));
const profileOptions = computed(() => id && activeProfile.value
  ? [{ value: profileId.value, label: activeProfile.value }]
  : profiles.value.filter(profile => !profile.legacy || profile.id === profileOverride.value)
    .map(profile => ({ value: profile.id, label: profileLabel(profile.id, profile.name) })));
const missingV47Rpm = computed(() => selected.value.some(item => requiresMeasuredRpm(profileId.value,item.bearingId) && !validRpm(rpmAt(item))));
const matlabProblem = computed(()=> !id && isMatlab(profileId.value) && selected.value.map(item=>matlabIssue(item.record)).find(Boolean));
const matlabLevels=computed(()=>(current.value?.series??[]).filter(s=>Number.isFinite(s.matlabR) && selectedChannels.value.has(s.channelId))
  .map(s=>({...s,channel:current.value.channels.find(ch=>ch.id===s.channelId)})));
const canSubmit = computed(() => selected.value.length > 0 && profileId.value && !waiting.value
  && !matlabProblem.value && !missingV47Rpm.value && !unappliedBearing.value);
const canRun = computed(() => !busy.value && canSubmit.value);
const selectedChannels = computed(() => new Set(selected.value.map(item => item.channelId)));
const runEvidence = computed(() => (current.value?.evidence ?? []).filter(row => selectedChannels.value.has(row.channelId)));
const visibleEvidenceRows = computed(() => runEvidence.value.filter(row =>
  row.kind === evidenceKind.value && (row.kind === 'band' || row.kind === 'harmonic' || row.method === visibleMethod.value)));
const evidenceAvailable = computed(() => visibleEvidenceRows.value.length > 0);
const editInputs = computed(() => ({ path: '/analysis', query: {
  draft: '1', records: selected.value.map(item => item.record.id).join(','),
  channels: selected.value.map(item => item.channelId).join(','),
  revisions: selected.value.map(item => item.record.inputRevisionId).join(','),
  profile: profileId.value, fromRun: id,
} }));
const visibleEvidence = computed(() => runEvidence.value.filter(row =>
  (visibleMethod.value === 'waveform' || row.method === visibleMethod.value) &&
  (showHarmonics.value || row.kind !== 'harmonic')));
const metrics = computed(() => runEvidence.value.filter(row =>
  ['overall', 'waveform_rms', 'latest', 'minimum', 'maximum'].includes(row.kind)));
const unused = computed(() => (id ? runSelection.value.map(item => ({
  record: item.record, channel: item.record.channels.find(channel => channel.id === item.channelId),
})) : records.value.flatMap(record => record.channels.map(channel => ({ record, channel }))))
  .filter(({ channel }) => channel && !selectedChannels.value.has(channel.id)));
const activeUnits = computed(() => current.value?.series.find(s => s.method === visibleMethod.value));
const xTitle = computed(() => activeUnits.value?.xUnit === 'order' ? t('Эрэмбэ · ×', 'Order · ×')
  : absoluteTime.value ? t('Хэмжилтийн хугацаа · s', 'Measurement time · s') : activeUnits.value?.xUnit === 's' ? t('Хугацаа · s', 'Time · s') : t('Давтамж · Hz', 'Frequency · Hz'));
const defaultColor = i => palettes[prefs.theme][Math.max(0, i) % palettes.light.length];
const color = i => selected.value[i]?.color || defaultColor(i);
const frequencyPlot = computed(() => activeUnits.value?.xUnit === 'Hz');
const plotYScale = computed(() => frequencyPlot.value ? yScale.value : 'linear');
const fftView = computed(() => ['fft', 'spectrum', 'envelope'].includes(visibleMethod.value));
const displayReady = computed(() => plotted.value.length && plotted.value.every(row => row.series.method === visibleMethod.value));
const visibleVectors = computed(() => plotted.value.filter(row => selectedChannels.value.has(row.series.channelId) && !hidden[row.series.channelId]));
const matrixView = computed(() => ['stft', 'cwt'].includes(visibleMethod.value));
const matrices = computed(() => visibleVectors.value.filter(row => row.matrix));
const activeMatrix = computed(() => matrices.value.find(row => row.series.channelId === matrixChannel.value) ?? matrices.value[0]);
const advancedChoices = computed(() => selected.value.length ? advancedMethods.filter(method =>
  selected.value.every(item => supportedMethods(item.record).includes(method))) : []);
const plotDomain = computed(() => visibleVectors.value.reduce(([a, b], { points }) =>
  [Math.min(a, points[0]?.[0] ?? a), Math.max(b, points.at(-1)?.[0] ?? b)], [Infinity, -Infinity]));
const graphBounds = computed(() => axisRange.value.x ?? plotDomain.value);
function shortChannel(item, compact = false) {
  const channel = item.record.channels.find(row => row.id === item.channelId);
  const testbed = channel?.name?.match(/^bearing([a-z])_([xyz])(?:\s+\[[^\]]+\])?$/i);
  if (!testbed) return channel?.name || channel?.axis || t('Суваг', 'Channel');
  const housing = testbed[1].toUpperCase();
  const axis = testbed[2].toUpperCase();
  return (compact ? housing : t(housing + ' корпус', 'Housing ' + housing)) + ' · ' + axis;
}
const peakAmplitude = computed(() => {
  if (!displayReady.value || !fftView.value || !visibleVectors.value.length) return null;
  return Math.max(...visibleVectors.value.map(row => row.maximum ?? 0));
});
const viewportAmplitude = computed(() => {
  const values = visibleVectors.value.map(row => row.viewMaximum).filter(value => value != null);
  return values.length && fftView.value ? Math.max(...values) : null;
});
const exportChannels = computed(() => selected.value
  .filter(item => exportScope.value === 'selected' || !hidden[item.channelId]).map(item => item.channelId));
const activePeakChannel = computed(() => selectedChannels.value.has(peakChannel.value) ? peakChannel.value : selected.value[0]?.channelId);
const pickedPeakChannel = computed({
  get: () => activePeakChannel.value ?? '',
  set: id => { peakChannel.value = id; focusedPoint.value = null; },
});
const comparisonOpen = ref(false);
const referenceMatches = ref([]);
const comparisonError = ref(false);
const matchLabels = {
  outside: ['Хүрээнээс гадуур', 'Outside range'], partial: ['Хэсэгчлэн хамарсан', 'Partial coverage'],
  partial_match: ['Хэсэгчлэн таарсан', 'Partial match'], ambiguous: ['Давхцсан лавлах', 'Ambiguous reference'],
  unverified_tolerance: ['Хүлцэл баталгаажаагүй', 'Unverified tolerance'], matched: ['Таарсан', 'Matched'],
  no_match: ['Таараагүй', 'No match'],
};
const peakRows = computed(() => displayReady.value ? plotted.value.find(row => row.series.channelId === activePeakChannel.value)?.peaks ?? [] : []);
const plotChannels = computed(() => new Map((current.value?.channels ?? []).map(channel => [channel.id, channel])));
const shaftKey = channel => JSON.stringify([channel.equipmentId, channel.shaftId || channel.shaftName || channel.pointId, channel.rpm]);
const shaftGroups = computed(() => [...new Map(visibleVectors.value.flatMap(({ series }) => {
  const channel = plotChannels.value.get(series.channelId);
  if (!channel || channel.harmonicsAvailable === false || !validRpm(channel.rpm)) return [];
  return [[shaftKey(channel), { key: shaftKey(channel), label: [channel.equipmentCode, channel.shaftName, pretty(channel.rpm) + ' RPM']
    .filter(Boolean).join(' / ') }]];
})).values()]);
const exampleAvailable = computed(() => fftView.value && selected.value.some(item =>
  !overlayFor(item.channelId) && !plotChannels.value.get(item.channelId)?.bearing && !item.bearingId));

async function loadStandards() {
  if (standardLoad.value==='loading') return;
  standards.value=[];
  standardLoad.value = 'loading';
  try { standards.value = (await api('/standards?status=active')).items; standardLoad.value = 'loaded'; }
  catch { standardLoad.value = 'error'; }
}
const standardGaps = computed(() => {
  const channel=plotChannels.value.get(bearingItem.value?.channelId);
  if (!channel) return [];
  const evidence=runEvidence.value;
  return assessmentPlan([{channels:[channel],evidence}],standards.value,evidence.map(r=>r.id)).lines.filter(l=>l.issue);
});
const standardRows = computed(() => {
  const entry = runEvidence.value.filter(row => row.kind === 'band' && row.channelId === bearingItem.value?.channelId)
    .map(row => ({ row, channel: plotChannels.value.get(row.channelId) })).filter(entry => entry.channel);
  const excluded = new Set(standardGaps.value.map(gap=>gap.ref?.id));
  return standards.value.filter(r=>!excluded.has(r.id)).flatMap(reference => applicableEvidence(reference, entry).map(({ row }) => ({ row, reference })));
});

const references = computed(() => {
  if (!displayReady.value || !frequencyPlot.value) return [];
  const markerMap = new Map();
  const activeGroup = shaftGroups.value.some(group => group.key === focusedShaft.value) ? focusedShaft.value : '';
  function add(rows, kind, group, source, rpm) {
    for (const row of rows) {
      const key = JSON.stringify([kind, group, row.name, row.hz]);
      const existing = markerMap.get(key);
      if (existing) { existing.sources.add(source); continue; }
      const toleranceHz = row.rpmHz != null || row.uncertaintyHz != null || frequencyTolerance.value !== ''
        ? (row.rpmHz ?? 0) + (row.uncertaintyHz ?? 0) + (Number.isFinite(frequencyTolerance.value) ? Math.max(0, frequencyTolerance.value) : 0)
        : null;
      markerMap.set(key, { ...row, kind, rpm, toleranceHz, muted: Boolean(group && activeGroup && group !== activeGroup), sources: new Set([source]) });
    }
  }
  for (const { series, points } of visibleVectors.value) {
    const channel = plotChannels.value.get(series.channelId);
    if (!channel || !points.length) continue;
    const bounds = { low: Math.max(graphBounds.value[0], points[0][0]), high: Math.min(graphBounds.value[1], points.at(-1)[0]) };
    if (bounds.low > bounds.high) continue;
    const group = validRpm(channel.rpm) && channel.harmonicsAvailable !== false ? shaftKey(channel) : '';
    if (showHarmonics.value && group) add(shaftMarkers(channel.rpm, bounds, orders.value,
      Number.isFinite(rpmTolerance.value) && rpmTolerance.value >= 0 ? rpmTolerance.value : null), 'shaft', group,
      [channel.equipmentCode, channel.shaftName, rpmOrigin(channel.rpmSource)].filter(Boolean).join(' · '), channel.rpm);
    const bearing = overlayFor(channel.id) ?? channel.bearing;
    if (showBearings.value && bearing?.markers) add(bearingMarkers(bearing.markers, bounds, bearingLimit.value, families.value),
      'bearing', group, [channel.sessionName, bearing.name, bearing.source].filter(Boolean).join(' · '), bearing.rpm);
    if (showBearings.value && !bearing && channel.id === bearingItem.value?.channelId && manualSource.value.trim()) {
      const manual = bearingFamilies.flatMap(name => {
        const { hz, tolerance } = manualReference[name];
        if (!Number.isFinite(hz) || hz <= 0 || (tolerance !== '' && !(Number.isFinite(tolerance) && tolerance >= 0))) return [];
        return [{ name, hz, uncertaintyHz: tolerance === '' ? null : tolerance }];
      });
      add(bearingMarkers(manual, bounds, bearingLimit.value, families.value), 'bearing', group,
        t('Гар лавлах', 'Manual reference') + ' · ' + manualSource.value.trim(), channel.rpm);
    }
    if (fftView.value && showExample.value && !bearing) {
      const source = t('Жишээ · CWRU', 'Example · CWRU');
      if (showHarmonics.value) add(shaftMarkers(exampleRpm.value, bounds, orders.value), 'example', '', source, exampleRpm.value);
      if (showBearings.value) add(bearingMarkers(exampleValues.value.filter(row => row.name !== '1×'), bounds, bearingLimit.value, families.value),
        'example', '', source, exampleRpm.value);
    }
  }
  return [...markerMap.values()].sort((a, b) => a.hz - b.hz).map(row => ({ ...row, source: [...row.sources].join(' / ') }));
});
const evidenceShapes = computed(() => showMarkers.value && visibleMethod.value !== 'waveform'
  ? visibleEvidence.value.filter(row => row.kind !== 'harmonic' && checked.value.includes(row.id) && !hidden[row.channelId])
    .flatMap(row => {
      if (row.frequency != null) return [{ type: 'line', x0: row.frequency, x1: row.frequency, y0: 0, y1: 1, yref: 'paper',
        line: { color: '#b28435', width: 1, dash: 'dot' } }];
      if (row.startHz == null) return [];
      return [{ type: 'rect', x0: row.startHz, x1: row.endHz, y0: 0, y1: 1, yref: 'paper',
        line: { width: 0 }, fillcolor: 'rgba(178,132,53,0.22)', layer: 'below' }];
    })
  : []);
const traces = computed(() => {
  const [mode, shape] = lineModes[lineStyle.value];
  const traces = visibleVectors.value.map(row => {
    const index = selected.value.findIndex(item => item.channelId === row.series.channelId);
    const item = selected.value[index];
    const channel = plotChannels.value.get(row.series.channelId);
    return { type: 'scatter', mode: row.points.length === 1 ? 'markers' : mode,
      channelId: row.series.channelId, name: (channel?.sessionName ?? '—') + ' · ' + (channel?.axis ?? ''),
      x: row.points.map(point => point[0]), y: row.points.map(point => point[1]),
      line: { color: color(index), width: item.lineWidth, shape },
      marker: { color: color(index), size: item.markerSize },
      text: row.points.map(point => chartValue(point[1])),
      hovertemplate: '%{x:.3f} ' + row.series.xUnit + '<br>%{text} ' + row.series.yUnit + '<extra>%{fullData.name}</extra>' };
  });
  const point = focusedPoint.value;
  if (point && selectedChannels.value.has(point.channelId) && !hidden[point.channelId] && (plotYScale.value !== 'log' || point.y > 0)) {
    const index = selected.value.findIndex(item => item.channelId === point.channelId);
    traces.push({ type: 'scatter', mode: 'markers', x: [point.x], y: [point.y], name: selected.value[index].record.sessionName,
      marker: { size: 13, color: color(index), line: { color: '#fff', width: 2 } }, showlegend: false, hoverinfo: 'skip' });
  }
  return traces;
});

function applyExample() {
  exampleError.value = !validRpm(exampleInput.value);
  if (!exampleError.value) exampleRpm.value = exampleInput.value;
}
function toggleExample() {
  if (showExample.value) { showHarmonics.value = true; showBearings.value = true; }
}
function focusPeak(row) {
  if (!selectedChannels.value.has(row.channelId)) return;
  hidden[row.channelId] = false;
  if (row.frequency < graphBounds.value[0] || row.frequency > graphBounds.value[1]) {
    const width = Math.max(.5, (graphBounds.value[1] - graphBounds.value[0]) / 10);
    setAxis('x', [Math.max(0, row.frequency - width), row.frequency + width]);
  }
  focusedPoint.value = { x: row.frequency, y: row.value, channelId: row.channelId };
}

function colorKey(record, channelId) {
  const channel = record.channels.find(item => item.id === channelId);
  return 'vib-color-' + record.id + '-' + (channel?.sourceColumn ?? channelId);
}
function changeColor(item, value) { item.color = value; localStorage.setItem(colorKey(item.record, item.channelId), value); }
function newItem(record, channelId) {
  windows[channelId] ??= { start: '', end: '' };
  const saved = localStorage.getItem(colorKey(record, channelId))
    ?? (record.channels.length === 1 ? localStorage.getItem('vib-color-' + record.id) : null);
  return { record, channelId, color: saved, lineWidth: 1.5, markerSize: 4,
    rpm: '', bearingId: '', bearingChoice: '', ring: 'inner', referenceRpm: '' };
}
async function addRecord(recordId, channelId, revisionId) {
  if (!recordId || selected.value.length >= 6) return;
  if (id) {
    const item = runSelection.value.find(item => item.record.id === recordId && item.channelId === channelId);
    if (item && !selectedChannels.value.has(item.channelId)) selected.value.push(item);
    return;
  }
  const record = await api('/records/' + recordId + (revisionId ? '?inputRevisionId=' + encodeURIComponent(revisionId) : ''));
  if (record.management && record.management.state !== 'active') throw new Error(t('Эхлээд хэмжилтийг сэргээнэ үү.', 'Restore this measurement first.'));
  const channel = channelId ? record.channels.find(item => item.id === channelId)
    : record.channels.find(item => !selectedChannels.value.has(item.id));
  if (channel && !selectedChannels.value.has(channel.id)) {
    const item = newItem(record, channel.id);
    if (pendingCatalogue.value) {
      const { bearingId, ring, referenceRpm } = pendingCatalogue.value;
      Object.assign(item, { bearingChoice: bearingId, ring, referenceRpm });
      pendingCatalogue.value = null;
      bearingSeries.value = item.channelId;
    }
    selected.value.push(item);
  }
}
async function addSelected() {
  const choice = unused.value.find(item => item.channel.id === focusChannel.value);
  try { if (choice) await addRecord(choice.record.id, choice.channel.id); }
  catch (e) { error.value = e.message; }
  finally { focusChannel.value = ''; }
}
async function findRecords(append = false) {
  findingRecords.value = true;
  try {
    const params = new URLSearchParams({ limit: '30', includeFolders: '0', search: recordFilter.value.trim() });
    if (append && recordCursor.value) params.set('cursor', recordCursor.value);
    const result = await api('/records?' + params);
    records.value = append ? [...records.value, ...result.items] : result.items;
    recordCursor.value = result.nextCursor;
  } catch (issue) { error.value = issue.message; }
  finally { findingRecords.value = false; }
}
function changeHidden(channelId) {
  hidden[channelId] = !hidden[channelId];
  if (hidden[channelId] && focusedPoint.value?.channelId === channelId) focusedPoint.value = null;
}
function removeSeries(item) {
  selected.value = selected.value.filter(row => row.channelId !== item.channelId);
  delete hidden[item.channelId];
  if (focusedPoint.value?.channelId === item.channelId) focusedPoint.value = null;
}
function clearSeries() {
  for (const item of selected.value) delete hidden[item.channelId];
  selected.value = [];
  focusedPoint.value = null;
}
function chooseBearing(bearingId) {
  const item = bearingItem.value;
  if (!item) return;
  item.bearingChoice = bearingId || item.bearingId;
}
function attachBearing() {
  const item = bearingItem.value;
  if (item && bearingRelease.value?.id === item.bearingChoice && !bearingLoading.value) {
    item.bearingId = item.bearingChoice;
  }
}
function removeBearing() {
  if (!bearingItem.value) return;
  Object.assign(bearingItem.value, { bearingId: '', bearingChoice: '', ring: 'inner', referenceRpm: '' });
}
async function togglePicker() {
  if (!may('operator') || id && !runSelection.value.length) return;
  selecting.value = !selecting.value;
  if (selecting.value) {
    await nextTick();
    recordSelect.value?.focus();
  }
}
function toggleEvidence(row, selected) {
  checked.value = selected ? [...new Set([...checked.value, row.id])] : checked.value.filter(id => id !== row.id);
  if (selected) {
    showMarkers.value = true;
    if (row.kind === 'harmonic') showHarmonics.value = true;
    if (methods.value.includes(row.method)) visibleMethod.value = row.method;
  }
}
async function exportChart() {
  exporting.value = true;
  error.value = '';
  try {
    const query = new URLSearchParams({ channels: exportChannels.value.join(','), selection: exportScope.value });
    if (axisRange.value.x) query.set('x', axisRange.value.x.join(','));
    if (axisRange.value.y) query.set('y', axisRange.value.y.join(','));
    if (yScale.value === 'log' && frequencyPlot.value) query.set('log', '1');
    await downloadFile('/analysis-xlsx/' + current.value.id + '/' + visibleMethod.value + '?' + query);
  }
  catch (issue) { error.value = issue.message; }
  finally { exporting.value = false; }
}
function evidenceName(row) {
  const channel = current.value?.channels.find(c => c.id === row.channelId);
  return channel ? channel.sessionName + ' · ' + channel.axis : '—';
}
function evidenceAxis(row) {
  return row.frequency != null ? pretty(row.frequency, 4) + ' Hz' : row.startHz != null ? row.startHz + '–' + row.endHz + ' Hz' : '—';
}
function savedAxisKey() { return id ? 'vib-axis-' + id + '-' + visibleMethod.value : ''; }
function defaultAxes() {
  if (!frequencyPlot.value) return {};
  return { x: [0, 250] };
}
function axisConstraint(axis) {
  if (axis === 'x' && frequencyPlot.value) return 'nonnegative';
  if (axis === 'y' && plotYScale.value === 'log') return 'positive';
}
function updateAxisFields(axis) {
  [fields[axis + 'Min'], fields[axis + 'Max']] = axisFields(axisRange.value[axis]);
  axisIssue[axis] = '';
}
function loadAxis() {
  try {
    const stored = localStorage.getItem(savedAxisKey());
    const prior = stored ? JSON.parse(stored) : defaultAxes();
    axisRange.value = Object.fromEntries(Object.entries(prior ?? {}).filter(([axis, bounds]) =>
      ['x', 'y'].includes(axis) && !axisRangeIssue(bounds, axisConstraint(axis))));
  } catch { axisRange.value = defaultAxes(); }
  for (const axis of ['x', 'y']) updateAxisFields(axis);
}
function scaleChanged() {
  const range = axisRange.value.y;
  if (range && axisRangeIssue(range, axisConstraint('y'))) setAxis('y', null);
  hoveredPoint.value = null;
  updateAxisFields('y');
}
function setAxis(axis, value) {
  const next = { ...axisRange.value };
  if (value) next[axis] = value;
  else delete next[axis];
  const prior = axisRange.value[axis];
  if (prior?.[0] !== value?.[0] || prior?.[1] !== value?.[1]) {
    axisRange.value = next;
    try {
      if (savedAxisKey()) localStorage.setItem(savedAxisKey(), JSON.stringify(next));
    } catch { /* Keep the active range if browser preferences cannot be saved. */ }
  }
  updateAxisFields(axis);
}
function applyAxis(axis) {
  const range = readAxisFields([fields[axis + 'Min'], fields[axis + 'Max']], axisRange.value[axis]);
  axisIssue[axis] = axisRangeIssue(range, axisConstraint(axis));
  if (!axisIssue[axis]) setAxis(axis, range);
}
function useRange({ axis, value }) {
  if (value && axis === 'y' && plotYScale.value === 'log') value = value.map(exponent => 10 ** exponent);
  if (value && axis === 'x' && frequencyPlot.value) value = [Math.max(0, value[0]), value[1]];
  if (!value || !axisRangeIssue(value, axisConstraint(axis))) setAxis(axis, value);
}
function resetZoom() {
  setAxis('x', defaultAxes().x ?? null);
  setAxis('y', null);
}
function focusFullscreen() {
  void nextTick(() => fullscreenButton.value?.focus({ preventScroll: true }));
}
function syncFullscreen() {
  const active = document.fullscreenElement === chartEl.value && Boolean(chartEl.value);
  if (deactivated.length || active === fullscreen.value) return;
  fullscreen.value = active;
  focusFullscreen();
}
function closeOverlay() {
  for (const item of deactivated.splice(0)) item.inert = false;
  document.documentElement.classList.remove('v47-overlay-open');
  fullscreen.value = false;
  focusFullscreen();
}
async function expand() {
  if (fullscreenRequest || !chartEl.value) return;
  const panel = chartEl.value;
  if (fullscreen.value && !document.fullscreenElement) { closeOverlay(); return; }
  if (document.fullscreenElement === panel) {
    try { await document.exitFullscreen(); } finally { syncFullscreen(); }
    return;
  }
  if (document.fullscreenEnabled && panel.requestFullscreen) {
    fullscreenRequest = true;
    try { await panel.requestFullscreen(); syncFullscreen(); return; }
    catch { if (closed) return; }
    finally { fullscreenRequest = false; }
  }
  for (let item = panel; item && item !== document.body; item = item.parentElement) {
    for (const sibling of item.parentElement?.children ?? []) {
      if (sibling === item || !(sibling instanceof HTMLElement) || sibling.inert) continue;
      sibling.inert = true;
      deactivated.push(sibling);
    }
  }
  fullscreen.value = true;
  document.documentElement.classList.add('v47-overlay-open');
  focusFullscreen();
}
function onEscape(event) {
  if (event.key !== 'Escape') return;
  if (catalogueChoice.value) { event.preventDefault(); void finishCatalogue(false); return; }
  if (fullscreen.value && !document.fullscreenElement) { event.preventDefault(); closeOverlay(); }
  else if (selecting.value) {
    selecting.value = false;
    pickerButton.value?.focus({ preventScroll: true });
  } else if (settingsOpen.value) void showSettings(false);
}

async function inspectPoint() {
  inspectedPoint.value = null;
  const series = visibleVectors.value.find(row => row.series.channelId === inspectedChannel.value)?.series ?? visibleVectors.value[0]?.series;
  if (!series || typeof inspectedX.value !== 'number' || !Number.isFinite(inspectedX.value)) return;
  try {
    const query = new URLSearchParams({ seriesId: series.id, near: String(inspectedX.value) });
    const result = await api('/analyses/' + current.value.id + '/series?' + query);
    if (result.points.length) {
      const [[x, y]] = result.points;
      inspectedPoint.value = { x, y, xUnit: result.xUnit, yUnit: result.yUnit };
      focusedPoint.value = { x, y, channelId: series.channelId };
    }
  } catch (issue) { error.value = issue.message; }
}

async function drawSeries() {
  const epoch = ++plotEpoch;
  if (!current.value || current.value.status !== 'SUCCEEDED') { plotted.value = []; return; }
  try {
    const batch = current.value.series.filter(row => row.method === visibleMethod.value);
    const bounds = axisRange.value.x;
    const results = await Promise.all(batch.map(async series => {
      const query = new URLSearchParams({ seriesId: series.id });
      if (bounds) {
        const pad = Math.max(series.step ?? 0, (bounds[1] - bounds[0]) / 1000);
        query.set('start', bounds[0] - pad);
        query.set('end', bounds[1] + pad);
        query.set('viewLow', bounds[0]);
        query.set('viewHigh', bounds[1]);
      }
      const { points, peaks, maximum, viewMaximum, matrix } = await api('/analyses/' + current.value.id + '/series?' + query);
      return { series, points, peaks, maximum, viewMaximum, matrix };
    }));
    if (epoch === plotEpoch && !closed) plotted.value = results;
  } catch (issue) { if (epoch === plotEpoch) error.value = issue.message; }
}
watch(visibleMethod, () => { focusedPoint.value = null; hoveredPoint.value = null; inspectedPoint.value = null; loadAxis(); void drawSeries(); });
watch(() => axisRange.value.x, () => void drawSeries());
// Marker changes never replace the plotted series or restart the DSP job.
const comparisonPath = computed(() => {
  const run = current.value;
  if (!comparisonOpen.value || run?.status !== 'SUCCEEDED' || !isV47Profile(run.profileId)
    || !['fft', 'spectrum'].includes(visibleMethod.value)) return '';
  const series = run.series.find(item => item.method === visibleMethod.value && item.channelId === activePeakChannel.value);
  if (!series) return '';
  const query = new URLSearchParams({ seriesId: series.id });
  const bounds = axisRange.value.x;
  if (bounds) {
    query.set('viewLow', bounds[0]);
    query.set('viewHigh', bounds[1]);
  }
  const reference = overlayFor(series.channelId);
  if (reference) {
    query.set('referenceId', reference.id);
    query.set('referenceRpm', String(reference.rpm));
    query.set('referenceRing', reference.ring);
  }
  query.set('shaft', showHarmonics.value ? '1' : '0');
  query.set('shaftOrders', String(orders.value));
  query.set('bearing', showBearings.value ? '1' : '0');
  query.set('bearingOrders', String(bearingLimit.value));
  for (const name of families.value) query.append('family', name);
  if (rpmTolerance.value !== '') query.set('rpmTolerance', String(rpmTolerance.value));
  if (frequencyTolerance.value !== '') query.set('hzTolerance', String(frequencyTolerance.value));
  if (series.channelId === bearingItem.value?.channelId && manualSource.value.trim()) {
    query.set('manualSource', manualSource.value.trim());
    for (const family of bearingFamilies) {
      const { hz, tolerance } = manualReference[family];
      if (hz !== '') query.set(family, String(hz));
      if (tolerance !== '') query.set(family + 'Tolerance', String(tolerance));
    }
  }
  return '/analyses/' + run.id + '/comparison?' + query;
});
watch(comparisonPath, async (path, _previous, cleanup) => {
  let active = true;
  cleanup(() => { active = false; });
  referenceMatches.value = [];
  comparisonError.value = false;
  if (!path) return;
  try {
    const comparison = await api(path);
    if (active) referenceMatches.value = comparison?.matches ?? [];
  } catch {
    if (active) comparisonError.value = true;
  }
});
async function loadExisting() {
  if (closed) return;
  try {
    const run = await api('/analyses/' + id);
    if (closed) return;
    current.value = run;
    profileId.value = run.profileId;
    commonRpm.value = run.commonRpm ?? '';
    runSelection.value = run.channels.map(channel => newItem({
      id: channel.recordId, sessionName: channel.sessionName, equipmentCode: channel.equipmentCode, pointName: channel.pointName, pointCode: channel.pointCode,
      inputRevisionId: channel.revisionId, channels: [{ id: channel.id, name: channel.name, unit: channel.unit, axis: channel.axis, sourceColumn: channel.sourceColumn }],
      allowedAnalyses: run.methods, sampleCount: channel.sampleCount, rpm: channel.measuredRpm ?? channel.rpm,
    }, channel.id));
    selected.value = [...runSelection.value];
    if (run.status === 'SUCCEEDED') {
      if (!run.methods.includes(visibleMethod.value)) visibleMethod.value = run.methods[0];
      checked.value = run.evidence.filter(r => r.kind === 'peak').slice(0, 12).map(r => r.id);
      loadAxis();
      await drawSeries();
    } else if (['QUEUED','RUNNING','CANCEL_REQUESTED'].includes(run.status)) {
      timer = setTimeout(loadExisting, 750);
    } else if (run.issue) error.value = issueText(run.issue);
  } catch (issue) { error.value = issue.message; }
}
async function start() {
  if (!canSubmit.value) return;
  error.value = '';
  waiting.value = true;
  try {
    const input = [];
    for (const row of selected.value) {
      const record = await api('/records/' + row.record.id + '?inputRevisionId=' + row.record.inputRevisionId);
      input.push({ ...row, record });
    }
    const wanted = displayMethods.filter(method => (!advancedMethods.includes(method) || advancedPicks.value.includes(method))
      && input.every(row => supportedMethods(row.record).includes(method)));
    if (!wanted.length) throw new Error(t('Сонгосон бичлэгүүдэд ижил төрлийн шинжилгээ олдсонгүй.', 'The selected inputs have no common analysis method.'));
    const bands = bandInput.value.trim() ? bandInput.value.split(',').map(pair => pair.trim().split(/[-–]/).map(Number)) : [];
    const enclosure = [envelopeLow.value, envelopeHigh.value];
    const envelopeBand = enclosure.every(value => value === '') ? null : enclosure;
    const ranges = [];
    for (const item of input) {
      if (item.record.signalKind && item.record.signalKind !== 'waveform') continue;
      const window = windows[item.channelId];
      if (window?.start !== '' && window?.end !== '' && window) {
        const firstSample = Math.round(window.start * item.record.sampleRate);
        const sampleCount = Math.round(window.end * item.record.sampleRate) - firstSample;
        ranges.push({ channelId: item.channelId, firstSample, sampleCount });
        continue;
      }
      if (window && (window.start !== '' || window.end !== '')) {
        throw new Error(t('Түүврийн цонхны эхлэл, төгсгөлийг хоёуланг нь оруулна уу.', 'Enter both sample-window bounds.'));
      }
      if (wanted.length <= 1 || item.record.uniformRanges.some(r => r.firstSample === 0 && r.sampleCount === item.record.sampleCount)) continue;
      const longest = item.record.uniformRanges.reduce((candidate, range) => range.sampleCount > (candidate?.sampleCount ?? 0) ? range : candidate, null);
      if (longest) ranges.push({ channelId: item.channelId, firstSample: longest.firstSample, sampleCount: longest.sampleCount });
    }
    const run = await api('/analyses', { method: 'POST', body: {
      inputRevisionIds: input.map(row => row.record.inputRevisionId), channelIds: input.map(row => row.channelId),
      profileId: profileId.value, methods: wanted, ranges, bands, background: true, advanced: { envelopeBand },
      commonRpm: commonRpm.value === '' ? null : commonRpm.value,
      speedSettings: input.map(item => ({ channelId: item.channelId, rpm: item.rpm === '' ? null : item.rpm, bearingId: item.bearingId || null,
        ring: item.ring, referenceRpm: item.referenceRpm === '' ? null : item.referenceRpm })),
    } });
    await router.push('/analysis/' + run.id);
  } catch (issue) { error.value = issue.message; } finally { waiting.value = false; }
}
async function changeJob(action) {
  waiting.value = true;
  error.value = '';
  clearTimeout(timer);
  try {
    await api('/analyses/' + id + '/' + action, { method: 'POST' });
    await loadExisting();
  } catch (issue) { error.value = issue.message; }
  finally { waiting.value = false; }
}
async function sendReview() {
  reviewBusy.value = true;
  error.value = '';
  try {
    const run = current.value;
    const runIds = new Set(run.evidence.map(row => row.id));
    const chosen = checked.value.filter(entry => runIds.has(entry));
    for (const channel of run.channels) {
      const rows = run.evidence.filter(row => row.channelId === channel.id && row.kind !== 'harmonic');
      if (!chosen.some(entry => rows.some(row => row.id === entry))) {
        const row = rows.find(item => item.kind === 'overall') ?? rows[0];
        if (row) chosen.push(row.id);
      }
    }
    const review = await api('/reviews', { method: 'POST', body: {
      analysisIds: [run.id], evidenceIds: chosen.length ? chosen : [...runIds],
      reason: t('Сувгийн үр дүн ба нотолгоог хянуулах.', 'Review channel results and evidence.'),
    } });
    await router.push('/reviews/' + review.id);
  } catch (issue) { error.value = issue.message; } finally { reviewBusy.value = false; }
}
onMounted(async () => {
  document.addEventListener('keydown', onEscape);
  document.addEventListener('fullscreenchange', syncFullscreen);
  try {
    if (!id) void loadBearings();
    const [p,a] = await Promise.all([api('/dsp-profiles'), api('/analyses?limit=6'), !id && findRecords()]);
    profiles.value = p.items;
    savedRuns.value = a.items;
    if (id) await loadExisting();
    else if (typeof route.query.records === 'string') {
      const preferredChannels = typeof route.query.channels === 'string' ? route.query.channels.split(',') : [];
      const preferredRevisions = typeof route.query.revisions === 'string' ? route.query.revisions.split(',') : [];
      for (const [index, recordId] of route.query.records.split(',').slice(0, 6).entries()) {
        await addRecord(recordId, preferredChannels[index], preferredRevisions[index]);
      }
      if (profiles.value.some(profile => profile.id === route.query.profile)) profileId.value = route.query.profile;
      if (typeof route.query.fromRun === 'string') {
        const previous = await api('/analyses/' + route.query.fromRun);
        advancedPicks.value = previous.methods.filter(method => advancedMethods.includes(method));
        [envelopeLow.value, envelopeHigh.value] = previous.request?.advanced?.envelopeBand ?? ['', ''];
        commonRpm.value = previous.commonRpm ?? '';
        bandInput.value = (previous.bands ?? DEFAULT_BANDS).map(pair => pair.join('–')).join(', ');
        for (const item of selected.value) {
          const setting = previous.speedSettings?.find(row => row.channelId === item.channelId);
          if (!setting) continue;
          Object.assign(item, { rpm: setting.rpm ?? '', bearingId: setting.bearingId ?? '', bearingChoice: setting.bearingId ?? '',
            ring: setting.ring ?? 'inner', referenceRpm: setting.referenceRpm ?? '' });
          const range = previous.ranges?.find(row => row.channelId === item.channelId);
          if (range && item.record.sampleRate) windows[item.channelId] = { start: range.firstSample / item.record.sampleRate,
            end: (range.firstSample + range.sampleCount) / item.record.sampleRate };
        }
      }
      if (route.query.run === '1' && selected.value.length) await start();
    } else if (!route.query.draft && savedRuns.value.length) await router.replace('/analysis/' + savedRuns.value[0].id);
  } catch (issue) { error.value = issue.message; }
  finally { busy.value = false; }
});
onUnmounted(() => {
  closed = true;
  clearTimeout(timer);
  document.removeEventListener('keydown', onEscape);
  document.removeEventListener('fullscreenchange', syncFullscreen);
  if (fullscreen.value && !document.fullscreenElement) closeOverlay();
});
</script>

<template>
  <section class="spectrum-workspace v47-spectrum">
    <header class="page-head v47-analysis-head">
      <div>
        <h1>{{ t('Спектрийн шинжилгээ', 'Spectrum analysis') }}</h1>
        <p v-if="activeChannels.length">{{ uniqueText(activeChannels.map(channel => channel.equipmentCode)) }} · {{ uniqueText(activeChannels.map(channel => channel.pointCode)) }}</p>
      </div>
      <div class="spectrum-command">
        <template v-if="current?.status==='SUCCEEDED' && !matrixView">
          <label class="field"><span class="visually-hidden">{{ t('Экспортын цувааны хамрах хүрээ', 'Export series scope') }}</span>
            <select v-model="exportScope" :disabled="exporting">
              <option value="visible">{{ t('Харагдаж буй цуваа', 'Visible series') }}</option>
              <option value="selected">{{ t('Сонгосон бүх цуваа', 'All selected series') }}</option>
            </select>
          </label>
          <button class="btn" :disabled="exporting || !activeUnits || !exportChannels.length" @click="exportChart">
            <V47Icon name="download" :size="16"/>{{ exporting ? t('Excel бэлтгэж байна…', 'Preparing Excel…')
              : t('Excel экспортлох', 'Export Excel') + ' · ' + exportChannels.length }}
          </button>
        </template>
        <RouterLink v-if="current?.status==='SUCCEEDED' && may('operator')" class="btn primary" :to="{path:'/analysis',query:{draft:'1'}}">
          <V47Icon name="activity" :size="16"/>{{ t('Шинэ шинжилгээ', 'New analysis') }}
        </RouterLink>
        <button v-else-if="!id && may('operator')" class="btn primary" :disabled="!canRun" @click="start">
          <V47Icon name="activity" :size="17"/>{{ waiting ? t('Шинжилж байна…', 'Processing…') : t('Шинжилгээ ажиллуулах', 'Run analysis') }}
        </button>
        <button v-else-if="current?.status === 'RUNNING' && may('operator')" class="btn" :disabled="waiting" @click="changeJob('cancel')">{{ t('Тооцоолол цуцлах', 'Cancel calculation') }}</button>
        <button v-else-if="current?.request && ['FAILED', 'CANCELED'].includes(current.status) && may('operator')" class="btn primary" :disabled="waiting" @click="changeJob('retry')">{{ t('Ижил оролтоор дахин ажиллуулах', 'Retry with the same inputs') }}</button>
        <button ref="settingsButton" type="button" class="btn small" :aria-expanded="settingsOpen" aria-controls="v47-settings"
          @click="showSettings(!settingsOpen)">
          <V47Icon name="sliders-horizontal" :size="17"/>{{ t('Шинжилгээний тохиргоо', 'Analysis settings') }}
        </button>
      </div>
    </header>
    <div v-if="error" class="flash error" role="alert">{{ error }}</div>
    <div v-if="!id && (matlabProblem || missingV47Rpm)" class="flash warn row" role="status">
      <span>{{ t(...dspProfileIssues[matlabProblem || 'V47_RPM_REQUIRED']) }}</span>
      <button class="btn small" @click="showSettings(true)">{{ matlabProblem?t('Профайл сонгох','Select profile'):t('RPM оруулах','Enter RPM') }}</button>
    </div>
    <p v-if="!id && isMatlab(profileId) && selected.length && !matlabProblem && !missingV47Rpm && selected.some(item=>!validRpm(rpmAt(item)))" class="muted" role="status">
      {{ t('MATLAB · 5 с FFT болон R-ийг тооцож болно. Хэмжсэн RPM байхгүй сувагт эргэлтийн гармоник, холхивчны лавлахыг харуулахгүй.', 'MATLAB · 5 s FFT and R are available. Shaft harmonics and bearing references require measured RPM for each channel.') }}
    </p>
    <div v-if="pendingCatalogue && !selected.length" class="flash" role="status">
      {{ t('Каталогийн лавлахыг холбох хэмжилтээ сонгоно уу.', 'Select the measurement to which the catalogue reference will be attached.') }}
    </div>
    <p v-if="!id && unappliedBearing" class="flash" role="status">{{ t('Сонгосон загвараа цуваатай холбож баталгаажуулна уу.', 'Confirm the selected model by linking it to its series.') }}</p>

    <div class="spectrum-grid v47-grid" :class="{ 'v47-settings-open': settingsOpen }">
      <div class="v47-chart-column">
        <article ref="chartEl" class="panel chart-panel v47-chart-panel" :class="{ 'chart-expanded': fullscreen }"
          :role="fullscreen ? 'dialog' : undefined" :aria-modal="fullscreen || undefined" aria-labelledby="v47-spectrum-title">
          <h2 id="v47-spectrum-title" class="visually-hidden">{{ t('Давтамжийн спектр', 'Vibration spectrum') }}</h2>
          <div class="v47-chart-tools">
            <div class="row v47-chart-selection">
              <WorkspaceTabs v-model="visibleMethod" :items="plotTabs" prefix="spectrum-tab" :label="t('Графикийн төрөл', 'Chart type')"/>
              <button v-if="(!id || runSelection.length) && may('operator')" ref="pickerButton" class="btn primary small"
                :aria-expanded="selecting" aria-controls="measurement-picker" :disabled="waiting" @click="togglePicker">
                <V47Icon name="layers" :size="16"/>{{ t('Хэмжилт сонгох', 'Select measurements') }}
              </button>
              <small v-if="selected.length" class="muted">{{ selected.length }} / 6 {{ t('сонгосон', 'selected') }}</small>
            </div>
            <div v-if="displayReady" class="row v47-chart-view-tools">
              <div v-if="frequencyPlot" class="v47-presets" role="group" :aria-label="t('Давтамжийн муж', 'Frequency range')">
                <button v-for="range in presets" :key="range.join()" type="button"
                  :aria-pressed="axisRange.x?.[0] === range[0] && axisRange.x?.[1] === range[1]" @click="setAxis('x', range)">
                  {{ range.join('–') }} {{ t('Гц', 'Hz') }}
                </button>
              </div>
              <div class="row v47-display-tools">
                <button class="btn small" type="button" @click="resetZoom"><V47Icon name="rotate-ccw" :size="14"/>{{ t('Хүрээг сэргээх', 'Reset axes') }}</button>
                <button ref="fullscreenButton" class="btn small" type="button" :aria-pressed="fullscreen" @click="expand">
                  <V47Icon name="minimize" v-if="fullscreen" :size="14"/><V47Icon name="maximize" v-else :size="14"/>{{ fullscreen ? t('Бүтэн дэлгэцээс гарах', 'Exit full screen') : t('Бүтэн дэлгэц', 'Full screen') }}
                </button>
              </div>
            </div>
            <div v-show="selecting" id="measurement-picker" class="panel v47-picker">
              <form v-if="!id" class="row v47-inline-form" @submit.prevent="findRecords()">
                <label class="field"><span>{{ t('Хэмжилт хайх', 'Search measurements') }}</span>
                  <input v-model="recordFilter" type="search" :placeholder="t('Сесс, төхөөрөмж, огноо эсвэл ID', 'Session, asset, date or ID')">
                </label>
                <button class="btn" :disabled="findingRecords">{{ t('Хайх', 'Search') }}</button>
              </form>
              <label class="field"><span>{{ t('Нэмэх суваг', 'Channel to add') }}</span>
                <select ref="recordSelect" v-model="focusChannel" :disabled="selected.length >= 6 || !unused.length || waiting" @change="addSelected">
                  <option value="">{{ t('Хэмжилтийн суваг сонгох', 'Choose a measurement channel') }}</option>
                  <option v-for="{record, channel} in unused" :key="channel.id" :value="channel.id">{{ record.sessionName }} · {{ channel.name }} · {{ channel.axis }} · {{ channel.unit }}</option>
                </select>
              </label>
              <button v-if="!id && recordCursor" type="button" class="btn small" :disabled="findingRecords" @click="findRecords(true)">{{ t('Дараагийн хэмжилтүүд', 'More measurements') }}</button>
              <small v-if="selected.length >= 6" class="muted">{{ t('Өөр цуваа нэмэхийн тулд нэгийг хасна уу.', 'Remove a series to add another.') }}</small>
              <RouterLink class="link" to="/measurements">{{ t('Бүх хэмжилтийг харах', 'Browse all measurements') }}</RouterLink>
            </div>
          </div>
          <div v-for="tab in plotTabs" v-show="visibleMethod === tab.id" :id="'spectrum-tab-panel-' + tab.id" :key="tab.id"
            role="tabpanel" :aria-labelledby="'spectrum-tab-' + tab.id" class="v47-tab-panel">
            <template v-if="visibleMethod === tab.id">
              <div v-if="matrixView && activeMatrix" class="stack compact">
                <label v-if="matrices.length > 1" class="field"><span>{{ t('Цаг–давтамжийн суваг', 'Time–frequency channel') }}</span>
                  <select v-model="matrixChannel">
                    <option v-for="{series} in matrices" :key="series.channelId" :value="series.channelId">{{ activeChannels.find(channel => channel.id === series.channelId)?.name }}</option>
                  </select>
                </label>
                <TimeFrequencyPlot :matrix="activeMatrix.matrix" :method="visibleMethod" :unit="activeMatrix.series.yUnit"/>
              </div>
              <div v-else-if="displayReady && visibleVectors.length && !matrixView" class="v47-chart-axes">
                <SpectrumAxis axis="y" :unit="activeUnits?.yUnit" upper-first v-model:low="fields.yMin" v-model:high="fields.yMax"
                  :applied="axisRange.y" :point-value="chartValue(hoveredPoint?.y)" :error="axisError.y"
                  @apply="applyAxis('y')" @reset="setAxis('y', null)"/>
                <SpectrumPlot v-if="visibleVectors.some(row => row.points.length)" spectrum
                  :traces="traces" :x-title="xTitle" :y-title="activeUnits?.yUnit"
                  :y-type="plotYScale" :domain="plotDomain" :shapes="evidenceShapes"
                  :markers="references" :legend="false" :axis-range="axisRange" :expanded="fullscreen"
                  :view-key="(id || 'draft') + '-' + visibleMethod" @plot-range="useRange"
                  @plot-point="focusedPoint = $event" @plot-hover="hoveredPoint = $event"/>
                <div v-else class="empty v47-plot-empty" role="status">
                  <V47Icon name="activity" :size="30"/>
                  <p>{{ t('Энэ мужид өгөгдлийн цэг алга. X тэнхлэгийн хязгаарыг засах эсвэл Авто сонгоно уу.',
                    'No data points in this range. Edit the X limits or choose Auto.') }}</p>
                </div>
                <SpectrumAxis axis="x" :unit="frequencyPlot ? t('Гц', 'Hz') : activeUnits?.xUnit === 'order' ? '×' : 's'" v-model:low="fields.xMin" v-model:high="fields.xMax"
                  :applied="axisRange.x" :error="axisError.x" @apply="applyAxis('x')" @reset="setAxis('x', null)"/>
              </div>
              <div v-else class="empty spectrum-empty">
                <V47Icon name="activity" :size="30"/>
                <p v-if="busy || waiting || (current && ['QUEUED','RUNNING'].includes(current.status))" role="status">{{ t('Графикийн өгөгдлийг бэлтгэж байна…', 'Preparing the chart…') }}</p>
                <p v-else-if="displayReady && !selected.length">{{ t('Графикт харуулах цуваагаа сонгоно уу.', 'Select the series to display.') }}</p>
                <p v-else-if="displayReady && !visibleVectors.length">{{ t('Бүх цуваа түр нуусан байна.', 'All series are hidden.') }}</p>
                <p v-else>{{ selected.length ? t('Цуваа бэлэн. Шинжилгээг ажиллуулна уу.', 'The series are ready. Run the analysis.') : t('Шинжилгээнд ашиглах хэмжилтээ сонгоно уу.', 'Choose a measurement to analyze.') }}</p>
                <RouterLink v-if="!busy && !id && !records.length && may('operator')" class="btn small" to="/import">
                  <Plus :size="16"/>{{ t(...inputDataLabel) }}
                </RouterLink>
              </div>
            </template>
          </div>
          <div v-if="selected.length" class="v47-chart-legend" :aria-label="t('Сонгосон цуваа', 'Selected series')">
            <div class="v47-series-list">
              <div v-for="(item, index) in selected" :key="item.channelId" class="v47-series" :class="{ 'is-hidden': hidden[item.channelId] }">
                <span class="v47-swatch" :style="{ background: color(index) }" aria-hidden="true"></span>
                <div class="v47-series-name" :title="shortChannel(item) + ' · ' + item.record.sessionName">
                  <strong class="truncate">{{ shortChannel(item, true) }}</strong>
                  <small class="truncate">{{ item.record.pointCode }}</small>
                </div>
                <button v-if="id" type="button" class="btn small icon-only" :aria-pressed="!!hidden[item.channelId]"
                  :title="hidden[item.channelId] ? t('Цуваа харуулах', 'Show series') : t('Цуваа түр нуух', 'Hide series')"
                  :aria-label="(hidden[item.channelId] ? t('Цуваа харуулах', 'Show series') : t('Цуваа түр нуух', 'Hide series')) + ' · ' + shortChannel(item)" @click="changeHidden(item.channelId)">
                  <V47Icon :name="hidden[item.channelId] ? 'eye-off' : 'eye'" :size="15"/>
                </button>
                <button type="button" class="btn small icon-only" :disabled="waiting" :title="t('Сонголтоос хасах', 'Remove selection')"
                  :aria-label="t('Сонголтоос хасах', 'Remove selection') + ' · ' + shortChannel(item)" @click="removeSeries(item)">
                  <V47Icon name="x" :size="15"/>
                </button>
              </div>
            </div>
            <div v-if="!fullscreen" class="row v47-comparison-actions">
              <RouterLink v-if="id && may('operator')" class="btn small" :to="editInputs">
                <V47Icon name="pencil" :size="15"/>{{ t('Оролт засах', 'Edit inputs') }}
              </RouterLink>
              <button type="button" class="btn small" :disabled="waiting" @click="clearSeries">{{ t('Бүгдийг хасах', 'Clear all') }}</button>
            </div>
          </div>
          <div v-if="selected.length" class="spectrum-context">
            <span>{{ t('Профайл', 'Profile') }} <strong>{{ activeProfile }}</strong></span>
            <span v-if="rateText!=='—'">Fs <strong>{{ rateText }} Hz</strong></span>
            <span>{{ t('Нэгж', 'Unit') }} <strong>{{ unitText }}</strong></span>
            <span>{{ t('Шинжилгээнд ашигласан RPM', 'RPM used in analysis') }} <strong>{{ rpmText }}</strong><template v-if="shaftText!=='—'"> · {{ shaftText }}</template></span>
            <span v-if="isMatlab(current?.profileId) && activeChannels.some(ch=>!validRpm(ch.rpm))" class="pill amber">{{ t('RPM дутуу · Эргэлтийн тулгалт хязгаарлагдсан','Missing RPM · Speed references limited') }}</span>
            <StatusPill v-for="kind in qualityKinds" :key="kind" :state="kind"/>
            <span v-if="isReference" class="pill amber">{{ t('Жишиг дохио', 'Reference signal') }}</span>
            <span v-if="peakAmplitude != null">{{ t('Бүтэн спектрийн максимум', 'Full-spectrum maximum') }} <strong>{{ pretty(peakAmplitude, 4) }} {{ activeUnits?.yUnit }}</strong></span>
            <span v-if="fftView && axisRange.x && viewportAmplitude != null">{{ t('Харагдах мужийн максимум', 'Visible-range maximum') }} <strong>{{ pretty(viewportAmplitude, 4) }} {{ activeUnits?.yUnit }}</strong></span>
            <StatusPill v-if="current" :state="current.status"/>
          </div>
          <div v-if="displayReady" class="spectrum-caption row spread">
            <span>{{ t('Давтамжийн алхам', 'Frequency bin') }} · {{ frequencyPlot && activeUnits?.step != null ? pretty(activeUnits.step, 5) + ' Hz' : '—' }}</span>
            <span>{{ t('Боловсруулсан цуваа', 'Processed series') }} · {{ activeUnits?.yUnit }}</span>
          </div>
          <details v-if="displayReady && visibleVectors.length && !matrixView" class="v47-point-inspector stack compact">
            <summary>{{ t('X/Y цэгийн яг утга', 'Exact X/Y point values') }}</summary>
            <form class="row v47-inline-form" @submit.prevent="inspectPoint">
              <label class="field"><span>{{ t('Цуваа', 'Series') }}</span>
                <select v-model="inspectedChannel"><option value="">{{ t('Эхний харагдаж буй цуваа', 'First visible series') }}</option>
                  <option v-for="{series} in visibleVectors" :key="series.id" :value="series.channelId">{{ activeChannels.find(channel => channel.id === series.channelId)?.name }}</option>
                </select>
              </label>
              <label class="field"><span>X · {{ activeUnits?.xUnit }}</span><input v-model.number="inspectedX" type="number" step="any" required></label>
              <button class="btn">{{ t('Ойрын дээж унших', 'Read nearest sample') }}</button>
            </form>
            <p v-if="inspectedPoint" class="num" role="status">X {{ chartValue(inspectedPoint.x) }} {{ inspectedPoint.xUnit }} · Y {{ chartValue(inspectedPoint.y) }} {{ inspectedPoint.yUnit }}</p>
          </details>
        </article>

        <section v-if="displayReady && fftView && selected.length" class="panel v47-peaks">
          <header class="row spread">
            <div><h2>{{ t('Спектрийн оргилууд', 'Spectrum peaks') }}</h2>
              <small>{{ pretty(graphBounds[0]) }}–{{ pretty(graphBounds[1]) }} {{ t('Гц', 'Hz') }}</small></div>
            <label class="field v47-peak-series"><span>{{ t('Оргилын цуваа', 'Peak series') }}</span>
              <WrappedSelect v-model="pickedPeakChannel" :options="seriesOptions"/>
            </label>
          </header>
          <div class="v47-peak-table">
            <table>
              <thead><tr><th>{{ t('Давтамж', 'Frequency') }}</th><th>{{ t('Амплитуд', 'Amplitude') }}</th><th>{{ t('Дүрслэл', 'Display') }}</th></tr></thead>
              <tbody>
                <tr v-for="row in peakRows" :key="row.id">
                  <td><strong>{{ pretty(row.frequency, 4) }} Hz</strong></td><td>{{ pretty(row.value, 5) }} {{ row.unit }}</td>
                  <td><button class="btn small" type="button" @click="focusPeak(row)">{{ t('Графикт тодруулах', 'Highlight on chart') }}</button></td>
                </tr>
                <tr v-if="!peakRows.length"><td colspan="3" class="muted">{{ t('Энэ мужид бүртгэсэн оргил алга.', 'No recorded peaks in this range.') }}</td></tr>
              </tbody>
            </table>
          </div>
          <details v-if="matlabLevels.length && visibleMethod==='fft'" class="panel stack compact" open>
            <summary>{{ t('MATLAB · Скриптийн R','MATLAB · Script R') }} · 0.2–2 000.2 Hz</summary>
            <div class="row">
              <span v-for="s in matlabLevels" :key="s.id" class="pill">{{ s.channel?.name }} · {{ pretty(s.matlabR,6) }} {{ s.channel?.unit }}</span>
            </div>
            <small class="muted">{{ t('call_get_FFT.m-ийн жинлэсэн утга. Долгион болон Welch PSD-ийн RMS-ийг тусад нь харуулна. FFT экспортын VibrationLevel хуудсанд R ба эх файлын нэр орно.', 'Weighted value from call_get_FFT.m. Waveform and Welch RMS remain separate. The FFT export includes R and source names in VibrationLevel.') }}</small>
          </details>
          <details v-if="isV47Profile(current?.profileId)" @toggle="comparisonOpen = $event.target.open">
            <summary>{{ t('Оргил ба лавлахыг тулгах', 'Compare peaks with references') }}</summary>
            <p v-if="comparisonError" role="alert">{{ t('Лавлах давтамжийг тулгаж чадсангүй. Дахин сонгоно уу.', 'Could not compare references. Try selecting again.') }}</p>
            <p v-else-if="!referenceMatches.length" class="muted">{{ t('Тулгалтад ашиглах гармоник эсвэл холхивчны лавлахыг идэвхжүүлнэ үү.', 'Enable harmonics or bearing references for comparison.') }}</p>
            <div v-else class="table-scroll">
              <table>
                <thead><tr><th>{{ t('Лавлах', 'Reference') }}</th><th>{{ t('Оргил', 'Peak') }}</th><th>{{ t('Хүлцэл', 'Tolerance') }}</th><th>{{ t('Төлөв', 'Status') }}</th></tr></thead>
                <tbody><tr v-for="match in referenceMatches" :key="match.id">
                  <td>{{ match.name }} · {{ pretty(match.hz, 4) }} Hz</td>
                  <td>{{ match.peak ? pretty(match.peak.hz, 4) + ' Hz' : '—' }}</td>
                  <td>±{{ pretty(match.tolerance, 5) }} Hz</td>
                  <td>{{ t(...matchLabels[match.status]) }}</td>
                </tr></tbody>
              </table>
            </div>
          </details>
        </section>
      </div>

      <aside v-show="settingsOpen" id="v47-settings" class="panel v47-settings-panel" aria-labelledby="v47-settings-title">
        <header class="v47-card-heading row spread">
          <h2 id="v47-settings-title">{{ t('Шинжилгээний тохиргоо', 'Analysis settings') }}</h2>
          <button ref="settingsClose" type="button" class="btn small icon-only" :aria-label="t('Хаах', 'Close')" @click="showSettings(false)">
            <V47Icon name="x" :size="16"/>
          </button>
        </header>
        <div class="v47-settings-body">
          <div class="v47-settings-block stack compact">
            <label class="field"><span>{{ t('DSP профайл', 'DSP profile') }}</span>
              <WrappedSelect v-model="profileId" :options="profileOptions" :disabled="!!id || waiting"/>
            </label>
            <small class="muted" v-if="isMatlab(profileId)">{{ t('22 050 Гц · Эхний 5 с · 0.2 Гц. RPM байхгүй үед FFT ба скриптийн R-ийг тооцно. Эргэлтийн гармоник, каталогийн тулгалтад хэмжсэн RPM хэрэгтэй.','22,050 Hz · First 5 s · 0.2 Hz. FFT and script R work without speed. Shaft harmonics and catalogue matching require measured RPM.') }}</small>
            <label class="field"><span>{{ t('Шугамын хэв', 'Line style') }}</span>
              <select v-model="lineStyle" class="control small">
                <option v-for="(mode,key) in lineModes" :key="key" :value="key">{{ t(mode[2], mode[3]) }}</option>
              </select>
            </label>
          </div>
          <section v-if="selected.length" class="v47-settings-block v47-rpm stack compact">
            <label class="field" for="measured-rpm"><span>{{ t('Хэмжсэн эргэлтийн хурд (RPM)', 'Measured rotational speed (RPM)') }}</span>
              <input id="measured-rpm" v-model.number="commonRpm" type="number" min="0.000001" step="any"
                :placeholder="id ? rpmText : t('RPM оруулах', 'Enter RPM')" :disabled="!!id || waiting || !selected.length">
            </label>
            <small v-if="selected.length">{{ id
              ? t('Шинжилгээнд ашигласан RPM', 'RPM used in analysis') + ' · ' + rpmText
              : missingV47Rpm ? t(...dspProfileIssues.V47_RPM_REQUIRED)
              : t('Гармоник тооцоход 0-ээс их хэмжсэн RPM ашиглана.', 'Measured RPM above zero is used for harmonics.') }}</small>
            <details v-if="!id && selected.length > 1">
              <summary>{{ t('Цуваа тус бүрийн RPM', 'RPM by series') }}</summary>
              <label v-for="item in selected" :key="item.channelId" class="field">
                <span>{{ item.record.sessionName }}</span>
                <input v-model.number="item.rpm" type="number" min="0.000001" step="any" :placeholder="String(rpmAt(item) ?? '—')" :disabled="waiting">
              </label>
            </details>
          </section>
          <section v-if="!id && advancedChoices.length" class="v47-settings-block stack compact">
            <details class="stack compact">
              <summary>{{ t('Нэмэлт дохио боловсруулалт', 'Additional signal processing') }}</summary>
              <div class="row">
                <label v-for="method in advancedChoices" :key="method" class="check-label"><input v-model="advancedPicks" type="checkbox" :value="method">{{ labels[method] }}</label>
              </div>
              <div v-if="advancedPicks.includes('envelope')" class="fields">
                <label class="field"><span>{{ t('Шүүлтүүрийн доод Гц', 'Filter low Hz') }}</span><input v-model.number="envelopeLow" type="number" step="any" min="0"></label>
                <label class="field"><span>{{ t('Шүүлтүүрийн дээд Гц', 'Filter high Hz') }}</span><input v-model.number="envelopeHigh" type="number" step="any" min="0"></label>
              </div>
              <small v-if="advancedPicks.includes('order')" class="muted">{{ t('Синхрон RPM-ийг интегралчлан харьцангуй өнцгөөр тооцно.', 'Integrates synchronized RPM to estimate relative shaft angle.') }}</small>
            </details>
          </section>
          <section v-if="selected.length" class="v47-settings-block stack compact">
            <h3>{{ t('Холхивчны каталог', 'Bearing catalogue') }}</h3>
            <template v-if="id">
              <label class="field"><span>{{ t('Лавлах цуваа', 'Reference series') }}</span>
                <WrappedSelect v-model="pickedBearingChannel" :options="seriesOptions"/>
              </label>
              <template v-if="referenceChannel">
                <small>{{ t('Хэмжсэн', 'Measured') }} {{ pretty(referenceChannel.measuredRpm, 2) }} · {{ t('Ашигласан', 'Used') }} {{ pretty(referenceChannel.rpm, 2) }} RPM · {{ rpmOrigin(referenceChannel.rpmSource) }}</small>
                <div v-if="catalogueChoice" ref="cataloguePanel" role="group" tabindex="-1"
                  :aria-label="t('Графикийн лавлах', 'Chart reference')" class="v47-reference-picker stack compact">
                  <BearingModelPicker v-model="catalogueChoice.model" class="v47-compact" :items="bearings" :loading="catalogueLoading" />
                  <small v-if="catalogueError" role="alert">{{ catalogueError }}
                    <button class="btn small" type="button" :disabled="catalogueLoading" @click="loadBearings">{{ t('Дахин унших', 'Retry') }}</button>
                  </small>
                  <div class="v47-reference-fields">
                    <label class="field"><span>{{ t('Эргэх цагираг', 'Rotating ring') }}</span>
                      <select v-model="catalogueChoice.ring">
                        <option value="inner">{{ ringName('inner') }}</option>
                        <option value="outer">{{ ringName('outer') }}</option>
                      </select>
                    </label>
                    <label class="field"><span>{{ t('Лавлах RPM', 'Reference RPM') }}</span>
                      <input v-model.number="catalogueChoice.rpm" type="number" min="0.000001" step="any">
                    </label>
                  </div>
                  <small v-if="bearingLoading || catalogueLoading" role="status">{{ t('Лавлах уншиж байна…', 'Loading reference…') }}</small>
                  <small v-else-if="bearingError" role="alert">{{ bearingError }}
                    <button class="btn small" type="button" @click="loadBearingDetail(catalogueChoice.model)">{{ t('Дахин унших', 'Retry') }}</button>
                  </small>
                  <template v-else-if="cataloguePreview?.issue">
                    <small role="alert">{{ referenceIssue(cataloguePreview.issue) }}</small>
                    <ReferenceSpeeds v-if="cataloguePreview.issue==='missing'" :entry="bearingRelease" :rpm="catalogueChoice.rpm" :ring="catalogueChoice.ring" @select="catalogueChoice.rpm=$event"/>
                  </template>
                  <small v-else>{{ t('Сонголт зөвхөн энэ графикийн лавлах шугамд үйлчилнэ. Хадгалсан үр дүн өөрчлөгдөхгүй.', 'This choice only affects chart references. Saved results stay unchanged.') }}</small>
                  <div class="row">
                    <button type="button" class="btn small primary" :disabled="!cataloguePreview?.markers?.length || bearingLoading || catalogueLoading" @click="finishCatalogue(true)">{{ t('Хэрэглэх', 'Apply') }}</button>
                    <button type="button" class="btn small" @click="finishCatalogue(false)">{{ t('Цуцлах', 'Cancel') }}</button>
                  </div>
                </div>
                <div v-if="displayReference" class="v47-reference-details">
                  <strong role="status">{{ cataloguePreview?.markers?.length ? t('Урьдчилан харах', 'Preview') : referenceChanged ? t('Графикийн лавлах', 'Chart reference') : t('Холбогдсон', 'Linked') }} · {{ referenceChannel.name }} · {{ displayReference.name }}</strong>
                  <small>{{ ringName(displayReference.ring) }} · {{ pretty(displayReference.rpm, 2) }} RPM</small>
                  <small v-if="displayReference.rpm!==referenceChannel.rpm&&validRpm(referenceChannel.rpm)">{{t('Лавлах шугамын хурд шинжилгээний RPM-ээс ялгаатай.','Reference speed differs from analysis RPM.')}}</small>
                  <small v-if="displayReference.issue">{{ referenceIssue(displayReference.issue) }}</small>
                  <template v-else>
                    <dl class="v47-marker-values">
                      <template v-for="marker in displayReference.markers" :key="marker.name"><dt>{{ marker.name }}</dt><dd>{{ pretty(marker.hz, 5) }} Hz</dd></template>
                    </dl>
                    <small>{{ displayReference.source }} · {{ displayReference.filename }} / {{ displayReference.sheet }} / {{ displayReference.sourceRow }}</small>
                    <small v-if="!frequencyPlot">{{ t('Лавлах шугамыг давтамжийн график дээр харна.', 'Reference lines appear on frequency plots.') }}</small>
                    <small v-else-if="hidden[referenceChannel.id]">{{ t('Энэ цуваа түр нуугдсан байна.', 'This series is hidden.') }}</small>
                    <small v-else-if="!showBearings">{{ t('Шугамыг харахын тулд «Холхивчны лавлах»-ыг идэвхжүүлнэ үү.', 'Enable bearing reference lines to show markers.') }}</small>
                  </template>
                </div>
                <small v-else-if="!catalogueChoice">{{ t('Каталог сонгоогүй', 'No catalogue selected') }}</small>
                <div v-if="!catalogueChoice && current?.status === 'SUCCEEDED'" class="row">
                  <small v-if="isV47Profile(current.profileId) && !validRpm(referenceChannel.rpm)">{{ t('Холхивчны лавлахад энэ сувгийн хэмжсэн RPM шаардлагатай.', 'This channel needs a measured RPM for bearing references.') }}</small>
                  <button v-else type="button" ref="catalogueButton" class="btn small v47-fit" @click="openCatalogue">{{ t('Каталогоос сонгох', 'Choose from catalogue') }}</button>
                  <button v-if="referenceChanged" type="button" class="btn small" @click="resetCatalogue">{{ t('Эх лавлахыг сэргээх', 'Restore original reference') }}</button>
                </div>
              </template>
            </template>
            <template v-else>
            <div v-if="selected.length" class="stack compact">
              <div class="stack compact reference-form">
                <label class="field"><span>{{ t('Цуваа', 'Series') }}</span>
                  <WrappedSelect v-model="pickedBearingChannel" :options="seriesOptions"/>
                </label>
                <template v-if="bearingItem">
                  <label class="field"><span>{{ t('Цувааны RPM', 'Series RPM') }}</span><input v-model.number="bearingItem.rpm" type="number" min="0.000001" step="any" :placeholder="rpmAt(bearingItem) || '—'" :disabled="waiting"><small>{{ t('Эх хэмжилт', 'Source reading') }} · {{ pretty(bearingItem.record.rpm,2) }} RPM</small></label>
                  <button v-if="bearingItem.record.bearingSuggestion && bearings.some(b=>b.id===bearingItem.record.bearingSuggestion.id) && bearingItem.record.bearingSuggestion.id!==bearingItem.bearingChoice"
                    type="button" class="btn small" :disabled="waiting" @click="chooseBearing(bearingItem.record.bearingSuggestion.id)">
                    {{t('Цэгийн холхивчийг сонгох','Use point bearing')}} · {{bearingItem.record.bearingSuggestion.name}}
                  </button>
                  <BearingModelPicker :model-value="bearingItem.bearingChoice" @update:model-value="chooseBearing" :key="bearingItem.channelId" :items="bearings"
                    class="v47-compact" :disabled="waiting" :loading="catalogueLoading" />
                  <small v-if="catalogueError" role="alert">{{ catalogueError }}
                    <button class="btn small" type="button" :disabled="catalogueLoading" @click="loadBearings">{{ t('Дахин унших', 'Retry') }}</button>
                  </small>
                  <small v-if="bearingLoading" role="status">{{ t('Каталогийн RPM мөр уншиж байна…', 'Loading catalogue RPM rows…') }}</small>
                  <small v-if="bearingError" role="alert">{{ bearingError }}
                    <button class="btn small" type="button" @click="loadBearingDetail(bearingItem.bearingChoice)">{{ t('Дахин унших', 'Retry') }}</button>
                  </small>
                  <strong v-if="attachedBearing" role="status">{{ t('Холбогдсон', 'Linked') }} · {{ bearingChannelName }} · {{ attachedBearing.brand }} {{ attachedBearing.model }}</strong>
                  <button v-if="bearingItem.bearingChoice && bearingItem.bearingChoice !== bearingItem.bearingId"
                    type="button" class="btn primary small" :disabled="waiting || !bearingRelease || bearingLoading" @click="attachBearing">
                    {{ t('Энэ цуваатай холбох', 'Link to this series') }}
                  </button>
                  <button v-if="bearingItem.bearingChoice || bearingItem.bearingId" type="button" class="btn small" :disabled="waiting" @click="removeBearing">{{ t('Каталогийн сонголт арилгах', 'Clear catalogue selection') }}</button>
                  <RouterLink class="link" :to="{ path: '/bearings', query: bearingItem.bearingChoice ? { model: bearingItem.bearingChoice } : {} }">{{ t('Холхивчны каталог', 'Bearing catalogue') }}</RouterLink>
                  <template v-if="bearingRelease">
                    <label class="field"><span>{{ t('Эргэх цагираг', 'Rotating ring') }}</span><select v-model="bearingItem.ring" :disabled="waiting"><option value="inner">{{ ringName('inner') }}</option><option value="outer">{{ ringName('outer') }}</option></select></label>
                    <label class="field"><span>{{ t('Каталогийн лавлах RPM', 'Catalogue reference RPM') }}</span><input v-model.number="bearingItem.referenceRpm" type="number" min="0.000001" step="any" :placeholder="rpmAt(bearingItem) || '—'" :disabled="waiting"></label>
                    <template v-if="bearingPreview?.issue">
                      <small class="muted">{{ referenceIssue(bearingPreview.issue) }}</small>
                      <ReferenceSpeeds v-if="bearingPreview.issue==='missing'" :entry="bearingRelease" :rpm="bearingItem.referenceRpm===''?rpmAt(bearingItem):bearingItem.referenceRpm" :ring="bearingItem.ring" :disabled="waiting" @select="bearingItem.referenceRpm=$event"/>
                    </template>
                    <template v-else-if="bearingPreview">
                      <dl class="v47-marker-values">
                        <template v-for="marker in bearingPreview.markers" :key="marker.name"><dt>{{ marker.name }}</dt><dd>{{ pretty(marker.hz, 5) }} Hz</dd></template>
                      </dl>
                      <small>{{ bearingRelease.filename }} · {{ bearingPreview.sheet }} · {{ bearingPreview.sourceRow }}</small>
                    </template>
                  </template>
                </template>
              </div>
            </div>

            </template>
          </section>
          <section v-if="exampleAvailable" class="v47-settings-block v47-bearing-example">
            <h3>{{ t('Холхивчны жишээ', 'Bearing example') }} · SKF 6205-2RS JEM</h3>
            <form class="v47-example-form" novalidate @submit.prevent="applyExample">
              <label class="field"><span>{{ t('Жишээ хурд, RPM', 'Example speed, RPM') }}</span>
                <input v-model.number="exampleInput" type="number" step="any" min="0.000001" :aria-invalid="exampleError"></label>
              <button class="btn" type="submit">{{ t('Тохируулах', 'Apply') }}</button>
            </form>
            <small v-if="exampleError" role="alert">{{ t('RPM 0-ээс их байна.', 'RPM must be above zero.') }}</small>
            <label class="check-label"><input v-model="showExample" type="checkbox" @change="toggleExample">{{ t('Жишээ шугамыг харуулах', 'Show example lines') }}</label>
            <dl class="v47-marker-values">
              <template v-for="row in exampleValues" :key="row.name"><dt>{{ row.name === 'BDF' ? '2× BSF' : row.name }}</dt><dd>{{ pretty(row.hz, 3) }} {{ t('Гц', 'Hz') }}</dd></template>
            </dl>
            <small>{{ t('Нил ягаан шугам нь сургалтын жишээ. Оношийн нотолгоонд ашиглахгүй.', 'Purple lines are illustrative and excluded from diagnostic evidence.') }}</small>
            <a class="link" :href="exampleSource" target="_blank" rel="noopener noreferrer">{{ t('Давтамжийн эх · CWRU', 'Frequency source · CWRU') }}</a>
          </section>
          <section v-if="id && displayReady" class="v47-settings-block stack compact">
            <h3>{{ t('Тэмдэглэгээ', 'Annotations') }}</h3>
            <template v-if="frequencyPlot">
              <label class="check-label"><input v-model="showHarmonics" type="checkbox">{{ t('Эргэлтийн гармоник', 'Rotation harmonics') }}</label>
              <small v-if="showHarmonics && !shaftGroups.length && !showExample">{{ t('Хэмжсэн RPM ба лавлах гол шаардлагатай.', 'Measured RPM and a reference shaft are required.') }}</small>
              <label v-if="showHarmonics" class="field"><span>{{ t('Голын гармоникийн дээд эрэмбэ', 'Maximum shaft order') }}</span>
                <select v-model="orders"><option :value="10">10×</option><option :value="20">20×</option><option value="all">{{ t('Бүгд', 'All') }}</option></select>
              </label>
              <label v-if="showHarmonics && shaftGroups.length > 1" class="field"><span>{{ t('Голын бүлэг тодруулах', 'Focus shaft group') }}</span>
                <select v-model="focusedShaft"><option value="">{{ t('Бүх гол', 'All shafts') }}</option><option v-for="group in shaftGroups" :key="group.key" :value="group.key">{{ group.label }}</option></select>
              </label>
              <label class="check-label"><input v-model="showBearings" type="checkbox">{{ t('Холхивчны лавлах', 'Bearing reference lines') }}</label>
              <details v-if="showBearings">
                <summary>{{ t('Холхивчны гармоник', 'Bearing harmonics') }}</summary>
                <label class="field"><span>{{ t('Дээд эрэмбэ', 'Maximum order') }}</span>
                  <select v-model="bearingLimit"><option v-for="limit in bearingHarmonicLimits" :key="limit" :value="limit">{{ limit }}×</option></select>
                </label>
                <div class="row"><label v-for="family in bearingFamilies" :key="family" class="check-label"><input v-model="families" type="checkbox" :value="family">{{ family }}</label></div>
              </details>
              <label class="field"><span>{{ t('Y тэнхлэгийн масштаб', 'Y axis scale') }}</span>
                <select v-model="yScale" @change="scaleChanged"><option value="linear">{{ t('Шугаман', 'Linear') }}</option><option value="log">{{ t('Логарифм', 'Logarithmic') }}</option></select>
              </label>
              <label class="check-label"><input v-model="showMarkers" type="checkbox">{{ t('Оргил ба зурвасыг тэмдэглэх', 'Peak and band markers') }}</label>
              <details>
                <summary>{{ t('Гар лавлах ба хүлцэл', 'Manual references and tolerance') }}</summary>
                <div class="fields v47-tolerance">
                  <label class="field"><span>{{ t('RPM-ийн хүлцэл', 'RPM tolerance') }} · ± RPM</span><input v-model.number="rpmTolerance" type="number" min="0" step="any"></label>
                  <label class="field"><span>{{ t('Давтамжийн хүлцэл', 'Frequency tolerance') }} · ± Hz</span><input v-model.number="frequencyTolerance" type="number" min="0" step="any"></label>
                </div>
                <template v-if="bearingItem && !displayReference">
                  <label class="field"><span>{{ t('Гар лавлахын эх', 'Manual reference source') }}</span>
                    <input v-model="manualSource" maxlength="150" :placeholder="t('Эх баримтын нэр', 'Source document')"></label>
                  <div v-for="family in bearingFamilies" :key="family" class="fields v47-tolerance">
                    <label class="field"><span>{{ family }} · Hz</span><input v-model.number="manualReference[family].hz" type="number" min="0.000001" step="any"></label>
                    <label class="field"><span>{{ family }} · ± Hz</span><input v-model.number="manualReference[family].tolerance" type="number" min="0" step="any"></label>
                  </div>
                  <small>{{ t('Гар лавлах нь сонгосон цувааны графикт харагдана.', 'Manual references appear on the selected series chart.') }}</small>
                </template>
              </details>
              <details @toggle="$event.target.open && loadStandards()">
                <summary>{{ t('Стандартын босго · RMS хэмжилт', 'Standard threshold · RMS measurement') }}</summary>
                <div class="stack compact v47-tolerance">
                  <small v-if="standardLoad === 'loading'" role="status">{{ t('Стандартын сан уншиж байна…', 'Loading standards…') }}</small>
                  <small v-else-if="standardLoad === 'error'" role="alert">{{ t('Стандартын сан холбогдсонгүй.', 'Could not load standards.') }}</small>
                  <template v-else-if="standardGaps.length">
                    <small v-for="gap in standardGaps" :key="gap.ref?.id || gap.issue">{{ t(...issueLabels[gap.issue]) }}
                      <span v-if="gap.ref">{{ gap.ref.code }} · {{ gap.ref.applicability.startHz }}–{{ gap.ref.applicability.endHz }} Hz</span>
                    </small>
                  </template>
                  <small v-else-if="!standardRows.length">{{ t('Сонгосон цувааны баталгаажсан PSD зурваст тохирох идэвхтэй босго алга.', 'No active threshold matches the selected series and validated PSD band.') }}</small>
                  <div v-for="{ row, reference } in standardRows" :key="reference.id + row.id" class="v47-reference-details">
                    <strong>{{ reference.code }} · {{ reference.edition }} · {{ reference.clause }} · v{{ reference.version }}</strong>
                    <small>{{ row.startHz }}–{{ row.endHz }} Hz · RMS {{ row.value }} {{ row.unit }}</small>
                    <small>{{ t('Дээд хязгаар', 'Upper limit') }} · {{ reference.applicability.limit }} {{ row.unit }}</small>
                    <small>{{ row.value>reference.applicability.limit ? t('Хязгаараас давсан','Above limit') : t('Хязгаарт багтсан','Within limit') }} · {{ t('Урьдчилсан харьцуулалт','Preliminary comparison') }}</small>
                  </div>
                  <RouterLink class="link" to="/standards">{{ t('Стандартын сан', 'Standards library') }}</RouterLink>
                </div>
              </details>
            </template>
            <details v-if="selected.length">
              <summary>{{ t('Цувааны хэв', 'Series appearance') }}</summary>
              <fieldset v-for="(item,index) in selected" :key="item.channelId" class="v47-series-style">
                <legend>{{ item.record.sessionName }}</legend>
                <label class="field"><span>{{ t('Өнгө', 'Colour') }}</span><input :value="color(index)" type="color" @input="changeColor(item, $event.target.value)"></label>
                <label class="field"><span>{{ t('Шугамын өргөн', 'Line width') }} · {{ item.lineWidth }}</span><input v-model.number="item.lineWidth" type="range" min="0.5" max="6" step="0.5"></label>
                <label class="field"><span>{{ t('Тэмдгийн хэмжээ', 'Marker size') }} · {{ item.markerSize }}</span><input v-model.number="item.markerSize" type="range" min="2" max="14" step="1"></label>
              </fieldset>
            </details>
          </section>
          <section v-if="!id" class="v47-settings-block stack compact">
            <label class="field"><span>{{ t('PSD зурвас, Гц', 'PSD bands, Hz') }}</span><input v-model="bandInput" placeholder="25–35, 55–65" maxlength="150"></label>
            <details v-if="selected.some(item => !item.record.signalKind || item.record.signalKind==='waveform')">
              <summary>{{ t('Түүврийн цонх, секундын индекс', 'Sample window, seconds from sample index') }}</summary>
              <div v-for="item in selected.filter(item => !item.record.signalKind || item.record.signalKind==='waveform')" :key="item.record.id" class="fields">
                <label class="field"><span>{{ item.record.sessionName }} · {{ item.record.channels.find(channel => channel.id === item.channelId)?.name }} · {{ t('Эхлэл', 'Start') }}</span><input v-model.number="windows[item.channelId].start" type="number" min="0" step="any"></label>
                <label class="field"><span>{{ t('Төгсгөл', 'End') }}</span><input v-model.number="windows[item.channelId].end" type="number" min="0" step="any"></label>
              </div>
            </details>

          </section>
        </div>
      </aside>
    </div>

    <details v-if="selected.length" class="panel v47-measurement-details">
      <summary>{{ t('Хэмжилтийн дэлгэрэнгүй', 'Measurement details') }} · {{ selected.length }}</summary>
      <ul>
        <li v-for="item in selected" :key="item.channelId">
          <strong>{{ shortChannel(item) }}</strong>
          <small>{{ item.record.equipmentCode }} · {{ item.record.pointCode }} · {{ item.record.sessionName }}</small>
        </li>
      </ul>
    </details>
    <aside class="panel stack compact spectrum-evidence">
      <h2>{{ t('Нотолгоо', 'Evidence') }}</h2>
    <template v-if="current?.status==='SUCCEEDED'">
      <WorkspaceTabs v-model="evidenceKind" :items="evidenceTabs" prefix="evidence-tab" :label="t('Нотолгооны төрөл', 'Evidence type')"/>
      <div v-for="tab in evidenceTabs" v-show="evidenceKind===tab.id" :id="'evidence-tab-panel-' + tab.id"
        :key="tab.id" role="tabpanel" :aria-labelledby="'evidence-tab-' + tab.id">
        <template v-if="evidenceKind===tab.id">
          <div v-if="evidenceAvailable" class="spectrum-evidence-list">
            <label v-for="row in visibleEvidenceRows" :key="row.id" class="evidence-item">
              <input type="checkbox" :checked="checked.includes(row.id)" @change="toggleEvidence(row, $event.target.checked)">
              <span><strong>{{ metricLabel(row) }} · {{ evidenceAxis(row) }}</strong>
                <small>{{ evidenceName(row) }}</small></span>
              <span class="num">{{ pretty(row.value, 5) }} {{ row.unit }}</span>
            </label>
          </div>
          <p v-else class="spectrum-hint">{{ evidenceKind==='harmonic' ? t('Гармоникт хэмжсэн RPM ба лавлах гол шаардлагатай.', 'Harmonics require measured RPM and a reference shaft.') : t('Энэ графикт тухайн нотолгоо алга.', 'This chart has no evidence of this type.') }}</p>
        </template>
      </div>
      <div v-if="metrics.length" class="spectrum-rms">
        <strong>{{ t('Тооцоолсон үзүүлэлтүүд', 'Computed metrics') }}</strong>
        <div v-for="row in metrics" :key="row.id" class="row spread">
          <span>{{ evidenceName(row) }} · {{ metricLabel(row) }}</span><span class="num">{{ pretty(row.value, 6) }} {{ row.unit }}</span>
        </div>
      </div>
    </template>
    <p v-else class="spectrum-hint">{{ t('Шинжилгээ дуусахад оргил, гармоник болон зурвасын утгууд энд гарна.', 'Completed analyses show their peaks, harmonics and band values here.') }}</p>

      <button v-if="current?.status === 'SUCCEEDED'" class="btn primary" :disabled="reviewBusy || !runEvidence.length" @click="sendReview">
        <V47Icon name="clipboard-check" :size="16"/>{{ t('Нотолгоог хяналтад илгээх', 'Send evidence for review') }}
      </button>
    </aside>

    <details v-if="savedRuns.length" class="panel spectrum-history">
      <summary>{{ t('Өмнөх шинжилгээ', 'Recent analyses') }}</summary>
      <RouterLink v-for="run in savedRuns" :key="run.id" class="job-row" :to="'/analysis/' + run.id">
        <span><strong>{{ profileLabel(run.profileId, run.profileName) }}</strong><small>{{ formatTime(run.createdAt) }}</small></span><StatusPill :state="run.status"/>
      </RouterLink>
    </details>
  </section>
</template>

<style src="../v47-spectrum.css"></style>
