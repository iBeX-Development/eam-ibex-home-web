<script setup>
import {computed, onMounted, onUnmounted, ref, shallowRef, watch} from 'vue';
import {useRoute} from 'vue-router';
import {Cpu} from '@lucide/vue';
import {t,formatTime,pretty} from '../client.js';
import {applyModel, compatible, inventory, passes, reasonText, registry, state} from '../research/training.js';
import {algorithms,classes} from '../research/field-models.js';
import '../research/lab.css';

const props = defineProps({ monitoring:Boolean });
const route=useRoute();
const options=shallowRef([]), rows=shallowRef([]), selected=ref(''), input=ref(''), result=ref(null);
const unavailable=ref(false);
const error=ref(''), busy=ref(false), loaded=ref(false), follow=ref(false);
const chosen=computed(()=>options.value.find(item=>item.key===selected.value));
const candidates=computed(()=>!chosen.value ? [] : rows.value
  .filter(r=>(!props.monitoring||r.iot)&&(!props.monitoring||!route.query.device||r.device===route.query.device))
  .flatMap(r=>r.channels.map(c=>({...r,channel:c.id,channelName:c.name,key:r.revision+'_'+c.id})))
  .filter(row=>compatible(chosen.value.run,row)).sort((a,b)=>Date.parse(b.time)-Date.parse(a.time)));
