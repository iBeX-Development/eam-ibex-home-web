<script setup>
import { ref, computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import { FileDown, FileSpreadsheet } from '@lucide/vue';
import { pretty, prefs,t } from '../client.js';
import { sim, saved, subject, canApprove, decide, dsp, results, limits, label, log, time } from './session.js';
import { status, signs } from './plant.js';
const route=useRoute(), draft=ref(''), pending=ref(false), error=ref(false);
const selectedSummary=computed(()=>results.value.filter(r=>!sim.flowAxes||sim.flowAxes.includes(r.axis)));
const review=computed(()=>route.path.startsWith('/reviews'));
const names={pending:['Хяналт хүлээж буй','Pending review'],approved:['Зөвшөөрсөн','Approved'],returned:['Давтан хэмжих','Retake requested']};
const decision=computed(()=>saved.value?t(...names[saved.value.decision]):t('Хадгалаагүй','Unsaved'));
const states={ok:['Хэвийн','Normal'],warning:['Анхаарах','Warning'],alarm:['Дохиолол','Alarm']};
watch(()=>sim.active,()=>{draft.value='';error.value=false;});
async function download(format){
  const row=saved.value;
  if(!row||!dsp.value||pending.value)return;
  pending.value=true;error.value=false;
  const data={key:row.key,config:{...row.config},lang:prefs.lang,decision:decision.value,condition:label(subject.value),
    note:row.note,limits:row.limits,series:dsp.value.series.filter(s=>!sim.flowAxes||sim.flowAxes.includes(s.channelId)),summary:selectedSummary.value};
  try{
    const {pdf,sheet}=await import('./export.js');
    const file=format==='pdf'?await pdf(data,(await import('virtual:report-font')).default):await sheet(data);
    if(!sim.records.includes(row))return;
    const a=document.createElement('a');
    a.download='VIRTUAL-'+row.config.id+'-'+row.key+'.'+format;
    a.href=URL.createObjectURL(file);
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    log('Виртуал экспорт · '+format,'Virtual export · '+format,row.config.id);
  }catch{error.value=true;}finally{pending.value=false;}
}
</script>
<template>
  <div v-if="results.length" class="panel vpad">
    <div class="vrow"><span class="vbadge">VIRTUAL</span><h2>{{label(subject)}}</h2><div class="vspacer"></div><strong>{{decision}}</strong></div>
    <div class="vstrip">{{t(...signs[subject.fault])}}</div>
    <div class="vtable"><table><thead><tr><th>{{t('Суваг','Channel')}}</th><th>Hz</th><th>m/s² peak</th><th>RMS · m/s²</th><th>{{t('Сургалтын үнэлгээ','Training assessment')}}</th></tr></thead>
      <tbody><tr v-for="r in selectedSummary" :key="r.axis"><td>{{r.axis}}</td><td>{{pretty(r.peak.frequency)}}</td><td>{{pretty(r.peak.value)}}</td><td>{{pretty(r.rms)}}</td>
        <td><span class="vstate" :class="status(r.rms,limits)">{{t(...states[status(r.rms,limits)])}}</span></td></tr></tbody></table></div>
    <div class="vrow"><span class="vmuted">V-SIM-01 · {{limits.join(' / ')}} m/s² RMS · {{t('Зөвхөн сургалтын босго','Training limits only')}}</span>
      <RouterLink to="/standards">{{t('Стандартын сан','Standards library')}}</RouterLink></div>
    <div v-if="saved?.decision==='pending'&&review" class="vsub">
      <template v-if="canApprove">
        <label class="field">{{t('Шинжээчийн сургалтын тэмдэглэл','Training review note')}}<textarea v-model="draft" maxlength="350" rows="3" :placeholder="t('Зөвхөн жишээ тайлбар оруулна уу.','Use a fictional comment only.')"></textarea></label>
        <div class="vrow"><button class="btn small primary" @click="decide('approved',draft)">{{t('Зөвшөөрөх','Approve')}}</button>
          <button class="btn small" @click="decide('returned',draft)">{{t('Давтан хэмжүүлэх','Request retake')}}</button></div>
      </template>
      <p v-else>{{t('Шийдвэр гаргахын тулд виртуал шинжээчийн дүрийг сонгоно уу.','Select the virtual expert role to review.')}}</p>
    </div>
    <p v-if="saved&&saved.decision!=='pending'" class="vstrip">{{time(saved.reviewed)}} · {{saved.note||decision}}</p>
    <div class="vrow">
      <RouterLink v-if="saved?.decision==='returned'" to="/import" class="btn small">{{t('Давтан хэмжих','Retake')}}</RouterLink>
      <RouterLink to="/analysis" class="btn small">FFT / PSD</RouterLink>
      <RouterLink v-if="review" to="/reports" class="btn small primary">{{t('Тайлан нээх','Open report')}} →</RouterLink>
      <template v-else>
        <RouterLink to="/reviews" class="btn small">{{t('Шинжээчийн хяналт','Expert review')}}</RouterLink><div class="vspacer"></div>
        <button v-for="fmt in ['xlsx','pdf']" :key="fmt" class="btn small primary" :disabled="pending||!saved" @click="download(fmt)">
          <FileDown v-if="fmt==='pdf'" :size="15"/><FileSpreadsheet v-else :size="15"/> {{fmt==='xlsx'?'Excel · XYZ / FFT / PSD':'PDF'}}</button>
      </template>
    </div>
    <div v-if="pending" role="status">{{t('Файл бэлтгэж байна…','Preparing file…')}}</div>
    <p v-if="error" class="flash error" role="alert">{{t('Файл үүссэнгүй. Дахин оролдоно уу.','Export failed. Try again.')}}</p>
    <div class="vmuted" v-if="!saved">{{t('Хяналт болон экспортод эхлээд хэмжилтийг хадгална уу.','Save this capture before review or export.')}}</div>
  </div>
</template>
