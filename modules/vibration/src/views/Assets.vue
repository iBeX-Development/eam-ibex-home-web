<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ArrowLeft, ArrowRight, ChevronRight, Cpu, FileUp, Folder, List } from '@lucide/vue';
import { useRoute, useRouter } from 'vue-router';
import { api, downloadFile, formatTime, may, operatingModeLabel, t } from '../client.js';

const route = useRoute();
const id = route.params.id;
const router = useRouter();
const editing = ref(false);
const saving = ref(false);
const values = reactive({ axis: 'Radial' });
const fields = id ? [
  ['code','Цэгийн код','Point code'], ['name','Цэгийн нэр','Point name'], ['shaftName','Лавлах гол','Reference shaft'], ['sensorLabel','Мэдрэгчийн код','Sensor code'],
] : [
  ['code','Төхөөрөмжийн код','Equipment code'], ['name','Нэр','Name'], ['manufacturer','Үйлдвэрлэгч','Manufacturer'],
  ['model','Загвар','Model'], ['category','Ангилал','Category'],
];
async function save() {
  error.value = '';
  saving.value = true;
  try {
    const added = await api(id ? '/equipment/' + id + '/points' : '/equipment', { method: 'POST', body: values });
    editing.value = false;
    if (id) {
      points.value = [...points.value, added];
      await loadSessions(added.id);
      for (const [key] of fields) values[key] = '';
    } else await router.push('/assets/' + added.id);
  } catch (problem) { error.value = problem.message; }
  finally { saving.value = false; }
}
const equipment = ref([]);
const points = ref([]);
const activePoint = ref('');
const sessions = ref([]);
const certificates = ref([]);
const addingCalibration = ref(false);
const certificateFile = ref(null);
const calibration = reactive({ sensorId: '', number: '', validFrom: '', validThrough: '', unit: 'm/s²', min: '', max: '' });
const filter = ref('');
const view = ref(localStorage.getItem('vib-equipment-view') === 'folders' ? 'folders' : 'list');
const viewOptions = [
  { id: 'list', label: ['Жагсаалт', 'List'], icon: List },
  { id: 'folders', label: ['Хавтас', 'Folders'], icon: Folder },
];

function setView(value) {
  view.value = value;
  localStorage.setItem('vib-equipment-view', value);
}
const error = ref('');
const busy = ref(true);
const selected = computed(() => equipment.value.find(e => e.id === id));
const filtered = computed(() => {
  const term = filter.value.trim().toLowerCase();
  return equipment.value.filter(row => [row.code,row.name,row.category,row.manufacturer,row.model].join(' ').toLowerCase().includes(term));
});
const folderGroups = computed(() => {
  const groups = new Map();
  for (const item of filtered.value) {
    const manufacturer = item.manufacturer?.trim() || '';
    const model = item.model?.trim() || '';
    const makerKey = manufacturer.toLocaleLowerCase();
    const modelKey = model.toLocaleLowerCase();
    if (!groups.has(makerKey)) groups.set(makerKey, { key: makerKey, name: manufacturer, models: new Map(), count: 0 });
    const group = groups.get(makerKey);
    if (!group.models.has(modelKey)) group.models.set(modelKey, { key: modelKey, name: model, items: [] });
    group.models.get(modelKey).items.push(item);
    group.count++;
  }
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
  return [...groups.values()].sort(byName).map(group => ({ ...group, models: [...group.models.values()].sort(byName) }));
});

async function loadPages(path) {
  const items = [];
  const params = new URLSearchParams({ limit: '100' });
  do {
    const result = await api(path + '?' + params);
    items.push(...result.items);
    if (!result.nextCursor) return items;
    params.set('cursor', result.nextCursor);
  } while (true);
}

