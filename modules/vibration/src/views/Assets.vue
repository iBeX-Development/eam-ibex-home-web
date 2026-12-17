<script setup>
import { onMounted, reactive, ref } from 'vue';
import { ArrowLeft, ArrowRight, FileUp, Copy, MapPin } from '@lucide/vue';
import { useRoute } from 'vue-router';
import InstalledEquipment from '../components/InstalledEquipment.vue';
import {positionOf} from '../preview/mining/assembly.js';
import EquipmentRegistry from '../components/EquipmentRegistry.vue';
import { place, specFields, axes, axisMn } from '../preview/equipment.js';
import { catalog } from '../measurement-points.js';
import '../equipment.css';
import { api, downloadFile, formatTime, may, operatingModeLabel, t } from '../client.js';

const route = useRoute();
const id = route.params.id;

const editing = ref(false);
const saving = ref(false);
const values = reactive({ axis: 'Radial' });

const fields = [
  ['code','Цэгийн код','Point code'], ['name','Цэгийн нэр','Point name'], ['shaftName','Лавлах гол','Reference shaft'], ['sensorLabel','Мэдрэгчийн код','Sensor code'],

];
async function save() {
  error.value = '';
  saving.value = true;
  try {
    const added = await api('/equipment/' + id + '/points', { method: 'POST', body: values });
    editing.value = false;
    points.value = [...points.value, added];
    await loadSessions(added.id);
    for (const [key] of fields) values[key] = '';
  } catch (problem) { error.value = problem.message; }
  finally { saving.value = false; }
}
const selected = ref(null);
const points = ref([]);
const activePoint = ref('');
const sessions = ref([]);
const certificates = ref([]);
const addingCalibration = ref(false);
const certificateFile = ref(null);
const calibration = reactive({ sensorId: '', number: '', validFrom: '', validThrough: '', unit: 'm/s²', min: '', max: '' });

const error = ref('');
const busy = ref(true);
function selectInstalledPoint(code){
  const row=points.value.find(p=>p.code===code);
  if(row){void loadSessions(row.id);document.getElementById('ea-point-'+row.id)?.scrollIntoView?.({block:'center'});}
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
  if(!id) return;
  try {
    selected.value = await api('/equipment/'+id+'/detail');
    points.value = (await api('/equipment/' + id + '/options')).items;
    if (points.value.length) await loadSessions(points.value[0].id);
  } catch (problem) { error.value = problem.message; } finally { busy.value = false; }
});
</script>
<template>
  <EquipmentRegistry v-if="!id"/>
  <section v-else class="ea stack">
    <div class="page-head">
      <h1>{{ selected?.name ?? t('Төхөөрөмж', 'Equipment') }}</h1>
      <div class="row">
      <template v-if="selected && may('admin')">
        <RouterLink class="btn small" :to="{path:'/assets',query:{copy:id}}"><Copy :size="14"/>{{t('Хуулбарлах','Copy')}}</RouterLink>
        <RouterLink v-if="!catalog.some(a=>a.id===id)" class="btn small" :to="{path:'/assets',query:{move:id}}"><MapPin :size="14"/>{{t('Байршил солих','Move equipment')}}</RouterLink>
      </template>
      <RouterLink class="btn small" to="/iot">{{ t('IoT холболт','IoT connections') }}</RouterLink>
      <button v-if="may('admin') && (!id || selected)" type="button" class="btn primary" @click="editing=!editing">{{ t('Цэг нэмэх','Add point') }}</button>
      <RouterLink v-if="selected" class="btn" to="/assets"><ArrowLeft :size="16"/>{{ t('Төхөөрөмжид буцах', 'Back to equipment') }}</RouterLink>
      </div>
    </div>
    <div v-if="error" class="flash error" role="alert">{{ error }}</div>
    <form v-if="editing" class="panel stack" @submit.prevent="save">
      <div class="fields">
        <label v-for="[name,mn,en] in fields" :key="name" class="field"><span>{{ t(mn,en) }}</span><input v-model="values[name]" :required="name!=='sensorLabel'" :maxlength="name==='code'?40:100"></label>
        <label v-if="id" class="field"><span>{{ t('Чиглэл','Direction') }}</span><select v-model="values.axis"><option v-for="(a,i) in axes" :key="a" :value="a">{{t(axisMn[i],a)}}</option></select></label>
      </div>
      <div class="row"><button class="btn primary" :disabled="saving">{{ t('Хадгалах','Save') }}</button><button type="button" class="btn" @click="editing=false">{{ t('Болих','Cancel') }}</button></div>
    </form>
    <div v-if="busy" class="panel empty">{{ t('Уншиж байна…', 'Loading…') }}</div>

    <template v-else-if="selected">
      <section class="panel stack compact">
        <div class="row spread">
          <h2>{{selected.code}} · {{selected.category}} {{selected.subtype}}</h2>
          <span>{{place(selected)}}</span>
        </div>
        <div class="row">
          <span>{{[selected.manufacturer,selected.model].filter(Boolean).join(' · ')}}</span>
          <small v-if="selected.serial">S/N · {{selected.serial}}</small>
          <small v-if="selected.modelVersion">{{t('Загвар','Model')}} · v{{selected.modelVersion}}</small>
        </div>
        <div v-if="Object.keys(selected.specs||{}).length" class="ea-chips">
          <span v-for="(value,k) in selected.specs" :key="k">{{specFields[k]?t(...specFields[k]):k}} · {{value}}</span>
        </div>
        <details v-if="selected.locations?.length" class="ea-extra">
          <summary>{{t('Байршлын түүх','Location history')}}</summary>
          <div v-for="(old,i) in selected.locations" :key="i">{{formatTime(old.createdAt)}} · {{place(old)||'—'}}</div>
        </details>
      </section>
      <InstalledEquipment :asset="selected" :points="points" :editable="may('admin')&&!catalog.some(a=>a.id===id)" @saved="selected=$event" @point="selectInstalledPoint"/>
      <div class="grid-two">
      <article class="panel stack">
        <h2>{{ t('Цэг ба мэдрэгч', 'Points and sensors') }}</h2>
        <div v-for="point in points" :key="point.id" :id="'ea-point-'+point.id" class="series-row">
          <div class="row spread">
            <button type="button" class="btn small" :aria-pressed="activePoint === point.id" @click="loadSessions(point.id)">{{ point.code }} · {{ point.name }}</button>
            <RouterLink v-if="may('operator')" class="btn small" :to="{ path:'/iot', query:{equipment:selected.id,point:point.id} }">{{ t('Мэдрэгч холбох','Link sensor') }}</RouterLink>
            <RouterLink v-if="may('operator')" class="btn small" :to="{ path: '/measurements/import', query: { equipment: selected.id, point: point.id } }"><FileUp :size="14"/>{{ t('Энэ цэгт хэмжилт оруулах', 'Import at this point') }}</RouterLink>
          </div>
          <small class="muted">{{[point.axis,positionOf(selected.installation,point),point.shaftName,point.sensorLabel,point.bearingName].filter(Boolean).join(' · ')}}</small>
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
    </template>
    <div v-else class="panel empty">{{ t('Төхөөрөмж олдсонгүй.', 'Equipment not found.') }}</div>
  </section>
</template>
