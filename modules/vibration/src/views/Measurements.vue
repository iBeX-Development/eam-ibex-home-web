<script setup>
import EquipmentPicker from '../components/EquipmentPicker.vue';
import IotInputs from '../components/IotInputs.vue';
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Activity, Archive, ChevronDown, Download, Ellipsis, FileUp, Folder, FolderInput, RotateCcw, Trash2, Waves, X } from '@lucide/vue';
import { api, issueText, downloadFile, formatTime, inputDataLabel, measurementsLabel, may, pretty, t } from '../client.js';
import StatusPill from '../components/StatusPill.vue';

import WorkspaceTabs from '../components/WorkspaceTabs.vue';
import MeasurementAction from '../components/MeasurementAction.vue';
import { selectionItem } from '../preview/measurement-management.js';

const route = useRoute();
const router = useRouter();
const records = ref([]);
const equipment = ref([]);
const points = ref([]);
const state = ref('active');
const counts = ref({});
const tabs = computed(() => [
  { id: 'active', label: t('Идэвхтэй','Active'), count: counts.value.active },
  { id: 'archived', label: t('Архив','Archive'), count: counts.value.archived },
  { id: 'trash', label: t('Хогийн сав','Trash'), count: counts.value.trash },
]);
const operator = computed(() => may('operator'));
const selection = shallowRef([]);
const available = shallowRef([]);
const selected = computed(() => selection.value.map(item => item.id));
const marked = computed(() => new Set(selected.value));
const allChecked = computed(() => available.value.length > 0 && available.value.every(row => marked.value.has(row.id)));
const overLimit = computed(() => selected.value.length > 6);
const collection = ref(null);
const collections = ref([]);
const pending = shallowRef(null);
const notice = ref('');
const menu = ref(null);
const menuRow = ref(null);
let trigger;
const actions = computed(() => {
  const options = [];
  if (state.value !== 'trash') options.push({ id:'move', icon:FolderInput, label:t('Шилжүүлэх','Move') });
  if (state.value === 'active') options.push({ id:'archive', icon:Archive, label:t('Архивлах','Archive') });
  else options.push({ id:'restore', icon:RotateCcw, label:t('Сэргээх','Restore') });
  if (state.value !== 'trash') options.push({ id:'trash', icon:Trash2, label:t('Устгах','Delete') });
  return options;
});
const equipmentId = ref('');
const pointId = ref('');
const quality = ref('');
const search = ref('');
const folder = ref('');
const folderPath = ref('');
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
  dismissMenu();
  if (next == null) selection.value = [];
  busy.value = true;
  error.value = '';
  const query = new URLSearchParams({ limit: '30', state: state.value, manage:'1' });
  if (equipmentId.value) query.set('equipmentId', equipmentId.value);
  if (pointId.value) query.set('pointId', pointId.value);
  if (search.value.trim()) query.set('search', search.value.trim());
  if (folder.value) query.set('folder', folder.value);
  if (collection.value !== null) query.set('collection', collection.value);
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
    counts.value = page.counts;
    collections.value = page.collections;
    available.value = page.selection;
    if (next != null) {
      const ids = new Set(page.selection.map(item => item.id));
      selection.value = selection.value.filter(item => ids.has(item.id));
    }
  } catch (problem) {
    if (epoch === request) {
      records.value = []; selection.value = []; available.value = []; cursor.value = null;
      error.value = problem.message;
    }
  } finally { if (epoch === request) busy.value = false; }
}
function selectFolder(id = '', name = null) {
  folderPath.value = id ? folders.value.find(item => item.id === id)?.path.filter(Boolean).join(' / ') : '';
  folder.value = id;
  collection.value = name;
}
watch(equipmentId, async value => {
  pointId.value = '';
  points.value = [];
  const rows = value ? await api('/equipment/' + encodeURIComponent(value) + '/options').then(r => r.items).catch(() => []) : [];
  if (equipmentId.value === value) points.value = rows;
}, { flush:'sync' });
const filters = [state, equipmentId, pointId, quality, from, to, search, () => route.query.sessionId];
// A search inside a folder must never broaden the scope of Select all.
watch([state, () => route.query.sessionId], () => selectFolder(), { flush:'sync' });
watch([...filters, folder, collection], () => { classification.value = null; notice.value = ''; }, { flush:'sync' });
watch([...filters, folder, collection], () => load());
onMounted(async () => {
  document.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', dismissMenu);
  try { equipment.value = (await api('/equipment?options=1')).items; } catch (problem) { error.value = problem.message; }
  await load();
});
onUnmounted(() => {
  document.removeEventListener('scroll', onScroll, true);
  window.removeEventListener('resize', dismissMenu);
});
function onScroll(event) {
  if (menuRow.value && !menu.value?.contains(event.target)) dismissMenu();
}
function dismissMenu() {
  if (menu.value?.matches(':popover-open')) menu.value.hidePopover();
  menuRow.value = null;
}
async function openMenu(row, button) {
  trigger = button;
  menuRow.value = row;
  await nextTick();
  const box = button.getBoundingClientRect();
  const el = menu.value;
  if (!el || !menuRow.value) return;
  el.showPopover();
  el.style.left = Math.max(8, box.right - el.offsetWidth) + 'px';
  el.style.top = Math.max(8, box.bottom + el.offsetHeight + 8 > window.innerHeight ? box.top - el.offsetHeight - 5 : box.bottom + 5) + 'px';
  el.querySelector('button')?.focus({preventScroll:true});
}
function pick(row) {
  selection.value = marked.value.has(row.id) ? selection.value.filter(item => item.id !== row.id) : [...selection.value, selectionItem(row)];
}
function startAction(action, row) {
  if (busy.value || pending.value) return;
  if (row) {
    dismissMenu();
    trigger?.focus({preventScroll:true});
  }
  notice.value = '';
  error.value = '';
  classification.value = null;
  pending.value = { action, items: row ? [selectionItem(row)] : selection.value };
}
async function saved({ action, changed, unchanged, targetArchive, targetLabel }) {
  pending.value = null;
  const text = { archive: t('Архивласан','Archived'), trash: t('Хогийн саванд хийсэн','Moved to Trash'),
    restore: targetArchive && targetArchive === changed ? t('Архивт сэргээсэн','Restored to Archive') : t('Сэргээсэн','Restored'),
    move: t('Шилжүүлсэн','Moved') };
  notice.value = text[action] + ' · ' + changed + (action==='move' && targetLabel ? ' · ' + targetLabel : '')
    + (unchanged ? ' · ' + t('Өөрчлөгдөөгүй','Unchanged') + ' ' + unchanged : '');
  await load();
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
      <div><h1>{{ t(...measurementsLabel) }}</h1><p>{{ operator ? t('Нэг хэмжилтийн үйлдлийг ⋯ цэснээс нээнэ. Олон хэмжилтэд зэрэг үйлдэл хийх бол мөрүүдийг чагтална.', 'Use ⋯ for one measurement or select rows to manage several at once.') : t('Эх файл, хэмжилтийн чанар болон сувгийг шалгана.', 'Check source files, quality and measurement channels.') }}</p></div>
      <div class="row">
        <RouterLink class="btn small" to="/iot">{{ t('IoT холболт','IoT connections') }}</RouterLink>
        <RouterLink v-if="may('operator')" class="btn primary" to="/import"><FileUp :size="17"/>{{ t(...inputDataLabel) }}</RouterLink>
      </div>
    </div>
    <IotInputs v-if="state==='active'" measurements @synced="!selected.length && !busy && !pending && !classification && load()"/>
    <div v-if="error" class="flash error" role="alert">{{ error }}</div>
    <div class="panel measurements">
      <WorkspaceTabs v-model="state" :items="tabs" prefix="measurements" :label="t('Хэмжилтийн төлөв','Measurement status')"/>
      <div role="tabpanel" :id="'measurements-panel-'+state" :aria-labelledby="'measurements-'+state" :aria-busy="busy">
      <div class="filters">
        <label class="field"><span>{{ t('Хэмжилт хайх','Search measurements') }}</span><input v-model="search" type="search" :placeholder="t('Нэр, огноо, код','Name, date, code')"></label>
        <EquipmentPicker v-model="equipmentId" :items="equipment" :label="t('Төхөөрөмж','Equipment')" :all="t('Бүгд','All')" />
        <EquipmentPicker v-model="pointId" :items="points" :label="t('Цэг','Point')" :disabled="!equipmentId" :all="t('Бүх цэг','All points')" :placeholder="t('Цэг хайх','Search points')" />
        <label class="field"><span>{{ t('Чанар', 'Quality') }}</span><select v-model="quality"><option value="">{{ t('Бүгд', 'All') }}</option><option value="valid">{{ t('Хүчинтэй', 'Valid') }}</option><option value="limited">{{ t('Хязгаарлагдсан', 'Limited') }}</option></select></label>
        <label class="field"><span>{{ t('Хэмжсэн өдрөөс', 'Measured from') }}</span><input v-model="from" type="date" :max="to || undefined"></label>
        <label class="field"><span>{{ t('Хэмжсэн өдөр хүртэл', 'Measured through') }}</span><input v-model="to" type="date" :min="from || undefined"></label>
        <RouterLink v-if="route.query.sessionId" class="btn" to="/measurements">{{ t('Сессийн шүүлт арилгах', 'Clear session filter') }}</RouterLink>
      </div>
      <details v-if="folders.length || collections.length || folder || collection!==null" class="series-row measurement-folders">
        <summary>{{ t('Хэмжилтийн хавтас','Measurement folders') }} · {{ collection!==null ? collection || t('Хавтасгүй','Unfiled') : folder ? folderPath : t('Бүгд','All') }}</summary>
        <button class="btn small" type="button" @click="selectFolder()" :aria-pressed="!folder && collection===null">{{ t('Бүх хэмжилт','All measurements') }}</button>
        <template v-if="collections.some(row=>row.name)">
          <strong class="folder-title">{{ t('Миний хавтас','My folders') }}</strong>
          <button v-for="item in collections" :key="item.name" type="button" class="btn small" :aria-pressed="collection===item.name" @click="selectFolder('', item.name)">
            <span class="row"><Folder :size="15"/>{{ item.name || t('Хавтасгүй','Unfiled') }}</span><small>{{ item.count }}</small>
          </button>
          <strong class="folder-title">{{ t('Төхөөрөмжөөр','By equipment') }}</strong>
        </template>
        <details v-for="group in classifications" :key="group.name" :open="classifications.length===1">
          <summary>{{ group.name || t('Ангилаагүй','Unclassified') }}</summary>
          <details v-for="model in group.models.values()" :key="model.name" :open="group.models.size===1">
            <summary>{{ model.name || t('Загвар тодорхойгүй','Model unspecified') }}</summary>
            <button v-for="item in model.items" :key="item.id" type="button" class="btn small" :aria-pressed="folder===item.id" @click="selectFolder(item.id)">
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
      <div v-if="notice" class="flash good row spread" role="status">
        <span>{{ notice }}</span><button class="btn small icon-only" :aria-label="t('Хаах','Dismiss')" @click="notice=''"><X :size="14"/></button>
      </div>
      <div v-if="records.length" class="bulk row" :class="{marked:selected.length}">
        <label v-if="operator" class="row check-all">
          <input type="checkbox" :checked="allChecked" :indeterminate="!!selected.length && !allChecked" :disabled="busy"
            @change="selection=allChecked?[]:available">
          {{ t('Бүгдийг сонгох','Select all') }} ({{ available.length }})
        </label>
        <template v-if="selected.length">
          <strong aria-live="polite">{{ t('Сонгосон','Selected') }} · {{ selected.length }}</strong>
          <template v-if="operator">
            <button v-for="action in actions" :key="action.id" type="button" class="btn small" :class="{danger: action.id==='trash'}" :disabled="busy"
              @click="startAction(action.id)"><component :is="action.icon" :size="15"/>{{ action.label }}</button>
          </template>
          <button class="btn small icon-only" :aria-label="t('Сонголт цуцлах','Clear selection')" @click="selection=[]"><X :size="16"/></button>
          <span v-if="overLimit && state==='active'" class="muted">{{ t('Шинжилгээ болон Excel таталтад 6 хүртэл хэмжилт сонгоно.', 'Select up to six measurements for analysis or Excel export.') }}</span>
        </template>
      </div>
      <div v-if="!records.length" class="empty"><Waves :size="26"/><p>{{ busy ? t('Уншиж байна…', 'Loading…') : t('Энэ шүүлтээр хэмжилт олдсонгүй.', 'No measurements match these filters.') }}</p></div>
      <div v-else class="table-scroll">
        <table>
          <thead><tr><th>{{ t('Сонгох', 'Select') }}</th><th>{{ t('Төхөөрөмж / цэг', 'Asset / point') }}</th><th>{{ t('Сесс', 'Session') }}</th><th>{{ t('Хэмжсэн цаг', 'Measured at') }}</th><th>Fs</th><th>{{ t('Чанар', 'Quality') }}</th><th>{{ t('Үйлдэл', 'Actions') }}</th></tr></thead>
          <tbody>
            <tr v-for="r in records" :key="r.id" :class="{'active-row':marked.has(r.id)}">
              <td><input v-if="operator || state==='active'" type="checkbox" :checked="marked.has(r.id)" :disabled="busy || (!operator && !marked.has(r.id) && selected.length>=6)" :aria-label="r.filename+' · '+r.sessionName" @change="pick(r)"></td>
              <td><strong>{{ r.equipmentCode }} · {{ r.pointCode }}</strong><small v-if="r.equipmentLocation">{{r.equipmentLocation}}</small><small>{{ r.pointName }}</small><small>{{ [r.manufacturer,r.model].filter(Boolean).join(' · ') || t('Ангилаагүй','Unclassified') }}</small></td>
              <td><RouterLink class="link" :to="'/measurements/' + r.id">{{ r.sessionName }}</RouterLink><small>{{ r.filename }}</small>
                <small v-if="r.management?.folder" class="folder-chip"><Folder :size="13"/>{{ r.management.folder }}</small>
                <small v-if="state==='trash'">{{ t('Өмнөх төлөв','Previous state') }} · {{ r.management?.priorState==='archived'?t('Архив','Archive'):t('Идэвхтэй','Active') }}</small></td>
              <td class="num">{{ formatTime(r.measuredAt) }}</td>
              <td class="num">{{ r.sampleRate ? pretty(r.sampleRate, 1) + ' Hz' : '—' }}</td>
              <td><StatusPill :state="r.qualityStatus"/></td>
              <td><div class="row measurement-row-actions"><button class="btn small" @click="download(r.id)" :aria-label="t('Эх файл татах', 'Download source file')"><Download :size="14"/>{{ t('Эх файл', 'Source file') }}</button>
                <details v-if="state==='active'" class="measurement-actions"><summary class="btn small">{{ t('Ангилал','Category') }}<ChevronDown :size="14" aria-hidden="true"/></summary>
                <button v-if="operator && state==='active'" type="button" class="btn small" @click="edit(r)">{{ t('Ангилал засах','Edit classification') }}</button>
                <button v-if="r.allowedAnalyses.some(method=>['fft','spectrum','imported_psd','trend'].includes(method))" class="btn small" :disabled="exporting" @click="downloadConverted([r.id])">{{ t('Хөрвүүлсэн Excel татах', 'Download converted Excel') }}</button></details>
                <button v-if="operator" class="btn small icon-only" type="button" :disabled="busy"
                  :aria-label="t('Бусад үйлдэл','More actions')+' · '+r.filename" aria-controls="record-options"
                  :aria-expanded="menuRow?.id===r.id" @click="openMenu(r,$event.currentTarget)"><Ellipsis :size="19"/></button>
              </div></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="records.length" class="row" style="margin-top:15px">
        <template v-if="state==='active'">
        <button class="btn primary" :disabled="!selected.length || overLimit || busy" @click="openAnalysis"><Activity :size="16"/>{{ t('Шинжилгээнд нээх', 'Open in analysis') }}</button>
        <RouterLink v-if="operator && selected.length && !overLimit" class="btn" :to="{path:'/research',query:{tab:'training',records:selected.join(',')}}">{{ t('Сургалтад сонгох','Select for training') }}</RouterLink>
        <button class="btn" :disabled="!selected.length || exporting || overLimit || busy" @click="downloadConverted(selected)"><Download :size="16"/>{{ t('Сонгосныг Excel-ээр татах', 'Download selected as Excel') }}</button>
        <button v-if="selected.length" class="btn" :disabled="exporting || overLimit || busy" @click="downloadConverted(selected,true)" :title="t('22 050 Гц · 5 с · VibrationLevel хуудсанд R-ийг гаргана','22,050 Hz · 5 s · R in VibrationLevel')"><Download :size="16"/>MATLAB Excel</button>
        <span v-if="!overLimit" class="muted num">{{ selected.length }} / 6 {{ t('сонгосон', 'selected') }}</span>
        </template>
        <button v-if="cursor" class="btn" :disabled="busy" @click="load(cursor)">{{ t('Дараагийн мөрүүд', 'Load more') }}</button>
      </div>
      </div>
    </div>
    <div ref="menu" popover="auto" id="record-options" class="record-menu" role="group" :aria-label="t('Хэмжилтийн үйлдэл','Measurement actions')"
      @toggle="event => { if(event.newState==='closed') menuRow=null; }">
      <button v-for="action in actions" :key="action.id" type="button" :class="{danger:action.id==='trash'}"
        @click="menuRow && startAction(action.id,menuRow)"><component :is="action.icon" :size="16"/>{{ action.label }}</button>
    </div>
    <MeasurementAction v-if="pending" :action="pending.action" :items="pending.items" :equipment="equipment"
      @saved="saved" @close="pending=null" @reload="pending=null; load()"/>
  </section>
</template>

<style scoped>
.measurements .workspace-tabs { margin-bottom:16px; }
.measurements :deep(.tab) { font-size:.875rem; }
.measurements .filters > * { flex:1 1 9rem; }
.measurements .filters > :first-child, .measurements .filters .equip-pick { flex-basis:11rem; }
.measurements input[type=checkbox] { width:16px; height:16px; accent-color:var(--accent); cursor:pointer; margin:0; vertical-align:middle; }
.bulk { font-size:.875rem; padding:5px 0 12px; gap:8px 12px; }
.bulk.marked { position:sticky; top:60px; z-index:5; padding:9px 10px; margin-bottom:8px; background:var(--mint); border-radius:9px; box-shadow:0 3px 8px #14213d0c; }
.check-all { gap:8px; cursor:pointer; }
.bulk strong { color:var(--accent); }
.folder-title { display:block; margin:10px 0 5px; font-size:.875rem; }
.folder-chip { display:flex; gap:5px; align-items:center; color:var(--accent); overflow-wrap:anywhere; }
.measurement-folders button span, td small { overflow-wrap:anywhere; }
td .link { display:inline-block; overflow-wrap:anywhere; }
td:nth-child(5) { white-space:nowrap; }
@media(min-width:1200px){ td:nth-child(4) { white-space:nowrap; } }
.measurement-row-actions { gap:6px; flex-wrap:nowrap; min-inline-size:max-content; }
.record-menu { position:fixed; inset:auto; margin:0; padding:5px; min-width:11rem; border:1px solid var(--line); border-radius:10px;
  box-shadow:0 9px 28px #0c183b26; color:var(--ink); background:var(--surface); }
.record-menu button { background:transparent; color:inherit; display:flex; width:100%; align-items:center; gap:10px; border:none;
  border-radius:6px; font-size:.875rem; min-height:38px; padding:8px 10px; }
.record-menu button:hover,.record-menu button:focus-visible { background:var(--subtle); }
.record-menu .danger, .btn.danger { color:var(--red); }
@media(max-width:680px){
  .bulk.marked { top:0; position:relative; }
  .measurements .filters > * { min-width:0; flex-basis:100%; }
  .measurements .table-scroll { overflow:visible; }
  thead { position:absolute; clip-path:inset(50%); width:1px; height:1px; overflow:hidden; }
  table, tbody { display:block; }
  tbody tr { display:grid; grid-template-columns:26px minmax(0,1fr) auto; gap:5px; padding:12px 6px; border-top:1px solid var(--line); }
  tbody tr.active-row { background:var(--mint); }
  tbody td { border:0; padding:0; min-width:0; font-size:.8125rem; overflow-wrap:anywhere; }
  td:first-child { grid-area:1/1; }
  td:nth-child(2),td:nth-child(3),td:nth-child(7) { grid-column:2/-1; }
  td:nth-child(4) { grid-column:2; }
  td:nth-child(6) { grid-column:2/-1; }
  .measurement-row-actions { min-inline-size:0; flex-wrap:wrap; }
}
</style>
