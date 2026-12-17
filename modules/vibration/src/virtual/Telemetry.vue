<script setup>
import { computed, defineAsyncComponent } from 'vue';
import { useRouter,useRoute } from 'vue-router';
import { ArrowRight, Radio, Cable, Cpu, Activity, CheckCircle2, CircleX } from '@lucide/vue';
import { t, pretty } from '../client.js';
import { axes, rate, size, conditions, signs } from './plant.js';
import { sim, live, deviceName, trail, health, last, enabled, quality, signal, capture, toggleSensor, time, openRecord, label, saved } from './session.js';
const SpectrumPlot=defineAsyncComponent(()=>import('../components/SpectrumPlot.vue'));
const route=useRoute(),router=useRouter();
const capturesInOrder=computed(()=>{
  const key=route.params.id;
  return key?[...sim.records].sort((a,b)=>Number(b.key===key)-Number(a.key===key)):sim.records;
});
const path=computed(()=>route.path.split('/')[1]);
const states={ok:['Хэвийн','Normal'], warning:['Анхааруулга','Warning'], alarm:['Дохиолол','Alarm'], missing:['Дохио алга','No signal']};
const colors=['#5176e1','#269f93','#d29038'];
const traces=computed(()=>axes.map((a,i)=>({type:'scatter',mode:'lines+markers',name:a,line:{color:colors[i],width:2},
  marker:{size:3.5},x:trail.value.map(p=>p.sec),y:trail.value.map(p=>p.rms?.[i]??null),connectgaps:false})));
