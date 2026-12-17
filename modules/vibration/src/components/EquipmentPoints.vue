<script setup>
import {computed,ref} from 'vue';
import {Plus,Trash2} from '@lucide/vue';
import {t,api} from '../client.js';
import {axisMn,axes,clean,norm} from '../preview/equipment.js';
import EquipmentPicker from './EquipmentPicker.vue';
import {bearingCandidates} from '../preview/mining/research.js';
const props=defineProps({template:Array,bearingCodes:Array,ratedSpeed:[String,Number]});
const rows=defineModel({type:Array,required:true});
const mode=defineModel('mode',{type:String,required:true});
const selected=computed(()=>rows.value.filter(row=>row.enabled));
const all=computed(()=>selected.value.length===rows.value.length);
const fields=ref({}), options=ref([]), loading=ref(false), error=ref('');
function auto(){
  if(mode.value==='auto')return;
  mode.value='auto';
}
function add(){
  mode.value='manual';
  let n=rows.value.length+1;
  while(rows.value.some(p=>norm(p.code)==='m'+n))n++;
  rows.value.push({code:'M'+n,name:'',axis:'Radial',shaftName:'S1',enabled:true,manual:true});
}
function toggleAll(){const enable=!all.value;for(const row of rows.value)row.enabled=enable;}
async function bears(){
  if(options.value.length||loading.value)return;
  loading.value=true;error.value='';
  try{
    const data=await api('/bearings?status=active');
    options.value=data.items.map(o=>({...o,title:clean(o.brand+' '+o.model),search:o.filename}));
    if(data.catalogueUnavailable)error.value=t('Каталогийн зарим загвар уншигдсангүй.','Some catalogue models are unavailable.');
  }catch(e){error.value=e.message;}
  finally{loading.value=false;}
}
const ends=computed(()=>{
  const groups=new Map();
  const entries=mode.value==='auto'?props.template:selected.value;
  for(const point of entries){
    const group=point.code.replace(/-[HVA]$/i,'');
    if (!groups.has(group))groups.set(group,[]);
    groups.get(group).push(point);
  }
  return [...groups].map(([code,items])=>({code,items}));
});
function speedGap(group){
  const saved=options.value.find(b=>b.id===group.items[0]?.bearingId);
  const v=Number(props.ratedSpeed);
  if(!saved?.bundled||!Number.isFinite(v)||v<=0)return false;
  return v<saved.speedMin||v>saved.speedMax||(saved.speedStep>0&&(v-saved.speedMin)%saved.speedStep!==0);
}
function candidates(group){return bearingCandidates(props.bearingCodes,options.value,group.code);}
function assign(group,id){
  const codes=new Set(group.items.map(p=>norm(p.code)));
  for(const row of [...props.template,...rows.value]){
    if(!codes.has(norm(row.code)))continue;
    row.bearingId=id;
    row.bearingName=options.value.find(o=>o.id===id)?.title||'';
  }
}
</script>
<template>
<div class="stack compact">
  <div class="row spread">
    <h3>{{t('Хэмжилтийн цэг','Measurement points')}} · {{mode==='auto'?template.length:selected.length}}</h3>
    <div class="ea-switch">
      <button type="button" :aria-pressed="mode==='auto'" :disabled="!template.length" @click="auto">{{t('Автомат','Automatic')}}</button>
      <button type="button" :aria-pressed="mode==='manual'" @click="mode='manual'">{{t('Гар сонголт','Manual')}}</button>
    </div>
  </div>
  <template v-if="mode==='auto'">
    <small>{{t('Загварын бүх цэгийг үүсгэнэ. Өөрчлөх бол «Гар сонголт» дарна уу.','All points below will be created. Select Manual to make changes.')}}</small>
    <div class="ea-chips"><span v-for="p in template" :key="p.code">{{p.code}} · {{p.name}}</span></div>
  </template>
  <template v-else>
    <div class="row spread">
      <label v-if="rows.length" class="check-label"><input type="checkbox" :checked="all" @change="toggleAll">{{t('Бүгдийг сонгох','Select all')}}</label>
      <small v-else>{{t('Цэгийг одоо эсвэл дараа нэмж болно.','Add points now or later.')}}</small>
      <button class="btn small" type="button" @click="add"><Plus :size="14"/>{{t('Цэг нэмэх','Add point')}}</button>
    </div>
    <div v-for="(p,i) in rows" :key="i" class="ea-point">
      <input type="checkbox" v-model="p.enabled" :aria-label="t('Сонгох ','Select ')+p.code"/>
      <template v-if="p.manual||fields[i]">
        <label class="field"><span>{{t('Код','Code')}}</span><input :required="p.enabled" v-model="p.code" maxlength="40"/></label>
        <label class="field"><span>{{t('Нэр','Name')}}</span><input :required="p.enabled" v-model="p.name" maxlength="120"/></label>
        <label class="field"><span>{{t('Чиглэл','Axis')}}</span><select v-model="p.axis"><option v-for="(a,j) in axes" :key="a" :value="a">{{t(axisMn[j],a)}}</option></select></label>
        <label class="field"><span>{{t('Гол','Shaft')}}</span><input :required="p.enabled" v-model="p.shaftName" maxlength="100"/></label>
        <button v-if="p.manual" class="btn small icon-only" :aria-label="t('Цэг хасах','Remove point')" type="button" @click="rows.splice(i,1)"><Trash2 :size="15"/></button>
        <button v-else class="btn small" type="button" @click="fields[i]=false">{{t('Хаах','Close')}}</button>
      </template>
      <template v-else>
        <span class="ea-point-summary" :class="{muted:!p.enabled}"><b>{{p.code}}</b> · {{p.name}} · {{p.shaftName}}</span>
        <button type="button" class="link" @click="fields[i]=true">{{t('Засах','Edit')}}</button>
      </template>
    </div>
  </template>
  <details v-if="ends.length" class="ea-extra" @toggle="e=>e.target.open&&bears()">
    <summary>{{t('Холхивч холбох','Assign bearings')}} · {{t('Сонголтоор','Optional')}}</summary>
    <small>{{t('Нэг байрлалын чиглэлүүдэд ижил холхивч санал болгоно. Бодит загварыг шалгаж сонгоно уу.','Select the installed bearing for each position. All axes at a position share the reference.')}}</small>
    <div v-if="bearingCodes?.length" class="ea-chips"><span v-for="b in bearingCodes" :key="[b.end,b.code,b.src,b.optional].join()">{{b.end}} {{b.code}} {{b.optional?'· 037':''}}</span></div>
    <p v-if="loading">{{t('Каталог уншиж байна…','Loading catalogue…')}}</p>
    <p v-if="error" role="alert">{{error}}</p>
    <div class="ea-fields">
      <div v-for="group in ends" :key="group.code" class="stack compact">
        <template v-if="bearingCodes?.length&&!loading&&options.length">
          <small>{{group.code}} · {{t('Пайзан дээрх бүтэн кодыг тулгаж сонгоно уу.','Confirm the complete installed bearing code.')}}</small>
          <button v-for="hit in candidates(group)" :key="hit.id" type="button" class="btn small"
              :aria-pressed="group.items.every(p=>p.bearingId===hit.id)" @click="assign(group,hit.id)">
            {{group.items.every(p=>p.bearingId===hit.id)?t('Сонгосон','Selected'):t('Санал батлах','Confirm suggestion')}} · {{hit.title}} · {{hit.src}}
          </button>
          <small v-if="!candidates(group).length">{{t('Бүтэн кодтой тохирол алга. Дагаврыг шалгаж гараар сонгоно уу.','No exact match. Verify the suffix and select manually.')}}</small>
        </template>
        <EquipmentPicker :label="group.code+' · '+(group.items[0].bearingName||t('Холхивч','Bearing'))"
          :items="options" :model-value="group.items[0].bearingId||''" :all="t('Холбохгүй','No bearing')"
          :placeholder="t('Брэнд, загвар','Brand, model')" :disabled="loading" @change="id=>assign(group,id)" />
        <small v-if="speedGap(group)" role="status">{{t('Нэрлэсэн хурдад яг тохирох мөр алга. Шинжилгээ хийхдээ хэмжсэн хурд болон лавлах хурдыг тусад нь шалгана уу.','No row at the rated speed. Check measured and reference RPM separately during analysis.')}}</small>
      </div>
    </div>
  </details>
</div>
</template>
