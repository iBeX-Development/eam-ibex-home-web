<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { Activity, ArrowLeft, Download, Pencil } from '@lucide/vue';
import { api, downloadFile, formatTime, issueText, may, pretty, t } from '../client.js';
import StatusPill from '../components/StatusPill.vue';
const id = useRoute().params.id;
const record = ref(null);
const error = ref('');
const exporting = ref(false);
const historyRows = ref([]);
const historyCursor = ref(null);
const active = computed(() => !record.value?.management || record.value.management.state === 'active');
const stateName = state => ({ active: t('Идэвхтэй','Active'), archived: t('Архив','Archive'), trash: t('Хогийн сав','Trash') })[state];
function eventText(event) {
  const { previous, next } = event;
  if (event.kind === 'move') {
    if (previous.folder !== next.folder) return [previous.folder, next.folder].map(name => name || t('Хавтасгүй','Unfiled')).join(' → ');
    return [previous, next].map(row => [row.equipmentCode, row.pointCode].join(' · ')).join(' → ');
  }
  if (event.kind) return [stateName(previous.state), stateName(next.state)].join(' → ');
  return [previous, next].map(row => [row.manufacturer,row.model].filter(Boolean).join(' · ') || t('Ангилаагүй','Unclassified')).join(' → ');
}
async function moreHistory() {
  try {
    const result = await api('/records/' + id + '/history?cursor=' + encodeURIComponent(historyCursor.value));
    historyRows.value.push(...result.items);
    historyCursor.value = result.nextCursor;
  } catch (issue) { error.value = issue.message; }
}
onMounted(async () => {
  try {
    const [reading, history] = await Promise.all([api('/records/' + id), api('/records/' + id + '/history')]);
    record.value = reading;
    historyRows.value = history.items;
    historyCursor.value = history.nextCursor;
  } catch (issue) { error.value = issue.message; }
});
async function converted() {
  exporting.value = true;
  try { await downloadFile('/measurement-xlsx/' + id); }
  catch (issue) { error.value = issue.message; }
  finally { exporting.value = false; }
}
async function download(kind) {
  try { await downloadFile('/records/' + id + '/' + kind); }
  catch (issue) { error.value = issue.message; }
}
</script>
<template>
  <section>
    <div class="page-head">
      <div><h1>{{ record?.sessionName ?? t('Хэмжилтийн дэлгэрэнгүй', 'Measurement detail') }}</h1><p v-if="record">{{ record.equipmentCode }} · {{ record.pointCode }} · {{ record.pointName }}</p></div>
      <RouterLink class="btn" to="/measurements"><ArrowLeft :size="16"/>{{ t('Жагсаалт', 'Measurement list') }}</RouterLink>
    </div>
    <div v-if="error" class="flash error" role="alert">{{ error }}</div>
    <div v-else-if="!record" class="panel empty">{{ t('Уншиж байна…', 'Loading…') }}</div>
    <div v-else class="grid-two">
      <article class="panel">
        <header class="panel-title"><h2>{{ t('Бичлэг', 'Record') }}</h2><StatusPill :state="record.qualityStatus"/></header>
        <div v-if="!active" class="flash warn">{{ stateName(record.management.state) }} · {{ t('Шинжилгээ хийхийн өмнө хэмжилтийг сэргээнэ үү.','Restore this measurement before starting a new analysis.') }}</div>
        <dl class="info-grid">
          <div v-if="record.management?.folder"><dt>{{ t('Хавтас','Folder') }}</dt><dd>{{ record.management.folder }}</dd></div>
          <div><dt>{{ t('Хэмжсэн цаг', 'Measured at') }}</dt><dd>{{ formatTime(record.measuredAt) }}</dd></div>
          <div><dt>{{ t('Түүвэрлэлтийн давтамж', 'Sample rate') }}</dt><dd>{{ record.sampleRate ? pretty(record.sampleRate, 3) + ' Hz' : '—' }}</dd></div>
          <div><dt>{{ t('Дээж', 'Samples') }}</dt><dd>{{ pretty(record.sampleCount) }}</dd></div>
          <div><dt>RPM</dt><dd>{{ pretty(record.rpm, 1) }}</dd></div>
          <div><dt>{{ t('Хувилбар', 'Input revision') }}</dt><dd>v{{ record.version }}</dd></div>
          <div><dt>{{ t('Лавлах гол', 'Reference shaft') }}</dt><dd>{{ record.shaftName }}</dd></div>
        </dl>
        <div class="table-scroll"><table><thead><tr><th>{{ t('Суваг', 'Channel') }}</th><th>{{ t('Чиглэл', 'Axis') }}</th><th>{{ t('Нэгж', 'Unit') }}</th></tr></thead><tbody>
          <tr v-for="c in record.channels" :key="c.id"><td>{{ c.name }}</td><td>{{ c.axis }}</td><td>{{ c.unit }}</td></tr>
        </tbody></table></div>
        <div v-for="flag in record.flags" :key="flag.code + (flag.channelRef ?? '')" class="flash warn" style="margin-top:10px">
          {{ issueText(flag) }} <span v-if="flag.row">· {{ t('мөр', 'row') }} {{ flag.row }}</span>
        </div>
        <details v-if="historyRows.length" class="stack compact">
          <summary>{{ t('Хэмжилт ба ангиллын өөрчлөлтийн түүх', 'Measurement and classification history') }}</summary>
          <div v-for="item in historyRows" :key="item.id" class="job-row">
            <span><strong>{{ eventText(item) }}</strong>
              <small>v{{ item.revision }} · {{ formatTime(item.createdAt) }} · {{ item.actor }}</small><p v-if="item.reason">{{ item.reason }}</p></span>
          </div>
          <button v-if="historyCursor" class="btn small" @click="moreHistory">{{ t('Өмнөх өөрчлөлтүүд','Earlier changes') }}</button>
        </details>
        <RouterLink v-if="active" class="btn primary" style="margin-top:12px" :to="{ path: '/analysis', query: { records: id } }"><Activity :size="16"/>{{ t('Шинжилгээнд нээх', 'Open in analysis') }}</RouterLink>
      </article>
      <aside class="panel stack">
        <h2>{{ t('Эх файл ба мета-өгөгдөл', 'Source and metadata') }}</h2>
        <strong>{{ record.filename }}<template v-if="record.sheet"> · {{ record.sheet }}</template></strong>
        <p v-if="record.sourcePath && record.sourcePath !== record.filename" class="muted">{{ record.sourcePath }}</p>
        <RouterLink v-if="record.manifest?.iot?.registration" class="link" :to="{path:'/iot',query:{device:record.manifest.iot.registration,packet:record.manifest.iot.packetId}}">IoT · {{ record.manifest.iot.deviceId }} · {{ record.manifest.iot.messageId }}</RouterLink>
        <div v-if="record.manifest?.iot" class="muted">
          <p v-if="record.manifest.iot.band">{{ t('Мэдрэгчийн хэмжсэн зурвас','Sensor measurement band') }} · {{ record.manifest.iot.band.join('–') }} Hz</p>
          <p v-if="record.rpm!=null">{{ t('Хэмжсэн хурд','Measured speed') }} · {{ record.rpm }} RPM · {{ record.rpmSource }}</p>
        </div>
        <div><span class="label">SHA-256</span><p class="mono">{{ record.sourceSha256 }}</p></div>
        <div v-if="record.calibration">
          <span class="label">{{ t('Бүртгэлтэй калибровк', 'Registered calibration') }}</span>
          <p>{{ record.calibration.sensorId }} · {{ record.calibration.number }}</p>
          <small>{{ record.calibration.min }} – {{ record.calibration.max }} {{ record.calibration.unit }}</small>
        </div>
        <button class="btn" @click="download('original')"><Download :size="15"/>{{ t('Эх файл татах', 'Download source file') }}</button>
        <button v-if="record.originalSource" class="btn" @click="download('imported')"><Download :size="15"/>{{ t('Зурагласан CSV татах', 'Download mapped CSV') }}</button>
        <button v-if="record.sourceArchive" class="btn" @click="download('archive')"><Download :size="15"/>{{ t('Эх архив татах', 'Download source archive') }}</button>
        <button v-if="record.speedSource" class="btn" @click="download('speed')"><Download :size="15"/>{{ t('RPM эх файл татах', 'Download RPM source') }}</button>
        <button v-for="attached in record.attachments || []" :key="attached.sha256" class="btn" @click="download('attachment/' + attached.sha256)"><Download :size="15"/>{{ attached.name }}</button>
        <button v-if="record.allowedAnalyses.some(method=>['fft','spectrum','imported_psd','trend'].includes(method))" class="btn" :disabled="exporting" @click="converted"><Download :size="15"/>{{ t('Хөрвүүлсэн Excel татах', 'Download converted Excel') }}</button>
        <button class="btn" @click="download('metadata')"><Download :size="15"/>metadata.csv</button>
        <RouterLink v-if="active && may('operator')" class="btn" :to="{ path: '/import', query: { revision: id } }"><Pencil :size="15"/>{{ t('Мета-өгөгдөл засах', 'Revise metadata') }}</RouterLink>
      </aside>
    </div>
  </section>
</template>
