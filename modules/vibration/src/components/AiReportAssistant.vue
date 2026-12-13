<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { BrainCircuit } from '@lucide/vue';
import { api, formatTime, prefs, t } from '../client.js';
import { aiEvidenceText, aiHeadings, aiScopeHash, buildAiDraft } from '../preview/report-ai.js';
import { aiMessage, aiRequest } from '../ai-client.js';

const props = defineProps({
  analysisIds: { type: Array, required: true }, decisionIds: { type: Array, required: true },
  eligible: Boolean, attached: Boolean, remaining: { type: Number, required: true }, standalone: Boolean,
});
const emit = defineEmits(['attach']);
const config = ref(null);
const available = ref(false);
const connectionReady = computed(() => available.value && config.value && !config.value.needsKey);
const loading = ref(true);
const running = ref(false);
const result = ref(null);
const references = ref([]);
const issue = ref(null);
const setupController = new AbortController();
let request;
const indexed = computed(() => new Map(references.value.map(row => [row.ref, row])));
const scope = computed(() => JSON.stringify([props.analysisIds, props.decisionIds, props.eligible, prefs.lang]));
const headings = computed(() => aiHeadings(prefs.lang));

async function load() {
  loading.value = true;
  issue.value = null;
  try {
    const status = await aiRequest('settings/status', {}, setupController.signal);
    config.value = status.config;
    available.value = status.available;
  } catch (error) { if (!setupController.signal.aborted) issue.value = error; }
  finally { loading.value = false; }
}
onMounted(load);
onBeforeUnmount(() => { setupController.abort(); request?.abort(); });
watch(scope, () => {
  request?.abort();
  running.value = false;
  result.value = null;
  references.value = [];
  issue.value = null;
}, { flush: 'sync' });

async function run() {
  if (!props.eligible || !connectionReady.value || running.value || loading.value) return;
  const controller = new AbortController();
  request = controller;
  running.value = true;
  result.value = null;
  references.value = [];
  issue.value = null;
  try {
    const prepared = await api('/reports/ai-evidence', { method: 'POST', body: {
      analysisIds: props.analysisIds, decisionIds: props.decisionIds,
    } });
    if (controller.signal.aborted) return;
    const scopeHash = await aiScopeHash(props.analysisIds, props.decisionIds);
    if (controller.signal.aborted) return;
    const interpretation = await aiRequest('interpret', {
      lang: prefs.lang, revision: config.value.revision, requestId: crypto.randomUUID(), channels: prepared.channels, scopeHash,
    }, controller.signal);
    if (controller.signal.aborted) return;
    references.value = prepared.references;
    result.value = interpretation;
  } catch (error) { if (!controller.signal.aborted) issue.value = error; }
  finally { if (request === controller) running.value = false; }
}

const evidenceText = row => aiEvidenceText(row, prefs.lang);
const draft = computed(() => result.value
  ? buildAiDraft(result.value, references.value, props.analysisIds, props.decisionIds) : null);

function attachment() {
  if (draft.value?.draftText.length <= props.remaining && props.eligible) emit('attach', draft.value);
}
</script>

