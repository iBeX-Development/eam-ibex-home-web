<script setup>
import ReferenceSpeeds from '../components/ReferenceSpeeds.vue';
import { modulePath } from '../module-paths.js';
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import BearingModelPicker from '../components/BearingModelPicker.vue';
import V47Icon from '../components/V47Icon.vue';
import { api, downloadFile, formatTime, may, pretty, t } from '../client.js';
import { bearingAt, bearingHeaders, frequencyNames } from '../preview/bearings.js';
import { inspectBearingFile } from '../preview/references.js';
import { catalogCsvHeader } from '../preview/v47-catalogue/bearing-data.mjs';

const route = useRoute();
const selected = ref(typeof route.query.model === 'string' ? route.query.model : '');
const rows = ref([]);
const detail = ref(null);
const indexBusy = ref(true);
const detailBusy = ref(false);
const indexError = ref('');
const detailError = ref('');
const message = ref('');
const ring = ref('inner');
const rpm = ref('');
const page = ref(1);
const pageSize = 20;
const modal = ref(null);
const addButton = ref(null);
const file = ref(null);
const inspected = ref(null);
const formSource = reactive({ name: '', url: '', mapping: '' });
const formKey = ref(0);
const formError = ref('');
const busy = ref(false);
const states = {
  draft: ['Ноорог', 'Draft'], review: ['Хяналтад', 'In review'], active: ['Идэвхтэй', 'Active'], archived: ['Архив', 'Archived'],
};
const transitions = {
  draft: [['review', 'Хяналтад илгээх', 'Submit for review']],
  review: [['active', 'Баталж идэвхжүүлэх', 'Approve and activate'], ['draft', 'Ноорогт буцаах', 'Return to draft']],
  active: [['archived', 'Архивлах', 'Archive']], archived: [],
};
const fields = [
  ['bearing_type', 'Холхивчны төрөл', 'Bearing type', ''],
  ['source_subtype', 'Дэд төрөл', 'Subtype', ''],
  ['bore_mm', 'Дотор диаметр', 'Bore diameter', ' mm'],
  ['outer_diameter_mm', 'Гадна диаметр', 'Outer diameter', ' mm'],
  ['width_mm', 'Өргөн', 'Width', ' mm'],
  ['reference_speed_rpm', 'Лавлах хурд', 'Reference speed', ' RPM'],
  ['speed_step_rpm', 'RPM-ийн алхам', 'RPM increment', ' RPM'],
  ['catalog_page', 'Каталогийн хуудас', 'Catalogue page', ''],
  ['retrieved_at_utc', 'Өгөгдөл авсан огноо (UTC)', 'Data retrieved (UTC)', ''],
  ['inner_source_id', 'Дотор цагирагийн эх ID', 'Inner-ring source ID', ''],
  ['outer_source_id', 'Гадна цагирагийн эх ID', 'Outer-ring source ID', ''],
  ['inner_ftf_order', 'FTF · Дотор цагираг', 'FTF · Inner ring', ' ×'],
  ['outer_ftf_order', 'FTF · Гадна цагираг', 'FTF · Outer ring', ' ×'],
  ['bsf_order', 'BSF коэффициент', 'BSF order', ' ×'],
  ['bpfo_order', 'BPFO коэффициент', 'BPFO order', ' ×'],
  ['bpfi_order', 'BPFI коэффициент', 'BPFI order', ' ×'],
];
const rangeRows = computed(() => (detail.value?.rows ?? []).filter(row => rpm.value === '' || row.rpm === rpm.value));
const maxPage = computed(() => Math.max(1, Math.ceil(rangeRows.value.length / pageSize)));
const pagedRows = computed(() => rangeRows.value.slice((page.value - 1) * pageSize, page.value * pageSize));
const preview = computed(() => detail.value && rpm.value !== '' ? bearingAt(detail.value, rpm.value, ring.value) : null);
const issues = {
  rpm: ['0-ээс их RPM оруулна уу.', 'Enter a speed above zero.'],
  limit: ['RPM үйлдвэрлэгчийн хурдны хязгаараас давсан байна.', 'RPM exceeds the manufacturer limit.'],
  missing: ['Энэ RPM-д каталогийн яг тохирох мөр алга.', 'There is no catalogue row for this RPM.'],
  ring: ['Энэ RPM болон цагирагт шинжилгээнд ашиглах давтамж алга.', 'No reference frequencies are available for this RPM and ring.'],
};
const brandCount = computed(() => new Set(rows.value.map(row => row.brand)).size);
const rpmCount = computed(() => rows.value.reduce((sum, row) => sum + row.rowCount, 0));
const analysisTarget = computed(() => ({
  path: '/analysis', query: { draft: '1', bearing: selected.value, ring: ring.value, referenceRpm: String(rpm.value) },
}));

