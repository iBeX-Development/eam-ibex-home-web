<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { formatTime, may, pretty, t } from '../client.js';
import { Database, FlaskConical, FileUp, Cpu } from '@lucide/vue';
import FieldTraining from '../components/FieldTraining.vue';
import ModelRegistry from '../components/ModelRegistry.vue';
import '../research/lab.css';
import WorkspaceTabs from '../components/WorkspaceTabs.vue';
import StatusPill from '../components/StatusPill.vue';
import catalog from '../research-catalog.json' with { type: 'json' };
import {
  cancel, createExperiment, currentAttempt, experiments,
  readExperiment, retry, subscribe, wakeExperiments,
} from '../research/experiments.js';
import { benchmarkRelease, hasBenchmark, supportsLocalTraining } from '../research/releases.js';
import { nativeTrainingAvailable } from '../research/local-training.js';

const route = useRoute();
const router = useRouter();
const selected = ref(catalog.datasets.some(item => item.source === route.query.dataset) ? route.query.dataset : 'Ottawa');
const workspaceTab = computed(() => ['training','models'].includes(route.query.tab));
const activeTab = computed(() => workspaceTab.value ? route.query.tab : route.query.tab === 'datasets' ? 'datasets'
  : route.query.tab === 'experiments' || route.query.experiment ? 'experiments' : 'datasets');
const activeGroup = ref('tabular');
const comparisonScope = ref('all');
const sectionTabs = computed(() => [
  { id: 'datasets', label: t('Датасет', 'Datasets') },
  { id: 'experiments', label: t('Туршилт', 'Experiments') },
  { id: 'training', label: t('Загвар сургах', 'Train models') },
  { id: 'models', label: t('Загварын сан', 'Model registry') },
]);
const trainingAvailable = computed(() => nativeTrainingAvailable() && supportsLocalTraining(selected.value));
const mode = ref(trainingAvailable.value ? 'fit' : 'evaluate');
const seed = ref(11);
const picked = ref(['M01', 'M02', 'M03']);
const release = ref(null);
const loadingRelease = ref(false);
const experiment = ref(null);
const history = ref([]);
const problem = ref('');
const saving = ref(false);
let unsubscribe;
let openVersion = 0;

const datasets = computed(() => catalog.datasets.find(item => item.source === selected.value));
const groups = [
  ['tabular', 'Хүснэгтэн ML', 'Tabular ML'],
  ['signal', '1D гүн сургалт', '1D deep learning'],
  ['spectral', '2D спектр ба цаг-давтамж', '2D spectra and time–frequency'],
  ['sequence', 'Хугацааны дараалал', 'Time series'],
  ['anomaly', 'Гажилт ба ансамбль', 'Anomaly and ensembles'],
];
const ready = computed(() => release.value?.dataset === selected.value);
const releaseIds = computed(() => Object.keys(release.value?.models ?? {}).sort());
const baseline = computed(() => ['M01', 'M02', 'M03'].filter(id => releaseIds.value.includes(id)));
const selectedHistory = computed(() => history.value.filter(item => item.lock.dataset === selected.value));
const labelOrder = computed(() => experiment.value?.lock.labelOrder ?? release.value?.labelOrder ?? []);
const className = label => ({
  healthy: t('Хэвийн', 'Healthy'), inner: t('Дотор цагираг', 'Inner race'),
  outer: t('Гадна цагираг', 'Outer race'), ball: t('Өнхрөх биет', 'Ball'),
})[label] ?? label ?? '—';
const splitText = computed(() => {
  if (!release.value) return '';
  const { train, calibration, validation } = release.value.splits;
  return t('Сургалт', 'Train') + ' ' + train.length + ' · ' + t('Тохируулга', 'Calibration') + ' ' + calibration.length
    + ' · ' + t('Баталгаажуулалт', 'Validation') + ' ' + validation.length;
});
const jobs = computed(() => Object.fromEntries((experiment.value?.jobs ?? []).map(job => [job.modelId, job])));
const currentJobs = computed(() => Object.values(jobs.value));
const finished = computed(() => currentJobs.value.filter(job => currentAttempt(job).state === 'SUCCEEDED'));
const inGroup = computed(() => finished.value.filter(job => catalog.models.some(card => card.card === job.modelId && card.group === activeGroup.value)));
const modelTabs = computed(() => groups.map(([id, mn, en]) => ({
  id, label: t(mn, en), count: catalog.models.filter(card => card.group === id).length,
})));
const comparable = computed(() => comparisonScope.value === 'all' ? finished.value : inGroup.value);
const classification = computed(() => comparable.value.filter(job => job.model.kind === 'classification')
  .sort((a,b) => currentAttempt(b).result.metrics.macroF1 - currentAttempt(a).result.metrics.macroF1 || a.modelId.localeCompare(b.modelId)));
