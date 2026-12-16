<script setup>
import IotInputs from '../components/IotInputs.vue';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Activity, ChevronDown, Download, FileUp, Waves } from '@lucide/vue';
import { api, issueText, downloadFile, formatTime, inputDataLabel, measurementsLabel, may, pretty, t } from '../client.js';
import StatusPill from '../components/StatusPill.vue';

const route = useRoute();
const router = useRouter();
const records = ref([]);
const equipment = ref([]);
const points = ref([]);
const selected = ref([]);
const equipmentId = ref('');
const pointId = ref('');
const quality = ref('');
const search = ref('');
const folder = ref('');
const folders = ref([]);
const classifications = computed(() => {
  const roots = new Map();
  for (const item of folders.value) {
    const rootKey = item.path[0] || '—';
    if (!roots.has(rootKey)) roots.set(rootKey, { name: item.path[0], models: new Map() });
    const root = roots.get(rootKey);
    const modelKey = item.path[1] || '—';
    if (!root.models.has(modelKey)) root.models.set(modelKey, { name: item.path[1], items: [] });
    root.models.get(modelKey).items.push(item);
  }
  return [...roots.values()];
});
const classification = ref(null);
function edit(row) {
  classification.value = { id: row.id, manufacturer: row.manufacturer, model: row.model, baseRevision: row.classificationRevision, reason: '' };
}
async function saveClassification() {
  try {
    await api('/records/' + classification.value.id + '/classification', { method: 'POST', body: classification.value });
    classification.value = null;
    folder.value = '';
    await load();
  } catch (problem) { error.value = problem.message; }
}
const from = ref('');
const to = ref('');
let request = 0;
const cursor = ref(null);
const busy = ref(true);
const exporting = ref(false);
const error = ref('');

