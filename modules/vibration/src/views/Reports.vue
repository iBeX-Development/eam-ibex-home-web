<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ArrowLeft, ArrowRight, Download, FileCheck, FileChartColumn } from '@lucide/vue';
import { api, downloadFile, formatTime, may, metricLabel, profileLabel, prefs, pretty, t, waitJob } from '../client.js';
import { applicableEvidence, assessmentStates, isConformance } from '../preview/standard-assessment.js';
import { sameIds } from '../preview/report-ai.js';
import StatusPill from '../components/StatusPill.vue';
import AiReportAssistant from '../components/AiReportAssistant.vue';

const route = useRoute();
const router = useRouter();
const id = route.params.id;
const reports = ref([]);
const filter = ref('');
const nextCursor = ref(null);
const approvalOptions = ref([]);
const approvalIds = ref([]);
const approvalSearch = ref('');
const approvalCursor = ref(null);
const current = ref(null);
const error = ref('');
const loading = ref(true);
const pending = ref(false);
const exporting = ref('');
const exportItem = ref(null);
const compose = ref(false);
const title = ref('');
const conclusion = ref('');
const aiDraft = ref(null);
const discardedAi = ref(false);
const standard = ref(null);
const references = ref([]);
const chosenApprovals = computed(() => approvalOptions.value.filter(item => approvalIds.value.includes(item.id)));
const chosenAnalyses = computed(() => [...new Set(chosenApprovals.value.flatMap(item => item.analysisIds))]);
const approvalsComplete = computed(() => chosenAnalyses.value.length > 0 && (!id ||
  current.value?.analysisIds.every(runId => chosenAnalyses.value.includes(runId))));
const reportAnalysisIds = computed(() => current.value?.analysisIds ?? chosenAnalyses.value);
const remaining = computed(() => 5000 - conclusion.value.trim().length - (conclusion.value.trim() ? 2 : 0));
const conclusionReady = computed(() => aiDraft.value ? aiDraft.value.draftText.length <= remaining.value : !!conclusion.value.trim());
function attachAi(draft) {
  if (approvalsComplete.value && sameIds(draft.analysisIds, reportAnalysisIds.value) && sameIds(draft.decisionIds, approvalIds.value)) {
    aiDraft.value = draft;
    discardedAi.value = false;
  }
}
watch(approvalIds, () => {
  if (aiDraft.value && !sameIds(aiDraft.value.decisionIds, approvalIds.value)) {
    detachAi();
    discardedAi.value = true;
  }
}, { flush: 'sync', deep: true });
function pickStandard() {
  standard.value.evidenceIds = [];
  const reference = references.value.find(item => item.id === standard.value.referenceId);
  if (!reference) return;
  standard.value.source = [reference.code, reference.edition, reference.title].join(' · ').slice(0,180);
  standard.value.clause = reference.clause.slice(0,100);
  standard.value.scope = [reference.equipment, reference.regime, reference.metric, reference.unit, reference.band].filter(Boolean).join(' · ').slice(0,400);
}
onMounted(async () => { try { references.value = (await api('/standards?status=active')).items; } catch (issue) { error.value = issue.message; } });
const snapshot = computed(() => current.value?.snapshot);
const defaultStandard = () => ({source:'', clause:'', scope:'', comparison:'', outcome:'not_assessed', evidenceIds:[]});
const eligible = computed(() => {
  const reference = references.value.find(item => item.id === standard.value?.referenceId);
  const reviewedIds = new Set((compose.value ? chosenApprovals.value : snapshot.value?.decisions ?? [])
    .flatMap(decision => decision.evidenceIds ?? []));
  const evidence = snapshot.value?.analyses.flatMap(run => run.evidence.flatMap(row => {
    const channel = run.channels.find(item => item.id === row.channelId);
    return channel && reviewedIds.has(row.id) ? [{ run, row, channel }] : [];
  })) ?? [];
  return applicableEvidence(reference, evidence);
});
const applicabilityComplete = computed(() => snapshot.value?.analyses.every(run => run.channels.every(channel => eligible.value.some(entry => entry.run.id === run.id && entry.channel.id === channel.id))));
const legacyAssessment = computed(() => snapshot.value?.standardAssessment && !snapshot.value.standardAssessment.outcome);

