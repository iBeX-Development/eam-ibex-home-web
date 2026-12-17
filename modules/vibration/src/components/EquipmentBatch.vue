<script setup>
import {computed, ref, shallowRef} from 'vue';
import {FileDown,FileSpreadsheet} from '@lucide/vue';
import {t,prefs,issueText,api} from '../client.js';
import {assessEquipment,readEquipmentFile,equipmentTemplate} from '../preview/equipment-import.js';
import {place} from '../preview/equipment.js';
const props=defineProps({directory:Object});
const emit=defineEmits(['cancel','saved']);
const source=shallowRef(null),auto=ref(true),error=ref(''),busy=ref(false),errorsOnly=ref(false),limit=ref(30);
const checked=computed(()=>assessEquipment(source.value?.entries??[],props.directory,auto.value,prefs.lang==='en'));
const valid=computed(()=>checked.value.filter(row=>row.asset));
const problems=computed(()=>checked.value.filter(row=>row.issue));
const visible=computed(()=>(errorsOnly.value?problems.value:checked.value));
async function read(event){
  source.value=null;error.value='';limit.value=30;errorsOnly.value=false;
  const file=event.target.files[0];if(!file)return;
  busy.value=true;
  try{source.value=await readEquipmentFile(file);}
  catch(e){error.value=issueText(e);}
  finally{busy.value=false;}
}
async function download(){
  try{
    const blob=await equipmentTemplate(props.directory.types,prefs.lang==='en');
    const link=document.createElement('a');
    link.href=URL.createObjectURL(blob);link.download='iBeX_Equipment.xlsx';link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }catch(e){error.value=issueText(e);}
}
async function commit(){
  if(busy.value||!valid.value.length)return;
  busy.value=true;error.value='';
  try{
    const saved=await api('/equipment-batch',{method:'POST',body:{rows:valid.value.map(r=>r.asset)}});
    emit('saved',{count:saved.length,skipped:problems.value.length});
  }catch(e){error.value=issueText(e);}finally{busy.value=false;}
}
</script>
<template>
<section class="panel stack ea-batch">
  <div class="row spread">
    <h2>{{t('Төхөөрөмж олноор бүртгэх','Import equipment')}}</h2>
    <button type="button" class="btn small" @click="download"><FileDown :size="15"/>{{t('Excel загвар татах','Excel template')}}</button>
  </div>
  <p>{{t('Equipment хуудсанд объект, төхөөрөмжийн код, нэр, ангиллыг бөглөнө. Ангиллын кодыг Categories хуудаснаас харна. CSV болон XLSX файлаар 2,000 хүртэл мөр оруулна.','Complete site, code, name and category on the Equipment sheet. See Categories for codes. Import up to 2,000 CSV or XLSX rows.')}}</p>
  <div class="ea-inset stack compact">
    <label class="field"><span>CSV / XLSX</span><input type="file" accept=".xlsx,.csv" :disabled="busy" @change="read"/></label>
    <label class="check-label"><input type="checkbox" v-model="auto" :disabled="busy"/>{{t('Каталогоос үзүүлэлт болон бүртгэлтэй цэгийг нөхөх','Apply catalogue specifications and available points')}}</label>
    <small v-if="auto">{{t('Файлын утгыг түрүүлж ашиглана. Уурхайн сангийн загварт хэмжилтийн цэгийг дараа нь нэмнэ. Загвар таарахгүй бол ангиллын жишиг цэгийг ашиглана.','File values take priority. Add measurement points separately for mining models. Unmatched rows use category defaults.')}}</small>
  </div>
  <div v-if="error" class="flash error" role="alert">{{error}}</div>
  <template v-if="source">
    <div class="row spread">
      <span>{{source.sheet||'CSV'}} · {{t('Бүртгэх','Ready')}} {{valid.length}} · {{t('Алгасах','Skip')}} {{problems.length}}</span>
      <label v-if="problems.length" class="check-label"><input type="checkbox" v-model="errorsOnly"/>{{t('Зөвхөн асуудалтай мөр','Issues only')}}</label>
    </div>
    <small v-if="valid.some(v=>v.check)" class="ea-note">{{t('Шинэ лавлагаа болон зөрүүтэй утгыг автоматаар нөхөхгүй. Пайзтай тулгах мөр','New references and conflicting ratings are excluded from automatic filling. Check these rows')}} · {{valid.filter(v=>v.check).length}}</small>
    <small v-if="source.ignored.length">{{t('Ашиглахгүй багана','Ignored columns')}} · {{source.ignored.join(', ')}}</small>
    <div class="table-scroll">
      <table><thead><tr><th>№</th><th>{{t('Объект','Site')}}</th><th>{{t('Код / Нэр','Code / Name')}}</th><th>{{t('Ангилал','Category')}}</th><th>{{t('Цэг','Points')}}</th><th>{{t('Шалгалт','Validation')}}</th></tr></thead>
        <tbody><tr v-for="item in visible.slice(0,limit)" :key="item.row">
          <td>{{item.row}}</td><td>{{place(item.input)}}</td><td>{{item.input.code}} · {{item.input.name}}</td>
          <td>{{item.input.categoryCode}}</td><td>{{item.asset?.points.length??'—'}}</td>
          <td><span v-if="item.issue" class="ea-error">{{issueText(item.issue)}}</span><span v-else>{{item.check?t('Нягтлах','Verify'):item.asset.modelId?t('Каталог','Catalogue'):t('Бэлэн','Ready')}}</span></td>
        </tr></tbody>
      </table>
    </div>
    <button v-if="limit<visible.length" type="button" class="btn small" @click="limit+=50">{{t('Цааш үзэх','Show more')}}</button>
    <small>{{t('Алдаатай болон давхардсан мөрийг алгасна. Өмнөх бүртгэлийг дарж бичихгүй.','Invalid and duplicate rows are skipped. Existing records stay unchanged.')}}</small>
  </template>
  <footer class="row spread">
    <button type="button" class="btn small" :disabled="busy" @click="emit('cancel')">{{t('Болих','Cancel')}}</button>
    <button type="button" class="btn primary" :disabled="busy||!valid.length" @click="commit"><FileSpreadsheet :size="15"/>{{t('Бүртгэх','Import')}} · {{valid.length}}</button>
  </footer>
</section>
</template>
