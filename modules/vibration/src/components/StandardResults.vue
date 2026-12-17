<script setup>
import { t,formatTime } from '../client.js';
import { assessmentStates,issueLabels } from '../preview/standard-assessment.js';
defineProps({ result: {type:Object, required:true} });
</script>

<template>
  <section class="stack compact" aria-live="polite">
    <div class="row">
      <strong>{{ t('Сувгийн RMS үнэлгээ','Channel RMS assessment') }}</strong>
      <span class="pill" :class="result.outcome==='meets'?'green':'amber'">{{ t(...assessmentStates[result.outcome]) }}</span>
      <small>{{ result.lines.filter(l=>!l.issue).length }} / {{ result.lines.length }} {{ t('шалгуур шалгасан','criteria checked') }}</small>
    </div>
    <article v-for="line in result.lines" :key="[line.runId,line.channelId,line.refId].join('/')" class="series-row stack compact">
      <div class="row"><strong>{{ line.label }}</strong>
        <span v-if="!line.issue" class="pill" :class="line.outcome==='fails'?'amber':'green'">{{ t(...assessmentStates[line.outcome]) }}</span>
      </div>
      <small v-if="line.refId">{{ line.code }} · {{ line.edition }} · {{ line.clause }} · v{{ line.version }} · {{ line.startHz }}–{{ line.endHz }} Hz</small>
      <div v-for="v in line.values" :key="v.id" class="reading">
        RMS {{ v.value }} {{ line.unit }} {{ v.value>line.limit?'>' : '≤' }} {{ line.limit }} {{ line.unit }}
      </div>
      <small v-if="line.refId && !line.values.length">RMS ≤ {{ line.limit }} {{ line.unit }}</small>
      <div v-if="line.issue" class="flash warn">{{ t(...issueLabels[line.issue]) }}</div>
      <details><summary>{{ t('Нотолгоо','Evidence') }}</summary>
        <small>{{ t('Шинжилгээ','Analysis') }} · {{ line.runId }}<br>{{ t('Суваг','Channel') }} · {{ line.channelId }}</small>
        <div v-for="item in line.values" :key="item.id"><small>{{ item.method }} · {{ item.id }}</small></div>
        <template v-for="ref in result.references.filter(r=>r.id===line.refId)" :key="ref.id">
          <div>{{ ref.title }} · {{ ref.id }}</div>
          <a v-if="ref.url" class="link" :href="ref.url" target="_blank" rel="noopener noreferrer">{{ t('Эх сурвалж','Source') }}</a>
          <div v-if="ref.attachment?.sha256"><small>SHA-256 · {{ ref.attachment.sha256 }}</small></div>
        </template>
      </details>
    </article>
    <small v-if="result.recordedAt">{{ result.recordedBy }} · {{ formatTime(result.recordedAt) }}</small>
  </section>
</template>
<style scoped>
article{overflow-wrap:anywhere;min-width:0}
.reading{font-variant-numeric:tabular-nums}
</style>
