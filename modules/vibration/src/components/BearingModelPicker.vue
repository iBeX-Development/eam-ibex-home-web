<script setup>
import { computed, ref } from 'vue';
import { pretty, t } from '../client.js';

const props = defineProps({
  items: { type: Array, required: true }, disabled: Boolean, loading: Boolean,
});
const model = defineModel({ type: String, required: true });
const brand = ref('');
const query = ref('');
const normalize = value => value.toLocaleLowerCase().trim().replace(/\s+/g, ' ');
const label = item => [item.brand + ' ' + item.model,
  !item.bundled && t('Импортолсон', 'Imported') + ' v' + item.version,
  !item.bundled && (item.source || item.filename)].filter(Boolean).join(' · ');
const brands = computed(() => [...new Set(props.items.map(item => item.brand))].sort());
const matches = computed(() => {
  const needle = normalize(query.value);
  const records = props.items.filter(item => (!brand.value || item.brand === brand.value)
    && (!needle || normalize(item.model).includes(needle) || normalize(item.brand + ' ' + item.model).includes(needle)));
  if (!needle) return records;
  const exact = item => [normalize(item.model), normalize(item.brand + ' ' + item.model)].includes(needle);
  return [...records.filter(exact), ...records.filter(item => !exact(item))];
});
const options = computed(() => {
  const results = matches.value.slice(0, 60);
  const selected = props.items.find(item => item.id === model.value);
  return selected && !results.some(item => item.id === selected.id) ? [...results, selected] : results;
});
</script>

<template>
  <div class="v47-catalogue-picker">
    <div class="v47-catalogue-fields">
      <label class="field"><span>{{ t('Холхивчны брэнд', 'Bearing brand') }}</span>
        <select v-model="brand" :disabled="disabled || loading">
          <option value="">{{ t('Бүх брэнд', 'All brands') }}</option>
          <option v-for="entry in brands" :key="entry" :value="entry">{{ entry }}</option>
        </select>
      </label>
      <label class="field"><span>{{ t('Бүтэн загвар хайх', 'Search model designation') }}</span>
        <input v-model="query" type="search" :disabled="disabled || loading" :placeholder="t('Жишээ нь 6211', 'Example 6211')">
      </label>
      <label class="field"><span>{{ t('Загвар сонгох', 'Choose model') }}</span>
        <select v-model="model" :disabled="disabled || loading">
          <option value="">{{ t('Загвараа сонгоно уу', 'Select a model') }}</option>
          <option v-for="item in options" :key="item.id" :value="item.id">{{ label(item) }}</option>
        </select>
      </label>
    </div>
    <p v-if="matches.length > 60" class="muted v47-catalogue-note" role="status">
      {{ t(pretty(matches.length) + ' бүртгэлээс эхний 60 харагдаж байна. Бүтэн загварын дугаараар хайна уу.',
        'Showing the first 60 of ' + pretty(matches.length) + ' results. Search by the full model designation.') }}
    </p>
    <p v-else-if="!loading && !matches.length && query" class="muted v47-catalogue-note" role="status">
      {{ t('Хайлтад тохирох загвар олдсонгүй.', 'No models match this search.') }}
    </p>
  </div>
</template>

<style src="../v47-catalogue.css"></style>