<template>
  <section class="ai-report stack compact" aria-labelledby="report-ai-title">
    <div class="row spread">
      <h3 id="report-ai-title" class="row">
        <BrainCircuit v-if="!standalone" :size="16" aria-hidden="true"/>
        {{ standalone ? t('LLM ба үр дүн', 'LLM and results') : t('AI шинжилгээ', 'AI interpretation') }}
      </h3>
      <span v-if="config && !config.needsKey" class="muted">{{ config.providerName }} · {{ config.model }}</span>
    </div>
    <p v-if="loading" class="muted">{{ t('AI тохиргоог уншиж байна…', 'Reading AI settings…') }}</p>
    <div v-if="issue" class="flash error" role="alert">
      {{ issue.code === 'APPROVAL_EVIDENCE_REQUIRED' ? issue.message : aiMessage(issue) }}
    </div>
    <button v-if="issue && (!config || issue.code === 'AI_SETTINGS_CHANGED')" class="btn small" type="button" :disabled="loading" @click="load">
      {{ t('Тохиргоог дахин унших', 'Reload AI settings') }}
    </button>
    <p v-if="!loading && !available && !issue" class="muted">{{ t('AI тохиргооны хадгалалт түр боломжгүй байна.', 'AI settings storage is currently unavailable.') }}</p>
    <p v-if="!loading && available && !connectionReady" class="flash warn" role="status">
      {{ t('LLM холболт тохируулаагүй байна. Тохиргоо → AI ба LLM хэсэгт холболтоо тохируулна уу.',
        'No LLM connection is configured. Set up the connection under Settings → AI & LLM.') }}
    </p>
    <template v-if="connectionReady">
      <p v-if="eligible" class="muted">{{ t('Сонгосон батлах шийдвэрийн тоон нотолгоог идэвхтэй үйлчилгээ рүү илгээнэ.', 'Numerical evidence from the selected approvals will be sent to the active provider.') }}</p>
      <p v-else-if="!standalone" class="muted">{{ t('Тайланд хамруулах хүчинтэй батлах шийдвэрүүдийг сонгоно уу.', 'Select the current approvals to include in the report.') }}</p>
    </template>
    <div class="row">
      <button type="button" class="btn" :class="{ primary: standalone }" :disabled="!connectionReady || !eligible || running || loading" @click="run">
        {{ running ? t('AI шинжилж байна…', 'Interpreting…') : t('AI шинжилгээ ажиллуулах', 'Run AI analysis') }}
      </button>
    </div>
    <div v-if="result" class="stack compact" aria-live="polite">
      <p class="muted">{{ result.providerName }} · {{ result.model }} · {{ formatTime(result.createdAt) }} · {{ result.evidenceCount }} {{ t('нотолгоо', 'evidence items') }}</p>
      <h4>{{ headings[0] }}</h4>
      <ul class="ai-observations">
        <li v-for="(item, index) in result.observations" :key="index">
          <p>{{ item.text }}</p>
          <div v-for="ref in item.refs" :key="ref" class="row ai-proof">
            <RouterLink class="link" :to="'/analysis/' + indexed.get(ref).analysisId">{{ ref }} · {{ evidenceText(indexed.get(ref)) }}</RouterLink>
            <RouterLink v-if="indexed.get(ref).recordId" class="link" :to="'/measurements/' + indexed.get(ref).recordId">{{ t('Хэмжилт', 'Measurement') }}</RouterLink>
          </div>
        </li>
      </ul>
      <template v-for="(items, index) in [result.limitations, result.nextChecks]" :key="index">
        <template v-if="items.length">
          <h4>{{ headings[index + 1] }}</h4>
          <ul class="ai-observations"><li v-for="(item, itemIndex) in items" :key="itemIndex">{{ item }}</li></ul>
        </template>
      </template>
      <div class="row">
        <button type="button" class="btn primary" :disabled="draft.draftText.length > remaining" @click="attachment">
          {{ attached ? t('Дүгнэлт дэх AI саналыг шинэчлэх', 'Replace the attached suggestion') : t('Дүгнэлтэд нэмэх', 'Add to conclusion') }}
        </button>
        <small v-if="draft.draftText.length > remaining" class="muted">{{ t('Дүгнэлтийн нийт урт 5,000 тэмдэгтээс хэтэрнэ.', 'The combined conclusion would exceed 5,000 characters.') }}</small>
      </div>
    </div>
  </section>
</template>

<style scoped>
.ai-report { border: 1px solid var(--line); border-radius: 10px; padding: 14px; }
.ai-observations { margin: 0; padding-inline-start: 22px; }
.ai-observations li + li { margin-block-start: 6px; }
.ai-proof { font-size: .875em; margin-block-start: 4px; overflow-wrap: anywhere; }
</style>
