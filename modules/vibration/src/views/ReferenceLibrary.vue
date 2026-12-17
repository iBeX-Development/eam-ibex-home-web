<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch, nextTick } from 'vue';
import { api, downloadFile, formatTime, may, pretty, readFile, t } from '../client.js';
import { openTable } from '../preview/import-tables.js';
import { metricNames,validPeriod } from '../preview/standard-assessment.js';
import { reviewService } from '../preview/standard-workflow.js';
import { standardPacket } from '../standard-packet.js';
import StandardScope from '../components/StandardScope.vue';
import StandardRuleForm from '../components/StandardRuleForm.vue';
import StandardReviewInbox from '../components/StandardReviewInbox.vue';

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
const standardScope=ref({});
const assets=ref([]),inbox=ref([]),reviewers=ref([]),reviewer=ref(''),decision=ref(null);
const register=ref(null),checkError=ref(''),loadingReview=ref(false);
const visibleFields=computed(()=>fields.filter(([k])=>!useScope.value||!['metric','unit','equipment','regime','band'].includes(k)));
const showMetric=r=>Object.hasOwn(metricNames,r.metric)?t(...metricNames[r.metric]):r.metric;
const replacement=ref('');
const resetForm=async (record=null,replace=false)=>{
  for(const key of Object.keys(metadata)) delete metadata[key];
  if(record)for(const [k] of fields)metadata[k]=record[k]||'';
  replacement.value=replace?record.id:'';
  file.value=null;
  useScope.value=!!record?.applicability;
  standardScope.value={...(record?.applicability||{})};
  formKey.value++;
  if(record) {
    register.value.open=true;
    await nextTick();
    register.value.scrollIntoView({block:'start'});
  }
};
async function refreshReview(){
  if(!may('analyst'))return;
  loadingReview.value=true;
  checkError.value='';
  const active=details.value;
  try{
    const list=await reviewService({action:'list'});
    inbox.value=list.items;
    reviewers.value=list.reviewers;
    if(active?.status==='review' && active.reviewId && may('admin')) {
      const result=await reviewService({action:'check',id:active.reviewId,packet:standardPacket(active)});
      if(active.id===selected.value)decision.value=result;
    }
  }catch(e){checkError.value=e.message;}
  finally{loadingReview.value=false;}
}
watch(selected,()=>{decision.value=null;reviewer.value='';});
const loading = ref(true);
const fields = [
  ['title','Нэр','Title'], ['code','Дугаар','Code'], ['edition','Хэвлэл','Edition'], ['clause','Заалт','Clause'],
  ['metric','Хэмжигдэхүүн','Metric'], ['unit','Нэгж','Unit'], ['equipment','Төхөөрөмжийн хүрээ','Equipment scope'],
  ['regime','Ажиллах горим','Operating regime'], ['band','Зурвас ба нөхцөл','Band and conditions'],
  ['rule','Нэмэлт тайлбар','Additional notes'],
  ['publisher','Хэвлэн нийтлэгч','Publisher'],
  ['validFrom','Хүчинтэй эхлэх өдөр (UTC)','Valid from (UTC)'],['validThrough','Хүчинтэй сүүлийн өдөр (UTC)','Valid through (UTC)'],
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
  [row.title, row.publisher,row.code, row.edition, row.clause, row.equipment, row.metric,showMetric(row),row.regime, row.band,row.applicability?.point,row.applicability?.equipmentLocation,row.applicability?.axis]
    .join(' ').toLowerCase().includes(filter.value.trim().toLowerCase())));
