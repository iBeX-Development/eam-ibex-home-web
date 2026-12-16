<script setup>
import { computed, onMounted, ref } from 'vue';
import ApprovedModel from '../components/ApprovedModel.vue';
import { api, may, formatTime, operatingModeLabel, pretty, profileLabel, t } from '../client.js';
import IotOverview from '../components/IotOverview.vue';
import SpectrumPlot from '../components/SpectrumPlot.vue';

const points = ref([]);
const selected = ref('');
const error = ref('');
const loading = ref(true);
const provenance = row => [
  row.source === 'synthetic' ? t('Жишиг өгөгдөл', 'Synthetic reference')
    : row.source === 'dataset' ? t('Датасет', 'Dataset') : t('Хэмжилтийн импорт', 'Measurement import'),
  row.datasetId, row.datasetVersion,
].filter(Boolean).join(' · ');
const context = row => [
  row.channelLabel, provenance(row), profileLabel(row.profileId, row.profile), operatingModeLabel(row.regime) ?? t('Горим дутуу', 'Mode unavailable'), row.load ?? t('Ачаалал дутуу', 'Load unavailable'),
  row.rpm == null ? t('RPM дутуу', 'RPM unavailable') : pretty(row.rpm, 4) + ' RPM',
  row.sensor, row.calibrationRef
    ? t('Калибровк', 'Calibration') + ' ' + row.calibrationRef + (row.calibrationVerified ? '' : ' · ' + t('баталгаажаагүй', 'unverified'))
    : t('Калибровк дутуу', 'Calibration unavailable'), row.sampleRate ? pretty(row.sampleRate, 2) + ' Hz' : null,
  row.window ? row.window.join(' / ') : t('Бүтэн цуваа', 'Full recording'), row.method?.toUpperCase(),
].filter(Boolean).join(' · ');
const options = computed(() => [...new Map(points.value.map(row => [row.group, context(row)]))]);
const data = computed(() => points.value.filter(row => row.group === selected.value));
const traces = computed(() => data.value.length ? [{
  type: 'scatter', mode: 'lines+markers', name: context(data.value[0]),
  x: data.value.map(row => row.time), y: data.value.map(row => row.value),
}] : []);
onMounted(async () => {
  try {
    points.value = (await api('/monitoring/history')).items;
    selected.value = options.value[0]?.[0] ?? '';
  } catch (issue) { error.value = issue.message; } finally { loading.value = false; }
});
</script>
<template>
  <section class="stack">
    <div class="page-head"><div><h1>{{ t('Мониторинг', 'Monitoring') }}</h1>
      <p>{{ t('Welch PSD-ийн дундаж хассан RMS ба импортолсон PSD-ийн RMS-ийг хэмжилтийн хугацаагаар харуулна.', 'Trend mean-removed Welch PSD RMS and imported PSD RMS by measurement time.') }}</p></div></div>
    <ApprovedModel v-if="may('analyst')" monitoring/>
    <IotOverview/>
    <div v-if="error" class="flash error" role="alert">{{ error }}</div>
    <article class="panel stack">
      <h2>{{ t('Импортолсон хэмжилтийн тренд', 'Imported measurements trend') }}</h2>
      <label v-if="options.length" class="field"><span>{{ t('Төхөөрөмж, цэг, суваг', 'Equipment, point, channel') }}</span>
        <select v-model="selected"><option v-for="[id, label] in options" :key="id" :value="id">{{ label }}</option></select></label>
      <SpectrumPlot v-if="data.length" :traces="traces" :x-title="t('Хэмжсэн цаг · UTC', 'Measured at · UTC')" :y-title="'RMS · ' + data[0].unit" axis-type="date" :view-key="selected"/>
      <div v-else-if="!error" class="empty">{{ loading ? t('Уншиж байна…', 'Loading…') : t('PSD шинжилгээ хадгалахад тренд гарна.', 'Save a PSD analysis to show its trend.') }}</div>
      <div v-if="data.length" class="table-scroll">
        <p class="muted">{{ context(data[0]) }}</p>
        <table>
        <thead><tr><th>{{ t('Хэмжсэн цаг', 'Measured at') }}</th><th>{{ t('Сесс', 'Session') }}</th><th>{{ t('Эх сурвалж', 'Source') }}</th><th>RMS</th></tr></thead>
        <tbody><tr v-for="row in data" :key="row.recordId">
          <td>{{ formatTime(row.time) }}</td><td><RouterLink class="link" :to="'/analysis/' + row.analysisId">{{ row.session }}</RouterLink></td><td>{{ provenance(row) }}</td><td>{{ pretty(row.value, 8) }} {{ row.unit }}</td>
        </tr></tbody>
      </table></div>
    </article>
  </section>
</template>
