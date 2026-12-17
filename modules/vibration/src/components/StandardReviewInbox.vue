<script setup>
import {ref} from 'vue';
import {t,formatTime} from '../client.js';
import {reviewService} from '../preview/standard-workflow.js';
import StandardScope from './StandardScope.vue';

defineProps({items:Array});
const emit=defineEmits(['changed','failure']);
const notes=ref({}),sending=ref(false);
async function decide(id,action) {
  sending.value=true;
  try {
    await reviewService({id,action,note:notes.value[id]});
    delete notes.value[id];
    emit('changed');
  } catch(e) { emit('failure',e.message); }
  finally { sending.value=false; }
}
</script>
<template>
  <section v-if="items.length" class="panel stack compact">
    <h2>{{ t('Миний хянах дүрмүүд','Assigned for my review') }} · {{ items.length }}</h2>
    <details v-for="{id,packet:r,createdAt,author} in items" :key="id" class="series-row">
      <summary>{{ r.code }} · {{ r.edition }} · {{ r.title }} · v{{ r.version }} · {{ formatTime(createdAt) }}</summary>
      <div class="stack compact" style="overflow-wrap:anywhere">
        <small>{{ t('Илгээсэн хэрэглэгч','Submitted by') }} · {{ author.slice(0,12) }}</small>
        <small v-if="r.validFrom || r.validThrough">{{ t('Хүчинтэй хугацаа','Validity') }} · {{ r.validFrom || '…' }} – {{ r.validThrough || '…' }} UTC</small>
        <strong>{{ r.publisher }} · {{ r.clause }}</strong>
        <StandardScope v-if="r.applicability" :scope="r.applicability"/>
        <p v-else>{{ [r.metric,r.unit,r.equipment,r.regime,r.band].filter(Boolean).join(' · ') }}</p>
        <p v-if="r.rule">{{ r.rule }}</p>
        <p v-if="r.replacesId">{{ t('Орлуулах бүртгэл','Replaces') }} · {{ r.replacesId }}</p>
        <a v-if="r.url" :href="r.url" class="link" target="_blank" rel="noopener noreferrer">{{ t('Эхийн холбоос','Source link') }}</a>
        <small v-if="r.attachmentSha256">SHA-256 · {{ r.attachmentSha256 }}</small>
        <label class="field"><span>{{ t('Эх заалт, нэгж, горим, босгыг шалгасан тайлбар','Review of the source, units, operating conditions and limit') }}</span>
          <textarea v-model.trim="notes[id]" maxlength="500"></textarea></label>
        <div class="row">
          <button class="btn primary" :disabled="sending||!notes[id]" @click="decide(id,'approve')">{{ t('Хянаж зөвшөөрөх','Approve review') }}</button>
          <button class="btn" :disabled="sending||!notes[id]" @click="decide(id,'return')">{{ t('Засварт буцаах','Request changes') }}</button>
        </div>
      </div>
    </details>
  </section>
</template>
