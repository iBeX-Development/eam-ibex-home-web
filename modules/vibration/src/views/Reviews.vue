<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ArrowLeft, ArrowRight, ClipboardCheck, FileCheck, ListChecks } from '@lucide/vue';
import { api, formatTime, may, metricLabel, profileLabel, pretty, statusLabel, t } from '../client.js';
import StatusPill from '../components/StatusPill.vue';

const router = useRouter();
const route = useRoute();
const id = route.params.id;
const analysis = computed(() => !id && typeof route.query.analysis === 'string' ? route.query.analysis : '');
const list = ref([]);
const detail = ref(null);
const history = ref([]);
const filter = ref('');
const nextCursor = ref(null);
const chosenEvidence = ref([]);
const decision = ref('APPROVE');
const reason = ref('');
const title = ref('');
const conclusion = ref('');
const compose = ref(false);
const error = ref('');
const busy = ref(false);
const loading = ref(true);
const latest = computed(() => history.value.at(-1));
const allEvidence = computed(() => detail.value?.analyses.flatMap(run => run.evidence) ?? []);
const evidence = computed(() => Array.isArray(detail.value?.evidenceIds)
  ? allEvidence.value.filter(row => detail.value.evidenceIds.includes(row.id)) : allEvidence.value.filter(row => row.kind !== 'harmonic'));
const missingChannels = computed(() => detail.value?.analyses.flatMap(run => run.channels.filter(channel =>
  !run.evidence.some(row => row.channelId === channel.id && chosenEvidence.value.includes(row.id))
).map(channel => channel.sessionName + ' · ' + channel.name)) ?? []);

async function load(append = false) {
  loading.value = true;
  try {
    if (id) {
      const [review, response] = await Promise.all([api('/reviews/' + id), api('/reviews/' + id + '/decisions')]);
      detail.value = review;
      history.value = response.decisions;
      chosenEvidence.value = evidence.value.map(row => row.id);
    } else {
      const params = new URLSearchParams({ search: filter.value.trim() });
      if (analysis.value) params.set('analysis', analysis.value);
      if (append && nextCursor.value) params.set('cursor', nextCursor.value);
      const result = await api('/reviews?' + params);
      list.value = append ? [...list.value, ...result.items] : result.items;
      nextCursor.value = result.nextCursor;
    }
  } catch (issue) { error.value = issue.message; } finally { loading.value = false; }
}
async function save() {
  busy.value = true;
  error.value = '';
  try {
    await api('/reviews/' + id + '/decisions', { method: 'POST', body: {
      decision: decision.value, reason: reason.value.trim(), evidenceIds: chosenEvidence.value, baseDecisionId: latest.value?.id ?? null,
    } });
    reason.value = '';
    await load();
  } catch (issue) { error.value = issue.message; } finally { busy.value = false; }
}
function prepare() {
  compose.value = true;
  title.value = t('Чичиргээний дүгнэлт', 'Vibration report') + ' · ' + (detail.value.analyses[0]?.channels[0]?.sessionName ?? '');
  conclusion.value = latest.value?.reason ?? '';
}
async function createReport() {
  busy.value = true;
  error.value = '';
  try {
    const report = await api('/reports', { method: 'POST', body: {
      title: title.value.trim(), conclusion: conclusion.value.trim(), analysisIds: detail.value.analysisIds,
      decisionIds: [latest.value.id],
    } });
    await router.push('/reports/' + report.id);
  } catch (issue) { error.value = issue.message; } finally { busy.value = false; }
}
const frequency = row => row.frequency != null ? pretty(row.frequency, 4) + ' Hz'
  : row.startHz != null ? row.startHz + '–' + row.endHz + ' Hz'
    : row.timeAt ? formatTime(row.timeAt) : row.timeSeconds != null ? pretty(row.timeSeconds) + ' s' : '—';
