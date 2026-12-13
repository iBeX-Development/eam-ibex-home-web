<script setup>
import { computed } from 'vue';
import { Plus, X } from '@lucide/vue';
import { t } from '../client.js';
import { SIGNAL_UNITS, TEXT_EXTENSIONS } from '../preview/import-tables.js';

const props = defineProps({ row: { type: Object, required: true }, pointAxis: { type: String, default: 'Radial' } });
const emit = defineEmits(['refresh']);
const mapping = computed(() => props.row.mapping);
const header = computed(() => props.row.header ?? []);
const columns = computed(() => Array.from({ length: header.value.length }, (_, index) => [index, header.value[index] ?? '']));
const units = computed(() => Object.keys(SIGNAL_UNITS).filter(unit => !['m/s^2', 'um'].includes(unit)
  && (mapping.value.kind === 'trend' || ['acceleration','velocity','displacement'].includes(SIGNAL_UNITS[unit][0]))));
const isTime = computed(() => ['waveform', 'trend', 'rpm'].includes(mapping.value.kind));
const isText = computed(() => TEXT_EXTENSIONS.includes(props.row.format));
const preview = computed(() => props.row.preview?.slice(mapping.value.layout === 'csv_no_header' ? 0 : mapping.value.layout === 'csv_two_headers' ? 2 : 1) ?? []);
const count = computed(() => mapping.value.kind === 'rpm' ? 1 : 8);

function available() {
  const blocked = new Set([mapping.value.xMode === 'implicit' ? null : mapping.value.timeColumn,
    mapping.value.speedColumn, ...mapping.value.channels.map(channel => channel.column)]);
  return columns.value.find(([i]) => !blocked.has(i));
}
function add() {
  const channel = available();
  if (channel) mapping.value.channels.push({ column: channel[0], name: channel[1], axis: props.pointAxis, unit: '' });
}
function changeKind() {
  if (['spectrum', 'psd', 'trend', 'rpm'].includes(mapping.value.kind)) mapping.value.xMode = 'column';
  if (mapping.value.kind === 'psd') mapping.value.amplitudeScale = 'density';
  if (mapping.value.kind === 'rpm') {
    mapping.value.channels = [{ column: mapping.value.speedColumn ?? available()?.[0] ?? null, unit: 'rpm', axis: '', name: 'RPM' }];
    mapping.value.speedColumn = null;
    props.row.include = false;
  } else if (mapping.value.kind === 'trend') {
    if (mapping.value.channels[0]?.unit === 'rpm') mapping.value.amplitudeScale = '';
  } else if (mapping.value.channels[0]?.unit === 'rpm') {
    mapping.value.channels[0].unit = '';
  }
}
function labelColumn(i, name) { return (i + 1) + ' · ' + (name || 'CH ' + (i + 1)); }
</script>