async function loadIndex() {
  indexBusy.value = true;
  indexError.value = '';
  try {
    const result = await api('/bearings');
    rows.value = result.items;
    if (result.catalogueUnavailable) indexError.value = t('Холхивчны каталог уншигдсангүй.', 'Could not load the bearing catalogue.');
  } catch (error) { indexError.value = error.message; }
  finally { indexBusy.value = false; }
}
let detailRun = 0;
async function loadDetail(id) {
  const run = ++detailRun;
  detail.value = null;
  detailError.value = '';
  detailBusy.value = Boolean(id);
  if (!id) return;
  try {
    const result = await api('/bearings/' + id);
    if (run === detailRun) detail.value = result;
  } catch (error) {
    if (run === detailRun) detailError.value = error.message;
  } finally { if (run === detailRun) detailBusy.value = false; }
}
watch(selected, id => {
  ring.value = 'inner';
  rpm.value = '';
  page.value = 1;
  void loadDetail(id);
});
watch(rpm, () => { page.value = 1; });
onMounted(() => {
  void loadIndex();
  if (selected.value) void loadDetail(selected.value);
});

function selectPage(offset) {
  page.value = Math.max(1, Math.min(maxPage.value, page.value + offset));
}
async function download(kind) {
  detailError.value = '';
  try { await downloadFile('/bearings/' + selected.value + '/' + kind); }
  catch (error) { detailError.value = error.message; }
}
function csvTemplate() {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([catalogCsvHeader + '\r\n'], { type: 'text/csv;charset=utf-8' }));
  link.href = url;
  link.download = 'bearing_catalog_template.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
function openImport() {
  formError.value = '';
  modal.value.showModal();
}
function closeImport() {
  modal.value.close();
  addButton.value?.focus();
}
function headers() {
  const result = Object.create(null);
  for (const line of formSource.mapping.split('\n').map(item => item.trim()).filter(Boolean)) {
    const [source, target, extra] = line.split('=').map(item => item.trim().toLowerCase());
    if (!source || !bearingHeaders.includes(target) || extra !== undefined) {
      throw new Error(t('Эх багана=зорилтот багана хэлбэрээр оруулна уу.', 'Map source header=template header.'));
    }
    result[source] = target;
  }
  return result;
}
async function inspect() {
  busy.value = true;
  inspected.value = null;
  formError.value = '';
  try { inspected.value = await inspectBearingFile(file.value, headers()); }
  catch (error) { formError.value = error.message; }
  finally { busy.value = false; }
}
async function save() {
  busy.value = true;
  formError.value = '';
  try {
    const form = new FormData();
    form.set('file', file.value);
    form.set('source', formSource.name);
    form.set('url', formSource.url);
    form.set('mapping', JSON.stringify(headers()));
    const result = await api('/bearings', { method: 'POST', body: form });
    message.value = result.duplicates ? t('Өмнөх бүртгэлийг харуулж байна.', 'Showing the existing entry.')
      : t('Үйлдвэрлэгчийн файлыг нооргоор хадгаллаа.', 'Manufacturer file saved as a draft.');
    selected.value = result.items[0].id;
    formKey.value++;
    file.value = inspected.value = null;
    closeImport();
    await loadIndex();
  } catch (error) { formError.value = error.message; }
  finally { busy.value = false; }
}
async function changeState(status) {
  const id = selected.value;
  busy.value = true;
  detailError.value = '';
  try {
    await api('/bearings/' + id + '/status', { method: 'POST', body: { status } });
    await loadIndex();
    if (id === selected.value) await loadDetail(id);
  } catch (error) { detailError.value = error.message; }
  finally { busy.value = false; }
}
</script>

