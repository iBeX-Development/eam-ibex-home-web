<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Maximize2, RotateCcw } from '@lucide/vue';
import { pretty, t } from '../client.js';
import SpectrumPlot from '../components/SpectrumPlot.vue';
import { axes, bearings, frequencies, plotPoints, signs } from './plant.js';
import { sim, subject, dsp, results, reference } from './session.js';
const route=useRoute(), mode=ref('fft'), shown=ref([...(sim.flowAxes||axes)]), max=ref(subject.value.fault==='gear'?2000:250);
const reset=ref(0), panel=ref(null), seconds=ref(.2);
const colors=['#4b73e5','#21a58f','#da9031'];
const refIndex=computed(()=>sim.selectedBearing??subject.value.bearing);
const refs=computed(()=>frequencies(subject.value.rpm,refIndex.value));
const domain=computed(()=>[0,mode.value==='waveform'?seconds.value:max.value]);
const markers=computed(()=>{
  if(mode.value==='waveform'||!sim.marks)return [];
  const group=Object.entries(refs.value).map(([name,hz])=>({name,hz,kind:name.includes('×')||name==='GMF'?'shaft':'bearing'}));
  const primary=({outer:'BPFO',inner:'BPFI',ball:'BSF',cage:'FTF'})[subject.value.fault];
  if(primary&&primary!=='BSF')group.push({name:'2× '+primary,hz:2*refs.value[primary],kind:'bearing'});
  return group.filter(m=>m.hz<=max.value).map(m=>({...m,rpm:subject.value.rpm,source:'Virtual'}));
});
const current=computed(()=>dsp.value?.series.filter(s=>s.method===mode.value)||[]);
const traces=computed(()=>{
  const list=current.value.filter(s=>shown.value.includes(s.channelId)).map(s=>({
    ...plotPoints(s,domain.value[1]),type:'scatter',mode:'lines',name:s.channelId,
    line:{width:1.5,color:colors[axes.indexOf(s.channelId)]}}));
  const b=dsp.value?.baseline?.find(s=>s.method===mode.value);
  if(b&&sim.overlay&&shown.value.includes('X'))list.push({...plotPoints(b,domain.value[1]),name:t('Хэвийн · X','Baseline · X'),type:'scatter',mode:'lines',line:{width:1.7,color:'#9a73d2',dash:'dot'}});
  return list;
});
function toggle(axis){
  if(shown.value.includes(axis)){
    if(shown.value.length>1)shown.value=shown.value.filter(x=>x!==axis);
  }else shown.value.push(axis);
}
function expand(){
  if(document.fullscreenElement)document.exitFullscreen();
  else panel.value?.requestFullscreen?.().catch(()=>{panel.value.classList.toggle('vlarge');});
}
const hasFull=typeof document!=='undefined'&&document.fullscreenEnabled;
watch(()=>sim.active,()=>{shown.value=[...(sim.flowAxes||axes)];});
watch(()=>subject.value.fault,f=>{if(f==='gear')max.value=2000;if(f==='cavitation')max.value=12800;});
</script>
<template>
  <div v-if="route.path==='/bearings'" class="panel vpad">
    <h2>{{t('Холхивчны лавлах загвар','Bearing reference models')}}</h2>
    <p class="vmuted">{{t('Сургалтын холхивчийн хүрэлцэх өнцгийг 0° гэж үзэв. Сонголт зөвхөн лавлах шугамд нөлөөлнө.','Fictional bearings use a 0° contact angle. Selection changes reference lines only.')}}</p>
    <div class="vline" v-for="(b,i) in bearings" :key="b.code"><strong>{{b.code}}</strong><span>{{b.balls}} · {{t('өнхрөх биет','rolling elements')}} · d/D = {{b.ratio}}</span>
      <button class="btn small" :class="{vactive:i===refIndex}" @click="sim.selectedBearing=i">{{i===refIndex?t('Сонгосон','Selected'):t('Сонгох','Select')}}</button>
    </div>
    <RouterLink to="/analysis" class="btn primary small">{{t('Спектртэй тулгах','Compare with spectrum')}} →</RouterLink>
  </div>
  <div v-else class="panel vspectrum" ref="panel">
    <div class="vrow vtools">
      <button v-for="m in ['fft','psd','waveform']" :key="m" class="btn small" :class="{vactive:m===mode}" :aria-pressed="m===mode" @click="mode=m">{{m==='waveform'?t('Долгион','Waveform'):m.toUpperCase()}}</button>
      <div class="vspacer"></div>
      <template v-if="mode!=='waveform'">
        <button v-for="f in [100,250,2000,12800]" class="btn small" :class="{vactive:f===max}" :key="f" @click="max=f">0–{{pretty(f)}} Hz</button>
      </template>
      <template v-else><button v-for="s in [.2,1,5]" class="btn small" :class="{vactive:seconds===s}" :key="s" @click="seconds=s">0–{{s}} s</button></template>
      <button class="btn small" :aria-label="t('Хүрээ сэргээх','Reset zoom')" @click="reset++"><RotateCcw :size="15"/></button>
      <button v-if="hasFull" class="btn small" :aria-label="t('Бүтэн дэлгэц','Full screen')" @click="expand"><Maximize2 :size="15"/></button>
    </div>
    <div class="vgraph">
      <SpectrumPlot v-if="current.length" :traces="traces" :markers="markers" :axis-range="{x:domain}" :domain="domain" :spectrum="true" :legend="false"
        :view-key="[dsp.series[0].id,mode,domain[1],reset].join('-')" :x-title="mode==='waveform'?t('Хугацаа · s','Time · s'):t('Давтамж · Hz','Frequency · Hz')" :y-title="current[0]?.yUnit"/>
    </div>
    <div class="vrow vtools">
      <button class="btn small" v-for="a in (sim.flowAxes||axes)" :key="a" :aria-pressed="shown.includes(a)" :class="{vactive:shown.includes(a)}" @click="toggle(a)"><i class="vdot" :style="{background:colors[axes.indexOf(a)]}"></i>DE · {{a}}</button>
      <label v-if="dsp?.baseline&&shown.includes('X')"><input type="checkbox" v-model="sim.overlay"/> {{t('Хэвийн · X','Baseline · X')}}</label>
      <div class="vspacer"></div>
      <label v-if="mode!=='waveform'"><input type="checkbox" v-model="sim.marks"/> {{t('Лавлах ба гармоник','Reference harmonics')}}</label>
      <select class="control" :value="refIndex" @change="sim.selectedBearing=+$event.target.value" :aria-label="t('Холхивч','Bearing')">
        <option v-for="(b,i) in bearings" :key="i" :value="i">{{b.code}}</option>
      </select>
    </div>
  </div>
  <div class="panel vpad">
    <div class="vrow"><h2>{{reference.code}} · {{subject.rpm}} RPM</h2><span class="vmuted">{{t('Тооцоолсон лавлах давтамж','Calculated reference frequencies')}}</span><div class="vspacer"></div>
      <RouterLink v-if="route.path!=='/bearings'" to="/bearings">{{t('Каталогоос сонгох','Choose from catalogue')}}</RouterLink></div>
    <div class="vfreq"><span v-for="(hz,name) in refs" :key="name"><small>{{name}}</small><strong>{{pretty(hz)}} Hz</strong></span></div>
    <div class="vstrip">{{t(...signs[subject.fault])}}</div>
  </div>
  <div class="panel vpad" v-if="results.length"><h2>{{t('Бүтэн спектрийн оргил ба RMS','Full spectrum peaks and RMS')}}</h2>
    <div class="vtable"><table><thead><tr><th>{{t('Суваг','Axis')}}</th><th>Hz</th><th>m/s² peak</th><th>PSD · RMS (m/s²)</th><th>{{t('Долгион','Waveform')}} · RMS (m/s²)</th></tr></thead><tbody>
      <tr v-for="r in results.filter(item=>shown.includes(item.axis))" :key="r.axis"><td>{{r.axis}}</td><td>{{pretty(r.peak?.frequency)}}</td><td>{{pretty(r.peak?.value,4)}}</td><td>{{pretty(r.psd)}}</td><td>{{pretty(r.rms)}}</td></tr>
    </tbody></table></div>
    <div class="vrow"><RouterLink class="btn small" to="/monitoring">{{t('Мониторинг','Monitoring')}}</RouterLink><RouterLink class="btn small" to="/reviews">{{t('Шинжээчийн хяналт','Expert review')}}</RouterLink><RouterLink class="btn primary small" to="/ai-analysis">{{t('AI шинжилгээ','AI analysis')}} →</RouterLink></div>
  </div>
</template>