<template>
  <div class="stack compact">
    <div class="fields">
      <label class="field"><span>{{ t('Өгөгдлийн төрөл', 'Data type') }}</span>
        <select v-model="mapping.kind" @change="changeKind">
          <option value="waveform">{{ t('Хугацааны долгион', 'Time waveform') }}</option>
          <option value="spectrum">{{ t('Давтамжийн спектр', 'Frequency spectrum') }}</option>
          <option value="psd">PSD</option>
          <option value="trend">{{ t('Тренд / нийт үзүүлэлт', 'Trend / overall measurement') }}</option>
          <option value="rpm">{{ t('Хослох RPM цуваа', 'Companion RPM series') }}</option>
        </select>
      </label>
      <label class="field"><span>{{ t('Толгой мөр', 'Header rows') }}</span>
        <select v-model="mapping.layout" @change="emit('refresh')">
          <option value="csv_no_header">0</option><option value="csv_simple">1</option><option value="csv_two_headers">2</option>
        </select>
      </label>
      <label v-if="mapping.kind === 'waveform'" class="field"><span>{{ t('Цагийн суурь', 'Timebase') }}</span>
        <select v-model="mapping.xMode">
          <option value="column">{{ t('Хугацааны багана', 'Time column') }}</option>
          <option value="index">{{ t('Дээжийн индекс + Fs', 'Sample index + Fs') }}</option>
          <option value="implicit">{{ t('Мөрийн индекс + Fs', 'Row index + Fs') }}</option>
        </select>
      </label>
      <label v-if="mapping.xMode !== 'implicit'" class="field"><span>{{ isTime ? t('Хугацаа / индексийн багана', 'Time / index column') : t('Давтамжийн багана', 'Frequency column') }}</span>
        <select v-model="mapping.timeColumn">
          <option :value="null">—</option><option v-for="[i,name] in columns" :key="i" :value="i">{{ labelColumn(i,name) }}</option>
        </select>
      </label>
      <label v-if="isTime && mapping.xMode === 'column'" class="field"><span>{{ t('Хугацааны нэгж', 'Time unit') }}</span>
        <select v-model="mapping.timeUnit" data-mapping="time-unit"><option>s</option><option>ms</option><option v-if="row.format==='lvm'" value="epoch">UTC epoch · s</option><option value="iso">ISO 8601</option><option v-if="row.format==='xlsx'" value="excel">{{ t('Excel огноо / цаг', 'Excel date / time') }}</option><option v-if="row.format==='xlsx'" value="excel1904">Excel 1904</option></select>
      </label>
      <label v-if="isTime && mapping.timeUnit === 'iso'" class="field"><span>{{ t('Эхийн UTC зөрүү', 'Source UTC offset') }}</span><input v-model.trim="mapping.timezone" placeholder="+08:00" maxlength="6"></label>
      <label v-if="!isTime" class="field"><span>{{ t('Давтамжийн нэгж', 'Frequency unit') }}</span><select v-model="mapping.frequencyUnit"><option>Hz</option><option>kHz</option></select></label>
      <label v-if="mapping.kind==='psd'" class="field"><span>{{ t('PSD нягтын нэгж', 'PSD density denominator') }}</span><select v-model="mapping.densityBasis"><option>Hz</option><option>kHz</option></select></label>
      <label v-if="mapping.kind==='spectrum' || mapping.kind==='trend'" class="field"><span>{{ t('Амплитудын масштаб', 'Amplitude scale') }}</span>
        <select v-model="mapping.amplitudeScale" data-mapping="scale"><option value="">—</option><option>peak</option><option>RMS</option><option>peak-to-peak</option></select>
      </label>
      <label v-if="mapping.kind==='waveform'" class="field"><span>Fs · Hz</span><input v-model.number="mapping.declaredRateHz" data-mapping="rate" type="number" min="0.05" max="1000000" step="any" :placeholder="t('Хугацаанаас тооцох', 'Infer from timestamps')"></label>
      <label v-if="isText" class="field"><span>{{ t('Тусгаарлагч', 'Delimiter') }}</span>
        <select v-model="mapping.delimiter" @change="mapping.delimiter===',' && (mapping.decimalMark='.'); emit('refresh')">
          <option value=",">{{ t('Таслал', 'Comma') }}</option><option value=";">{{ t('Цэг таслал', 'Semicolon') }}</option>
          <option :value="'\t'">{{ t('Таб', 'Tab') }}</option><option value="space">{{ t('Зай', 'Whitespace') }}</option><option value="fixed">{{ t('Тогтсон өргөн', 'Fixed width') }}</option>
        </select>
      </label>
      <label v-if="isText && mapping.delimiter==='fixed'" class="field"><span>{{ t('Багануудын өргөн', 'Column widths') }}</span>
        <input :value="mapping.widths?.join(', ')" placeholder="16, 18, 18" @change="mapping.widths=$event.target.value.split(',').map(Number); emit('refresh')">
      </label>
      <label v-if="isText" class="field"><span>{{ t('Аравтын тэмдэг', 'Decimal mark') }}</span>
        <select v-model="mapping.decimalMark"><option>.</option><option v-if="mapping.delimiter!==','">,</option></select>
      </label>
    </div>
    <div v-for="(channel,i) in mapping.channels" :key="i" class="series-row">
      <div class="row spread">
        <strong>{{ mapping.kind==='rpm' ? 'RPM' : t('Дохионы суваг', 'Signal channel') + ' ' + (i + 1) }}</strong>
        <button v-if="mapping.channels.length>1" class="btn small icon-only" :aria-label="t('Суваг хасах', 'Remove channel')" @click="mapping.channels.splice(i,1)"><X :size="15"/></button>
      </div>
      <div class="fields three">
        <label class="field"><span>{{ t('Багана', 'Column') }}</span>
          <select v-model="channel.column"
            @change="channel.name = header[channel.column] ?? ''">
            <option :value="null">—</option>
            <option v-for="[j,name] in columns" :key="j" :value="j">{{ labelColumn(j,name) }}</option>
          </select>
        </label>
        <label v-if="mapping.kind!=='rpm'" class="field"><span>{{ t('Чиглэл', 'Axis') }}</span>
          <select v-model="channel.axis"><option value="">{{ pointAxis }}</option><option>Radial</option><option>Axial</option><option>Tangential</option><option>X</option><option>Y</option><option>Z</option></select>
        </label>
        <label v-if="mapping.kind!=='rpm'" class="field"><span>{{ t('Физик нэгж', 'Physical unit') }}</span>
          <select v-model="channel.unit" data-mapping="unit" :data-column="channel.column + 1"><option value="">—</option><option v-for="unit in units" :key="unit">{{ unit }}</option></select>
        </label>
      </div>
      <div v-if="mapping.requiresCalibration" class="fields">
        <label class="field"><span>{{ t('Калибровкын үржүүлэгч', 'Calibration gain') }}</span><input v-model.number="channel.gain" type="number" step="any"></label>
        <label class="field"><span>{{ t('Калибровкын шилжилт', 'Calibration offset') }}</span><input v-model.number="channel.offset" type="number" step="any" placeholder="0"></label>
      </div>
    </div>
    <button v-if="mapping.channels.length<count && available()" class="btn small import-compact-button" @click="add"><Plus :size="15"/>{{ t('Суваг нэмэх', 'Add channel') }}</button>
    <label v-if="mapping.requiresCalibration" class="field"><span>{{ t('Калибровкийн лавлагаа', 'Calibration reference') }}</span><input v-model.trim="mapping.calibrationRef" maxlength="160"></label>
    <div v-if="mapping.kind==='waveform'" class="fields">
      <label class="field"><span>{{ t('RPM багана', 'RPM column') }}</span>
        <select v-model="mapping.speedColumn"><option :value="null">—</option><option v-for="[i,name] in columns" :key="i" :value="i">{{ labelColumn(i,name) }}</option></select>
      </label>
      <label class="field"><span>{{ t('Хэмжсэн RPM', 'Measured RPM') }}</span><input v-model.number="mapping.rpm" type="number" min="1" step="any" :disabled="mapping.speedColumn != null || !!row.speedId"></label>
    </div>
    <details>
      <summary>{{ t('Унших мөрийн муж', 'Source row range') }}</summary>
      <div class="fields">
        <label class="field"><span>{{ t('Эхний мөр', 'First row') }}</span><input v-model.number="mapping.firstRow" type="number" min="1" placeholder="1" @change="emit('refresh')"></label>
        <label class="field"><span>{{ t('Сүүлчийн мөр', 'Last row') }}</span><input v-model.number="mapping.lastRow" type="number" min="1" :placeholder="t('Файлын төгсгөл', 'End of file')" @change="emit('refresh')"></label>
      </div>
    </details>
    <div v-if="preview.length" class="table-scroll">
      <table class="import-preview">
        <thead><tr><th>#</th><th v-for="[i,name] in columns" :key="i">{{ name || i+1 }}</th></tr></thead>
        <tbody><tr v-for="line in preview" :key="line.row"><td>{{ line.row }}</td><td v-for="[i] in columns" :key="i">{{ line.fields[i] }}</td></tr></tbody>
      </table>
    </div>
  </div>
</template>
