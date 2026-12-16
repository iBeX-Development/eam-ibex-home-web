<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { BrainCircuit } from '@lucide/vue';
import ApprovedModel from '../components/ApprovedModel.vue';
import { api, formatTime, t } from '../client.js';
import AiReportAssistant from '../components/AiReportAssistant.vue';

const route = useRoute();
const router = useRouter();
const analysis = computed(() => typeof route.query.analysis === 'string' ? route.query.analysis : '');
const inContext = ref(false);
const options = ref([]);
const decisionIds = ref([]);
const filter = ref('');
const cursor = ref(null);
const loading = ref(false);
const openingReport = ref(false);
const error = ref('');
let request = 0;

const chosen = computed(() => options.value.filter(item => decisionIds.value.includes(item.id)));
const analysisIds = computed(() => [...new Set(chosen.value.flatMap(item => item.analysisIds))]);
const evidenceCount = computed(() => new Set(chosen.value.flatMap(item => item.evidenceIds)).size);
const reviewTarget = computed(() => ({ path: '/reviews', query: inContext.value ? { analysis: analysis.value } : {} }));

async function load({ append = false, preselect = false } = {}) {
  const generation = ++request;
  loading.value = true;
  error.value = '';
  try {
    const params = new URLSearchParams({ search: filter.value.trim(), limit: '20' });
    if (inContext.value) params.set('analysis', analysis.value);
    if (append && cursor.value) params.set('cursor', cursor.value);
    const response = await api('/reports/approval-options?' + params);
    if (generation !== request) return;
    const retained = append ? options.value : chosen.value;
    options.value = [...new Map([...retained, ...response.items].map(item => [item.id, item])).values()];
    cursor.value = response.nextCursor;
    if (preselect) {
      const matching = response.items.find(item => item.analysisIds.length === 1 && item.analysisIds[0] === analysis.value);
      decisionIds.value = matching ? [matching.id] : [];
    }
  } catch (issue) {
    if (generation === request) error.value = issue.message;
  } finally {
    if (generation === request) loading.value = false;
  }
}

watch(analysis, id => {
  inContext.value = Boolean(id);
  decisionIds.value = [];
  options.value = [];
  filter.value = '';
  cursor.value = null;
  void load({ preselect: Boolean(id) });
}, { immediate: true });

function showAll() {
  inContext.value = false;
  filter.value = '';
  void load();
}

async function addToConclusion(draft) {
  if (openingReport.value) return;
  openingReport.value = true;
  error.value = '';
  try {
    const failed = await router.push({ path: '/reports', state: { ibexAiConclusion: draft } });
    if (failed) error.value = t('Дүгнэлтийн нооргийг нээж чадсангүй. Дахин оролдоно уу.', 'The report draft could not be opened. Try again.');
  } catch {
    error.value = t('Дүгнэлтийн нооргийг нээж чадсангүй. Дахин оролдоно уу.', 'The report draft could not be opened. Try again.');
  } finally {
    openingReport.value = false;
  }
}
</script>

<template>
  <section class="stack">
    <header class="page-head">
      <h1 class="row"><BrainCircuit :size="23" aria-hidden="true"/>{{ t('AI шинжилгээ', 'AI analysis') }}</h1>
    </header>
    <div v-if="error" class="flash error" role="alert">{{ error }}</div>
    <ApprovedModel/>
    <div class="ai-workspace">
      <section class="panel stack compact" aria-labelledby="ai-selection-title">
        <div class="row spread">
          <h2 id="ai-selection-title">{{ t('Баталсан шинжилгээ', 'Approved analyses') }}</h2>
          <button v-if="inContext" class="btn small" type="button" :disabled="loading" @click="showAll">
            {{ t('Бүх баталсан шинжилгээ', 'All approved analyses') }}
          </button>
        </div>
        <form class="row ai-search" role="search" @submit.prevent="load()">
          <label class="field">
            <span>{{ t('Батлах шийдвэр хайх', 'Search approvals') }}</span>
            <input v-model="filter" type="search">
          </label>
          <button class="btn small" :disabled="loading">{{ t('Хайх', 'Search') }}</button>
        </form>
        <p v-if="loading" class="muted" role="status">{{ t('Уншиж байна…', 'Loading…') }}</p>
        <template v-if="options.length">
          <fieldset class="stack compact">
            <legend>{{ t('Хамруулах шийдвэрүүд', 'Approvals to include') }}</legend>
            <label v-for="item in options" :key="item.id" class="check-label">
              <input v-model="decisionIds" type="checkbox" :value="item.id" :disabled="loading">
              <span>
                <strong>{{ item.sessions.filter(Boolean).join(' · ') || item.reason }}</strong>
                <small>{{ item.decisionReason || item.reason }} · {{ formatTime(item.createdAt) }}</small>
                <small>{{ item.analysisIds.length }} {{ t('шинжилгээ', 'analyses') }} · {{ item.evidenceIds.length }} {{ t('нотолгоо', 'evidence items') }}</small>
              </span>
            </label>
          </fieldset>
          <button v-if="cursor" type="button" class="btn small" :disabled="loading" @click="load({append: true})">
            {{ t('Дараагийн шийдвэрүүд', 'More approvals') }}
          </button>
          <p class="muted" aria-live="polite">
            {{ t('Сонгосон', 'Selected') }} · {{ analysisIds.length }} {{ t('шинжилгээ', 'analyses') }} · {{ evidenceCount }} {{ t('нотолгоо', 'evidence items') }}
          </p>
        </template>
        <div v-else-if="!loading && !error" class="stack compact">
          <p class="muted">{{ inContext
            ? t('Энэ шинжилгээнд тохирох хүчинтэй шийдвэр олдсонгүй.', 'No current approval matched this analysis.')
            : t('Хайсан хүрээнд хүчинтэй батлах шийдвэр олдсонгүй.', 'No current approval matched the selection.') }}</p>
          <RouterLink class="btn small" :to="reviewTarget">{{ t('Шинжээчийн хяналтад нээх', 'Open expert review') }}</RouterLink>
        </div>
      </section>
      <AiReportAssistant class="panel" standalone :analysis-ids="analysisIds" :decision-ids="decisionIds"
        :eligible="analysisIds.length > 0 && !loading" :remaining="5000" @attach="addToConclusion"/>
    </div>
  </section>
</template>

<style scoped>
.ai-workspace {
  display: grid;
  grid-template-columns: minmax(280px, 3fr) minmax(0, 5fr);
  align-items: start;
  gap: 14px;
}
.ai-workspace > * { min-width: 0; overflow-wrap: anywhere; }
.ai-search { align-items: flex-end; }
.ai-search .field { flex: 1 1 180px; }
.check-label { align-items: flex-start; }
.check-label small { display: block; color: var(--muted); }
@media (max-width: 1050px) { .ai-workspace { grid-template-columns: minmax(0, 1fr); } }
</style>