const record=computed(()=>candidates.value.find(r=>r.key===input.value));
const profile=computed(()=>chosen.value.run.data.inputs[0]);
let epoch=0;
async function load() {
  const token=++epoch;
  error.value='';
  try {
    const runs=await registry();
    const models=runs.flatMap(run=>run.data.models.filter(m=>passes(run.data,m)&&state(run,m.id)==='approved')
      .map(m=>({key:run.id+'_'+m.id, run, id:m.id})));
    const records=models.length?await inventory():[];
    if(token!==epoch)return;
    options.value=models;rows.value=records;
    const key=selected.value || route.query.model;
    const kept=key ? models.find(m=>m.key===key) : unavailable.value ? null : models[0];
    unavailable.value=!kept && !!(key || unavailable.value);
    if (!kept) follow.value=false;
    selected.value=kept?.key || '';
    if(!record.value || follow.value) input.value=candidates.value[0]?.key || '';
    if(!record.value || !chosen.value) result.value=null;
  }catch(e){error.value=reasonText(e,t);}
  finally{loaded.value=true;}
}
watch(()=>route.query.model,()=>{selected.value='';unavailable.value=false;follow.value=false;void load();});
watch(selected,()=>{if(selected.value)unavailable.value=false;input.value=candidates.value[0]?.key||'';result.value=null;error.value='';});
watch(input,()=>{result.value=null;error.value='';});
watch(()=>route.query.device,()=>{input.value=candidates.value[0]?.key||'';});
async function score() {
  if(!record.value || busy.value)return;
  const key=selected.value, sample=input.value;
  busy.value=true;result.value=null;error.value='';
  try{
    const answer=await applyModel(chosen.value.run.id,chosen.value.id,record.value);
    if(key===selected.value&&sample===input.value)result.value=answer;
  }catch(e){error.value=reasonText(e,t);}
  finally{busy.value=false;}
}
async function onSync(){
  const id=input.value;
  await load();
  if(follow.value && input.value!==id && record.value && !busy.value) await score();
}
async function watchLatest() {
  if (!follow.value) return;
  input.value=candidates.value[0]?.key||'';
  if (input.value) await score();
}
onMounted(()=>{void load();window.addEventListener('iot:synced',onSync);window.addEventListener('focus',load);});
onUnmounted(()=>{epoch++;window.removeEventListener('iot:synced',onSync);window.removeEventListener('focus',load);});
</script>
<template>
  <article class="lab panel stack compact">
    <div class="row spread">
      <h2 class="row"><Cpu :size="17"/>{{ monitoring?t('IoT долгионы ангилал','IoT waveform classification'):t('Сургасан загвараар үнэлэх','Classify with a trained model') }}</h2>
      <RouterLink class="link" :to="{path:'/research',query:{tab:'models',run:chosen?.run.id}}">{{ t('Загварын сан','Model registry') }}</RouterLink>
    </div>
    <div v-if="unavailable" class="flash warn row">
      {{ t('Сонгосон загварын баталгаа хүчингүй эсвэл загвар олдсонгүй.', 'The requested model is unavailable or no longer approved.') }}
      <select v-if="options.length" v-model="selected" :aria-label="t('Өөр загвар сонгох','Choose another model')">
        <option value="" disabled>{{ t('Өөр загвар сонгох','Choose another model') }}</option>
        <option v-for="m in options" :key="m.key" :value="m.key">{{ algorithms[m.id] }} · {{ m.run.name || formatTime(m.run.createdAt) }} · {{ m.run.hash.slice(0,8) }}</option>
      </select>
    </div>
    <template v-else-if="chosen">
      <div class="lab-filter row">
        <label class="field"><span>{{ t('Баталсан загвар','Approved model') }}</span>
          <select v-model="selected" :disabled="busy||follow"><option v-for="m in options" :key="m.key" :value="m.key">{{ algorithms[m.id] }} · {{ m.run.name||formatTime(m.run.createdAt) }} · {{ m.run.hash.slice(0,8) }}</option></select></label>
        <label v-if="candidates.length" class="field"><span>{{ t('Шинэ хэмжилт','New measurement') }}</span>
          <select v-model="input" :disabled="busy||follow"><option v-for="r in candidates" :value="r.key" :key="r.key">{{ formatTime(r.time) }} · {{ r.point }} · {{ r.channelName }} · {{ r.name }}</option></select></label>
        <button v-if="candidates.length" class="btn small" :disabled="!record||busy" @click="score">{{ t('Үнэлэх','Classify') }}</button>
      </div>
      <p class="muted">{{ profile.axis }} · {{ profile.unit }} · {{ pretty(profile.hz) }} Hz ·
        {{ !candidates.length?t('Тохирох шинэ долгион алга. Сургалт, шалгалтын бичлэгийг хассан.','No compatible new waveform. Training and validation inputs are excluded.'):t('Шинжээчийн хяналт шаардлагатай урьдчилсан үнэлгээ.','Preliminary classification for analyst review.') }}</p>
      <label v-if="monitoring" class="row"><input type="checkbox" v-model="follow" :disabled="busy" @change="watchLatest"/>
        {{ t('Энэ хуудас нээлттэй үед шинээр орж ирсэн хамгийн сүүлийн тохирох IoT долгионыг үнэлэх','Evaluate the latest compatible IoT waveform while this page is open') }}</label>
      <div v-if="result && record" class="lab-output stack compact" aria-live="polite">
        <div class="row"><strong>{{ result.label ? t(...classes[result.label]) : t('Оноо тэнцсэн тул төлөв тодорхойгүй','Inconclusive · tied scores') }}</strong>
          <RouterLink class="link" :to="'/measurements/'+record.id">{{ result.point }} · {{ result.channel }} · {{ formatTime(result.time) }}</RouterLink></div>
        <span>{{ t('Загварын харьцангуй оноо','Relative model scores') }} · {{ result.labels.map((key,i)=>t(...classes[key])+' '+pretty(result.scores[i],3)).join(' · ') }}</span>
        <small v-if="result.limited">{{ t('Оролт эсвэл сургалтын өгөгдөлд чанарын тэмдэглэл бий. Калибровк, горимыг шалгана уу.', 'Input or training data carries quality notes. Review calibration and operating conditions.') }}</small>
      </div>
    </template>
    <p class="muted" v-else-if="loaded">{{ t('Баталсан загвар алга. Өөрийн хэмжилтээр загвар сургаж, үр дүнг шинжээчээр батлуулна уу.', 'No approved models. Train on measurements and get analyst approval.') }}
      <RouterLink class="link" :to="{path:'/research',query:{tab:'training',source:monitoring?'iot':undefined}}">{{ t('Загвар сургах','Train models') }}</RouterLink></p>
    <p v-if="error" class="flash error" role="alert">{{ error }}</p>
  </article>
</template>
