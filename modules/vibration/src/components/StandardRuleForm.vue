<script setup>
import {computed, ref, watch} from 'vue';
import {t,api} from '../client.js';
import {axes,assetLabel,matchesText,searchText} from '../preview/equipment.js';
import {metricNames,rmsUnits} from '../preview/standard-assessment.js';

const props=defineProps({modelValue:Object,assets:Array});
const emit=defineEmits(['update:modelValue','error']);
const a=ref({...props.modelValue});
const search=ref(''),points=ref([]);
const asset=computed(()=>props.assets.find(r=>r.id===a.value.equipmentId));
const filtered=computed(()=>props.assets.filter(r=>r.id===a.value.equipmentId||matchesText(searchText(r),search.value)));
const point=computed(()=>points.value.find(r=>r.id===a.value.pointId));
let request=0;
watch(()=>a.value.equipmentId,async(id,prev)=>{
  const seq=++request;
  points.value=[];
  if (prev!==undefined) { a.value.pointId='';a.value.axis=''; }
  if(!id) return;
  try {
    const data=await api('/equipment/'+encodeURIComponent(id)+'/options');
    if (seq===request) points.value=data.items;
  } catch(e) { emit('error',e.message); }
},{immediate:true});
function pickPoint(){a.value.axis=point.value?.axis||'';}
watch([a,asset,point],()=>emit('update:modelValue',{...a.value,unit:rmsUnits[a.value.quantity],
  equipment:asset.value?.code,point:point.value?.code,equipmentLocation:undefined}),{deep:true,immediate:true,flush:'sync'});
</script>
<template>
  <div class="stack compact">
    <h3>{{ t('Төхөөрөмж ба хэмжилтийн цэг','Equipment and measurement point') }}</h3>
    <div class="fields">
      <label class="field"><span>{{ t('Байршил, нэр, кодоор хайх','Search site, name or code') }}</span><input v-model.trim="search" type="search"></label>
      <label class="field"><span>{{ t('Төхөөрөмж','Equipment') }}</span>
        <select v-model="a.equipmentId" required><option disabled value="">{{ t('Сонгоно уу','Select') }}</option>
          <option v-for="r in filtered" :key="r.id" :value="r.id">{{ assetLabel(r) }}</option>
        </select></label>
      <label class="field"><span>{{ t('Хэмжилтийн цэг','Measurement point') }}</span>
        <select v-model="a.pointId" required @change="pickPoint"><option disabled value="">—</option>
          <option v-for="p in points" :key="p.id" :value="p.id">{{ p.code }} · {{ p.name }}</option>
        </select></label>
      <label class="field"><span>{{ t('Сувгийн чиглэл','Channel axis') }}</span>
        <select v-model="a.axis" required><option disabled value="">—</option><option v-for="axis in axes" :key="axis">{{ axis }}</option></select></label>
    </div>
    <h3>{{ t('Хэмжигдэхүүн ба зурвас','Quantity and band') }}</h3>
    <div class="fields">
      <label class="field"><span>{{ t('Хэмжигдэхүүн ба нэгж','Quantity and unit') }}</span>
        <select v-model="a.quantity" required><option value="" disabled>—</option>
          <option v-for="(label,key) in metricNames" :key="key" :value="key">{{ t(...label) }} · {{ rmsUnits[key] }}</option></select></label>
      <label class="field"><span>{{ t('RMS дээд хязгаар','RMS upper limit') }} · {{ rmsUnits[a.quantity] }}</span>
        <input v-model.number="a.limit" type="number" min="0" step="any" required></label>
      <label class="field"><span>{{ t('Доод давтамж','Lower frequency') }} · Hz</span>
        <input v-model.number="a.startHz" type="number" min="0" step="any" required></label>
      <label class="field"><span>{{ t('Дээд давтамж','Upper frequency') }} · Hz</span>
        <input v-model.number="a.endHz" type="number" min="0" step="any" required></label>
    </div>
    <h3>{{ t('Ажиллах нөхцөл','Operating conditions') }}</h3>
    <div class="fields">
      <label class="field"><span>{{ t('Сессийн горим','Session operating mode') }}</span>
        <input v-model.trim="a.regime" maxlength="160" required :placeholder="t('Тогтвортой','Steady')"></label>
      <label class="field"><span>{{ t('Хэмжсэн эргэлтийн хурд','Measured speed') }} · RPM</span>
        <select v-model="a.rpmMode" required><option disabled value="">—</option>
          <option value="range">{{ t('Заасан хүрээнд','Within range') }}</option>
          <option value="all">{{ t('Заалтад RPM хязгаарлаагүй','No RPM restriction in clause') }}</option></select></label>
      <template v-if="a.rpmMode==='range'">
        <label v-for="k in ['rpmMin','rpmMax']" :key="k" class="field"><span>{{ k==='rpmMin'?t('Доод RPM','Minimum RPM'):t('Дээд RPM','Maximum RPM') }}</span>
          <input v-model.number="a[k]" type="number" min="0" step="any" required></label>
      </template>
      <label class="field"><span>{{ t('Ачаалал','Load') }}</span>
        <select v-model="a.loadMode" required><option disabled value="">—</option>
          <option value="range">{{ t('Хувиар заах','Percentage range') }}</option>
          <option value="exact">{{ t('Сессийн ачааллын нэрээр','Exact session load') }}</option>
          <option value="all">{{ t('Заалтад ачаалал хязгаарлаагүй','No load restriction in clause') }}</option></select></label>
      <template v-if="a.loadMode==='range'">
        <label v-for="k in ['loadMin','loadMax']" :key="k" class="field"><span>{{ k==='loadMin'?t('Доод ачаалал','Minimum load'):t('Дээд ачаалал','Maximum load') }} · %</span>
          <input v-model.number="a[k]" type="number" min="0" step="any" required></label>
      </template>
      <label v-if="a.loadMode==='exact'" class="field"><span>{{ t('Ачааллын нөхцөл','Load condition') }}</span>
        <input v-model.trim="a.loadCondition" required maxlength="160"></label>
    </div>
    <small v-if="a.loadMode==='range'">{{ t('Хэмжилтийн ачааллыг сессэд 75% гэх мэтээр тэмдэглэнэ.','Record load in the session as a percentage, e.g. 75%.') }}</small>
  </div>
</template>