<template>
  <section class="v47-catalogue stack">
    <header class="page-head">
      <div><h1>{{ t('Холхивчны каталог', 'Bearing catalogue') }}</h1>
        <p>{{ t('Үйлдвэрлэгчийн загвар, эх баримт болон RPM-ийн лавлах давтамж.', 'Manufacturer models, source documents and reference frequencies by RPM.') }}</p>
      </div>
    </header>

    <section class="panel v47-catalogue-panel">
      <div class="row spread v47-catalogue-top">
        <p v-if="indexBusy" class="muted" role="status">{{ t('Каталог уншиж байна…', 'Loading catalogue…') }}</p>
        <p v-else class="muted">{{ t(pretty(brandCount) + ' брэнд · ' + pretty(rows.length) + ' загварын бүртгэл · ' + pretty(rpmCount) + ' RPM мөр',
          pretty(brandCount) + ' brands · ' + pretty(rows.length) + ' model records · ' + pretty(rpmCount) + ' RPM rows') }}</p>
        <button v-if="may('admin')" ref="addButton" type="button" class="btn primary" @click="openImport">
          <V47Icon name="upload"/>{{ t('Үйлдвэрлэгчийн файл нэмэх', 'Add manufacturer file') }}
        </button>
      </div>
      <p v-if="may('admin')" class="muted v47-catalogue-note">{{ t('Туршилтын орчинд нэмсэн файлууд энэ браузерт хадгалагдана.',
        'Files added in the trial workspace are stored in this browser.') }}</p>
      <div v-if="indexError" class="flash error" role="alert">
        {{ indexError }} <button class="btn small" type="button" @click="loadIndex">{{ t('Дахин унших', 'Retry') }}</button>
      </div>
      <div v-if="message" class="flash good" role="status">{{ message }}</div>
      <BearingModelPicker v-model="selected" :items="rows" :loading="indexBusy" />
      <p v-if="!selected && !indexBusy" class="muted v47-catalogue-note">{{ t('Бүтэн загвараар хайж, жагсаалтаас сонгоно уу.', 'Search by full model designation and choose from the list.') }}</p>
    </section>

    <p v-if="detailBusy" class="panel muted" role="status">{{ t('Загварын RPM хүснэгт уншиж байна…', 'Loading RPM rows for this model…') }}</p>
    <div v-if="detailError" class="flash error" role="alert">
      {{ detailError }} <button v-if="!detail" type="button" class="btn small" @click="loadDetail(selected)">{{ t('Дахин унших', 'Retry') }}</button>
    </div>

    <article v-if="detail" class="panel stack v47-catalogue-detail">
      <div class="row spread">
        <div><h2>{{ detail.brand }} {{ detail.model }}<template v-if="!detail.bundled"> · v{{ detail.version }}</template></h2>
          <p class="muted">{{ detail.source }}</p></div>
        <span class="pill blue">{{ t(...states[detail.status]) }}</span>
      </div>
      <dl class="info-grid">
        <div v-for="[field,mn,en,unit] in fields.filter(([key]) => detail.catalogue?.[key])" :key="field">
          <dt>{{ t(mn,en) }}</dt><dd>{{ detail.catalogue[field] }}{{ unit }}</dd>
        </div>
        <div><dt>{{ t('Каталогийн RPM муж', 'Catalogue RPM range') }}</dt>
          <dd>{{ pretty(detail.rows[0]?.rpm) }}–{{ pretty(detail.rows.at(-1)?.rpm) }} RPM · {{ pretty(detail.rows.length) }} {{ t('мөр', 'rows') }}</dd></div>
        <div v-if="detail.limitRpm"><dt>{{ t('Үйлдвэрлэгчийн хурдны хязгаар', 'Manufacturer speed limit') }}</dt><dd>{{ pretty(detail.limitRpm) }} RPM</dd></div>
      </dl>
      <div class="v47-catalogue-provenance">
        <p>{{ t('Эх файл', 'Source file') }} · {{ detail.filename }}</p>
        <small v-if="detail.sha256" class="mono">SHA-256 {{ detail.sha256 }}</small>
        <div class="row">
          <a v-if="detail.url" :href="detail.url" target="_blank" rel="noopener noreferrer" class="btn small">{{ t('Үйлдвэрлэгчийн эх', 'Manufacturer source') }}</a>
          <a v-if="detail.catalogue?.calculator_url && detail.catalogue.calculator_url !== detail.url" :href="detail.catalogue.calculator_url" target="_blank" rel="noopener noreferrer" class="btn small">{{ t('Давтамжийн тооцоолуур', 'Frequency calculator') }}</a>
          <button class="btn small" type="button" @click="download('csv')"><V47Icon name="download"/>{{ t('RPM хүснэгт CSV', 'RPM table CSV') }}</button>
          <button v-if="!detail.bundled" class="btn small" type="button" @click="download('source')"><V47Icon name="download"/>{{ t('Эх файл татах', 'Download original file') }}</button>
        </div>
      </div>

      <div class="v47-catalogue-fields v47-rpm-fields">
        <label class="field"><span>{{ t('Эргэх цагираг', 'Rotating ring') }}</span><select v-model="ring">
          <option value="inner">{{ t('Дотор цагираг эргэнэ', 'Inner ring rotates') }}</option>
          <option value="outer">{{ t('Гадна цагираг эргэнэ', 'Outer ring rotates') }}</option>
        </select></label>
        <label class="field"><span>{{ t('Лавлах RPM', 'Reference RPM') }}</span>
          <input v-model.number="rpm" type="number" step="any" min="0.000001" placeholder="720"></label>
        <RouterLink v-if="detail.status === 'active' && may('operator')" class="btn primary" :to="analysisTarget">
          <V47Icon name="layers"/>{{ t('Шинжилгээнд ашиглах', 'Use in analysis') }}
        </RouterLink>
      </div>
      <template v-if="preview?.issue">
        <p role="status" class="flash warn">{{ t(...issues[preview.issue]) }}</p>
        <ReferenceSpeeds v-if="preview.issue==='missing'" :entry="detail" :rpm="rpm" :ring="ring" standalone @select="rpm=$event"/>
      </template>
      <p v-else-if="rpm === ''" class="muted">{{ t('RPM оруулж, тохирох давтамжийн мөрийг сонгоно уу.', 'Enter RPM to select the matching frequency row.') }}</p>
      <div class="table-scroll">
        <table class="v47-rpm-table">
          <thead><tr><th scope="col">RPM</th><th v-for="name in frequencyNames" :key="name" scope="col">{{ name.toUpperCase() }} Hz</th>
            <th scope="col">{{ t('Хуудас ба мөр', 'Sheet and row') }}</th></tr></thead>
          <tbody><tr v-for="row in pagedRows" :key="row.rpm">
            <td><button type="button" class="btn small num" :aria-pressed="rpm === row.rpm" @click="rpm = row.rpm">{{ pretty(row.rpm) }}</button></td>
            <td v-for="name in frequencyNames" :key="name">{{ pretty(row.frequencies[ring][name], 5) }}</td><td>{{ row.sheet }} · {{ row.sourceRow }}</td>
          </tr></tbody>
        </table>
      </div>
      <div class="row spread">
        <button v-if="rpm !== ''" class="btn small" type="button" @click="rpm = ''">{{ t('Бүх RPM мөр', 'All RPM rows') }}</button>
        <span class="muted">{{ pretty(rangeRows.length) }} {{ t('RPM мөр', 'RPM rows') }}</span>
        <div v-if="maxPage > 1" class="row">
          <button class="btn small" type="button" :disabled="page === 1" @click="selectPage(-1)">{{ t('Өмнөх', 'Previous') }}</button>
          <span class="num">{{ page }} / {{ maxPage }}</span>
          <button class="btn small" type="button" :disabled="page === maxPage" @click="selectPage(1)">{{ t('Дараах', 'Next') }}</button>
        </div>
      </div>

      <details v-if="!detail.bundled" class="v47-catalogue-history"><summary>{{ t('Хувилбарын түүх', 'Version history') }}</summary>
        <div v-for="entry in detail.history" :key="entry.status + entry.time">{{ t(...states[entry.status]) }} · {{ formatTime(entry.time) }}</div>
        <div v-for="entry in rows.filter(row => !row.bundled && row.key === detail.key && row.id !== detail.id)" :key="entry.id">
          <button class="btn small" type="button" @click="selected = entry.id">v{{ entry.version }} · {{ t(...states[entry.status]) }}</button>
        </div>
      </details>
      <div v-if="!detail.bundled && may('admin')" class="row">
        <button v-for="[status,mn,en] in transitions[detail.status]" :key="status" type="button" class="btn small" :disabled="busy" @click="changeState(status)">{{ t(mn,en) }}</button>
      </div>
    </article>

    <dialog ref="modal" class="v47-catalogue-dialog" aria-labelledby="v47-import-title" @cancel.prevent="!busy && closeImport()">
      <header class="row spread"><h2 id="v47-import-title">{{ t('Үйлдвэрлэгчийн файл нэмэх', 'Add manufacturer file') }}</h2>
        <button type="button" class="btn small icon-only" :disabled="busy" :aria-label="t('Хаах', 'Close')" @click="closeImport"><V47Icon name="x"/></button>
      </header>
      <form :key="formKey" class="stack compact" @submit.prevent="save">
        <div class="row">
          <a class="btn small" :href="modulePath('bearing-catalog/template.xlsx')" download="bearing_catalog_template.xlsx">{{ t('Excel загвар татах', 'Download Excel template') }}</a>
          <button class="btn small" type="button" @click="csvTemplate">{{ t('CSV загвар татах', 'Download CSV template') }}</button>
        </div>
        <div v-if="formError" class="flash error" role="alert">{{ formError }}</div>
        <label class="field"><span>{{ t('Эх баримтын нэр', 'Source document name') }}</span><input v-model="formSource.name" maxlength="240" required></label>
        <label class="field"><span>{{ t('Эхийн холбоос', 'Source URL') }}</span><input v-model="formSource.url" type="url"></label>
        <label class="field"><span>CSV / XLSX · 2 MiB</span>
          <input type="file" accept=".csv,.xlsx" required @change="file = $event.target.files[0]; inspected = null">
        </label>
        <details><summary>{{ t('Баганын зураглал', 'Column mapping') }}</summary>
          <label class="field"><span>{{ t('Эх багана=зорилтот багана', 'Source header=template header') }}</span>
            <textarea v-model="formSource.mapping" placeholder="brand=manufacturer" @input="inspected = null"></textarea></label>
        </details>
        <div v-if="inspected" class="flash good" role="status">
          <p v-for="item in inspected" :key="item.key">{{ item.brand }} {{ item.model }} · {{ pretty(item.rows.length) }} {{ t('RPM мөр', 'RPM rows') }}</p>
        </div>
        <div class="row">
          <button class="btn" type="button" :disabled="busy || !file" @click="inspect">{{ t('Импортын өмнө шалгах', 'Validate before import') }}</button>
          <button class="btn primary" :disabled="busy || !inspected">{{ t('Ноорог хадгалах', 'Save draft') }}</button>
        </div>
      </form>
    </dialog>
  </section>
</template>
