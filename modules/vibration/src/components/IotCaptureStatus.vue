<script setup>
import {computed, onMounted, onUnmounted, ref, watch} from 'vue';
import {t} from '../client.js';
import {captureState, reasonText} from '../research/training.js';
const props=defineProps({packet:{type:Object,required:true},device:{type:Object,required:true},compact:Boolean});
const state=ref(null);
const notes={
  trend:['Зөвхөн мониторинг','Monitoring only'],
  review:['Чанарыг нягтлах','Quality review needed'],
  save:['Сонгоход хадгална','Saves on selection'],
  confirm:['Бүлгээ батлах','Confirm trial group'],
  label:['Шошго оруулах','Assign labels'],
  limited:['Хязгаарлалттай','Eligible with limits'],
  eligible:['Ашиглах боломжтой','Eligible'],
  unknown:['Төлөв тодорхойгүй','Status unavailable'],
};
const message=computed(()=>notes[state.value.status]?t(...notes[state.value.status]):reasonText(state.value.status,t));
let epoch=0;
async function refresh() {
  const seq=++epoch;
  let next;
  try { next=await captureState(props.packet,props.device); }
  catch { next={status:'unknown'}; }
  if(seq===epoch)state.value=next;
}
watch(()=>[props.packet,props.device],()=>{state.value=null;void refresh();},{immediate:true});
onMounted(()=>window.addEventListener('iot:synced',refresh));
onUnmounted(()=>{epoch++;window.removeEventListener('iot:synced',refresh);});
</script>
<template>
  <div v-if="state" class="capture-state" :class="{compact}">
    <span v-if="!compact">{{ t('Сервер хүлээн авсан','Received by server') }}</span>
    <RouterLink v-if="state.recordId" class="link" :to="'/measurements/'+state.recordId">{{ t('Хэмжилт хадгалсан','Measurement saved') }}</RouterLink>
    <span v-else-if="packet.wave && state.status!=='unknown'">{{ t('Хэмжилт хадгалаагүй','No local measurement') }}</span>
    <span>{{ packet.wave ? t('Сургалт','Training')+' · ' : '' }}{{ message }}</span>
  </div>
</template>
<style scoped>
.capture-state{display:flex;align-items:baseline;gap:8px 18px;flex-wrap:wrap;font-size:12px;line-height:1.5}
.capture-state.compact{display:grid;gap:1px;font-size:11px;margin-top:4px}
</style>