const label = row => [row.code,row.edition,row.title,row.applicability?.equipmentLocation,row.equipment,row.applicability?.point,row.applicability?.axis].filter(Boolean).join(' · ');
async function load() {
  try { rows.value = (await api(endpoint)).items; }
  catch (issue) { error.value = issue.message; } finally { loading.value = false; }
}
onMounted(async()=>{
  await load();
  if(may('admin'))try{assets.value=(await api('/equipment?options=1')).items;}catch(e){error.value=e.message;}
  await refreshReview();
});
async function save() {
  busy.value = true;
  message.value = error.value = '';
  try {
    const form = new FormData();
    if (file.value) form.append('file', file.value);
    const a=standardScope.value;
    const numeric=useScope.value?{equipment:a.equipment,metric:a.quantity,regime:a.regime,unit:a.unit,band:'',applicability:a}:{applicability:null};
    form.append('metadata', JSON.stringify({ ...metadata,...numeric,replacesId:replacement.value }));
    const result = await api(endpoint, { method: 'POST', body: form });
    selected.value = result.id;
    message.value = t('Бүртгэл хадгалагдлаа.', 'Entry saved.');
    await load();
    filter.value=state.value='';
    await resetForm();
    register.value.open=false;
    await refreshReview();
  } catch (issue) { error.value = issue.message; }
  finally { busy.value = false; }
}
async function changeState(status) {
  busy.value = true;
  message.value = error.value = '';
  try { await api(endpoint + '/' + selected.value + '/status', { method: 'POST', body: { status,reviewer:reviewer.value } });
    decision.value=null;
    await load();await refreshReview();
    message.value=t('Төлөв шинэчлэгдлээ.','Status updated.'); }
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
  if(row.status==='review')void refreshReview();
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
    <div v-if="may('analyst')" class="row">
      <button class="btn small" :disabled="loadingReview" @click="refreshReview">{{ t('Хяналтын төлөв шинэчлэх','Refresh reviews') }}</button>
      <button v-if="may('admin')" class="btn primary small" @click="register.open=true;register.scrollIntoView({block:'start'})">{{ t('Стандарт бүртгэх','Register standard') }}</button>
      <span v-if="checkError" class="flash warn" role="status">{{ checkError }}</span>
    </div>
    <StandardReviewInbox :items="inbox" @changed="refreshReview" @failure="error=$event"/>
    <div class="catalog-grid">
      <div class="panel stack compact">
        <div class="fields catalog-search">
          <label class="field"><span>{{ t('Хайх','Search') }}</span><input v-model="filter" type="search"></label>
          <label class="field"><span>{{ t('Төлөв','Status') }}</span><select v-model="state"><option value="">{{ t('Бүгд','All') }}</option><option v-for="(names,key) in states" :key="key" :value="key">{{ t(...names) }}</option></select></label>
        </div>
        <p v-if="!filtered.length" class="empty">{{ loading ? t('Уншиж байна…','Loading…') : rows.length?t('Шүүлтүүрт тохирох дүрэм алга.','No matching rules.'):t('Энэ хөтчийн ажлын орчинд стандарт бүртгээгүй байна.','No standards in this browser workspace.') }}</p>
        <div v-else class="catalog-list">
          <button v-for="row in filtered" :key="row.id" type="button" class="btn" :class="{active: selected===row.id}" :aria-pressed="selected===row.id" @click="open(row)">
            <span>{{ label(row) }} · v{{ row.version }}</span><small>{{ t(...states[row.status]) }}</small>
          </button>
        </div>
      </div>
      <article v-if="details" class="panel stack compact">
        <header class="row spread"><h2>{{ label(details) }} · v{{ details.version }}</h2><span class="pill blue">{{ t(...states[details.status]) }}</span></header>
          <dl class="info-grid"><div v-for="[key,mn,en] in fields.filter(field => !['title','url'].includes(field[0]))" :key="key"><dt>{{ t(mn,en) }}</dt><dd>{{ key==='metric'?showMetric(details):(details[key] || '—') }}</dd></div></dl>
        <p v-if="!validPeriod(details)" class="flash warn">{{ t('Одоогийн огноо дүрмийн хүчинтэй хугацаанд багтахгүй байна.','Today falls outside this rule’s validity window.') }}</p>
        <StandardScope v-if="details.applicability" :scope="details.applicability"/>
        <small v-else>{{ t('Зөвхөн лавлагаа. Тоон үнэлгээ хийхгүй.','Reference only. No numerical assessment.') }}</small>
        <small v-if="details.replacesId">{{ t('Орлуулах бүртгэл','Replaces') }} · {{ details.replacesId }}</small>
        <small v-if="details.createdBy">{{ t('Бэлтгэсэн','Prepared by') }} · {{ details.createdBy }}</small>
        <small v-if="details.approval">{{ t('Хянасан','Reviewed by') }} · {{ details.approval.reviewer.slice(0,12) }} · {{ formatTime(details.approval.at) }} · {{ details.approval.note }}</small>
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
          <div v-for="item in details.history" :key="item.status + item.time">{{ t(...states[item.status]) }} · {{ formatTime(item.time) }} · {{ item.actor || '' }} {{ item.decision?.note || '' }}</div>
          <div v-for="item in rows.filter(row => row.key===details.key && row.id!==details.id)" :key="item.id"><button type="button" class="btn small" @click="open(item)">v{{ item.version }} · {{ t(...states[item.status]) }}</button></div>
        </details>
        <div v-if="may('admin')" class="stack compact">
          <template v-if="details.status==='draft' && details.schema===2">
            <label class="field"><span>{{ t('Хараат бус хянагч','Independent reviewer') }}</span>
              <select v-model="reviewer"><option disabled value="">—</option>
                <option v-for="person in reviewers" :key="person.id" :value="person.id">{{ person.name }} · {{ person.id.slice(0,8) }}</option>
              </select></label>
            <small v-if="!reviewers.length && !loadingReview">{{ t('Өөр шинжээч эсвэл админ хэрэгтэй. Эрхтэй хянагч нэмэх хүртэл ноорог хадгалагдана.','A second analyst or administrator is required. The draft stays saved until a reviewer is available.') }}</small>
            <small v-else>{{ t('Сонгосон хянагч дүрэм, эхийн холбоос, төхөөрөмжийн мэдээлэл, файлын хэшийг харна. Хэмжилт, хавсралт дамжихгүй.','The reviewer receives the rule, asset details, source link and file hash. Measurements and attachments stay local.') }}</small>
          </template>
          <p v-if="details.status==='review' && details.reviewId" class="flash" :class="decision?.status==='approved'?'good':'warn'">
            {{ decision?.status==='approved'?t('Хянагч зөвшөөрсөн. Идэвхжүүлэхэд бэлэн.','Reviewed. Ready to activate.'):decision?.status==='returned'?t('Засварт буцаасан','Changes requested'):t('Хянагчийн шийдвэр хүлээж байна.','Awaiting independent review.') }} {{ decision?.note }}
          </p>
          <div class="row">
            <button v-for="[status,mn,en] in transitions[details.status]" :key="status" class="btn small"
              :disabled="busy || (status==='review'&&(!reviewer||details.schema!==2)) || (status==='active'&&(!validPeriod(details)||decision?.status!=='approved'))" @click="changeState(status)">{{ status==='active'?t('Идэвхжүүлэх','Activate'):t(mn,en) }}</button>
            <button class="btn small" @click="resetForm(details)">{{ t('Хуулж бүртгэх','Copy to new draft') }}</button>
            <button v-if="details.schema===2&&details.status==='active'" class="btn small" @click="resetForm(details,true)">{{ t('Орлуулах хувилбар бэлтгэх','Prepare replacement') }}</button>
          </div>
        </div>
      </article>
    </div>
    <details ref="register" v-if="may('admin')" class="panel" style="scroll-margin-top:80px">
      <summary>{{ t('Стандарт бүртгэх','Register a standard') }}</summary>
      <form :key="formKey" class="stack compact reference-form" @submit.prevent="save">
          <p v-if="replacement" class="flash warn">{{ t('Шинэ дүрэм идэвхжихэд сонгосон хуучин хувилбар архивлагдана.','Activating this replacement will archive the selected revision.') }}</p>
          <label class="check-label"><input v-model="useScope" type="checkbox">{{ t('RMS босгоор үнэлэх дүрэм бүртгэх','Register a numerical RMS rule') }}</label>
          <div class="fields">
            <label v-for="[key,mn,en] in visibleFields"  :key="key" class="field"><span>{{ t(mn,en) }}</span>
              <textarea v-if="key==='rule'" v-model="metadata[key]" maxlength="1000"></textarea>
              <input v-else v-model="metadata[key]" :required="fields.findIndex(item=>item[0]===key)<8" :type="key==='url'?'url':key.startsWith('valid')?'date':'text'" :maxlength="key==='url'?2000:240">
            </label>
            <label class="field"><span>{{ t('Зөвшөөрсөн хавсралт','Authorized attachment') }}</span><input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.csv,.xlsx" @change="file=$event.target.files[0]"></label>
          </div>
          <small>{{ t('Эхийн холбоос эсвэл зөвшөөрсөн файл оруулна. Хавсралт 20 MiB хүртэл. Хуулах үед файлаа дахин сонгоно уу.','A source link or authorized file is required. Limit 20 MiB. Reselect attachments when copying.') }}</small>
          <StandardRuleForm v-if="useScope" v-model="standardScope" :assets="assets" @error="error=$event"/>
          <p v-if="error" class="flash error">{{ error }}</p>
          <div class="row">
            <button class="btn primary" :disabled="busy">{{ t('Ноорог хадгалах','Save draft') }}</button>
            <button type="button" class="btn" :disabled="busy" @click="resetForm();register.open=false">{{ t('Болих','Cancel') }}</button>
          </div>
      </form>
    </details>
  </section>
</template>