const evidence = computed(() => snapshot.value?.analyses.flatMap(run =>
  run.evidence.filter(x => x.kind !== 'harmonic').map(x => ({...x, label: x.label,
    session: run.channels.find(c => c.id === x.channelId)?.sessionName}))) ?? []);
const savedAiEvidence = computed(() => {
  const ids = new Set(snapshot.value?.ai?.evidenceIds ?? []);
  return snapshot.value?.analyses.flatMap(run => run.evidence.filter(row => ids.has(row.id))
    .map(row => ({ ...row, url: '/analysis/' + run.id, channel: run.channels.find(item => item.id === row.channelId)?.name }))) ?? [];
});
async function load(append = false) {
  error.value = '';
  try {
    if (!id) {
      const params = new URLSearchParams({ search: filter.value.trim() });
      if (append && nextCursor.value) params.set('cursor', nextCursor.value);
      const result = await api('/reports?' + params);
      reports.value = append ? [...reports.value, ...result.items] : result.items;
      nextCursor.value = result.nextCursor;
    } else {
      const q = typeof route.query.versionId === 'string' ? '?versionId=' + route.query.versionId : '';
      current.value = await api('/reports/' + id + q);
    }
  } catch (issue) { error.value = issue.message; } finally { loading.value = false; }
}
watch(() => route.query.versionId, () => { compose.value = false; exportItem.value = null; void load(); });
onMounted(async () => {
  const incoming = !id && may('analyst') ? window.history.state?.ibexAiConclusion : null;
  await load();
  if (incoming) await prepare(incoming);
});
function versionSelected(ver) { router.replace({ path: '/reports/' + id, query: { versionId: ver.id } }); }
async function approve() {
  pending.value = true;
  error.value = '';
  try {
    const decisionId = snapshot.value.decisions.find(item => item.decision === 'APPROVE')?.id;
    if (!decisionId) throw new Error(t('Батлах шийдвэрийг эхлээд холбоно уу.', 'Link an approval decision first.'));
    await api('/reports/' + id + '/approvals', { method: 'POST', body: { versionId: current.value.versionId, decisionId } });
    await load();
  } catch (issue) { error.value = issue.message; } finally { pending.value = false; }
}
async function loadApprovals(append = false) {
  const params = new URLSearchParams({ search: approvalSearch.value.trim() });
  if (id) params.set('analyses', current.value.analysisIds.join(','));
  if (append && approvalCursor.value) params.set('cursor', approvalCursor.value);
  const result = await api('/reports/approval-options?' + params);
  const previous = append ? approvalOptions.value : chosenApprovals.value;
  approvalOptions.value = [...new Map([...previous, ...result.items].map(item => [item.id, item])).values()];
  approvalCursor.value = result.nextCursor;
}
async function refreshApprovals(append = false) {
  try { await loadApprovals(append); }
  catch (issue) { error.value = issue.message; }
}
async function restoreAiScope(draft) {
  if (!Array.isArray(draft?.decisionIds) || !draft.decisionIds.length) return;
  const params = new URLSearchParams({ decisions: draft.decisionIds.join(','), limit: '100' });
  const options = [];
  let nextCursor;
  do {
    const result = await api('/reports/approval-options?' + params);
    options.push(...result.items);
    nextCursor = result.nextCursor;
    if (nextCursor) params.set('cursor', nextCursor);
  } while (nextCursor);
  if (!sameIds(draft.decisionIds, options.map(item => item.id))) return;
  approvalOptions.value = [...new Map([...options, ...approvalOptions.value].map(item => [item.id, item])).values()];
  approvalIds.value = [...draft.decisionIds];
  attachAi(draft);
}

function clearIncomingAi() {
  if (window.history.state?.ibexAiConclusion) {
    window.history.replaceState({ ...window.history.state, ibexAiConclusion: null }, '');
  }
}

function detachAi() {
  aiDraft.value = null;
  clearIncomingAi();
}

function closeCompose() {
  compose.value = false;
  clearIncomingAi();
}