const thresholds=computed(()=>sim.limits.map((limit,i)=>({type:'line',xref:'paper',x0:0,x1:1,y0:limit,y1:limit,line:{width:1.5,dash:'dot',color:i?'#d5666c':'#d29038'}})));
const captures=computed(()=>sim.records.filter(r=>r.config.id===live.value.id&&r.psd));
const checks=computed(()=>[
  [t('Эх үүсвэр','Source'),sim.source==='iot'?'V-GW-01 · S-'+live.value.id:'V-'+sim.source+'.csv',quality.value!=='offline'],
  [t('Түүвэрлэлтийн давтамж','Sampling frequency'),pretty(rate)+' Hz',true],
  [t('Сувгийн тоо ба нэгж','Channels and units'),'X / Y / Z · m/s²',true],
  [t('Дээж ба үргэлжлэх хугацаа','Samples and duration'),pretty(size)+' × 3 · 5 s',true],
  [t('Дохионы бүрэн байдал','Signal integrity'),quality.value==='flat'?t('Z суваг тогтмол 0','Z stuck at zero'):quality.value==='offline'?'—':t('Хэвийн','Valid'),quality.value==='ok'],
]);
function save(){
  if(capture())router.push('/measurements');
}
function open(row,to){openRecord(row);router.push(to);}
</script>
<template>
  <template v-if="['iot','monitoring','overview'].includes(path)">
    <div class="vstats" v-if="path==='overview'">
      <RouterLink class="panel" v-for="item in [['/assets',t('Төхөөрөмж','Equipment'),sim.assets.length],['/iot',t('Холбогдсон','Online'),sim.assets.filter(a=>a.linked).length],['/measurements',t('Хэмжилт','Measurements'),sim.records.length],['/reviews',t('Хянах','Pending review'),sim.records.filter(r=>r.decision==='pending').length]]" :to="item[0]" :key="item[0]"><small>{{item[1]}}</small><strong>{{item[2]}}</strong></RouterLink>
    </div>
    <div class="panel vpad">
      <div class="vrow"><h2>{{live.id}} · {{deviceName(live)}}</h2><span class="vstate" :class="health">{{t(...states[health])}}</span>
        <div class="vspacer"></div>
        <button class="btn small" :disabled="!enabled" @click="toggleSensor"><Cable :size="15"/>{{live.linked?t('Мэдрэгч салгах','Disconnect sensor'):t('Холбох','Connect sensor')}}</button>
        <RouterLink class="btn small primary" :to="path==='iot'?'/import':'/analysis'">{{path==='iot'?t('Оролт ба Дата','Inputs & Data'):t('Спектр харах','View spectrum')}}<ArrowRight :size="15"/></RouterLink>
      </div>
      <div v-if="path==='iot'" class="vpipe">
        <span><Cpu/> {{live.id}} · DE-01</span><ArrowRight/><span><Radio/> S-{{live.id}} · XYZ</span><ArrowRight/><span><Cable/> V-GW-01</span><ArrowRight/><span><Activity/> {{t('Оролт ба Дата','Inputs & Data')}}</span>
      </div>
      <div class="vstats">
        <div v-for="(axis,i) in axes" :key="axis"><small :style="{borderLeft:'3px solid '+colors[i],paddingLeft:'6px'}">{{axis}} · RMS</small>
          <strong>{{pretty(live.linked?last?.rms?.[i]:null)}} <small>m/s²</small></strong></div>
        <div><small>{{t('Температур','Temperature')}}</small><strong>{{pretty(live.linked?last?.temp:null,1)}} <small>°C</small></strong></div>
      </div>
      <p v-if="health==='missing'" class="flash warn">{{!live.linked?t('Холболт салсан. Шинэ пакет хүлээн авахгүй.','Disconnected. New packets are unavailable.'):t(...signs.sensor)}}</p>
      <div class="vmuted">DE-01 · 25,600 Hz · {{sim.config.rpm}} RPM · {{t('Ачаалал','Load')}} {{sim.config.load}}% · {{t('Трендийн цэг бүр 0.2 секундийн RMS. Бүтэн хэмжилт 5 секунд.','Each trend point uses a 0.2 s RMS window. Full captures span 5 s.')}}</div>
      <SpectrumPlot :traces="traces" :shapes="thresholds" :height="path==='monitoring'?345:235" :view-key="'trend'+live.id" :x-title="t('Загварын хугацаа · s','Simulation time · s')" y-title="RMS · m/s²"/>
      <div class="vrow"><span class="vstate warning">{{t('Анхаарах','Warning')}} ≥ {{sim.limits[0]}}</span><span class="vstate alarm">{{t('Дохиолол','Alarm')}} ≥ {{sim.limits[1]}} m/s²</span>
        <RouterLink to="/standards">{{t('Сургалтын босго','Teaching thresholds')}}</RouterLink><div class="vspacer"></div>
        <RouterLink :to="path==='monitoring'?'/ai-analysis':'/monitoring'">{{path==='monitoring'?t('AI шинжилгээ','AI analysis'):t('Мониторинг','Monitoring')}} →</RouterLink>
      </div>
    </div>
    <div class="panel vpad" v-if="path==='monitoring'">
      <div class="vrow"><h2>{{t('Хадгалсан хэмжилтийн PSD ба загварын үнэлгээ','Saved PSD and model results')}}</h2><div class="vspacer"></div><RouterLink to="/measurements">{{t('Хэмжилтүүд','Measurements')}} →</RouterLink></div>
      <div class="vmuted" v-if="!captures.length">{{t('Хадгалсан хэмжилтийг спектрийн шинжилгээнд нээхэд PSD-ийн RMS энд нэмэгдэнэ.','Open a saved capture in Spectrum analysis to add its PSD RMS here.')}}</div>
      <div v-else class="vtable"><table><thead><tr><th>{{t('Бичлэг','Record')}}</th><th>PSD · RMS (X / Y / Z) · m/s²</th><th>{{t('Загварын таамаг','Prediction')}}</th><th></th></tr></thead>
        <tbody><tr v-for="r in captures" :key="r.key"><td>{{r.key}} · {{time(r.sec)}}</td><td>{{r.psd.map(x=>pretty(x)).join(' / ')}}</td>
          <td>{{r.model?t(...conditions[r.model]):'—'}}</td><td><button class="btn small" @click="open(r,'/ai-analysis')">{{t('Үнэлэх','Evaluate')}}</button></td></tr></tbody></table></div>
    </div>
    <div class="panel vpad" v-if="path!=='iot'"><h2>{{t('Төлөв өөрчлөгдсөн түүх','State changes')}}</h2>
      <div class="vmuted" v-if="!sim.alerts.length">{{t('Одоогоор босго даваагүй. «Нөхцөл» хэсгээс доголдол сонгож үзнэ үү.','No changes yet. Choose a fault in Scenario.')}}</div>
      <div v-for="(a,i) in sim.alerts.slice(0,8)" :key="i" class="vline"><span>{{time(a.sec)}} · {{a.id}}</span><span class="vstate" :class="a.state">{{t(...states[a.state])}}</span></div>
    </div>
  </template>
  <div v-else-if="path==='import'" class="panel vpad">
    <div class="vrow"><RouterLink class="btn small" :class="{primary:!route.query.step}" to="/import">1 · {{t('Эх үүсвэр','Source')}}</RouterLink>
      <RouterLink class="btn small" :class="{primary:route.query.step}" to="/import?step=quality">2 · {{t('Чанарын шалгалт','Quality checks')}}</RouterLink>
      <RouterLink class="btn small" to="/measurements">3 · {{t('Хэмжилтүүд','Measurements')}}</RouterLink>
    </div>
    <template v-if="!route.query.step">
      <h2>{{t('Өгөгдлийн эх үүсвэр','Data source')}}</h2>
      <div class="vrow"><button class="btn" v-for="id in ['iot','healthy','imbalance','outer']" :key="id" :class="{vactive:sim.source===id}" @click="sim.source=id" :disabled="!enabled">{{id==='iot'?'IoT · V-GW-01':'V-'+id+'.csv'}}</button></div>
      <p class="vmuted">{{t('Жишиг CSV сонгоход тухайн төлөвийн дохиог дотоодод үүсгэнэ. Хувийн файлыг энд оруулахгүй.','Sample CSV choices generate their signals locally. Personal uploads are disabled.')}}</p>
    </template>
    <h2>{{live.id}} · {{label(signal)}}</h2>
    <div class="vline" v-for="(check,i) in checks" :key="i"><span>{{check[0]}}</span><strong>{{check[1]}}</strong>
      <component v-if="route.query.step" :is="check[2]?CheckCircle2:CircleX" :color="check[2]?'#22947a':'#d46954'" :size="18"/></div>
    <p class="flash warn" v-if="quality!=='ok'">{{quality==='offline'?t('IoT холболтоо сэргээх эсвэл жишиг CSV сонгоно уу.','Connect the sensor or select a sample CSV.'):t(...signs.sensor)}}</p>
    <div class="vrow"><RouterLink class="btn small" to="/iot">IoT</RouterLink>
      <RouterLink class="btn primary small" v-if="!route.query.step" to="/import?step=quality">{{t('Шалгах','Check quality')}} →</RouterLink>
      <button class="btn primary small" v-else :disabled="quality!=='ok'||!enabled" @click="save">{{t('Хэмжилт хадгалах','Save measurement')}}</button></div>
  </div>
  <div v-else class="panel vpad">
    <div class="vrow"><h2>{{t('Хадгалсан хэмжилт','Saved captures')}} · {{sim.records.length}}</h2><div class="vspacer"></div>
      <RouterLink class="btn small primary" to="/import">{{t('Шинээр хэмжих','New measurement')}}</RouterLink></div>
    <div class="vtable"><table><thead><tr><th>{{t('Бичлэг','Record')}}</th><th>{{t('Төхөөрөмж','Equipment')}}</th><th>{{t('Эх үүсвэр','Source')}}</th><th>{{t('Төлөв','Condition')}}</th><th>RPM</th><th></th></tr></thead><tbody>
      <tr v-for="r in capturesInOrder" :key="r.key" :class="{vselected:saved?.key===r.key}"><td>{{r.key}} · {{time(r.sec)}}</td><td>{{r.config.id}}</td>
        <td>{{r.source==='iot'?'IoT':'V-'+r.source+'.csv'}}</td><td>{{label(r.config)}}</td><td>{{r.config.rpm}}</td>
        <td><div class="vrow"><button class="btn small" @click="open(r,'/analysis')">FFT / PSD</button><button class="btn small" @click="open(r,'/reviews')">{{t('Хянах','Review')}}</button></div></td></tr>
    </tbody></table></div>
  </div>
</template>