const anomalies = computed(() => comparable.value.filter(job => job.model.kind === 'anomaly'));
const stages = computed(() => ({
  QUEUED: t('Дараалалд оруулсан', 'Queued'), RUNNING: t('Тусдаа ажиллагч эхэлсэн', 'Worker started'),
  LOAD: t('Өгөгдөл, жингийн хэшийг шалгаж эхэлсэн', 'Checking data and model hashes'),
  FIT: t('Python сургалт эхэлсэн', 'Python training started'), EVALUATE: t('Лавлах өгөгдлөөр тооцсон', 'Evaluated locked data'),
  SUCCEEDED: t('Үр дүн хадгалсан', 'Saved result'), FAILED: t('Ажил тасалдсан', 'Job failed'),
  CANCELED: t('Ажил цуцалсан', 'Cancelled'), BLOCKED: t('Хамаарал хүлээж байна', 'Waiting for prerequisites'),
}));
function showResults() {
  comparisonScope.value = 'all';
  document.getElementById('research-results')?.scrollIntoView();
}
const percent = value => typeof value === 'number' ? pretty(value * 100, 2) + '%' : '—';
function reportError(issue) { problem.value = issue.message || String(issue); }

async function refresh(id = route.query.experiment) {
  const version = ++openVersion;
  const record = typeof id === 'string' && id ? await readExperiment(id) : null;
  const saved = await experiments();
  if (version !== openVersion) return;
  experiment.value = record ?? null;
  history.value = saved;
}
function follow(id) {
  if (!id) return router.replace({ query: { dataset: selected.value, tab: 'experiments' } });
  return router.replace({ query: { experiment: id, tab: 'experiments' } });
}
function setTab(tab) {
  if (tab === activeTab.value) return;
  if (['training','models'].includes(tab)) return router.push({query:{tab}});
  const group = { tab, dataset: selected.value };
  if (experiment.value) group.experiment = experiment.value.id;
  return router.replace({ query: group });
}
function datasetChanged() {
  if (selected.value !== experiment.value?.lock.dataset) {
    void router.replace({ query: { tab: activeTab.value, dataset: selected.value } });
  }
}
async function start() {
  if (saving.value || !ready.value || !picked.value.length) return;
  comparisonScope.value = 'all';
  problem.value = '';
  saving.value = true;
  try {
    const record = await createExperiment(picked.value, { dataset: selected.value, mode: mode.value, seed: seed.value });
    await follow(record.id);
    await refresh(record.id);
    if (may('operator')) void wakeExperiments().catch(reportError);
  } catch (issue) { reportError(issue); }
  finally { saving.value = false; }
}
async function repeat(job) {
  problem.value = '';
  try {
    await retry(experiment.value.id, job.id);
    await refresh();
    if (may('operator')) void wakeExperiments().catch(reportError);
  } catch (issue) { reportError(issue); }
}
async function stop(job) {
  problem.value = '';
  try { await cancel(experiment.value.id, job.id); await refresh(); }
  catch (issue) { reportError(issue); }
}
function canRetry(job) {
  return job.attempts.length < 5 && ['SUCCEEDED', 'FAILED', 'CANCELED'].includes(currentAttempt(job).state);
}
function reason(job) {
  const bases = job.model.config.bases?.join(', ') ?? '';
  if (job.reason === 'MISSING_BASES') return t('Эдгээр загварыг хамт сонгож шинэ туршилт үүсгэнэ үү.', 'Start a new experiment with these models:') + ' ' + bases;
  if (job.reason === 'WAITING_BASES') return t('Суурь загварын үр дүнг хүлээж байна.', 'Waiting for successful base results:') + ' ' + bases;
  if (job.reason === 'BASE_FAILED') return t('Суурь загвар алдаатай эсвэл цуцлагдсан. Тухайн картыг дахин ажиллуулна уу.', 'A base model failed or was cancelled. Retry that model.') + ' ' + bases;
  const error = currentAttempt(job).error;
  return error === 'INTERRUPTED' ? t('Браузерын өмнөх ажиллагаа тасарсан. Энэ картыг дахин эхлүүлж болно.', 'The previous browser session ended. Retry this model.') : error;
}

