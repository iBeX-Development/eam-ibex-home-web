<script setup>
import { ref,computed } from 'vue';
import { useRoute } from 'vue-router';
import { t } from '../client.js';
import { sim, time, log, canApprove, refresh } from './session.js';
const route=useRoute();
const roles={guide:['Танилцуулагч','Presenter'],observer:['Ажиглагч','Observer'],operator:['Оператор','Operator'],expert:['Шинжээч','Expert']};
const lo=ref(sim.limits[0]),hi=ref(sim.limits[1]);
const valid=computed(()=>Number.isFinite(lo.value)&&Number.isFinite(hi.value)&&lo.value>0&&hi.value>lo.value&&hi.value<=100);
function apply(){
  if(!valid.value||!canApprove.value)return;
  sim.limits=[lo.value,hi.value];refresh();
  log('Сургалтын босго шинэчилсэн','Training limits updated');
}
</script>
<template>
  <div class="panel vpad" v-if="route.path==='/standards'">
    <h2>V-SIM-01 · {{t('Хурдатгалын RMS','Acceleration RMS')}}</h2>
    <p>{{t('Гурван тэнхлэгээс аль нэгийнх нь RMS босгыг давахад мониторингийн төлөв солигдоно. Хадгалсан хэмжилт өөрийн тухайн үеийн босгоо хадгална.','Any axis can trigger a monitoring state change. Each saved capture retains its original limits.')}}</p>
    <div class="vstrip">{{t('Сургалтын зохиомол босго. Үйлдвэрлэгчийн болон ISO стандартын хязгаар гэж ашиглахгүй.','Fictional teaching values only. They do not represent ISO or manufacturer limits.')}}</div>
    <div class="vrow">
      <label class="field">{{t('Анхаарах','Warning')}} · m/s²<input type="number" min=".01" step=".01" max="100" :disabled="!canApprove" v-model.number="lo"/></label>
      <label class="field">{{t('Дохиолол','Alarm')}} · m/s²<input type="number" min=".01" step=".01" max="100" :disabled="!canApprove" v-model.number="hi"/></label>
      <button class="btn small primary" :disabled="!valid||!canApprove||(sim.limits[0]===lo&&sim.limits[1]===hi)" @click="apply">{{t('Хэрэглэх','Apply')}}</button>
      <RouterLink class="btn small" to="/monitoring">{{t('Мониторинг','Monitoring')}} →</RouterLink>
    </div>
    <p v-if="!valid" role="alert">0 &lt; {{t('Анхаарах','Warning')}} &lt; {{t('Дохиолол','Alarm')}} ≤ 100</p>
  </div>
  <div class="panel vpad" v-else>
    <div class="vrow"><h2>{{t('Виртуал хэрэглэгч','Virtual participant')}}</h2><div class="vspacer"></div>
      <select class="control" :aria-label="t('Дүр','Role')" v-model="sim.role" @change="log('Дүр сольсон','Role changed')">
        <option v-for="(name,key) in roles" :key="key" :value="key">{{t(...name)}}</option>
      </select>
    </div>
    <p>{{t('Ажиглагч үзнэ. Оператор хэмжилт авна. Шинжээч болон танилцуулагч хэмжилтийг хянаж, сургалтын босго тохируулна.','Observers can browse. Operators can capture. Experts and presenters can also review and set training limits.')}}</p>
    <div class="vstrip">{{t('Виртуал өгөгдөл энэ хуудасны санах ойд байна. Хуудсыг дахин ачаалахад жишээ сэргээгдэнэ. Бодит бүртгэл, API түлхүүр, IoT гарц ашиглахгүй.','Virtual data stays in page memory. Reloading restores the examples. Live accounts, API keys and gateways are disconnected.')}}</div>
    <div class="vrow">
      <RouterLink to="/standards" class="btn small">{{t('Стандартын сан','Standards library')}}</RouterLink>
      <RouterLink to="/settings/admin" class="btn small" v-if="route.path!=='/settings/admin'">{{t('Удирдлага ба аудит','Administration and audit')}}</RouterLink>
      <RouterLink to="/" class="btn small">{{t('Ерөнхий урсгал','Workflow')}}</RouterLink>
    </div>
    <template v-if="route.path==='/settings/admin'">
      <h2>{{t('Виртуал үйлдлийн түүх','Virtual activity log')}}</h2>
      <div class="vline" v-for="(entry,i) in sim.audit" :key="i"><span>{{time(entry.sec)}} · {{entry.id}}</span><strong>{{t(...entry.description)}}</strong><span>{{t(...roles[entry.role])}}</span></div>
    </template>
  </div>
</template>
