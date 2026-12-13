<script setup>
import { useId } from 'vue';
import { t } from '../client.js';

defineProps({
  axis: { type: String, required: true },
  unit: { type: String, default: '' },
  error: { type: String, default: '' },
  applied: { type: Array, default: null },
  pointValue: { type: String, default: '' },
  upperFirst: Boolean,
});
const low = defineModel('low', { required: true });
const high = defineModel('high', { required: true });
const emit = defineEmits(['apply', 'reset']);
const errorId = useId();
</script>

<template>
  <details class="v47-axis-menu" :class="'v47-axis-menu-' + axis">
    <summary class="btn small v47-axis-trigger" :aria-label="axis.toUpperCase() + ' · ' + t('Тэнхлэгийн хязгаар', 'Axis limits')">{{ axis.toUpperCase() }}</summary>
    <form class="panel v47-axis" novalidate @submit.prevent="emit('apply')"
      :aria-label="axis.toUpperCase() + ' · ' + unit">
      <strong>{{ axis.toUpperCase() }} · {{ unit }}</strong>
      <label v-for="bound in upperFirst ? ['high', 'low'] : ['low', 'high']" :key="bound" class="field">
        <span>{{ bound === 'high' ? t('Дээд', 'Upper') : t('Доод', 'Lower') }}</span>
        <input v-if="bound === 'high'" v-model="high" class="control small" inputmode="decimal" autocomplete="off" spellcheck="false"
          :title="applied ? String(applied[1]) : undefined" :placeholder="t('Авто', 'Auto')"
          :aria-invalid="!!error" :aria-describedby="error ? errorId : undefined">
        <input v-else v-model="low" class="control small" inputmode="decimal" autocomplete="off" spellcheck="false"
          :title="applied ? String(applied[0]) : undefined" :placeholder="t('Авто', 'Auto')"
          :aria-invalid="!!error" :aria-describedby="error ? errorId : undefined">
      </label>
      <div class="v47-axis-actions">
        <button class="btn small" type="submit" :aria-label="axis.toUpperCase() + ' · ' + t('Хязгаар тохируулах', 'Apply limits')">{{ t('Тохируулах', 'Apply') }}</button>
        <button class="btn small" type="button" :aria-label="axis.toUpperCase() + ' · ' + t('Автомат масштаб', 'Auto scale')" @click="emit('reset')">{{ t('Авто', 'Auto') }}</button>
      </div>
      <small v-if="error" :id="errorId" class="v47-axis-error" role="alert">{{ error }}</small>
      <div v-if="pointValue" class="v47-axis-point">
        <span>{{ t('Цэгийн утга', 'Point value') }}</span>
        <strong>{{ pointValue }}</strong>
      </div>
    </form>
  </details>
</template>