watch([selected, workspaceTab], async ([dataset, local], previous, onCleanup) => {
  if (local) { loadingRelease.value = false; problem.value = ''; return; }
  let active = true;
  onCleanup(() => { active = false; });
  problem.value = '';
  release.value = null;
  picked.value = [];
  mode.value = trainingAvailable.value ? 'fit' : 'evaluate';
  loadingRelease.value = hasBenchmark(dataset);
  try {
    const next = await benchmarkRelease(dataset);
    if (!active) return;
    release.value = next;
    picked.value = baseline.value.length ? [...baseline.value] : releaseIds.value.slice(0, 3);
  } catch (issue) {
    if (active) reportError(issue);
  } finally {
    if (active) loadingRelease.value = false;
  }
}, { immediate: true });
watch(() => [route.query.dataset, route.query.experiment], async ([dataset, id]) => {
  try {
    const record = typeof id === 'string' && id ? await readExperiment(id) : null;
    if (dataset !== route.query.dataset || id !== route.query.experiment) return;
    const next = record?.lock.dataset ?? dataset;
    if (catalog.datasets.some(item => item.source === next)) selected.value = next;
    await refresh(id);
  } catch (issue) { reportError(issue); }
}, { immediate: true });
onMounted(() => {
  unsubscribe = subscribe(() => { void refresh().catch(reportError); });
  if (may('operator')) void wakeExperiments().catch(reportError);
});
onUnmounted(() => { unsubscribe?.(); openVersion++; });
</script>

