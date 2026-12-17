<script setup>
import { ref, computed, reactive } from 'vue';
import { Plus, Pencil, ArrowRight, Search } from '@lucide/vue';
import { prefs,t } from '../client.js';
import { groups, areas, bearings } from './plant.js';
import { sim, live, deviceName, enabled, selectAsset, log, catalog } from './session.js';
const query=ref(''), group=ref(''), area=ref(-1), editing=ref(''), form=reactive({});
const models=computed(()=>catalog.value.filter(m=>m.mining?.group===form.group));
const names=id=>groups.find(row=>row.id===id)[prefs.lang];
const rows=computed(()=>sim.assets.filter(d=>(!group.value||group.value===d.group)&&(area.value===-1||d.area===area.value)&&
  [deviceName(d),d.id,d.model,names(d.group)].join(' ').toLowerCase().includes(query.value.trim().toLowerCase())));
const duplicate=computed(()=>editing.value==='new'&&sim.assets.some(d=>d.id==='V-'+form.code.trim().toUpperCase()));
function show(d) {
  editing.value=d?.id??'new';
  Object.assign(form,{code:d?d.id.slice(2):'UNIT-'+(sim.assets.length+1),name:d?deviceName(d):'',
    group:d?.group??'MOT',rpm:d?.rpm??1480,kw:d?.kw??315,area:d?.area??3,bearing:d?.bearing??0,model:d?.model||''});
}
function save(){
  if(!enabled.value||duplicate.value||!form.name.trim()||!form.code.trim())return;
  const row={id:'V-'+form.code.trim().toUpperCase(),name:[form.name.trim(),form.name.trim()],group:form.group,
    rpm:form.rpm,kw:form.kw,area:form.area,bearing:form.bearing,model:form.model};
  if(editing.value==='new')sim.assets.unshift({...row,linked:true});
  else Object.assign(live.value,row);
  editing.value='';selectAsset(sim.assets.find(d=>d.id===row.id));
  query.value=group.value='';area.value=-1;
  log('Төхөөрөмж хадгалсан','Saved equipment');
}
</script>
<template>
  <div class="panel vpad">
    <div class="vrow">
      <div><h2>{{live.id}} · {{deviceName(live)}}</h2>
        <div class="vmuted">{{t(...areas[live.area])}} · {{live.kw}} kW · {{live.rpm}} RPM · {{bearings[live.bearing].code}} {{live.model?' · '+live.model:''}}</div>
      </div>
      <div class="vspacer"></div>
      <button class="btn small" :disabled="!enabled||live.id==='V-MOT-01'" :title="live.id==='V-MOT-01'?t('Танилцуулгын үндсэн төхөөрөмж','Reserved for walkthrough'):''" @click="show(live)"><Pencil :size="14"/>{{t('Засах','Edit')}}</button>
      <button class="btn small" :disabled="!enabled" @click="show()"><Plus :size="15"/>{{t('Төхөөрөмж нэмэх','Add equipment')}}</button>
      <RouterLink to="/iot" class="btn primary small">{{t('IoT холболт','IoT connections')}}<ArrowRight :size="15"/></RouterLink>
    </div>
    <div class="vstrip">DE-01 · {{t('Хөтлөх талын холхивч','Drive-end bearing')}} &nbsp; / &nbsp; X, Y · {{t('Радиаль','Radial')}} &nbsp; / &nbsp; Z · {{t('Тэнхлэгийн дагуу','Axial')}} &nbsp; / &nbsp; {{t('Мэдрэгч','Sensor')}} · S-{{live.id}}</div>
    <form v-if="editing" @submit.prevent="save" class="vsub">
      <div class="vform">
        <label class="field">{{t('Код','Code')}} · V-<input required maxlength="22" pattern="[a-zA-Z0-9_\-]+" v-model="form.code" :disabled="editing!=='new'"/></label>
        <label class="field">{{t('Виртуал нэр','Virtual name')}}<input required maxlength="60" v-model="form.name" :placeholder="t('Жишээ хөдөлгүүр','Demo motor')"/></label>
        <label class="field">{{t('Байршил','Location')}}<select v-model="form.area"><option v-for="(a,i) in areas" :key="i" :value="i">{{t(...a)}}</option></select></label>
        <label class="field">{{t('Ангилал','Category')}}<select v-model="form.group" @change="form.model=''"><option v-for="g in groups" :key="g.id" :value="g.id">{{g[prefs.lang]}}</option></select></label>
        <label class="field">{{t('Загварын лавлах','Model reference')}}<select v-model="form.model"><option value="">{{t('Гар тохиргоо','Manual')}}</option><option v-for="m in models" :key="m.id" :value="m.manufacturer+' '+m.model">{{m.manufacturer}} · {{m.model}}</option></select></label>
        <label class="field">RPM<input required min="60" max="3600" type="number" v-model.number="form.rpm"/></label>
        <label class="field">kW<input required min="0.1" max="25000" step="0.1" type="number" v-model.number="form.kw"/></label>
        <label class="field">{{t('Холхивч','Bearing')}}<select v-model="form.bearing"><option v-for="(b,i) in bearings" :key="b.code" :value="i">{{b.code}}</option></select></label>
      </div>
      <div class="vrow"><span class="vmuted">{{t('Загварын нэрийг лавлагаанд ашиглана. Зөвхөн зохиомол үзүүлэлт оруулна уу.','Models are references. Enter fictional specifications only.')}}</span><span v-if="duplicate" role="alert">{{t('Код давхардлаа','Code already used')}}</span>
        <button class="btn small primary" :disabled="duplicate||!form.name.trim()">{{t('Хадгалах','Save')}}</button><button class="btn small" type="button" @click="editing=''">{{t('Болих','Cancel')}}</button></div>
    </form>
  </div>
  <div class="panel vpad">
    <div class="vrow">
      <Search :size="16"/><input class="control" type="search" :placeholder="t('Код, нэр, загвар','Code, name, model')" v-model="query" :aria-label="t('Хайх','Search')"/>
      <select class="control" v-model="area" :aria-label="t('Байршил','Location')"><option :value="-1">{{t('Бүх байршил','All areas')}}</option><option v-for="(a,i) in areas" :key="i" :value="i">{{t(...a)}}</option></select>
      <select class="control" v-model="group" :aria-label="t('Ангилал','Category')"><option value="">{{t('Бүх ангилал','All groups')}}</option><option v-for="g in groups" :value="g.id" :key="g.id">{{g[prefs.lang]}}</option></select>
      <span class="vmuted">{{rows.length}} / {{sim.assets.length}}</span>
    </div>
    <div class="vtable">
      <table><thead><tr><th>{{t('Код / нэр','Code / name')}}</th><th>{{t('Байршил','Area')}}</th><th>{{t('Ангилал','Group')}}</th><th>RPM</th><th>IoT</th><th></th></tr></thead>
      <tbody><tr v-for="d in rows" :key="d.id" :class="{vselected:d.id===live.id}">
        <td><strong>{{d.id}}</strong> · {{deviceName(d)}}</td><td>{{t(...areas[d.area])}}</td><td>{{names(d.group)}}</td><td>{{d.rpm}}</td>
        <td><i class="vdot" :class="{on:d.linked}"></i>{{d.linked?t('Холбогдсон','Online'):t('Салсан','Offline')}}</td>
        <td><button class="btn small" @click="editing='';selectAsset(d)">{{d.id===live.id?t('Сонгосон','Selected'):t('Сонгох','Select')}}</button></td>
      </tr></tbody></table>
    </div>
  </div>
</template>