async function loadSessions(pointId) {
  activePoint.value = pointId;
  addingCalibration.value = false;
  try {
    const [history, registered] = await Promise.all([api('/points/' + pointId + '/sessions'), api('/points/' + pointId + '/calibrations')]);
    if (activePoint.value !== pointId) return;
    sessions.value = history.items;
    certificates.value = registered.items;
    calibration.sensorId = points.value.find(point => point.id === pointId)?.sensorLabel ?? '';
  }
  catch (problem) { error.value = problem.message; }
}
async function saveCalibration() {
  if (!certificateFile.value || !activePoint.value) return;
  saving.value = true;
  error.value = '';
  try {
    const form = new FormData();
    form.set('calibration', JSON.stringify(calibration));
    form.set('certificate', certificateFile.value);
    await api('/points/' + activePoint.value + '/calibrations', { method: 'POST', body: form });
    certificateFile.value = null;
    await loadSessions(activePoint.value);
  } catch (issue) { error.value = issue.message; }
  finally { saving.value = false; }
}
async function calibrationFile(item) {
  try { await downloadFile('/calibrations/' + item.id + '/certificate'); }
  catch (issue) { error.value = issue.message; }
}
onMounted(async () => {
  try {
    equipment.value = await loadPages('/equipment');
    if (id && selected.value) {
      points.value = await loadPages('/equipment/' + id + '/points');
      if (points.value.length) await loadSessions(points.value[0].id);
    }
  } catch (problem) { error.value = problem.message; } finally { busy.value = false; }
});
</script>
<template>
  <section>
    <div class="page-head">
      <div><h1>{{ selected?.name ?? t('Төхөөрөмж', 'Equipment') }}</h1><p>{{ selected?.description ?? t('Төхөөрөмжийн код, загвар, хэмжилтийн цэг, сессийн түүх.', 'Equipment identifiers, models, measurement points and session history.') }}</p></div>
      <div class="row">
      <RouterLink class="btn small" to="/iot">{{ t('IoT холболт','IoT connections') }}</RouterLink>
      <button v-if="may('admin') && (!id || selected)" type="button" class="btn primary" @click="editing=!editing">{{ id ? t('Цэг нэмэх','Add point') : t('Төхөөрөмж нэмэх','Add equipment') }}</button>
      <RouterLink v-if="selected" class="btn" to="/assets"><ArrowLeft :size="16"/>{{ t('Төхөөрөмжид буцах', 'Back to equipment') }}</RouterLink>
      </div>
    </div>
    <div v-if="error" class="flash error" role="alert">{{ error }}</div>
    <form v-if="editing" class="panel stack" @submit.prevent="save">
      <div class="fields">
        <label v-for="[name,mn,en] in fields" :key="name" class="field"><span>{{ t(mn,en) }}</span><input v-model="values[name]" :required="name!=='sensorLabel'" :maxlength="name==='code'?40:100"></label>
        <label v-if="id" class="field"><span>{{ t('Чиглэл','Direction') }}</span><select v-model="values.axis"><option>Radial</option><option>Axial</option><option>Horizontal</option><option>Vertical</option><option>X</option><option>Y</option><option>Z</option></select></label>
      </div>
      <div class="row"><button class="btn primary" :disabled="saving">{{ t('Хадгалах','Save') }}</button><button type="button" class="btn" @click="editing=false">{{ t('Болих','Cancel') }}</button></div>
    </form>
    <div v-if="busy" class="panel empty">{{ t('Уншиж байна…', 'Loading…') }}</div>
    <div v-else-if="!id" class="panel">
      <div class="filters spread equipment-tools">
        <label class="field"><span>{{ t('Хайх', 'Search') }}</span>
          <input v-model="filter" type="search" :placeholder="t('Код, нэр, үйлдвэрлэгч, загвар', 'Code, name, manufacturer, model')">
        </label>
        <div class="row" role="group" :aria-label="t('Төхөөрөмжийн харагдац', 'Equipment view')">
          <button v-for="option in viewOptions" :key="option.id" class="btn" type="button"
            :aria-pressed="view === option.id" @click="setView(option.id)">
            <component :is="option.icon" :size="16" aria-hidden="true"/>{{ t(...option.label) }}
          </button>
        </div>
      </div>
      <div v-if="!filtered.length" class="empty"><Cpu :size="25"/>{{ t('Төхөөрөмж олдсонгүй.', 'No equipment found.') }}</div>
      <div v-else-if="view === 'list'" class="table-scroll"><table>
        <thead><tr><th>{{ t('Код / нэр', 'Code / name') }}</th><th>{{ t('Ангилал', 'Category') }}</th><th>{{ t('Үйлдвэрлэгч', 'Manufacturer') }}</th><th>{{ t('Загвар', 'Model') }}</th><th></th></tr></thead>
        <tbody><tr v-for="e in filtered" :key="e.id"><td><strong>{{ e.code }}</strong><small>{{ e.name }}</small></td><td>{{ e.category }}</td><td>{{ e.manufacturer }}</td><td>{{ e.model }}</td><td><RouterLink class="btn small" :to="'/assets/' + e.id">{{ t('Нээх', 'Open') }}<ArrowRight :size="14"/></RouterLink></td></tr></tbody>
      </table></div>
      <div v-else class="equipment-folders">
        <details v-for="maker in folderGroups" :key="maker.key" class="equipment-folder" :open="!!filter.trim()">
          <summary class="btn">
            <ChevronRight :size="15" class="folder-chevron" aria-hidden="true"/>
            <Folder :size="17" aria-hidden="true"/>
            <span class="equipment-folder-name">{{ maker.name || t('Үйлдвэрлэгч тодорхойгүй', 'Unknown manufacturer') }}</span>
            <small class="muted">{{ maker.count }} {{ t('төхөөрөмж', maker.count === 1 ? 'device' : 'devices') }}</small>
          </summary>
          <div class="equipment-branch">
            <details v-for="model in maker.models" :key="model.key" class="equipment-folder" :open="!!filter.trim()">
              <summary class="btn">
                <ChevronRight :size="15" class="folder-chevron" aria-hidden="true"/>
                <Folder :size="17" aria-hidden="true"/>
                <span class="equipment-folder-name">{{ model.name || t('Загвар тодорхойгүй', 'Unknown model') }}</span>
                <small class="muted">{{ model.items.length }}</small>
              </summary>
              <div class="equipment-branch">
                <RouterLink v-for="item in model.items" :key="item.id" :to="'/assets/' + item.id" class="btn equipment-leaf">
                  <Cpu :size="17" aria-hidden="true"/>
                  <span class="equipment-folder-name"><strong>{{ item.code }}</strong> · {{ item.name }}</span>
                  <small v-if="item.category" class="muted">{{ item.category }}</small>
                </RouterLink>
              </div>
            </details>
          </div>
        </details>
      </div>
    </div>
    <div v-else-if="selected" class="grid-two">
      <article class="panel stack">
        <h2>{{ t('Цэг ба мэдрэгч', 'Points and sensors') }}</h2>
        <div v-for="point in points" :key="point.id" class="series-row">
          <div class="row spread">
            <button type="button" class="btn small" :aria-pressed="activePoint === point.id" @click="loadSessions(point.id)">{{ point.code }} · {{ point.name }}</button>
            <RouterLink v-if="may('operator')" class="btn small" :to="{ path:'/iot', query:{equipment:selected.id,point:point.id} }">{{ t('Мэдрэгч холбох','Link sensor') }}</RouterLink>
            <RouterLink v-if="may('operator')" class="btn small" :to="{ path: '/measurements/import', query: { equipment: selected.id, point: point.id } }"><FileUp :size="14"/>{{ t('Энэ цэгт хэмжилт оруулах', 'Import at this point') }}</RouterLink>
          </div>
          <small class="muted">{{ point.axis }} · {{ point.shaftName }} · {{ point.sensorLabel }} · {{ point.id }}</small>
        </div>
        <h3 v-if="activePoint">{{ t('Мэдрэгчийн калибровк', 'Sensor calibration') }} · {{ points.find(point => point.id === activePoint)?.code }}</h3>
        <button v-if="activePoint && may('admin') && !addingCalibration" class="btn small" @click="addingCalibration=true">{{ t('Калибровк бүртгэх', 'Register calibration') }}</button>
        <form v-if="addingCalibration" class="stack" @submit.prevent="saveCalibration">
          <div class="fields">
            <label class="field"><span>{{ t('Мэдрэгчийн код', 'Sensor identifier') }}</span><input v-model.trim="calibration.sensorId" required maxlength="160"></label>
            <label class="field"><span>{{ t('Гэрчилгээний дугаар', 'Certificate number') }}</span><input v-model.trim="calibration.number" required maxlength="160"></label>
            <label class="field"><span>{{ t('Хүчинтэй эхлэх өдөр', 'Valid from') }}</span><input v-model="calibration.validFrom" required type="date"></label>
            <label class="field"><span>{{ t('Хүчинтэй дуусах өдөр', 'Valid through') }}</span><input v-model="calibration.validThrough" required type="date"></label>
            <label class="field"><span>{{ t('Доод хязгаар', 'Lower range') }}</span><input v-model.number="calibration.min" required type="number" step="any"></label>
            <label class="field"><span>{{ t('Дээд хязгаар', 'Upper range') }}</span><input v-model.number="calibration.max" required type="number" step="any"></label>
            <label class="field"><span>{{ t('Нэгж', 'Unit') }}</span><select v-model="calibration.unit"><option>m/s²</option><option>mm/s</option><option>µm</option></select></label>
            <label class="field"><span>{{ t('Гэрчилгээний PDF', 'PDF certificate') }}</span><input required type="file" accept="application/pdf,.pdf" @change="certificateFile=$event.target.files?.[0]"></label>
          </div>
          <div class="row"><button class="btn primary" :disabled="saving">{{ t('Хадгалах', 'Save') }}</button>
            <button type="button" class="btn" @click="addingCalibration=false">{{ t('Болих', 'Cancel') }}</button></div>
        </form>
        <div v-for="item in certificates" :key="item.id" class="job-row">
          <span><strong>{{ item.sensorId }} · {{ item.number }}</strong><small>{{ formatTime(item.validFrom) }} → {{ formatTime(Date.parse(item.validBefore) - 1) }} · {{ item.min }} – {{ item.max }} {{ item.unit }}</small></span>
          <button class="btn small" @click="calibrationFile(item)">{{ t('Гэрчилгээ татах', 'Download certificate') }}</button>
        </div>
      </article>
      <article class="panel">
        <header class="panel-title"><h2>{{ t('Сессийн түүх', 'Session history') }}</h2><span class="mono">{{ points.find(p => p.id === activePoint)?.code }}</span></header>
        <div v-if="!sessions.length" class="empty">{{ t('Энэ цэгт сесс бүртгэгдээгүй.', 'No sessions for this point.') }}</div>
        <div v-for="s in sessions" :key="s.id" class="job-row">
          <span><strong>{{ s.name }}</strong><small>{{ formatTime(s.measuredAt) }} · {{ operatingModeLabel(s.operatingMode) }}</small></span><ArrowRight :size="15"/>
          <div class="row">
            <RouterLink class="btn small" :to="{ path: '/measurements', query: { sessionId: s.id } }">{{ t('Хэмжилтүүд', 'Measurements') }}</RouterLink>
            <RouterLink v-if="may('operator')" class="btn small" :to="{ path: '/measurements/import', query: { equipment: selected.id, point: s.pointId, sessionId: s.id } }">{{ t('CSV оруулах', 'Import CSV') }}</RouterLink>
          </div>
        </div>
      </article>
    </div>
    <div v-else class="panel empty">{{ t('Төхөөрөмж олдсонгүй.', 'Equipment not found.') }}</div>
  </section>
</template>

<style scoped>
.equipment-tools .field { flex: 1 1 15rem; max-width: 24rem; }
.equipment-folders, .equipment-branch { display: grid; gap: .5rem; }
.equipment-branch { margin-block: .5rem; margin-inline-start: .65rem; padding-inline-start: .65rem; border-inline-start: 1px solid var(--line); }
.equipment-folder > summary, .equipment-leaf { width: 100%; justify-content: flex-start; text-align: start; white-space: normal; }
.equipment-folder > summary::-webkit-details-marker { display: none; }
.equipment-folder[open] > summary { background: var(--subtle); }
.equipment-folder[open] > summary .folder-chevron { transform: rotate(90deg); }
.equipment-folder-name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.equipment-folder :is(summary, .equipment-leaf) svg { flex: none; }
@media (max-width: 520px) {
  .equipment-leaf { flex-wrap: wrap; }
  .equipment-leaf small { flex: 0 0 100%; padding-inline-start: 1.5rem; }
}
</style>
