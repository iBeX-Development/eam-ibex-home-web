<script setup>
import { onMounted, ref } from 'vue';
import { ArrowRight, FileUp, Gauge, ListChecks, Waves } from '@lucide/vue';
import { api, formatTime, jobKind, may, t } from '../client.js';
import StatusPill from '../components/StatusPill.vue';

const records = ref([]);
const jobs = ref([]);
const totals = ref({ records: 0, active: 0, pending: 0 });
const error = ref('');
const busy = ref(true);
onMounted(async () => {
  try {
    const [r, j, figures] = await Promise.all([api('/records?limit=8&includeFolders=0'), api('/jobs?limit=7'), api('/overview')]);
    records.value = r.items;
    jobs.value = j.items;
    totals.value = figures;
  } catch (issue) { error.value = issue.message; } finally { busy.value = false; }
});
function jobLink(job) {
  if (job.type === 'ANALYSIS' && job.resultId) return '/analysis/' + job.resultId;
  if (job.type === 'IMPORT' && job.importId) return '/measurements/import?importId=' + job.importId;
  if (job.type === 'IMPORT' && job.resultId) return '/measurements/' + job.resultId;
  return job.type === 'EXPORT' ? '/reports' : job.type === 'ANALYSIS' ? '/analysis' : '/measurements';
}
</script>
<template>
  <section>
    <div class="page-head">
      <div><h1>{{ t('Тойм', 'Overview') }}</h1><p>{{ t('Хэмжилт, тооцоолол ба шинжээчийн хяналтын сүүлийн бүртгэлүүд.', 'Recent measurements, processing jobs and expert reviews.') }}</p></div>
      <RouterLink v-if="may('operator')" class="btn" to="/measurements/import"><FileUp :size="17"/>{{ t('Өөрийн CSV оруулах', 'Import your CSV') }}</RouterLink>
    </div>
    <div v-if="error" class="flash error" role="alert">{{ error }}</div>
    <article class="panel trial-entry">
      <div>
        <h2>{{ t('Жишиг CSV-ээр шинжилгээ эхлүүлэх', 'Start with the reference CSV') }}</h2>
        <p>{{ t('30 ба 60 Гц оргилтой жишиг хэмжилтийг импортлоод FFT/PSD, дүгнэлт хадгалах урсгалыг туршина уу.', 'Import a signal with 30 and 60 Hz peaks to test FFT, PSD and saving a report.') }}</p>
        <small>{{ t('Хэмжилт ба дүгнэлт энэ браузерт хадгалагдана.', 'Measurements and reports are saved in this browser.') }}</small>
      </div>
      <RouterLink class="btn primary" :to="{ path: '/measurements/import', query: { example: '1' } }">
        <FileUp :size="17"/>{{ t('Жишиг CSV-ээр турших', 'Try the reference CSV') }}
      </RouterLink>
    </article>
    <div class="grid-three">
      <RouterLink class="panel stat" to="/measurements">
        <div><h3>{{ t('Нийт хэмжилт', 'Total measurements') }}</h3><span class="stat-icon"><Waves :size="19"/></span></div>
        <span class="stat-value num">{{ busy ? '—' : totals.records }}</span>
        <span class="row muted">{{ t('Хэмжилтийн сан', 'Measurement library') }}<ArrowRight :size="14"/></span>
      </RouterLink>
      <RouterLink class="panel stat" to="/analysis">
        <div><h3>{{ t('Идэвхтэй ажил', 'Active jobs') }}</h3><span class="stat-icon"><Gauge :size="19"/></span></div>
        <span class="stat-value num">{{ busy ? '—' : totals.active }}</span>
        <span class="row muted">{{ t('Шинжилгээний ажлын байр', 'Analysis workspace') }}<ArrowRight :size="14"/></span>
      </RouterLink>
      <RouterLink class="panel stat" to="/reviews">
        <div><h3>{{ t('Хяналт хүлээж буй', 'Awaiting review') }}</h3><span class="stat-icon"><ListChecks :size="19"/></span></div>
        <span class="stat-value num">{{ busy ? '—' : totals.pending }}</span>
        <span class="row muted">{{ t('Шинжээчийн кейсүүд', 'Expert cases') }}<ArrowRight :size="14"/></span>
      </RouterLink>
    </div>
    <div class="grid-two">
      <article class="panel">
        <header class="panel-title"><h2>{{ t('Сүүлийн хэмжилт', 'Recent measurements') }}</h2><RouterLink to="/measurements" class="link">{{ t('Бүгд', 'View all') }}</RouterLink></header>
        <div v-if="!records.length" class="empty"><Waves :size="24"/><p>{{ busy ? t('Уншиж байна…', 'Loading…') : t('Эхний CSV хэмжилтээ оруулна уу.', 'Import the first CSV measurement.') }}</p></div>
        <div v-else class="table-scroll">
          <table><thead><tr><th>{{ t('Төхөөрөмж / цэг', 'Asset / point') }}</th><th>{{ t('Сесс', 'Session') }}</th><th>{{ t('Чанар', 'Quality') }}</th></tr></thead>
            <tbody><tr v-for="r in records.slice(0,8)" :key="r.id">
              <td><RouterLink class="link" :to="'/measurements/' + r.id">{{ r.equipmentCode }} · {{ r.pointCode }}</RouterLink><small>{{ formatTime(r.measuredAt) }}</small></td>
              <td>{{ r.sessionName }}</td><td><StatusPill :state="r.qualityStatus"/></td>
            </tr></tbody>
          </table>
        </div>
      </article>
      <article class="panel">
        <header class="panel-title"><h2>{{ t('Ажлын төлөв', 'Processing activity') }}</h2></header>
        <div v-if="!jobs.length" class="empty"><Gauge :size="24"/><p>{{ t('Ажил бүртгэгдээгүй байна.', 'No jobs registered.') }}</p></div>
        <div v-else class="job-list">
          <RouterLink v-for="job in jobs.slice(0,7)" :key="job.id" :to="jobLink(job)" class="job-row">
            <span><strong>{{ jobKind(job.type) }}</strong><small>{{ formatTime(job.updatedAt) }}</small></span><StatusPill :state="job.status"/>
          </RouterLink>
        </div>
      </article>
    </div>
  </section>
</template>
