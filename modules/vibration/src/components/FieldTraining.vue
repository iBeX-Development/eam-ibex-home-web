<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Database, RefreshCw, FlaskConical, Play, Radio, FileUp } from '@lucide/vue';
import { formatTime, may, pretty, t, issueText } from '../client.js';
import { classes, plan, groupReady } from '../research/field-models.js';
import { fitWorkspace, inventory, reasonText, saveLabels } from '../research/training.js';

const route = useRoute(), router = useRouter();
const rows = ref([]), loading = ref(true), busy = ref(''), count = ref(0), error = ref(''), notice = ref('');
const filter = ref(route.query.source === 'iot' ? 'iot' : ''), search = ref(''), limit = ref(20);
const sharedGroup = ref(''), missing = ref(false);
const name = ref(''), threshold = ref(80), changed = ref(false);
let controller;
const filtered = computed(() => rows.value.filter(r => (!filter.value || (filter.value === 'iot' ? r.iot
  : filter.value === 'ready' ? !r.issue : filter.value === 'chosen' ? r.selected : !r.iot))
  && (r.name+' '+r.point+' '+r.group).toLowerCase().includes(search.value.trim().toLowerCase())));
const chosen = computed(() => rows.value.filter(r => r.selected));
const eligible = computed(() => filtered.value.filter(r => !r.issue));
const labels = computed(() => Object.keys(classes).map(key => [key,chosen.value.filter(r => r.label === key).length]).filter(([,n]) => n));
const preview = computed(() => {
  try { return plan([...chosen.value].sort((a,b) => a.source.localeCompare(b.source))); }
  catch (e) { return { issue:e.message }; }
});
const complete = computed(() => chosen.value.length && chosen.value.every(r => r.label && r.reference?.trim() && r.group?.trim() && groupReady(r)));
const current = r => r.channels.find(c => c.id === r.channel);
function assignGroup() {
  if (!sharedGroup.value.trim()) return;
  for (const r of chosen.value) {
    r.group = sharedGroup.value.trim();
    r.groupConfirmed = r.groupSource === 'manual';
    change(r);
  }
  sharedGroup.value = '';
}
function change(r) {
  const c = current(r);
  r.axis = c?.axis || '—';
  r.unit = c?.unit;
  r.saved = false;
  r.selected = true;
  notice.value = ''; error.value = '';
}
async function refresh() {
  loading.value = true;
  error.value = '';
  try {
    const next = await inventory();
    const prev = new Map(rows.value.map(r => [r.revision, r]));
    const wanted = String(route.query.records || '').split(',').filter(Boolean);
    missing.value = wanted.some(id => !next.some(r => r.id === id));
    rows.value = next.map(r => prev.get(r.revision) ?? { ...r, selected: !r.issue && wanted.includes(r.id) })
      .sort((a,b) => Number(wanted.includes(b.id)) - Number(wanted.includes(a.id)));
    changed.value = false;
  } catch (e) { error.value = reasonText(e,t); }
  finally { loading.value = false; }
}
function newSignal() { changed.value = true; }
onMounted(() => { void refresh(); window.addEventListener('iot:synced',newSignal); });
onUnmounted(() => { controller?.abort(); window.removeEventListener('iot:synced',newSignal); });
watch([filter,search], () => { limit.value = 20; });
async function execute(action) {
  if (busy.value) return;
  busy.value = action; notice.value=''; error.value=''; count.value=0;
  controller = new AbortController();
  try {
    if (action === 'save') {
      await saveLabels(chosen.value);
      chosen.value.forEach(r => r.saved = true);
      notice.value = t('Шошгыг энэ хувилбарт хадгаллаа.','Labels saved for these revisions.');
    } else {
      const demo = action === 'demo';
      const run = await fitWorkspace({demo, rows:chosen.value, threshold:demo ? 80 : threshold.value,
        name:demo ? 'SIM · 01' : name.value, signal:controller.signal, onProgress:n => count.value=n});
      if (!controller.signal.aborted) await router.push({path:'/research',query:{tab:'models',run:run.id}});
    }
  } catch (e) { error.value = reasonText(e,t); }
  finally { busy.value=''; }
}
</script>
<template>
  <section class="lab stack" v-if="may('operator')">
    <article class="panel stack compact">
      <div class="row spread"><h2 class="row"><Database :size="18"/>{{ t('Сургалтын өгөгдөл','Training data') }}</h2>
        <div class="row">
          <RouterLink class="btn small" to="/import"><FileUp :size="15"/>{{ t('Оролт ба Дата','Inputs & Data') }}</RouterLink>
          <RouterLink class="btn small" to="/iot"><Radio :size="15"/>{{ t('IoT холболт','IoT connections') }}</RouterLink>
          <button class="btn small" @click="refresh" :disabled="loading || !!busy"><RefreshCw :size="15"/>{{ t('Шинэчлэх','Refresh') }}</button>
        </div>
      </div>
      <p class="muted">{{ t('Нэг бичлэгээс нэг суваг сонгоно. Нэг биетийн давтан хэмжилтүүдэд ижил бүлгийн нэр өгнө. Төлөв бүрд хоёр ба түүнээс олон бие даасан бүлэг шаардлагатай.', 'Choose one channel per recording. Group repeated captures of a specimen or trial together. Include at least two independent groups per condition.') }}</p>
      <p v-if="missing" class="flash warn">{{ t('Сонгосон хэмжилт энэ ажлын орчинд алга. IoT хэсгээс долгионоо дахин сонгоно уу.', 'The selected measurement is unavailable in this workspace. Reopen the waveform from IoT.') }}</p>
      <div v-if="changed" class="flash warn">{{ t('IoT өгөгдөл нэмэгдлээ. Шинэчлэх товчийг дарна уу.', 'New IoT data available. Refresh to include it.') }}</div>
      <div v-if="loading" role="status">{{ t('Хэмжилтийг уншиж байна…','Loading measurements…') }}</div>
      <div class="lab-empty" v-else-if="!rows.length">
        <strong>{{ t('Хадгалсан хэмжилт алга','No saved measurements') }}</strong>
        <p>{{ t('Файлаа оруулах эсвэл IoT эх долгионоо хадгална уу. Файлгүй бол доорх жишээгээр сургалтыг туршиж болно.', 'Import a file or save an IoT waveform. With no file, try the training example below.') }}</p>
      </div>
      <template v-else>
        <div class="row lab-filter">
          <input type="search" v-model="search" :placeholder="t('Нэр, цэг, бүлгээр хайх','Search name, point, group')" :aria-label="t('Хэмжилт хайх','Search measurements')"/>
          <select v-model="filter" :aria-label="t('Шүүлт','Filter')">
            <option value="">{{ t('Бүх хэмжилт','All measurements') }} · {{ rows.length }}</option>
            <option value="files">{{ t('Импортолсон','Imported') }}</option>
            <option value="iot">IoT · {{ rows.filter(r=>r.iot).length }}</option>
            <option value="ready">{{ t('Сургах боломжтой','Eligible') }}</option>
            <option value="chosen">{{ t('Сонгосон','Selected') }} · {{ chosen.length }}</option>
          </select>
          <button class="btn small" :disabled="!eligible.length || !!busy" @click="eligible.forEach(r=>r.selected=true)">{{ t('Шүүсэн мөрүүдийг сонгох','Select filtered') }} · {{ eligible.length }}</button>
          <button class="btn small" :disabled="!chosen.length || !!busy" @click="rows.forEach(r=>r.selected=false)">{{ t('Сонголт цэвэрлэх','Clear selection') }}</button>
        </div>
        <div v-if="chosen.length>1" class="row lab-filter">
          <input v-model="sharedGroup" :disabled="!!busy" maxlength="160" :placeholder="t('Нэг туршилтын бүлгийн нэр','Shared trial group')" :aria-label="t('Ижил бүлэг','Common group')"/>
          <button class="btn small" :disabled="!!busy || !sharedGroup.trim()" @click="assignGroup">{{ t('Сонгосон бичлэгийг нэг бүлэгт батлах','Confirm as one group') }} · {{ chosen.length }}</button>
        </div>
        <div class="lab-records">
          <div v-for="r in filtered.slice(0,limit)" :key="r.revision" class="lab-source" :class="{chosen:r.selected}">
            <div class="stack compact">
              <label class="lab-select"><input type="checkbox" v-model="r.selected" :disabled="!!r.issue || !!busy"/>
                <span>{{ r.name }} <small v-if="r.iot" class="pill blue">IoT</small></span></label>
              <small>{{ r.point }} · {{ formatTime(r.time) }} · {{ pretty(r.hz) }} Hz</small>
              <details v-if="r.flags.length" class="research-details">
                <summary>{{ t('Чанарын тэмдэглэл','Quality notes') }} · {{ r.flags.length }}</summary>
                <p v-for="code in r.flags" :key="code">{{ issueText({code}) }}</p>
              </details>
              <RouterLink class="link" :to="'/measurements/'+r.id">{{ t('Бичлэг нээх','View recording') }}</RouterLink>
            </div>
            <p v-if="r.issue" class="muted">{{ reasonText(r.issue,t) }}</p>
            <fieldset v-else class="lab-edit" :disabled="!!busy">
              <label class="field"><span>{{ t('Суваг','Channel') }}</span>
                <select v-model="r.channel" @change="change(r)"><option v-for="c in r.channels" :key="c.id" :value="c.id" :disabled="!!c.issue">{{ c.name }} · {{ c.axis }} · {{ c.unit }}</option></select>
              </label>
              <label class="field"><span>{{ t('Төлөв','Condition') }}</span>
                <select v-model="r.label" @change="change(r)"><option value="">{{ t('Сонгох','Select') }}</option>
                  <option v-for="(v,k) in classes" :value="k" :key="k">{{ t(...v) }}</option>
                </select>
              </label>
              <label class="field"><span>{{ t('Бие даасан бүлэг','Independent group') }}</span>
                <input v-model="r.group" @input="r.groupConfirmed=false;change(r)" maxlength="160" :placeholder="t('Биетийн код','Specimen ID')"/>
              </label>
              <label v-if="r.groupSource==='manual'" class="row" style="grid-column:1/-1;order:1">
                <input type="checkbox" :disabled="!r.group?.trim()" v-model="r.groupConfirmed" @change="change(r)"/>
                {{ t('Үйл явдлын дугаар алга. Нэг биетийн нэг туршилтын бүх багцыг ижил бүлэгт оруулснаа баталж байна.', 'No event ID. I confirm that all packets from the same trial on this specimen share a group.') }}
              </label>
              <label class="field"><span>{{ t('Шошгын нотолгоо','Label evidence') }} {{ r.saved?'✓':'' }}</span>
                <input v-model="r.reference" @input="change(r)" maxlength="360" :placeholder="t('Үзлэг, актын дугаар','Inspection or report ID')"/>
              </label>
            </fieldset>
          </div>
          <div v-if="!filtered.length" class="lab-empty">{{ t('Шүүлтэд тохирох бичлэг алга.','No matching records.') }}</div>
          <button v-if="filtered.length>limit" class="btn small" @click="limit+=20">{{ t('Цааш харуулах','Show more') }}</button>
        </div>
        <div class="row spread">
          <span>{{ chosen.length }} {{ t('бичлэг сонгосон','selected') }}</span>
          <button class="btn small" @click="execute('save')" :disabled="!!busy||!complete">{{ t('Шошго хадгалах','Save labels') }}</button>
        </div>
      </template>
      <p v-if="notice" role="status" class="muted">{{ notice }}</p>
    </article>
    <article v-if="rows.length" class="panel stack">
      <div class="row spread">
        <h2>{{ t('Сургалт ба баталгаажуулалт','Training and validation') }}</h2>
        <span class="muted">Random Forest · k-NN · Nearest Centroid</span>
      </div>
      <div class="row"><span class="pill blue" v-for="[id,n] in labels" :key="id">{{ t(...classes[id]) }} · {{ n }}</span></div>
      <div class="lab-filter row">
        <label class="field"><span>{{ t('Багцын нэр','Dataset name') }}</span>
          <input :disabled="!!busy" maxlength="100" v-model="name" :placeholder="t('Огноогоор нэрлэх','Use date as name')"/></label>
        <label class="field"><span>{{ t('Батлах доод босго · Macro F1, %','Approval threshold · Macro F1, %') }}</span>
          <input type="number" min="1" max="100" step="1" :disabled="!!busy" v-model.number="threshold"/></label>
      </div>
      <div v-if="preview.issue" class="muted">{{ reasonText(preview.issue,t) }}</div>
      <div v-else class="row">
        <span class="pill green">{{ t('Сургалт','Training') }} · {{ preview.train }}</span>
        <span class="pill blue">{{ t('Шалгалт','Validation') }} · {{ chosen.length-preview.train }}</span>
        <span>{{ preview.groups }} {{ t('бие даасан бүлэг','independent groups') }}</span>
      </div>
      <p v-if="chosen.some(r=>r.limited)" class="flash warn">{{ t('Чанарын тэмдэглэлтэй бичлэг сонгосон байна. Нэгж, калибровк, ажиллагааны горимыг нягтална уу.', 'Selected data has quality notes. Check units, calibration and operating conditions.') }}</p>
      <details class="research-details"><summary>{{ t('Сургалтын арга ба хязгаарлалт','Method and limits') }}</summary>
        <p>{{ t('Ижил нэгж, чиглэл, Fs-тэй долгион бүрээс 1 024 дээжтэй 1–8 цонх сонгож, хугацааны болон FFT-ийн 16 үзүүлэлтийг дундажлана. Нэг бичлэгийг нэг удаа үнэлнэ. Бүлгээр хувааж, шалгалтад ойролцоогоор 25%-ийг үлдээнэ. Хэмжээсийн тохируулгыг сургалтын хэсэгт тооцно.', 'Average 16 time and FFT features across 1–8 windows of 1,024 samples each. Axis, units and sample rate must match. Each recording counts once. Hold out about 25% by group and fit scaling on the training partition only.') }}</p>
      </details>
      <div class="row"><button class="btn primary" :disabled="!!busy || !!preview.issue || !(threshold>=1&&threshold<=100)" @click="execute('fit')"><Play :size="15"/>{{ t('3 загвар сургах','Train 3 models') }}</button>
        <small>{{ t('Сургалтад ашигласан шошго автоматаар хадгалагдана.','Labels are saved when training completes.') }}</small>
      </div>
    </article>
    <article class="panel lab-path">
      <span class="lab-icon"><FlaskConical :size="20"/></span>
      <div class="stack compact"><h2>{{ t('Файлгүй сургалтын жишээ','Training example without files') }}</h2>
        <p class="muted">{{ t('Синус, гармоник, импульс бүхий 24 нийлэг дохиогоор сургалт ба шалгалтыг туршина. Энэ жишээг бодит төхөөрөмжид ашиглах боломжгүй.', 'Learn with 24 simulated signals containing tones, harmonics and impacts. Example models cannot be used on equipment.') }}</p>
        <div><button class="btn small" :disabled="!!busy" @click="execute('demo')">{{ t('Жишээгээр сургах','Train on examples') }}</button></div>
      </div>
    </article>
    <div v-if="busy" class="panel row spread" role="status">
      <span>{{ busy==='fit' && count<chosen.length ? t('Долгион боловсруулж байна','Processing waveforms') + ' · ' +count+' / '+chosen.length : busy==='save'?t('Хадгалж байна…','Saving…'):t('Загваруудыг сургаж байна…','Training models…') }}</span>
      <button class="btn small" v-if="busy!=='save'" @click="controller?.abort()">{{ t('Цуцлах','Cancel') }}</button>
    </div>
    <p v-if="error" class="flash error" role="alert">{{ error }}</p>
    <p class="muted">{{ t('Өгөгдөл, шошго, загвар энэ браузерын ажлын орчинд хадгалагдана. Нөөц хувийг Тохиргоо дотроос татна уу.', 'Data, labels and models stay in this browser workspace. Back up your work from Settings.') }}</p>
  </section>
  <p v-else class="flash warn">{{ t('Сургалт эхлүүлэхэд операторын эрх шаардлагатай.','Operator access is required to train.') }}</p>
</template>
