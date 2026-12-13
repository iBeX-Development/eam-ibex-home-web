<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';
import { api, downloadFile, formatTime, may, pretty, readFile, t } from '../client.js';
import { openTable } from '../preview/import-tables.js';
import { metricNames } from '../preview/standard-assessment.js';

const endpoint = '/standards';
const rows = ref([]);
const selected = ref('');
const details = computed(() => rows.value.find(row => row.id === selected.value));
const filter = ref('');
const state = ref('');
const file = ref(null);
const formKey = ref(0);
const busy = ref(false);
const message = ref('');
const error = ref('');
const preview = ref(null);
const metadata = reactive({});
const useScope = ref(false);
const standardScope = reactive({});
const scopeLabels = [
  ['equipment','Төхөөрөмжийн код / ангиллын код','Equipment or category code'],
  ['point','Хэмжилтийн цэгийн код','Point code'], ['axis','Сувгийн чиглэл','Channel direction'],
  ['regime','Сессийн горим','Session operating mode'], ['unit','RMS нэгж','RMS unit'],
];
const limitLabels = [['startHz','Доод давтамж · Гц','Low frequency · Hz'], ['endHz','Дээд давтамж · Гц','High frequency · Hz'],
  ['limit','RMS дээд хязгаар','Upper RMS limit']];

const loading = ref(true);
const fields = [
  ['title','Нэр','Title'], ['code','Дугаар','Code'], ['edition','Хэвлэл','Edition'], ['clause','Заалт','Clause'],
  ['metric','Хэмжигдэхүүн','Metric'], ['unit','Нэгж','Unit'], ['equipment','Төхөөрөмжийн хүрээ','Equipment scope'],
  ['regime','Ажиллах горим','Operating regime'], ['band','Зурвас ба нөхцөл','Band and conditions'],
  ['rule','Дүрэм, босго ба хэрэглэх нөхцөл','Rule, limit and applicability'],
  ['url','Эхийн холбоос','Source URL'], ['rights','Хавсралтын зөвшөөрөл','Attachment rights'],
];
const states = {
  draft: ['Ноорог','Draft'], review: ['Хяналтад','In review'], active: ['Идэвхтэй','Active'], archived: ['Архив','Archived'],
};
const transitions = {
  draft: [['review','Хяналтад илгээх','Submit for review']],
  review: [['active','Баталж идэвхжүүлэх','Approve and activate'],['draft','Ноорогт буцаах','Return to draft']],
  active: [['archived','Архивлах','Archive']],
  archived: [],
};
const filtered = computed(() => rows.value.filter(row =>
  (!state.value || row.status === state.value) &&
  [row.title, row.code, row.edition, row.clause, row.equipment, row.metric, row.regime, row.band]
    .join(' ').toLowerCase().includes(filter.value.trim().toLowerCase())));
const label = row => row.code + ' · ' + row.title;
async function load() {
  try { rows.value = (await api(endpoint)).items; }
  catch (issue) { error.value = issue.message; } finally { loading.value = false; }
}
onMounted(load);
async function save() {
  busy.value = true;
  message.value = error.value = '';
  try {
    const form = new FormData();
    if (file.value) form.append('file', file.value);
    form.append('metadata', JSON.stringify({ ...metadata, applicability: useScope.value ? standardScope : null }));
    const result = await api(endpoint, { method: 'POST', body: form });
    selected.value = result.id;
    message.value = t('Бүртгэл хадгалагдлаа.', 'Entry saved.');
    await load();
    formKey.value++;
    file.value = null;
  } catch (issue) { error.value = issue.message; }
  finally { busy.value = false; }
}
async function changeState(status) {
  busy.value = true;
  message.value = error.value = '';
  try { await api(endpoint + '/' + selected.value + '/status', { method: 'POST', body: { status } }); await load(); }
  catch (issue) { error.value = issue.message; } finally { busy.value = false; }
}
function clearPreview() {
  if (preview.value?.url) URL.revokeObjectURL(preview.value.url);
  preview.value = null;
}
onUnmounted(clearPreview);
function open(row) {
  clearPreview();
  selected.value = row.id;
}
async function previewSource() {
  const row = details.value;
  clearPreview();
  try {
    const blob = await readFile(endpoint + '/' + row.id + '/source');
    if (row.id !== selected.value) return;
    if (blob.type === 'application/pdf' || blob.type.startsWith('image/')) {
      preview.value = { mime: blob.type, url: URL.createObjectURL(blob) };
    } else {
      const table = await openTable(new File([blob], row.attachment.name, { type: blob.type }));
      const lines = [];
      for (const entry of table.rows(table.sheets[0]?.name)) {
        lines.push(entry.fields);
        if (lines.length >= 16) break;
      }
      if (row.id === selected.value) preview.value = { lines, sheets: table.sheets.map(sheet => sheet.name) };
    }
  } catch (issue) { error.value = issue.message; }
}
async function downloadSource() {
  try { await downloadFile(endpoint + '/' + selected.value + '/source'); }
  catch (issue) { error.value = issue.message; }
}
</script>

