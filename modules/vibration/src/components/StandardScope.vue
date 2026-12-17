<script setup>
import { computed } from 'vue';
import { t } from '../client.js';
import { metricNames } from '../preview/standard-assessment.js';
const props=defineProps({scope:{type:Object,required:true}});
const a=computed(()=>props.scope);
</script>
<template>
  <div class="series-row stack compact" style="overflow-wrap:anywhere">
    <strong>{{ [a.equipmentLocation,a.equipment,a.point,a.axis,a.regime].filter(Boolean).join(' · ') }}</strong>
    <span>{{ metricNames[a.quantity] ? t(...metricNames[a.quantity]) : a.quantity }} · {{ a.startHz }}–{{ a.endHz }} Hz · RMS ≤ {{ a.limit }} {{ a.unit }}</span>
    <small v-if="a.schema===2">RPM {{ a.rpmMode==='range'?a.rpmMin+'–'+a.rpmMax:t('бүгд','any') }} ·
      {{ t('Ачаалал','Load') }} {{ a.loadMode==='range'?a.loadMin+'–'+a.loadMax+'%':a.loadMode==='exact'?a.loadCondition:t('бүгд','any') }}</small>
    <span v-else class="flash warn">{{ t('Өмнөх дүрэм. Тоон үнэлгээнд ашиглахын өмнө шинэ ноорог үүсгэж цэг, горимоо батална уу.','Legacy rule. Create a new draft and verify the point and operating conditions before numerical use.') }}</span>
  </div>
</template>