async function load(next = null) {
  const epoch = ++request;
  busy.value = true;
  error.value = '';
  const query = new URLSearchParams({ limit: '30' });
  if (equipmentId.value) query.set('equipmentId', equipmentId.value);
  if (pointId.value) query.set('pointId', pointId.value);
  if (search.value.trim()) query.set('search', search.value.trim());
  if (folder.value) query.set('folder', folder.value);
  if (quality.value) query.set('quality', quality.value);
  if (typeof route.query.sessionId === 'string') query.set('sessionId', route.query.sessionId);
  if (from.value) query.set('from', new Date(from.value + 'T00:00:00+08:00').toISOString());
  if (to.value) query.set('before', new Date(new Date(to.value + 'T00:00:00+08:00').valueOf() + 86_400_000).toISOString());
  if (next != null) query.set('cursor', next);
  try {
    const page = await api('/records?' + query);
    if (epoch !== request) return;
    records.value = next != null ? records.value.concat(page.items) : page.items;
    cursor.value = page.nextCursor;
    folders.value = page.folders;
  } catch (problem) { if (epoch === request) error.value = problem.message; } finally { if (epoch === request) busy.value = false; }
}
watch(equipmentId, async value => {
  pointId.value = '';
  folder.value = '';
  points.value = value ? await api('/equipment/' + value + '/points').then(r => r.items).catch(() => []) : [];
  await load();
});
watch([pointId, quality, from, to, search], () => { folder.value = ''; void load(); });
watch(folder, () => load());
watch(() => route.query.sessionId, () => load());
onMounted(async () => {
  try { equipment.value = (await api('/equipment?limit=100')).items; } catch (problem) { error.value = problem.message; }
  await load();
});
function pick(id) {
  if (selected.value.includes(id)) selected.value = selected.value.filter(value => value !== id);
  else if (selected.value.length < 6) selected.value = [...selected.value, id];
}
function openAnalysis() {
  router.push({ path: '/analysis', query: { records: selected.value.join(',') } });
}
async function downloadConverted(ids,matlab=false) {
  if (exporting.value) return;
  exporting.value = true;
  error.value = '';
  try { await downloadFile('/measurement-xlsx/' + ids.join(',')+(matlab?'?mode=matlab':'')); }
  catch (problem) { error.value = issueText(problem) || problem.message; }
  finally { exporting.value = false; }
}
async function download(id) {
  try { await downloadFile('/records/' + id + '/original'); }
  catch (problem) { error.value = problem.message; }
}
</script>
<template>
  <section>
    <div class="page-head">
      <div><h1>{{ t(...measurementsLabel) }}</h1><p>{{ t('Сессийн эх файл, чанар болон шинжилгээнд ашиглах сувгийг сонгоно.', 'Find source files, quality flags and channels for analysis.') }}</p></div>
      <div class="row">
        <RouterLink class="btn small" to="/iot">{{ t('IoT холболт','IoT connections') }}</RouterLink>
        <RouterLink v-if="may('operator')" class="btn primary" to="/import"><FileUp :size="17"/>{{ t(...inputDataLabel) }}</RouterLink>
      </div>
    </div>
    <IotInputs measurements @synced="!selected.length && !busy && load()"/>
    <div v-if="error" class="flash error" role="alert">{{ error }}</div>
    <div class="panel">
      <div class="filters">
        <label class="field"><span>{{ t('Хэмжилт хайх','Search measurements') }}</span><input v-model="search" type="search" :placeholder="t('Нэр, огноо, код','Name, date, code')"></label>
        <label class="field"><span>{{ t('Төхөөрөмж', 'Equipment') }}</span><select v-model="equipmentId"><option value="">{{ t('Бүгд', 'All') }}</option><option v-for="asset in equipment" :key="asset.id" :value="asset.id">{{ asset.name }}</option></select></label>
        <label class="field"><span>{{ t('Цэг', 'Point') }}</span><select v-model="pointId" :disabled="!equipmentId"><option value="">{{ t('Бүх цэг', 'All points') }}</option><option v-for="point in points" :key="point.id" :value="point.id">{{ point.code }} · {{ point.name }}</option></select></label>
        <label class="field"><span>{{ t('Чанар', 'Quality') }}</span><select v-model="quality"><option value="">{{ t('Бүгд', 'All') }}</option><option value="valid">{{ t('Хүчинтэй', 'Valid') }}</option><option value="limited">{{ t('Хязгаарлагдсан', 'Limited') }}</option></select></label>
        <label class="field"><span>{{ t('Хэмжсэн өдрөөс', 'Measured from') }}</span><input v-model="from" type="date" :max="to || undefined"></label>
        <label class="field"><span>{{ t('Хэмжсэн өдөр хүртэл', 'Measured through') }}</span><input v-model="to" type="date" :min="from || undefined"></label>
        <RouterLink v-if="route.query.sessionId" class="btn" to="/measurements">{{ t('Сессийн шүүлт арилгах', 'Clear session filter') }}</RouterLink>
      </div>
      <details v-if="folders.length" class="series-row measurement-folders">
        <summary>{{ t('Хэмжилтийн хавтас','Measurement folders') }} · {{ folder ? folders.find(item=>item.id===folder)?.path.filter(Boolean).join(' / ') : t('Бүгд','All') }}</summary>
        <button class="btn small" type="button" @click="folder=''" :aria-pressed="!folder">{{ t('Бүх хэмжилт','All measurements') }}</button>
        <details v-for="group in classifications" :key="group.name" :open="classifications.length===1">
          <summary>{{ group.name || t('Ангилаагүй','Unclassified') }}</summary>
          <details v-for="model in group.models.values()" :key="model.name" :open="group.models.size===1">
            <summary>{{ model.name || t('Загвар тодорхойгүй','Model unspecified') }}</summary>
            <button v-for="item in model.items" :key="item.id" type="button" class="btn small" :aria-pressed="folder===item.id" @click="folder=item.id">
              <span>{{ item.path.slice(2).join(' / ') }}</span><small>{{ item.count }}</small>
            </button>
          </details>
        </details>
      </details>
      <form v-if="classification" class="series-row stack compact" @submit.prevent="saveClassification">
        <div class="fields">
          <label class="field"><span>{{ t('Үйлдвэрлэгч','Manufacturer') }}</span><input v-model="classification.manufacturer" maxlength="100"></label>
          <label class="field"><span>{{ t('Загвар','Model') }}</span><input v-model="classification.model" maxlength="100"></label>
          <label class="field"><span>{{ t('Өөрчлөлтийн шалтгаан', 'Reason for the change') }}</span><input v-model.trim="classification.reason" maxlength="500"></label>
        </div>
        <div class="row"><button class="btn primary">{{ t('Ангилал хадгалах','Save classification') }}</button><button type="button" class="btn" @click="classification=null">{{ t('Болих','Cancel') }}</button></div>
      </form>
      <div v-if="!records.length" class="empty"><Waves :size="26"/><p>{{ busy ? t('Уншиж байна…', 'Loading…') : t('Энэ шүүлтээр хэмжилт олдсонгүй.', 'No measurements match these filters.') }}</p></div>
      <div v-else class="table-scroll">
        <table>
          <thead><tr><th>{{ t('Сонгох', 'Select') }}</th><th>{{ t('Төхөөрөмж / цэг', 'Asset / point') }}</th><th>{{ t('Сесс', 'Session') }}</th><th>{{ t('Хэмжсэн цаг', 'Measured at') }}</th><th>Fs</th><th>{{ t('Чанар', 'Quality') }}</th><th>{{ t('Үйлдэл', 'Actions') }}</th></tr></thead>
          <tbody>
            <tr v-for="r in records" :key="r.id">
              <td><input type="checkbox" :checked="selected.includes(r.id)" :disabled="!selected.includes(r.id) && selected.length >= 6" :aria-label="r.sessionName" @change="pick(r.id)"></td>
              <td><strong>{{ r.equipmentCode }} · {{ r.pointCode }}</strong><small>{{ r.pointName }}</small><small>{{ [r.manufacturer,r.model].filter(Boolean).join(' · ') || t('Ангилаагүй','Unclassified') }}</small></td>
              <td><RouterLink class="link" :to="'/measurements/' + r.id">{{ r.sessionName }}</RouterLink><small>{{ r.filename }}</small></td>
              <td class="num">{{ formatTime(r.measuredAt) }}</td>
              <td class="num">{{ r.sampleRate ? pretty(r.sampleRate, 1) + ' Hz' : '—' }}</td>
              <td><StatusPill :state="r.qualityStatus"/></td>
              <td><div class="row measurement-row-actions"><button class="btn small" @click="download(r.id)" :aria-label="t('Эх файл татах', 'Download source file')"><Download :size="14"/>{{ t('Эх файл', 'Source file') }}</button>
                <details class="measurement-actions"><summary class="btn small">{{ t('Ангилал','Category') }}<ChevronDown :size="14" aria-hidden="true"/></summary>
                <button v-if="may('operator')" type="button" class="btn small" @click="edit(r)">{{ t('Ангилал засах','Edit classification') }}</button>
                <button v-if="r.allowedAnalyses.some(method=>['fft','spectrum','imported_psd','trend'].includes(method))" class="btn small" :disabled="exporting" @click="downloadConverted([r.id])">{{ t('Хөрвүүлсэн Excel татах', 'Download converted Excel') }}</button></details></div></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="records.length" class="row" style="margin-top:15px">
        <button class="btn primary" :disabled="!selected.length" @click="openAnalysis"><Activity :size="16"/>{{ t('Шинжилгээнд нээх', 'Open in analysis') }}</button>
        <RouterLink v-if="may('operator') && selected.length" class="btn" :to="{path:'/research',query:{tab:'training',records:selected.join(',')}}">{{ t('Сургалтад сонгох','Select for training') }}</RouterLink>
        <button class="btn" :disabled="!selected.length || exporting" @click="downloadConverted(selected)"><Download :size="16"/>{{ t('Сонгосныг Excel-ээр татах', 'Download selected as Excel') }}</button>
        <button v-if="selected.length" class="btn" :disabled="exporting" @click="downloadConverted(selected,true)" :title="t('22 050 Гц · 5 с · VibrationLevel хуудсанд R-ийг гаргана','22,050 Hz · 5 s · R in VibrationLevel')"><Download :size="16"/>MATLAB Excel</button>
        <span class="muted num">{{ selected.length }} / 6 {{ t('сонгосон', 'selected') }}</span>
        <button v-if="cursor" class="btn" @click="load(cursor)">{{ t('Дараагийн мөрүүд', 'Load more') }}</button>
      </div>
    </div>
  </section>
</template>