async function prepare(incoming = !id ? window.history.state?.ibexAiConclusion : null) {
  if (pending.value) return;
  pending.value = true;
  error.value = '';
  title.value = snapshot.value?.title ?? '';
  conclusion.value = snapshot.value?.conclusion ?? '';
  aiDraft.value = null;
  discardedAi.value = false;
  const previousAi = snapshot.value?.ai;
  const savedAiText = previousAi?.draftText && conclusion.value.endsWith(previousAi.draftText);
  if (savedAiText) conclusion.value = conclusion.value.slice(0, -previousAi.draftText.length).trimEnd();
  standard.value = snapshot.value?.standardAssessment ? { ...defaultStandard(), ...snapshot.value.standardAssessment } : null;
  approvalIds.value = [];
  approvalOptions.value = [];
  approvalSearch.value = '';
  try {
    await loadApprovals();
    if (id) {
      const covered = new Set();
      for (const runId of current.value.analysisIds) {
        if (covered.has(runId)) continue;
        const option = approvalOptions.value.find(item => item.analysisIds.includes(runId));
        if (!option) continue;
        approvalIds.value.push(option.id);
        for (const related of option.analysisIds) covered.add(related);
      }
      if (standard.value) standard.value.evidenceIds = (standard.value.evidenceIds ?? [])
        .filter(id => chosenApprovals.value.some(item => item.evidenceIds.includes(id)));
      if (savedAiText) {
        if (previousAi.receipt) attachAi(previousAi);
        discardedAi.value = !aiDraft.value;
      }
    } else if (incoming) {
      await restoreAiScope(incoming);
      discardedAi.value = !aiDraft.value;
    }
    compose.value = true;
  } catch (issue) { error.value = issue.message; } finally { pending.value = false; }
}
async function saveVersion() {
  if (!approvalsComplete.value || !conclusionReady.value) return;
  pending.value = true;
  error.value = '';
  try {
    const next = await api('/reports', { method: 'POST', body: {
      title: title.value.trim(), conclusion: conclusion.value.trim(), analysisIds: reportAnalysisIds.value,
      decisionIds: approvalIds.value, previousVersionId: current.value?.versionId, standardAssessment: standard.value, ai: aiDraft.value,
    } });
    closeCompose();
    await router.push({ path: '/reports/' + next.id, query: { versionId: next.versionId } });
    if (id) await load();
  } catch (issue) { error.value = issue.message; } finally { pending.value = false; }
}
async function exportTo(format) {
  exporting.value = format;
  error.value = '';
  exportItem.value = null;
  try {
    const prepared = await api('/reports/' + id + '/exports', { method: 'POST', body: { versionId: current.value.versionId, format, lang: prefs.lang }});
    await waitJob(prepared.jobId);
    exportItem.value = { format, path: '/exports/' + prepared.id + '/file' };
  } catch (issue) { error.value = issue.message; } finally { exporting.value = ''; }
}
async function downloadPrepared() {
  try { await downloadFile(exportItem.value.path); }
  catch (issue) { error.value = issue.message; }
}
</script>
<template>
  <section>
    <div class="page-head">
      <div><h1>{{ t('Тайлан ба стандарт', 'Reports & standards') }}</h1><p>{{ t('Хадгалсан дүгнэлт, хэмжилтийн нотолгоо, хувилбар ба экспорт.', 'Saved conclusions, measurement evidence, versions and exports.') }}</p></div>
      <div class="row">
        <RouterLink class="btn" to="/standards">{{ t('Стандартын сан', 'Standards library') }}</RouterLink>
        <button v-if="!id && may('analyst') && !compose" type="button" class="btn primary" :disabled="pending" @click="prepare()">{{ t('Нэгдсэн тайлан үүсгэх', 'Create a combined report') }}</button>
        <RouterLink v-if="id" class="btn" to="/reports"><ArrowLeft :size="16"/>{{ t('Дүгнэлтийн жагсаалт', 'Report list') }}</RouterLink>
      </div>
    </div>
    <div v-if="error" class="flash error" role="alert">{{ error }}</div>
    <div v-if="loading" class="panel empty">{{ t('Уншиж байна…','Loading…') }}</div>
    <div v-else-if="!id" class="panel stack">
      <form v-if="compose" class="stack compact" @submit.prevent="saveVersion">
        <h2>{{ t('Хянасан шинжилгээнээс тайлан үүсгэх', 'Create a report from reviewed analyses') }}</h2>
        <label class="field"><span>{{ t('Нэр', 'Title') }}</span><input v-model="title" maxlength="160" required></label>
        <label class="field"><span>{{ t('Дүгнэлт', 'Conclusion') }}</span><textarea v-model="conclusion" maxlength="5000" :required="!aiDraft"/></label>
        <div class="row">
          <label class="field"><span>{{ t('Шийдвэр хайх', 'Search approvals') }}</span><input v-model="approvalSearch" type="search" @keydown.enter.prevent="refreshApprovals()"></label>
          <button type="button" class="btn small" @click="refreshApprovals()">{{ t('Хайх', 'Search') }}</button>
        </div>
        <fieldset class="stack compact">
          <legend>{{ t('Хүчинтэй батлах шийдвэрүүд', 'Current approvals') }}</legend>
          <label v-for="item in approvalOptions" :key="item.id" class="check-label">
            <input v-model="approvalIds" type="checkbox" :value="item.id">
            <span>{{ item.sessions.join(' · ') }} <small>{{ item.reason }} · {{ formatTime(item.createdAt) }}</small></span>
          </label>
          <p v-if="!approvalOptions.length" class="muted">{{ t('Хүчинтэй шийдвэр олдсонгүй.', 'No current approvals found.') }}</p>
          <button v-if="approvalCursor" type="button" class="btn small" @click="refreshApprovals(true)">{{ t('Дараагийн шийдвэрүүд', 'More approvals') }}</button>
        </fieldset>
        <AiReportAssistant :analysis-ids="reportAnalysisIds" :decision-ids="approvalIds" :eligible="approvalsComplete"
          :remaining="remaining" :attached="!!aiDraft" @attach="attachAi"/>
        <div v-if="aiDraft" class="row">
          <span class="muted">{{ t('Ноорогт нэмсэн AI санал', 'AI suggestion attached to draft') }} · {{ aiDraft.providerName }} · {{ aiDraft.model }}</span>
          <button type="button" class="btn small" @click="detachAi">{{ t('Салгах', 'Detach') }}</button>
        </div>
        <p v-if="discardedAi" class="flash warn">{{ t('Хамруулах шийдвэр өөрчлөгдсөн тул AI шинжилгээг дахин ажиллуулна уу.', 'Run AI interpretation again for the updated approvals.') }}</p>
        <p v-if="aiDraft && !conclusionReady" class="flash warn">{{ t('Дүгнэлтийн нийт урт 5,000 тэмдэгтээс хэтэрсэн байна.', 'The combined conclusion exceeds 5,000 characters.') }}</p>
        <div class="row">
          <button class="btn primary" :disabled="pending || !approvalsComplete || !conclusionReady">{{ t('Ноорог хадгалах', 'Save draft') }}</button>
          <button type="button" class="btn" @click="closeCompose">{{ t('Болих', 'Cancel') }}</button>
        </div>
      </form>
      <header class="panel-title"><h2>{{ t('Хадгалсан дүгнэлтүүд', 'Saved reports') }}</h2></header>
      <form class="row filters" @submit.prevent="load()">
        <label class="field"><span>{{ t('Тайлан хайх', 'Search reports') }}</span><input v-model="filter" type="search" :placeholder="t('Нэр, ID эсвэл огноо', 'Title, ID or date')"></label>
        <button class="btn small">{{ t('Хайх', 'Search') }}</button>
      </form>
      <div v-if="!reports.length" class="empty"><FileChartColumn :size="26"/><p>{{ t('Шинжээчийн шийдвэрээс дүгнэлт үүсгэнэ.', 'Create a report from an expert decision.') }}</p><RouterLink class="btn" to="/reviews">{{ t('Шинжээчийн хяналт', 'Expert review') }}</RouterLink></div>
      <div v-else class="table-scroll"><table>
        <thead><tr><th>{{ t('Дүгнэлт', 'Report') }}</th><th>{{ t('Хувилбар', 'Version') }}</th><th>{{ t('Үүсгэсэн цаг', 'Created') }}</th><th>{{ t('Төлөв', 'Status') }}</th><th></th></tr></thead>
        <tbody><tr v-for="report in reports" :key="report.id"><td><strong>{{ report.title }}</strong></td><td>v{{ report.version }}</td>
          <td>{{ formatTime(report.createdAt) }}</td><td><StatusPill :state="report.status"/></td>
          <td><RouterLink class="btn small" :to="'/reports/' + report.id">{{ t('Нээх', 'Open') }}<ArrowRight :size="14"/></RouterLink></td></tr></tbody>
      </table></div>
      <button v-if="nextCursor" class="btn small" @click="load(true)">{{ t('Дараагийн тайлангууд', 'More reports') }}</button>
    </div>
    <div v-else-if="current" class="report-layout">
      <aside class="panel stack compact">
        <h2>{{ t('Хувилбарын түүх', 'Version history') }}</h2>
        <button v-for="version in current.versions" :key="version.id" class="version-item" :class="{selected:current.versionId===version.id}" @click="versionSelected(version)">
          <span class="row spread"><strong>v{{ version.number }}</strong><StatusPill :state="version.status"/></span>
          <small class="muted">{{ formatTime(version.createdAt) }}</small>
        </button>
        <button v-if="may('analyst') && current.versionId===current.versions[0]?.id" class="btn" :disabled="pending" @click="prepare()">{{ t('Шинэ хувилбар үүсгэх', 'Create new version') }}</button>
      </aside>
      <article class="panel stack">
        <header class="row spread">
          <h2>{{ snapshot.title }}</h2><StatusPill :state="current.status"/>
        </header>
        <form v-if="compose" class="stack compact" @submit.prevent="saveVersion">
          <label class="field"><span>{{ t('Нэр', 'Title') }}</span><input v-model="title" maxlength="160" required></label>
          <label class="field"><span>{{ t('Дүгнэлт', 'Conclusion') }}</span><textarea v-model="conclusion" maxlength="5000" :required="!aiDraft"/></label>
          <fieldset class="stack compact">
            <legend>{{ t('Одоогийн батлах шийдвэрүүд', 'Current approvals') }}</legend>
            <label v-for="item in approvalOptions" :key="item.id" class="check-label">
              <input v-model="approvalIds" type="checkbox" :value="item.id">
              <span>{{ item.sessions.join(' · ') }} <small>{{ item.decisionReason }} · {{ formatTime(item.createdAt) }}</small></span>
            </label>
            <button v-if="approvalCursor" type="button" class="btn small" @click="refreshApprovals(true)">{{ t('Дараагийн шийдвэрүүд', 'More approvals') }}</button>
            <p v-if="!approvalsComplete" class="flash warn">{{ t('Шинжилгээ бүрд шинэ хүчинтэй батлах шийдвэр холбоно уу.', 'Link a current approval for each included analysis.') }}</p>
          </fieldset>
          <AiReportAssistant :analysis-ids="reportAnalysisIds" :decision-ids="approvalIds" :eligible="approvalsComplete"
            :remaining="remaining" :attached="!!aiDraft" @attach="attachAi"/>
          <div v-if="aiDraft" class="row">
            <span class="muted">{{ t('Ноорогт нэмсэн AI санал', 'AI suggestion attached to draft') }} · {{ aiDraft.providerName }} · {{ aiDraft.model }}</span>
            <button type="button" class="btn small" @click="detachAi">{{ t('Салгах', 'Detach') }}</button>
          </div>
          <p v-if="discardedAi" class="flash warn">{{ t('Хамруулах шийдвэр өөрчлөгдсөн тул AI шинжилгээг дахин ажиллуулна уу.', 'Run AI interpretation again for the updated approvals.') }}</p>
          <p v-if="aiDraft && !conclusionReady" class="flash warn">{{ t('Дүгнэлтийн нийт урт 5,000 тэмдэгтээс хэтэрсэн байна.', 'The combined conclusion exceeds 5,000 characters.') }}</p>
          <label class="check-label"><input type="checkbox" :checked="!!standard" @change="standard = $event.target.checked ? defaultStandard() : null">{{ t('Стандартын үнэлгээ бүртгэх', 'Record a standards assessment') }}</label>
          <div v-if="standard" class="fields">
            <label class="field"><span>{{ t('Сангийн хувилбар', 'Library revision') }}</span>
              <select v-model="standard.referenceId" @change="pickStandard"><option :value="undefined">—</option>
                <option v-if="standard.reference && !references.some(entry=>entry.id===standard.referenceId)" :value="standard.reference.id">{{ standard.reference.code }} · v{{ standard.reference.version }}</option>
                <option v-for="entry in references" :key="entry.id" :value="entry.id">{{ entry.code }} · {{ entry.edition }} · {{ entry.clause }} · v{{ entry.version }}</option>
              </select>
            </label>
            <label class="field"><span>{{ t('Үнэлгээний төлөв','Assessment outcome') }}</span>
              <select v-model="standard.outcome">
                <option v-for="(label,key) in assessmentStates" :key="key" :value="key" :disabled="isConformance(key) && !applicabilityComplete">{{ t(...label) }}</option>
              </select>
            </label>
            <p v-if="standard.referenceId && !applicabilityComplete" class="flash warn">{{ t('Суваг бүрд хүчинтэй калибровк ба тухайн заалтад тохирох, хянасан RMS зурвасын нотолгоо шаардлагатай.', 'Each channel needs a valid calibration and reviewed RMS band matching this reference.') }}</p>
            <fieldset v-if="isConformance(standard.outcome)" class="stack compact">
              <legend>{{ t('Хянасан RMS нотолгоо','Reviewed RMS evidence') }}</legend>
              <label v-for="{row,channel} in eligible" :key="row.id" class="check-label">
                <input v-model="standard.evidenceIds" type="checkbox" :value="row.id">{{ channel.sessionName }} · {{ metricLabel(row) }} · {{ pretty(row.value,6) }} {{ row.unit }}
              </label>
            </fieldset>
            <label class="field"><span>{{ t('Баримт бичиг ба хэвлэл', 'Document and edition') }}</span><input v-model.trim="standard.source" required maxlength="180"></label>
            <label class="field"><span>{{ t('Заалт / хүснэгт', 'Clause / table') }}</span><input v-model.trim="standard.clause" required maxlength="100"></label>
            <label class="field"><span>{{ t('Төхөөрөмж, цэг ба ажиллах горим', 'Equipment, point and operating condition') }}</span><textarea v-model.trim="standard.scope" required maxlength="400"/></label>
            <label class="field"><span>{{ t('Хэмжсэн утга, нэгж, босго ба дүгнэлт', 'Measured value, unit, threshold and finding') }}</span><textarea v-model.trim="standard.comparison" required maxlength="900"/></label>
          </div>
          <div class="row"><button class="btn primary" :disabled="pending || !approvalsComplete || !title.trim() || !conclusionReady">{{ t('Шинэ хувилбар хадгалах','Save version') }}</button><button type="button" class="btn" @click="closeCompose">{{ t('Буцах', 'Back') }}</button></div>
        </form>
        <template v-else>
          <div v-if="current.approvedAt" class="muted">{{ t('Баталсан', 'Approved') }} {{ current.approvedBy }} · {{ formatTime(current.approvedAt) }}</div>
          <p class="conclusion">{{ snapshot.conclusion }}</p>
          <details v-if="snapshot.ai" class="stack compact">
            <summary>{{ t('AI саналыг үүсгэсэн загвар ба нотолгоо', 'AI model and cited evidence') }}</summary>
            <p class="muted">{{ snapshot.ai.providerName }} · {{ snapshot.ai.model }} · {{ formatTime(snapshot.ai.createdAt) }} · {{ snapshot.ai.receipt ? t('Гарал үүслийг баталгаажуулсан', 'Provenance verified') : t('Өмнөх бүртгэл', 'Legacy entry') }}</p>
            <ul>
              <li v-for="row in savedAiEvidence" :key="row.id">
                <RouterLink class="link" :to="row.url">{{ row.channel }} · {{ metricLabel(row) }} · {{ Number(row.value.toPrecision(7)) }} {{ row.unit }}</RouterLink>
              </li>
            </ul>
          </details>
          <hr class="rule">
          <h3>{{ t('Хамруулсан хэмжилт', 'Included measurements') }}</h3>
          <div class="table-scroll"><table>
            <thead><tr><th>{{ t('Хэмжилт', 'Measurement') }}</th><th>{{ t('Суваг', 'Channel') }}</th><th>{{ t('Оролтын хувилбар', 'Revision') }}</th><th>{{ t('Профайл', 'Profile') }}</th></tr></thead>
            <tbody v-for="run in snapshot.analyses" :key="run.id"><tr v-for="channel in run.channels" :key="channel.id">
              <td><RouterLink class="link" :to="'/analysis/' + run.id">{{ channel.equipmentCode }} · {{ channel.sessionName }}</RouterLink><small>{{ channel.filename }}</small></td>
              <td>{{ channel.axis }} · {{ channel.unit }}</td><td>v{{ channel.version }}</td><td>{{ profileLabel(run.profileId, run.profileName) }}</td>
            </tr></tbody>
          </table></div>
          <h3>{{ t('Хадгалсан нотолгоо', 'Saved evidence') }}</h3>
          <div class="table-scroll"><table><thead><tr><th>{{ t('Сесс', 'Session') }}</th><th>{{ t('Үзүүлэлт', 'Metric') }}</th><th>{{ t('Давтамж', 'Frequency') }}</th><th>{{ t('Утга', 'Value') }}</th></tr></thead><tbody>
            <tr v-for="row in evidence" :key="row.id">
              <td>{{ row.session }}</td><td>{{ metricLabel(row) }}</td><td>{{ row.frequency != null ? pretty(row.frequency,4)+' Hz'
                : row.startHz != null ? row.startHz+'–'+row.endHz+' Hz' : row.timeAt ? formatTime(row.timeAt) : row.timeSeconds != null ? pretty(row.timeSeconds) + ' s' : '—' }}</td><td class="num">{{ pretty(row.value,8) }} {{ row.unit }}</td>
            </tr>
          </tbody></table></div>
          <h3>{{ t('Шинжээчийн шийдвэр', 'Expert decision') }}</h3>
          <div v-for="item in snapshot.decisions" :key="item.id" class="series-row">
            <div class="row spread"><strong>{{ item.author }}</strong><StatusPill :state="item.decision"/></div>
            <p>{{ item.reason }}</p>
          </div>
          <div class="row"><span class="strong">{{ t('Стандартын мөрдөлт', 'Standards assessment') }}</span><span class="pill amber">{{ t(...assessmentStates[snapshot.standardAssessment?.outcome ?? 'not_assessed']) }}</span></div>
          <p v-if="legacyAssessment" class="flash warn">{{ t('Өмнөх стандартын үнэлгээг шинэ хувилбарт дахин шалгана уу.', 'Revalidate the previous standard assessment in a new revision.') }}</p>
          <div v-if="snapshot.standardAssessment" class="series-row stack compact">
            <strong>{{ snapshot.standardAssessment.source }} · {{ snapshot.standardAssessment.clause }}</strong>
            <small v-if="snapshot.standardAssessment.reference">{{ snapshot.standardAssessment.reference.code }} · {{ snapshot.standardAssessment.reference.edition }} · v{{ snapshot.standardAssessment.reference.version }}
              <a v-if="snapshot.standardAssessment.reference.url" :href="snapshot.standardAssessment.reference.url" class="link" target="_blank" rel="noopener noreferrer">{{ t('Эхийн холбоос','Source link') }}</a>
            </small>
            <p>{{ snapshot.standardAssessment.scope }}</p><p>{{ snapshot.standardAssessment.comparison }}</p>
            <small v-if="isConformance(snapshot.standardAssessment.outcome)">{{ t('RMS дээд хязгаар','RMS upper limit') }} · {{ snapshot.standardAssessment.reference.applicability.limit }} {{ snapshot.standardAssessment.reference.applicability.unit }} · {{ snapshot.standardAssessment.evidenceIds.length }} {{ t('сонгосон нотолгоо','selected evidence') }}</small>
            <small>{{ snapshot.standardAssessment.recordedBy }} · {{ formatTime(snapshot.standardAssessment.recordedAt) }}</small>
          </div>
          <div class="row spread">
            <div class="row">
              <button v-for="format in ['csv','xlsx','pdf']" :key="format" class="btn" :disabled="!!exporting || (format==='pdf' && !current.approvedAt)" @click="exportTo(format)"><Download :size="15"/>{{ exporting===format ? t('Бэлтгэж байна…','Preparing…') : format === 'csv' ? t('Цувааны CSV', 'Series CSV') : format.toUpperCase() }}</button>
              <button v-if="exportItem" class="btn primary" @click="downloadPrepared"><Download :size="15"/>{{ t('Бэлэн файл татах', 'Download file') }} · {{ exportItem.format.toUpperCase() }}</button>
            </div>
            <button v-if="current.status==='DRAFT' && may('analyst')" class="btn primary" :disabled="pending || legacyAssessment" @click="approve"><FileCheck :size="16"/>{{ t('Дүгнэлт батлах', 'Approve report') }}</button>
          </div>
          <small class="mono muted">SHA-256 · {{ current.snapshotSha256 }}</small>
        </template>
      </article>
    </div>
  </section>
</template>
