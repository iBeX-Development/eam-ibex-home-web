<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { pretty, t } from '../client.js';

const props = defineProps({ matrix: { type: Object, required: true }, method: String, unit: String });
const canvas = ref(null);
const timeIndex = ref(0);
const frequencyIndex = ref(0);
const sample = computed(() => props.matrix.values[timeIndex.value * props.matrix.frequencies.length + frequencyIndex.value]);
const palette = [[21, 30, 53], [50, 76, 153], [43, 145, 182], [62, 174, 131], [250, 226, 129]];
function paint() {
  const { times, frequencies, values } = props.matrix;
  if (!canvas.value || !times.length || !frequencies.length) return;
  const width = canvas.value.width = times.length, height = canvas.value.height = frequencies.length;
  const context = canvas.value.getContext('2d');
  if (!context) return;
  const image = context.createImageData(width, height);
  const peak = values.reduce((max, value) => Math.max(max, value), 0);
  for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) {
    const value = values[x * height + y];
    const level = peak && value ? Math.max(0, (20 * Math.log10(value / peak) + 60) / 60) : 0;
    const index = Math.min(3, Math.floor(level * 4)), fraction = level * 4 - index;
    const offset = ((height - 1 - y) * width + x) * 4;
    for (let i = 0; i < 3; i++) image.data[offset + i] = palette[index][i] + fraction * (palette[index + 1][i] - palette[index][i]);
    image.data[offset + 3] = 255;
  }
  context.putImageData(image, 0, 0);
}
watch(() => props.matrix, async () => {
  timeIndex.value = Math.floor(props.matrix.times.length / 2);
  frequencyIndex.value = 0;
  await nextTick();
  paint();
}, { immediate: true });
</script>

<template>
  <div class="panel stack compact">
    <div class="row spread muted"><span>{{ t('Давтамж', 'Frequency') }} · {{ pretty(matrix.frequencies.at(-1)) }} Hz</span>
      <span>{{ method === 'cwt' ? t('Лог давтамжийн алхам', 'Log-spaced frequencies') : t('Hann цонх', 'Hann window') + ' · ' + matrix.settings.window }}</span>
    </div>
    <canvas ref="canvas" class="time-frequency-map" role="img"
      :aria-label="t('Цаг–давтамжийн зураг. Доорх сонголтоор тоон утгыг уншина.', 'Time–frequency map. Use the selectors below to read values.')"></canvas>
    <div class="row spread muted">
      <span>{{ pretty(matrix.frequencies[0]) }} Hz · {{ pretty(matrix.times[0]) }} s</span>
      <span>{{ t('Хугацаа', 'Time') }} · {{ pretty(matrix.times.at(-1)) }} s</span>
    </div>
    <small class="muted">{{ t('Өнгө нь тухайн зургийн оргилоос −60-аас 0 dB. Доорх утга нь бодит хэмжээсээр.', 'Colour shows −60 to 0 dB relative to this map’s peak. The readout uses the physical scale.') }}</small>
    <div class="row">
      <label class="field"><span>{{ t('Хугацаа', 'Time') }}</span><select v-model.number="timeIndex">
        <option v-for="(time,index) in matrix.times" :key="index" :value="index">{{ pretty(time, 5) }} s</option>
      </select></label>
      <label class="field"><span>{{ t('Давтамж', 'Frequency') }}</span><select v-model.number="frequencyIndex">
        <option v-for="(frequency,index) in matrix.frequencies" :key="index" :value="index">{{ pretty(frequency, 4) }} Hz</option>
      </select></label>
      <strong role="status" class="num">{{ pretty(sample, 9) }} {{ unit }}</strong>
    </div>
  </div>
</template>

<style scoped>
.time-frequency-map { display: block; width: 100%; min-height: 220px; height: clamp(220px, 37vh, 430px); image-rendering: pixelated; }
</style>
