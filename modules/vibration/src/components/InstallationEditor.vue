<script setup>
import {computed,ref,useId,watch} from 'vue';
import {Plus,Trash2,Layers} from '@lucide/vue';
import {t} from '../client.js';
import {assemblies,partTypes} from '../preview/mining/assembly.js';
import {norm} from '../preview/equipment.js';
const props=defineProps({points:{type:Array,default:()=>[]},models:{type:Array,default:()=>[]},reference:Object,expanded:Boolean});
const draft=defineModel({type:Object,required:true});
const unitType=ref('ENG'),uid=useId();
const assigned=computed(()=>new Set(draft.value.units.flatMap(u=>u.parts.flatMap(p=>p.points.map(norm)))));
const label=(list,k)=>t(...list.find(row=>row[0]===k).slice(1));
function code(prefix,rows){
  const taken=new Set(rows.map(r=>norm(r.code)));let n=1;
  while(taken.has(norm(prefix+'-'+n)))n++;
  return prefix+'-'+n;
}
function addUnit(){
  const k=unitType.value;
  draft.value.units.push({kind:k,code:code(k,draft.value.units),model:'',serial:'',rpm:'',parts:[]});
}
function addPart(unit,kind='bearing'){
  unit.parts.push({kind,code:code(kind==='bearing'?'BRG':'P',unit.parts),model:'',points:[]});
}
function choices(unit){
  const same=props.models.filter(m=>m.categoryCode===unit.kind).map(m=>m.manufacturer+' '+m.model);
  const refs=['ENG','GEN','MOT','GRB'].includes(unit.kind)?props.reference?.mining?.drives||[]:[];
  return [...new Set([...refs,...same])];
}
function linked(part,p){return part.points.some(c=>norm(c)===norm(p.code));}
function bind(part,p){
  part.points=linked(part,p)?part.points.filter(c=>norm(c)!==norm(p.code)):[...part.points,p.code];
}
// A changed configuration requires a fresh human check.
watch(()=>[draft.value.year,draft.value.designation,draft.value.variant,draft.value.evidence,draft.value.units],
  ()=>{draft.value.verified=false;},{deep:true,flush:'sync'});