const evidenceChannel = row => detail.value.analyses.flatMap(run => run.channels).find(channel => channel.id === row.channelId)?.name;
watch(analysis, () => {
  filter.value = '';
  nextCursor.value = null;
  void load();
});
onMounted(load);
</script>
<template>
  <section>
    <div class="page-head">
      <div><h1>{{ t('Шинжээчийн хяналт', 'Expert review') }}</h1><p>{{ id && detail ? detail.reason : t('Шинжилгээний нотолгоо ба шинжээчийн шийдвэрийн түүх.', 'Analysis evidence and decision history.') }}</p></div>
      <RouterLink v-if="id" class="btn" to="/reviews"><ArrowLeft :size="16"/>{{ t('Кейсийн жагсаалт', 'Case list') }}</RouterLink>
    </div>
    <div v-if="error" class="flash error" role="alert">{{ error }}</div>
    <div v-if="loading" class="panel empty">{{ t('Уншиж байна…','Loading…') }}</div>
    <div v-else-if="!id" class="panel">
      <div v-if="analysis" class="row">
        <RouterLink class="btn small" :to="'/analysis/' + analysis">{{ t('Холбогдох спектрийн шинжилгээ', 'Open linked spectrum analysis') }}</RouterLink>
      </div>
      <form class="row filters" @submit.prevent="load()">
        <label class="field"><span>{{ t('Кейс хайх', 'Search reviews') }}</span><input v-model="filter" type="search" :placeholder="t('Кейс, ID эсвэл огноо', 'Case, ID or date')"></label>
        <button class="btn small">{{ t('Хайх', 'Search') }}</button>
      </form>
      <div v-if="!list.length" class="empty"><ListChecks :size="27"/><p>{{ t('Шинжилгээний дэлгэцээс нотолгоогоо хяналтад илгээнэ үү.', 'Send evidence for review from the analysis workspace.') }}</p></div>
      <div v-else class="table-scroll"><table>
        <thead><tr><th>{{ t('Кейс', 'Case') }}</th><th>{{ t('Огноо', 'Date') }}</th><th>{{ t('Төлөв', 'Status') }}</th><th></th></tr></thead>
        <tbody><tr v-for="review in list" :key="review.id"><td><strong>{{ review.reason }}</strong><small>{{ review.author }}</small></td>
          <td>{{ formatTime(review.createdAt) }}</td><td><StatusPill :state="review.status"/></td>
          <td><RouterLink class="btn small" :to="'/reviews/' + review.id">{{ t('Нээх', 'Open') }}<ArrowRight :size="14"/></RouterLink></td></tr></tbody>
      </table></div>
      <button v-if="nextCursor" class="btn small" @click="load(true)">{{ t('Дараагийн кейсүүд', 'More cases') }}</button>
    </div>
    <div v-else-if="detail" class="grid-two">
      <div class="stack">
        <article class="panel">
          <header class="panel-title"><h2>{{ t('Хэмжилт ба нотолгоо', 'Measurements and evidence') }}</h2><StatusPill :state="detail.status"/></header>
          <div v-for="run in detail.analyses" :key="run.id" class="job-row">
            <span><strong>{{ run.channels.map(c => c.sessionName).join(' · ') }}</strong><small>{{ profileLabel(run.profileId, run.profileName) }}</small></span>
            <RouterLink class="btn small" :to="'/analysis/' + run.id">{{ t('График харах', 'View plot') }}</RouterLink>
          </div>
          <div class="table-scroll"><table><thead><tr><th>{{ t('Үзүүлэлт', 'Metric') }}</th><th>{{ t('Давтамж', 'Frequency') }}</th><th>{{ t('Утга', 'Value') }}</th></tr></thead><tbody>
            <tr v-for="row in evidence" :key="row.id">
              <td><label class="check-label"><input v-model="chosenEvidence" type="checkbox" :value="row.id" :disabled="!may('analyst') || busy">{{ evidenceChannel(row) }} · {{ metricLabel(row) }}</label></td>
              <td>{{ frequency(row) }}</td><td class="num">{{ pretty(row.value, 8) }} {{ row.unit }}</td>
            </tr>
          </tbody></table></div>
        </article>
        <article v-if="detail.remeasureTasks?.length" class="panel stack">
          <h2>{{ t('Дахин хэмжих даалгавар', 'Repeat measurement tasks') }}</h2>
          <div v-for="task in detail.remeasureTasks" :key="task.id" class="stack compact">
            <div class="row spread"><span>{{ task.reason }}</span><StatusPill :state="task.status"/></div>
            <div v-for="target in task.targets" :key="target.id ?? target.pointId" class="row spread">
              <strong>{{ target.equipmentCode }} · {{ target.pointCode }}<template v-if="target.axis"> · {{ target.axis }} · {{ target.name }}</template><template v-if="target.sourceColumn != null"> · {{ t('Багана', 'Column') }} {{ target.sourceColumn + 1 }}</template></strong>
              <RouterLink v-if="target.recordId" class="btn small" :to="'/measurements/' + target.recordId">{{ t('Давтан хэмжилт харах', 'Open repeat measurement') }}</RouterLink>
              <RouterLink v-else class="btn small" :to="{ path: '/measurements/import', query: { equipment: target.equipmentId, point: target.pointId, remeasure: task.id, target: target.id } }">{{ t('Давтан хэмжилт оруулах', 'Import repeat measurement') }}</RouterLink>
            </div>
          </div>
        </article>
        <article class="panel">
          <header class="panel-title"><h2>{{ t('Шийдвэрийн түүх', 'Decision history') }}</h2></header>
          <div v-if="!history.length" class="empty">{{ t('Шийдвэр хараахан хадгалагдаагүй.', 'No decisions have been recorded.') }}</div>
          <div v-for="item in history" :key="item.id" class="job-row">
            <span><strong>{{ item.author }}</strong><small>{{ formatTime(item.createdAt) }}</small><p>{{ item.reason }}</p></span><StatusPill :state="item.decision"/>
          </div>
        </article>
      </div>
      <aside class="panel stack">
        <h2>{{ t('Шинжээчийн шийдвэр', 'Expert decision') }}</h2>
        <form v-if="may('analyst') && !compose" class="stack" @submit.prevent="save">
          <label class="field"><span>{{ t('Шийдвэр', 'Decision') }}</span><select v-model="decision"><option value="APPROVE">{{ t('Батлах', 'Approve') }}</option><option value="AMEND">{{ statusLabel('AMEND') }}</option><option value="REMEASURE">{{ statusLabel('REMEASURE') }}</option></select></label>
          <label class="field"><span>{{ t('Шалтгаан, тэмдэглэл', 'Reason and notes') }}</span><textarea v-model="reason" required maxlength="3800" :placeholder="t('Хянасан хэмжилт, ажиглалт…', 'Reviewed measurements and observations…')"></textarea></label>
          <p v-if="decision === 'APPROVE' && missingChannels.length" class="flash warn">
            {{ t('Нотолгоо дутуу сувгууд', 'Channels without selected evidence') }} · {{ missingChannels.join(', ') }}
          </p>
          <button class="btn primary" :disabled="busy || !reason.trim() || decision === 'APPROVE' && missingChannels.length > 0"><ClipboardCheck :size="16"/>{{ t('Шийдвэр хадгалах', 'Save decision') }}</button>
          <button v-if="latest?.decision === 'APPROVE'" type="button" class="btn" @click="prepare"><FileCheck :size="16"/>{{ t('Дүгнэлт бэлтгэх', 'Prepare a report') }}</button>
        </form>
        <form v-else-if="compose" class="stack" @submit.prevent="createReport">
          <label class="field"><span>{{ t('Дүгнэлтийн нэр', 'Report title') }}</span><input v-model="title" maxlength="160" required></label>
          <label class="field"><span>{{ t('Дүгнэлтийн агуулга', 'Conclusion') }}</span><textarea v-model="conclusion" required maxlength="5000"></textarea></label>
          <button class="btn primary" :disabled="busy || !title.trim() || !conclusion.trim()">{{ t('Ноорог хадгалах', 'Save draft') }}</button>
          <button class="btn" type="button" @click="compose=false">{{ t('Буцах', 'Back') }}</button>
        </form>
        <p v-else class="muted">{{ t('Шийдвэрийг шинжээчийн эрхээр бүртгэнэ.', 'An analyst records the review decision.') }}</p>
      </aside>
    </div>
  </section>
</template>