<template>
  <section class="stack">
    <header class="page-head">
      <div>
        <h1>{{ t('Стандартын сан','Standards library') }}</h1>
        <p>{{ t('Хэвлэл, заалт, хэрэглэх нөхцөл, эх материалын хувилбар.', 'Editions, clauses, applicability, and source material revisions.') }}</p>
      </div>
      <RouterLink class="btn" to="/reports">{{ t('Тайлан руу буцах','Back to reports') }}</RouterLink>
    </header>
    <div v-if="error" class="flash error" role="alert">{{ error }}</div>
    <div v-if="message" class="flash good" role="status">{{ message }}</div>
    <div class="catalog-grid">
      <div class="panel stack compact">
        <div class="fields catalog-search">
          <label class="field"><span>{{ t('Хайх','Search') }}</span><input v-model="filter" type="search"></label>
          <label class="field"><span>{{ t('Төлөв','Status') }}</span><select v-model="state"><option value="">{{ t('Бүгд','All') }}</option><option v-for="(names,key) in states" :key="key" :value="key">{{ t(...names) }}</option></select></label>
        </div>
        <p v-if="!filtered.length" class="empty">{{ loading ? t('Уншиж байна…','Loading…') : t('Бүртгэл олдсонгүй.','No matching entries.') }}</p>
        <div v-else class="catalog-list">
          <button v-for="row in filtered" :key="row.id" type="button" class="btn" :class="{active: selected===row.id}" :aria-pressed="selected===row.id" @click="open(row)">
            <span>{{ label(row) }} · v{{ row.version }}</span><small>{{ t(...states[row.status]) }}</small>
          </button>
        </div>
      </div>
      <article v-if="details" class="panel stack compact">
        <header class="row spread"><h2>{{ label(details) }} · v{{ details.version }}</h2><span class="pill blue">{{ t(...states[details.status]) }}</span></header>
          <dl class="info-grid"><div v-for="[key,mn,en] in fields.filter(field => !['title','url'].includes(field[0]))" :key="key"><dt>{{ t(mn,en) }}</dt><dd>{{ details[key] || '—' }}</dd></div></dl>
          <div v-if="details.applicability" class="series-row stack compact">
            <strong>{{ t('RMS үнэлгээний хамрах хүрээ','RMS assessment scope') }}</strong>
            <small>{{ [details.applicability.equipment, details.applicability.point, details.applicability.axis, details.applicability.regime].join(' · ') }}</small>
            <small>{{ details.applicability.startHz }}–{{ details.applicability.endHz }} Hz · ≤ {{ details.applicability.limit }} {{ details.applicability.unit }}</small>
          </div>
          <small v-if="details.attachment" class="mono">{{ details.attachment.name }} · SHA-256 {{ details.attachment.sha256 }}</small>
        <div class="row">
          <a v-if="details.url" :href="details.url" target="_blank" rel="noopener noreferrer" class="btn small">{{ t('Эхийн холбоос','Source link') }}</a>
          <button v-if="details.attachment" class="btn small" @click="downloadSource">{{ t('Эх файл татах','Download source') }}</button>
          <button v-if="details.attachment" class="btn small" @click="previewSource">{{ t('Хавсралт харах','Preview attachment') }}</button>
        </div>
        <iframe v-if="preview?.mime==='application/pdf'" :src="preview.url" class="reference-preview" sandbox title="PDF"></iframe>
        <img v-else-if="preview?.url" :src="preview.url" class="reference-image" :alt="details.attachment.name">
        <div v-else-if="preview?.lines" class="table-scroll"><small>{{ preview.sheets[0] }}</small><table><tbody><tr v-for="(line,i) in preview.lines" :key="i"><td v-for="(cell,j) in line" :key="j">{{ cell }}</td></tr></tbody></table></div>
        <details><summary>{{ t('Хувилбарын түүх','Version history') }}</summary>
          <div v-for="item in details.history" :key="item.status + item.time">{{ t(...states[item.status]) }} · {{ formatTime(item.time) }}</div>
          <div v-for="item in rows.filter(row => row.key===details.key && row.id!==details.id)" :key="item.id"><button type="button" class="btn small" @click="open(item)">v{{ item.version }} · {{ t(...states[item.status]) }}</button></div>
        </details>
        <div v-if="may('admin')" class="row">
          <button v-for="[status,mn,en] in transitions[details.status]" :key="status" class="btn small" :disabled="busy" @click="changeState(status)">{{ t(mn,en) }}</button>
        </div>
      </article>
    </div>
    <details v-if="may('admin')" class="panel">
      <summary>{{ t('Стандарт бүртгэх','Register a standard') }}</summary>
      <form :key="formKey" class="stack compact reference-form" @submit.prevent="save">
          <div class="fields">
            <label v-for="([key,mn,en],i) in fields" :key="key" class="field"><span>{{ t(mn,en) }}</span>
              <textarea v-if="key==='rule'" v-model="metadata[key]" maxlength="1000"></textarea>
              <input v-else v-model="metadata[key]" :required="i<8" :type="key==='url'?'url':'text'" :maxlength="key==='url'?2000:240">
            </label>
            <label class="field"><span>{{ t('Зөвшөөрсөн хавсралт','Authorized attachment') }}</span><input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.csv,.xlsx" @change="file=$event.target.files[0]"></label>
          </div>
          <label class="check-label"><input v-model="useScope" type="checkbox">{{ t('Тайланд RMS-ийн тоон үнэлгээ ашиглах','Enable numerical RMS assessment in reports') }}</label>
          <div v-if="useScope" class="fields">
            <label v-for="[key,mn,en] in scopeLabels" :key="key" class="field"><span>{{ t(mn,en) }}</span>
              <input v-model.trim="standardScope[key]" required maxlength="160">
            </label>
            <label class="field"><span>{{ t('RMS хэмжигдэхүүн','RMS quantity') }}</span>
              <select v-model="standardScope.quantity" required><option value="">—</option>
                <option v-for="(label,key) in metricNames" :key="key" :value="key">{{ t(...label) }}</option></select>
            </label>
            <label v-for="[key,mn,en] in limitLabels" :key="key" class="field"><span>{{ t(mn,en) }}</span>
              <input v-model.number="standardScope[key]" type="number" min="0" step="any" required>
            </label>
          </div>
        <div><button class="btn primary" :disabled="busy">{{ t('Ноорог хадгалах','Save draft') }}</button></div>
      </form>
    </details>
  </section>
</template>