watch(()=>props.points.map(p=>p.code),codes=>{
  // Removed points cannot leave dangling references, including manual edits.
  const present=new Set(codes.map(norm));
  for(const u of draft.value.units)for(const part of u.parts){
    if(part.points.some(c=>!present.has(norm(c))))part.points=part.points.filter(c=>present.has(norm(c)));
  }
});
</script>
<template>
<details class="ea-extra installation" :open="expanded||draft.units.length>0">
  <summary>{{t('Зангилаа ба эд анги','Assemblies and parts')}} · {{draft.units.length}}</summary>
  <div class="stack compact">
    <div class="ea-fields">
      <label class="field"><span>{{t('Үйлдвэрлэсэн он','Year built')}}</span><input v-model="draft.year" maxlength="4" inputmode="numeric" pattern="[0-9]{4}"></label>
      <label class="field"><span>{{t('Пайзан дээрх бүтэн загвар','Full nameplate designation')}}</span><input v-model="draft.designation" maxlength="120"></label>
      <label class="field"><span>{{t('Суурилуулсан хувилбар','Installed configuration')}}</span><input v-model="draft.variant" maxlength="240"></label>
      <label class="field"><span>{{t('Баталгаажуулах баримт','Verification source')}}</span><input v-model="draft.evidence" maxlength="200" :placeholder="t('Пайз, паспорт эсвэл засварын бүртгэл','Plate, datasheet or work record')"></label>
    </div>
    <small>{{t('Зангилаа нэмж, эд анги бүрийг хэмжилтийн цэгтэй нь холбоно.','Add an assembly and link its parts to measurement points.')}}</small>
    <section v-for="(u,i) in draft.units" :key="i" class="unit-block">
      <div class="row spread">
        <div class="row"><Layers :size="16"/><strong>{{label(assemblies,u.kind)}} · {{u.code}}</strong></div>
        <button class="btn small" type="button" @click="draft.units.splice(i,1)"><Trash2 :size="14"/>{{t('Хасах','Remove')}}</button>
      </div>
      <div class="subfields">
        <label class="field"><span>{{t('Зангилааны код','Unit code')}}</span><input required v-model="u.code" maxlength="40"></label>
        <label class="field"><span>{{t('Үйлдвэрлэгч, загвар','Manufacturer, model')}}</span>
          <input v-model="u.model" maxlength="150" :list="uid+'-options'+i" :placeholder="t('Сонгох эсвэл бичих','Select or type')">
          <datalist :id="uid+'-options'+i"><option v-for="name in choices(u)" :key="name" :value="name"/></datalist>
        </label>
        <label class="field"><span>{{t('Серийн дугаар','Serial number')}}</span><input v-model="u.serial" maxlength="100"></label>
        <label class="field"><span>{{t('Нэрлэсэн RPM','Rated RPM')}}</span><input type="number" v-model.number="u.rpm" min="0.000001" step="any"></label>
      </div>
      <div v-for="(part,j) in u.parts" :key="j" class="part-block">
        <div class="subfields">
          <label class="field"><span>{{t('Эд анги','Part')}}</span><select v-model="part.kind"><option v-for="[k,mn,en] in partTypes" :key="k" :value="k">{{t(mn,en)}}</option></select></label>
          <label class="field"><span>{{t('Код','Code')}}</span><input v-model="part.code" maxlength="40" required></label>
          <label class="field"><span>{{t('Нэр, тэмдэглэгээ','Name or designation')}}</span><input v-model="part.model" maxlength="120"/></label>
          <button class="btn small" type="button" @click="u.parts.splice(j,1)"><Trash2 :size="13"/>{{t('Эд анги хасах','Remove part')}}</button>
        </div>
        <div class="row" v-if="points.length">
          <small>{{t('Хэмжилтийн цэг','Measurement points')}}</small>
          <button type="button" class="btn small" v-for="p in points" :key="p.code" :title="[p.name,p.bearingName].filter(Boolean).join(' · ')"
            :disabled="!p.code||(!linked(part,p)&&assigned.has(norm(p.code)))" :aria-pressed="linked(part,p)" @click="bind(part,p)">{{p.code}}</button>
        </div>
        <small v-else>{{t('Цэг нэмсний дараа холбож болно.','Add points to link them here.')}}</small>
      </div>
      <button type="button" class="btn small" @click="addPart(u)"><Plus :size="14"/>{{t('Эд анги нэмэх','Add part')}}</button>
    </section>
    <div class="row">
      <select class="control" :aria-label="t('Зангилааны төрөл','Assembly type')" v-model="unitType"><option v-for="[key,mn,en] in assemblies" :key="key" :value="key">{{t(mn,en)}}</option></select>
      <button class="btn small" type="button" @click="addUnit"><Plus :size="14"/>{{t('Зангилаа нэмэх','Add assembly')}}</button>
    </div>
    <label class="check-label"><input type="checkbox" v-model="draft.verified"/>{{t('Суурилуулсан хувилбарыг баримттай тулгасан','I checked the installed configuration against the source')}}</label>
  </div>
</details>
</template>
<style scoped>
.unit-block,.part-block{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;border:1px solid var(--line);border-radius:10px;padding:14px;background:var(--subtle)}
.part-block{background:var(--surface);margin-left:12px;border-inline-start:3px solid var(--accent)}
.unit-block>button,.subfields button{justify-self:start}
.subfields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,172px),1fr));gap:10px;align-items:end}
.unit-block strong{font-size:.875rem;font-weight:500;overflow-wrap:anywhere}
.installation .control {width:auto;max-width:100%}
.part-block button[aria-pressed=true]{background:var(--blue-bg);border-color:var(--accent);color:var(--accent)}
</style>