<template>
  <section class="stack research">
    <header class="page-head">
      <div><h1>{{ t('Датасет ба туршилт', 'Datasets and experiments') }}</h1>
        <p>{{ t('Бэлэн загварыг үнэлэх эсвэл өөрийн хэмжилтээр шинэ загвар сургана.', 'Evaluate a ready benchmark or use Train models for your own measurements.') }}</p>
      </div>
      <span v-if="activeTab==='experiments' && ready" class="pill blue">{{ mode === 'fit' ? t('Python сургалт', 'Python training') : t('Сургасан жингээр үнэлэх', 'Evaluate trained models') }}</span>
    </header>

    <div v-if="problem" class="flash error" role="alert">{{ problem }}</div>
    <WorkspaceTabs class="research-section-tabs" :model-value="activeTab" :items="sectionTabs" prefix="research"
      :label="t('Датасет ба туршилтын цэс', 'Dataset and experiment tabs')" @update:model-value="setTab"/>
    <section v-for="tab in sectionTabs" v-show="activeTab===tab.id" :id="'research-panel-' + tab.id" :key="tab.id"
      class="stack" role="tabpanel" :aria-labelledby="'research-' + tab.id">
    <template v-if="activeTab===tab.id">
    <FieldTraining v-if="activeTab==='training'"/>
    <ModelRegistry v-else-if="activeTab==='models'"/>
    <template v-else>
    <div v-if="activeTab==='datasets'" class="lab-paths">
      <article class="panel lab-path">
        <span class="lab-icon"><FlaskConical :size="21"/></span>
        <div class="stack compact">
          <h2>{{ t('Файлгүйгээр турших','Run without a file') }}</h2>
          <p>{{ t('Загваруудыг ижил бичлэгүүд дээр шалгана. Хэмжилтийн санд бичлэг нэмэгдэхгүй.', 'Test trained models on fixed recordings without adding data to Measurements.') }}</p>
          <div class="row">
            <RouterLink v-for="(count,id) in {Ottawa:12,CWRU:3}" :key="id" class="btn small" :class="{primary:id==='Ottawa'}"
              :to="{path:'/research',query:{dataset:id,tab:'experiments'}}">{{ id }} · {{ count }} {{ t('загвар','models') }}</RouterLink>
          </div>
        </div>
      </article>
      <article v-if="may('operator')" class="panel lab-path">
        <span class="lab-icon"><Cpu :size="21"/></span>
        <div class="stack compact">
          <h2>{{ t('Өөрийн хэмжилтээр сургах','Train with your measurements') }}</h2>
          <p>{{ t('Хадгалсан долгион, IoT бичлэг сонгож төлөвийг тэмдэглэнэ. Гурван загварын үр дүнг харьцуулна.', 'Label saved waveforms or IoT recordings and compare three models.') }}</p>
          <div class="row"><button class="btn small" @click="setTab('training')"><Database :size="15"/>{{ t('Хэмжилт сонгох','Select measurements') }}</button>
            <RouterLink class="btn small" to="/research?tab=training&source=iot">{{ t('Хадгалсан IoT долгион','Saved IoT waveforms') }}</RouterLink>
            <RouterLink class="btn small" to="/import"><FileUp :size="15"/>{{ t('Файл оруулах','Import files') }}</RouterLink>
          </div>
        </div>
      </article>
    </div>
    <article class="panel stack research-input" :class="{ 'shared-input': activeTab==='experiments' }">
      <div class="row spread"><h2>{{ activeTab==='datasets' ? t('Жишиг өгөгдлийн сан', 'Benchmark datasets') : t('Жишиг багцаар үнэлэх', 'Benchmark evaluation') }}</h2>
        <button v-if="activeTab==='datasets' && ready" class="btn small" @click="setTab('experiments')">{{ selected }} · {{ t('Туршилт нээх','Open experiment') }}</button><span v-if="activeTab==='experiments' && ready" class="pill green">{{ Object.keys(release.models).length }} / 12 {{ t('боломжтой', 'available') }}</span></div>
      <div class="fields">
        <label class="field"><span>{{ t('Датасет', 'Dataset') }}</span>
          <select v-model="selected" @change="datasetChanged">
            <option v-for="item in catalog.datasets" :key="item.source" :value="item.source">{{ item.source }} · {{ item.pinned_version }}</option>
          </select>
        </label>
        <label v-if="activeTab==='experiments'" class="field"><span>{{ t('Туршилтын түүх', 'Experiment history') }}</span>
          <select :value="experiment?.id ?? ''" @change="follow($event.target.value)">
            <option value="">{{ t('Шинэ туршилт', 'New experiment') }}</option>
            <option v-for="item in selectedHistory" :key="item.id" :value="item.id">{{ formatTime(item.createdAt) }} · {{ item.jobs.map(job=>job.modelId).join(', ') }}</option>
          </select>
        </label>
      </div>
      <template v-if="ready">
        <div v-if="trainingAvailable && activeTab==='experiments'" class="fields">
          <label class="field"><span>{{ t('Ажиллуулах горим', 'Run mode') }}</span>
            <select v-model="mode"><option value="fit">{{ t('Python-оор сургах', 'Train in Python') }}</option>
              <option value="evaluate">{{ t('Сургасан жингээр үнэлэх', 'Evaluate trained models') }}</option></select>
          </label>
          <label v-if="mode === 'fit'" class="field"><span>Seed</span>
            <select v-model.number="seed"><option :value="11">11</option><option :value="23">23</option><option :value="47">47</option></select>
          </label>
        </div>
        <dl class="research-facts">
          <div><dt>{{ t('Зорилт', 'Task') }}</dt><dd>{{ releaseIds.includes('M11') ? t('Холхивчийн төлөвийн ангилал, гажилт', 'Bearing condition classification and anomaly scoring') : t('Холхивчийн төлөвийн ангилал', 'Bearing condition classification') }}</dd></div>
          <div><dt>{{ t('Суваг ба DSP', 'Channel and DSP') }}</dt><dd>{{ release.dsp.channel }} · {{ pretty(release.dsp.sampleRate) }} Hz · {{ release.dsp.stft ? 'STFT' : 'FFT' }}</dd></div>
          <div><dt>{{ t('Бичлэгийн хуваалт', 'Recording split') }}</dt><dd>{{ splitText }}</dd></div>
          <div><dt>{{ t('Протокол ба seed', 'Protocol and seed') }}</dt><dd>{{ release.protocol.id }} · {{ mode === 'fit' ? seed : release.protocol.seed }}</dd></div>
        </dl>
        <div class="muted">{{ release.scopeMn && t(release.scopeMn, release.scope) || t('Нэг лабораторийн стендийн тусгаарласан бичлэгээр үнэлнэ. Бие даасан тоног төхөөрөмж ба талбайн баталгаажуулалт хүлээгдэж байна.', release.scope) }}</div>
        <div v-if="activeTab==='experiments'" class="row">
          <button class="btn" type="button" v-if="baseline.length===3" @click="picked = [...baseline]">{{ t('M01–M03 сонгох', 'Select M01–M03') }}</button>
          <button class="btn" type="button" @click="picked = [...releaseIds]">{{ releaseIds.length === 12 ? t('12 загвар сонгох', 'Select all 12') : t('Боломжтой загваруудыг сонгох', 'Select available models') }}</button>
          <button v-if="may('operator')" class="btn primary" type="button" :disabled="saving || !picked.length" @click="start">
            {{ saving ? t('Туршилт үүсгэж байна…', 'Creating experiment…') : t('Сонгосныг ажиллуулах', 'Run selected models') }} · {{ picked.length }}
          </button>
        </div>
      </template>
      <p v-else-if="loadingRelease" class="muted" role="status">{{ t('Үнэлгээний багцыг уншиж байна…', 'Loading the evaluation package…') }}</p>
      <div v-else-if="!hasBenchmark(selected)" class="flash warn stack compact">
        <p>{{ t('Энэ хувилбарын үнэлгээний багц хараахан бэлэн болоогүй.', 'This version has no executable benchmark yet.') }} {{ t(datasets.release_condition_mn, datasets.release_condition) }}</p>
        <div class="row"><button v-for="id in ['Ottawa','CWRU']" :key="id" class="btn small" @click="selected=id; datasetChanged()">{{ id }} · {{ t('Үнэлэхэд бэлэн','Ready') }}</button></div>
      </div>
      <details class="research-details">
        <summary>{{ t('Өгөгдлийн эх, хувилбар, хэш', 'Dataset source, version and hashes') }}</summary>
        <div class="stack compact">
          <p>{{ datasets.available_data }} · {{ datasets.license_record }} · <code>{{ datasets.adapter }}</code></p>
          <template v-if="ready">
            <p>{{ release.citation }}</p>
            <p v-if="release.archiveSha256">{{ t('Эх архивын SHA-256', 'Archive SHA-256') }} <code>{{ release.archiveSha256 }}</code></p>
            <p v-if="release.sourceFiles">{{ t('Багцын эх бичлэг', 'Source recordings') }} · {{ release.sourceFiles.length }}</p>
            <ul v-if="release.duplicateChannels?.length" class="research-log">
              <li v-for="channel in release.duplicateChannels" :key="channel.sha256">
                {{ t('Ижил суваг', 'Identical channel') }} · {{ channel.occurrences.map(item => item.file + ' / ' + item.channel).join(' · ') }}
              </li>
            </ul>
            <p v-if="release.exclusions?.length">{{ t('Сувгийн шалгалтаар хассан эх', 'Excluded after channel checks') }} · {{ release.exclusions.map(item => item.file).join(', ') }}</p>
            <p>{{ t('Хуваалтын SHA-256', 'Split SHA-256') }} <code>{{ release.splitSha256 }}</code></p>
            <p>{{ t('Протоколын SHA-256', 'Protocol SHA-256') }} <code>{{ release.protocol.sha256 }}</code></p>
            <p>{{ t('DSP профайлын SHA-256', 'DSP profile SHA-256') }} <code>{{ release.dsp.sha256 }}</code></p>
          </template>
          <p class="muted">{{ t('Нийлүүлэгчийн сайтаас татсан файлаа «Оролт ба Дата» хэсэгт шинжилгээнд оруулна. Файл автоматаар татахгүй.', 'Download a file from the provider and import it in Inputs & Data. Downloads are manual.') }}</p>
          <RouterLink v-if="may('operator')" class="link" to="/import">{{ t('Оролт ба Дата','Inputs & Data') }}</RouterLink>
          <a class="link" :href="datasets.provider" target="_blank" rel="noopener noreferrer">{{ t('Өгөгдөл нийлүүлэгч', 'Dataset provider') }}</a>
        </div>
      </details>
    </article>

    <article v-if="activeTab==='datasets'" class="panel">
      <div class="table-scroll"><table>
        <thead><tr><th>{{ t('Датасет', 'Dataset') }}</th><th>{{ t('Хувилбар', 'Version') }}</th><th>{{ t('Лиценз', 'License') }}</th><th>{{ t('Төлөв', 'Readiness') }}</th></tr></thead>
        <tbody><tr v-for="dataset in catalog.datasets" :key="dataset.source">
          <td><button type="button" class="btn small" @click="selected=dataset.source; datasetChanged()">{{ dataset.source }}</button></td><td>{{ dataset.pinned_version }}</td><td>{{ dataset.license_record }}</td>
          <td><span class="pill" :class="hasBenchmark(dataset.source)?'green':'amber'">{{ hasBenchmark(dataset.source) ? t('Үнэлэхэд бэлэн', 'Evaluation ready') : t('Багц хүлээгдэж байна', 'Package pending') }}</span></td>
        </tr></tbody>
      </table></div>
    </article>
    <template v-if="activeTab==='experiments'">
    <article v-if="experiment" class="panel stack compact" aria-live="polite">
      <div class="row spread">
        <h2>{{ t('Идэвхтэй туршилт', 'Current experiment') }}</h2>
        <div class="row"><span class="pill blue">{{ finished.length }} / {{ currentJobs.length }} {{ t('амжилттай', 'succeeded') }}</span>
          <button v-if="finished.length" type="button" class="btn small" @click="showResults">{{ t('Харьцуулалт харах', 'View comparison') }}</button></div>
      </div>
      <p class="research-id"><code>{{ experiment.id }}</code> · {{ formatTime(experiment.createdAt) }} ·
        {{ experiment.lock.mode === 'fit' ? t('Python сургалт', 'Python training') : t('Сургасан жингээр үнэлсэн', 'Trained model evaluation') }} · seed {{ experiment.lock.seed }}</p>
      <div class="research-run-input">
        <span><strong>{{ experiment.lock.dataset }} {{ experiment.lock.version }}</strong> · {{ experiment.lock.channel }}</span>
        <span>DSP · {{ experiment.lock.dsp }}</span><span>{{ t('Протокол', 'Protocol') }} · {{ experiment.lock.protocol }}</span>
        <span>{{ t('Хуваалт', 'Split') }} · {{ experiment.lock.regime }}</span>
      </div>
      <p class="research-id">{{ t('Түгжсэн оролтын SHA-256', 'Locked input SHA-256') }} <code>{{ experiment.lockSha256 }}</code></p>
      <RouterLink v-if="experiment.lock.importBatch" class="link" :to="{path:'/import',query:{batch:experiment.lock.importBatch.id}}">{{ t('Автоматаар сонгосон эх багц', 'Automatically matched source batch') }}</RouterLink>
    </article>

    <WorkspaceTabs v-model="activeGroup" :items="modelTabs" prefix="model-group" :label="t('Загварын бүлэг', 'Model group')"/>
    <section v-for="[group, mn, en] in groups" v-show="activeGroup===group" :id="'model-group-panel-' + group"
      :key="group" class="stack compact research-group" role="tabpanel" :aria-labelledby="'model-group-' + group">
      <h2>{{ t(mn, en) }}</h2>
      <div class="grid-three">
        <article v-for="card in catalog.models.filter(item => item.group === group)" :key="card.card"
          :data-model="card.card" class="panel stack compact research-card">
          <label v-if="ready && release.models[card.card]" class="row research-pick">
            <input v-model="picked" type="checkbox" :value="card.card">
            <span>{{ card.card }} · {{ release.models[card.card].architecture }}</span>
          </label>
          <h3 v-else>{{ card.card }} · {{ card.name }}</h3>
          <p v-if="!ready || !release.models[card.card]" class="muted">{{ card.eligibility[selected] === '-' ? t('Энэ эхэд төлөвлөөгүй', 'Not planned for this source')
            : t('Гүйцэтгэх хувилбар баталгаажихыг хүлээж байна', 'Executable release pending') }}</p>
          <div v-else-if="!jobs[card.card]" class="row">
            <span :class="['pill', picked.includes(card.card) ? 'green' : 'blue']">{{ picked.includes(card.card) ? t('Сонгосон', 'Selected') : t('Сонгох боломжтой', 'Available') }}</span>
          </div>
          <p v-if="release?.models.M12 && card.card === 'M12'" class="muted">{{ t('Калибровк хийсэн M01, M02, M03-ын таамгийг нэгтгэнэ.', 'Combines calibrated M01, M02 and M03 predictions.') }}</p>
          <template v-if="jobs[card.card]">
            <div class="row spread">
              <StatusPill :state="currentAttempt(jobs[card.card]).state"/>
              <span class="muted">{{ t('Оролдлого', 'Attempt') }} {{ currentAttempt(jobs[card.card]).number }}</span>
            </div>
            <p v-if="reason(jobs[card.card])" class="muted">{{ reason(jobs[card.card]) }}</p>
            <p v-if="currentAttempt(jobs[card.card]).result" class="research-score">
              {{ jobs[card.card].model.kind === 'anomaly' ? 'AUROC' : 'Macro F1' }}
              <strong>{{ percent(currentAttempt(jobs[card.card]).result.metrics[jobs[card.card].model.kind === 'anomaly' ? 'auroc' : 'macroF1']) }}</strong>
            </p>
            <div class="row">
              <button v-if="may('operator') && canRetry(jobs[card.card])" type="button" class="btn small" @click="repeat(jobs[card.card])">{{ t('Дангаар дахин ажиллуулах', 'Retry this model') }}</button>
              <button v-if="may('operator') && ['QUEUED','RUNNING','BLOCKED'].includes(currentAttempt(jobs[card.card]).state)" type="button" class="btn small" @click="stop(jobs[card.card])">{{ t('Цуцлах', 'Cancel') }}</button>
            </div>
            <details class="research-details">
              <summary>{{ t('Ажил, оролдлого ба лог', 'Job, attempts and logs') }}</summary>
              <div class="stack compact">
                <p>Job ID <code>{{ jobs[card.card].id }}</code></p>
                <p>{{ t('Оролт', 'Input') }} · {{ jobs[card.card].model.input }}</p>
                <p v-if="experiment.lock.mode !== 'fit'">{{ t('Жингийн SHA-256', 'Weights SHA-256') }} <code>{{ jobs[card.card].model.artifactSha256 }}</code></p>
                <div v-for="attempt in [...jobs[card.card].attempts].reverse()" :key="attempt.id" class="research-attempt">
                  <div class="row spread"><strong>{{ t('Оролдлого', 'Attempt') }} {{ attempt.number }}</strong><StatusPill :state="attempt.state"/></div>
                  <p><code>{{ attempt.id }}</code></p>
                  <ul class="research-log"><li v-for="(entry,index) in attempt.log" :key="index"><time :datetime="entry.at" :title="entry.at">{{ formatTime(entry.at) }}</time> · {{ stages[entry.stage] ?? entry.stage }}</li></ul>
                  <p v-if="attempt.error">{{ attempt.error === 'INTERRUPTED' ? t('Тасарсан', 'Interrupted') : attempt.error }}</p>
                  <p v-if="attempt.result">{{ t('Үнэлсэн', 'Evaluated') }} · {{ attempt.result.metrics.trials }} {{ t('бичлэг', 'recordings') }} · {{ pretty(attempt.result.durationMs) }} ms</p>
                  <p v-if="attempt.result?.artifactSha256">{{ t('Сургасан жингийн SHA-256', 'Trained weights SHA-256') }} <code>{{ attempt.result.artifactSha256 }}</code></p>
                  <p v-if="attempt.baseIds && Object.keys(attempt.baseIds).length">
                    {{ t('Ансамблийн оролдлогууд', 'Ensemble attempts') }} ·
                    <code v-for="(attemptId, modelId) in attempt.baseIds" :key="modelId" class="research-base">{{ modelId }} {{ attemptId }}</code>
                  </p>
                </div>
              </div>
            </details>
          </template>
        </article>
      </div>
    </section>

    <article v-if="experiment" id="research-results" class="panel stack research-results">
      <header class="row spread">
        <div><h2>{{ t('Үр дүнгийн харьцуулалт', 'Compare results') }}</h2>
          <p>{{ t('Нэг түгжсэн баталгаажуулалтын багцын ижил эх бичлэгээр харьцуулсан үр дүн.', 'Models are compared on the same recordings in the locked validation set.') }}</p></div>
        <label class="field"><span>{{ t('Харьцуулах хүрээ', 'Comparison scope') }}</span>
          <select v-model="comparisonScope"><option value="all">{{ t('Бүх бүлэг', 'All groups') }}</option>
            <option value="group">{{ t('Идэвхтэй бүлэг', 'Active group') }}</option></select>
        </label>
      </header>
      <p v-if="!comparable.length" class="muted">{{ t('Ажил амжилттай дуусахад үр дүн энд гарна.', 'Successful jobs appear here when complete.') }}</p>
      <div v-if="classification.length" class="table-scroll">
        <table aria-label="Classification validation">
          <thead><tr><th>{{ t('Загвар', 'Model') }}</th><th>Macro F1</th><th>Macro Recall</th><th>{{ t('Зөв ангилсан хувь', 'Accuracy') }}</th><th>{{ t('Бичлэг', 'Trials') }}</th><th>{{ t('Хугацаа', 'Elapsed') }}</th></tr></thead>
          <tbody><tr v-for="job in classification" :key="job.id">
            <th scope="row">{{ job.modelId }} · {{ job.model.architecture }}</th>
            <td>{{ percent(currentAttempt(job).result.metrics.macroF1) }}</td>
            <td>{{ percent(currentAttempt(job).result.metrics.macroRecall) }}</td>
            <td>{{ percent(currentAttempt(job).result.metrics.accuracy) }}</td>
            <td>{{ currentAttempt(job).result.metrics.trials }}</td>
            <td>{{ pretty(currentAttempt(job).result.durationMs) }} ms</td>
          </tr></tbody>
        </table>
      </div>
      <details v-for="job in classification" :key="job.id" class="research-details">
        <summary>{{ job.modelId }} · {{ t('Ангиллын матриц', 'Confusion matrix') }}</summary>
        <div class="table-scroll">
          <table>
            <thead><tr><th>{{ t('Бодит / таамаг', 'Actual / predicted') }}</th><th v-for="label in labelOrder" :key="label">{{ className(label) }}</th></tr></thead>
            <tbody><tr v-for="(row,index) in currentAttempt(job).result.metrics.confusion" :key="index">
              <th scope="row">{{ className(labelOrder[index]) }}</th><td v-for="(value,column) in row" :key="column">{{ value }}</td>
            </tr></tbody>
          </table>
        </div>
      </details>
      <div v-if="anomalies.length" class="research-anomaly stack compact">
        <h3>{{ t('Гажилт илрүүлэлтийн үнэлгээ', 'Anomaly detection evaluation') }}</h3>
        <p v-for="job in anomalies" :key="job.id">
          {{ job.modelId }} · {{ job.model.architecture }} · AUROC <strong>{{ percent(currentAttempt(job).result.metrics.auroc) }}</strong>
          · {{ t('Хэвийн суурийн босго', 'Normal baseline threshold') }} {{ pretty(currentAttempt(job).result.metrics.threshold, 5) }}
        </p>
      </div>
    </article>
    </template>
    </template>
    </template>
    </section>
  </section>
</template>
