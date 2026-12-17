<script setup>
import { computed, defineAsyncComponent, watch } from 'vue';
import { useRoute } from 'vue-router';
import { t } from '../client.js';
import { sim, subject, available, capture, saved, follow, openRecord, compute, failed, busy, enabled, label, quality, time } from './session.js';

const Equipment=defineAsyncComponent(()=>import('./Equipment.vue'));
const Telemetry=defineAsyncComponent(()=>import('./Telemetry.vue'));
const Spectrum=defineAsyncComponent(()=>import('./Spectrum.vue'));
const Models=defineAsyncComponent(()=>import('./Models.vue'));
const Report=defineAsyncComponent(()=>import('./Report.vue'));
const Settings=defineAsyncComponent(()=>import('./Settings.vue'));
const route=useRoute();
const path=computed(()=>route.path.split('/')[1]);
const isModel=computed(()=>['research','ai-analysis'].includes(path.value));
const evidence=computed(()=>isModel.value||['analysis','reports','reviews'].includes(path.value));
const view=computed(()=>({
  assets:Equipment,overview:Telemetry,iot:Telemetry,monitoring:Telemetry,measurements:Telemetry,import:Telemetry,
  analysis:Spectrum,bearings:Spectrum,research:Models,'ai-analysis':Models,reports:Report,reviews:Report,
})[path.value]||Settings);
function update(){
  if(!available.value||!evidence.value)return;
  if(path.value!=='research')compute();
  if(isModel.value)compute('score');
}
watch(()=>[route.path,JSON.stringify(subject.value),sim.algorithm,available.value],(_,old,cleanup)=>{
  const timer=setTimeout(update,130);
  cleanup(()=>clearTimeout(timer));
},{immediate:true});
function choose(key){
  const row=sim.records.find(r=>r.key===key);
  if(row)openRecord(row);else follow();
}
function take(){
  sim.source='iot';
  if(quality.value==='ok')capture(true);
}
</script>
<template>
  <div class="vpage">
    <div class="vrow">
      <h1>{{route.meta.label?t(...route.meta.label):'Virtual'}}</h1>
      <div class="vspacer"></div>
      <template v-if="evidence">
        <select class="control" :aria-label="t('Хэмжилт сонгох','Select capture')" :value="sim.active" @change="choose($event.target.value)">
          <option value="">{{t('Одоогийн дохио','Current signal')}} · {{sim.config.id}}</option>
          <option v-for="r in sim.records" :key="r.key" :value="r.key">{{r.key}} · {{r.config.id}} · {{label(r.config)}} · {{time(r.sec)}}</option>
        </select>
        <button class="btn small primary" v-if="!saved" :disabled="!available||!enabled" @click="take">{{t('Хэмжилт хадгалах','Save measurement')}}</button>
        <button class="btn small" v-else @click="follow">{{t('Одоогийн дохио','Current signal')}}</button>
        <RouterLink class="btn small" to="/reports?tab=export" v-if="path==='analysis'">{{t('Excel экспортлох','Excel export')}}</RouterLink>
      </template>
      <RouterLink class="btn small" to="/">{{t('Ерөнхий урсгал','Workflow')}}</RouterLink>
    </div>
    <div class="vmuted" v-if="evidence">
      {{saved?saved.key:t('Урьдчилсан харагдац','Live preview')}} · {{subject.id}} · {{label(subject)}} · {{subject.rpm}} RPM · {{subject.load}}% · {{ sim.flowAxes&&['analysis','reports','reviews'].includes(path)?sim.flowAxes.join(' / '):'XYZ' }} · 25,600 Hz · 5 s
    </div>
    <div v-if="!enabled" class="flash warn">{{t('Ажиглагчийн дүрээр үзэж байна.','Viewing as an observer.')}} <RouterLink to="/settings">{{t('Дүр солих','Change role')}}</RouterLink></div>
    <div v-if="evidence&&!available" class="panel vpad">
      <h2>{{t('Одоогийн дохиог шинжлэх боломжгүй','Current signal unavailable')}}</h2>
      <p>{{t('Мэдрэгчийн холболт, Z сувгийг шалгана уу. Эсвэл дээрээс хадгалсан хэмжилт сонгоно уу.','Check the sensor connection and Z channel, or select a saved capture above.')}}</p>
      <RouterLink class="btn small primary" to="/iot">{{t('IoT холболт','IoT connections')}}</RouterLink>
    </div>
    <template v-else>
      <div v-if="evidence&&(failed.analysis||isModel&&failed.model)" class="flash error" role="alert">
        {{t('Дотоод тооцоолол амжилтгүй боллоо.','Local computation failed.')}} <button class="btn small" @click="update">{{t('Дахин оролдох','Retry')}}</button>
      </div>
      <div v-if="evidence&&(busy.analysis||isModel&&busy.model)" class="vcomputing" role="status">{{t('Виртуал дохиог боловсруулж байна…','Processing synthetic signals…')}}</div>
      <component :is="view"/>
    </template>
  </div>
</template>
