<script setup>
import {computed,ref,shallowRef} from 'vue';
import {Layers,PenLine} from '@lucide/vue';
import {api,formatTime,issueText,t} from '../client.js';
import {assemblies,partTypes,emptyInstallation} from '../preview/mining/assembly.js';
import InstallationEditor from './InstallationEditor.vue';
const props=defineProps({asset:Object,points:Array,editable:Boolean});
const emit=defineEmits(['saved','point']);
const editing=ref(false),busy=ref(false),error=ref(''),draft=ref(emptyInstallation()),models=shallowRef([]);
const installed=computed(()=>props.asset.installation);
const selected=computed(()=>models.value.find(m=>m.id===props.asset.modelId));
const label=(list,k)=>{const match=list.find(r=>k===r[0]);return match?t(match[1],match[2]):k;};
async function edit(){
  error.value='';busy.value=true;
  try{
    draft.value=installed.value?JSON.parse(JSON.stringify(installed.value)):emptyInstallation();
    models.value=(await api('/equipment-directory')).models;
    editing.value=true;
  }catch(e){error.value=issueText(e);}finally{busy.value=false;}
}
async function save(){
  if(busy.value)return;
  error.value='';busy.value=true;
  try{
    const row=await api('/equipment/'+props.asset.id+'/installation',{method:'POST',body:{installation:draft.value,version:props.asset.installationVersion||0}});
    editing.value=false;emit('saved',row);
  }catch(e){error.value=issueText(e);}finally{busy.value=false;}
}
</script>
<template>
<section class="panel stack compact" v-if="installed||editable||asset.installationHistory?.length">
  <div class="row spread">
    <div class="row"><Layers :size="17"/><h2>{{t('Суурилуулсан бүтэц','Installed configuration')}}</h2>
      <small v-if="installed">{{installed.verified?t('Баримтаар тулгасан','Checked against record'):t('Баталгаажаагүй','Unverified')}} · v{{asset.installationVersion}}</small>
    </div>
    <button v-if="editable&&!editing" :disabled="busy" class="btn small" type="button" @click="edit"><PenLine :size="14"/>{{installed?t('Бүтэц засах','Edit configuration'):t('Бүтэц бүртгэх','Add configuration')}}</button>
  </div>
  <p v-if="error" role="alert" class="flash error">{{error}}</p>
  <form v-if="editing" @submit.prevent="save" class="stack compact">
    <InstallationEditor v-model="draft" :points="points" :models="models" :reference="selected" expanded/>
    <div class="row"><button class="btn small primary" :disabled="busy">{{t('Хадгалах','Save')}}</button>
      <button type="button" :disabled="busy" class="btn small" @click="editing=false;error=''">{{t('Болих','Cancel')}}</button></div>
  </form>
  <template v-else>
    <small v-if="!installed">{{t('Пайзны мэдээлэл, зангилаа болон хэмжилтийн цэгийг холбоно.','Link nameplate information, assemblies and measurement points.')}}</small>
    <template v-else>
      <div class="row">
        <span>{{[installed.year,installed.designation,installed.variant].filter(Boolean).join(' · ')}}</span>
        <small v-if="installed.evidence">{{t('Эх баримт','Source')}} · {{installed.evidence}}</small>
      </div>
      <div v-for="u of installed.units" :key="u.code" class="ea-inset stack compact">
        <div class="row"><strong>{{u.code}} · {{label(assemblies,u.kind)}}</strong> {{u.model}}
          <small v-if="u.serial"> S/N · {{u.serial}}</small><small v-if="u.rpm">{{t('Нэрлэсэн','Rated')}} · {{u.rpm}} RPM</small></div>
        <div v-for="p in u.parts" :key="p.code" class="row component-item">
          <span>{{p.code}} · {{label(partTypes,p.kind)}} · {{p.model}}</span>
          <button class="btn small" type="button" v-for="code in p.points" :key="code" @click="emit('point',code)">{{code}}</button>
        </div>
      </div>
    </template>
    <details v-if="asset.installationHistory?.length" class="ea-extra">
      <summary>{{t('Өмнөх хувилбарууд','Previous configurations')}} · {{asset.installationHistory.length}}</summary>
      <div v-for="old in [...asset.installationHistory].reverse()" :key="old.version" class="ea-inset">
        <small>v{{old.version}} · {{formatTime(old.createdAt)}} · {{[old.year,old.designation,old.variant,old.evidence].filter(Boolean).join(' · ')}}</small>
        <div v-for="unit in old.units" :key="unit.code">{{[unit.code,unit.model,unit.serial,unit.rpm?unit.rpm+' RPM':''].filter(Boolean).join(' · ')}}
          <small v-for="part in unit.parts" :key="part.code"> · {{part.code}} {{part.model}} ({{part.points.join(', ')}})</small>
        </div>
      </div>
    </details>
  </template>
</section>
</template>
<style scoped>
.component-item{border-left:2px solid var(--accent);padding-left:12px;margin-left:8px}
strong{font-weight:550}section{overflow-wrap:anywhere}
</style>
