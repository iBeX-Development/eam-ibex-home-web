<script setup>
import {computed,ref,reactive,onMounted,nextTick,watch} from 'vue';
import {ArrowLeft,ArrowRight,BookOpen,Check,PenLine,Plus,X} from '@lucide/vue';
import {api,issueText,prefs,t} from '../client.js';
import {clean,modelKey,norm,place,placeKeys,pointDefaults,pointTemplate,specFields,specKeys,suggestCode,typeFor,validSpec} from '../preview/equipment.js';
import {duplicateCheck,prepareAsset} from '../preview/equipment-registry.js';
import {miningEnglish} from '../preview/mining/labels.js';
import {miningGroup,modelSearchTerms} from '../preview/mining/catalogue.js';
import MiningModelDetails from './MiningModelDetails.vue';
import EquipmentPicker from './EquipmentPicker.vue';
import EquipmentLocation from './EquipmentLocation.vue';
import EquipmentPoints from './EquipmentPoints.vue';
import InstallationEditor from './InstallationEditor.vue';
import {emptyInstallation} from '../preview/mining/assembly.js';
import {catalogueKey} from '../preview/mining/catalogue.js';

const props=defineProps({directory:Object,mode:String,source:Object});
const emit=defineEmits(['cancel','saved','type']);
const editingModel=props.mode==='model', moving=props.mode==='move', copying=props.mode==='copy';
const source=props.source;
const step=ref(editingModel?2:1), choice=ref(editingModel||copying?'manual':'catalogue');
const draft=reactive({organization:'',site:'',area:'',line:'',code:'',name:'',serial:'',manufacturer:'',model:'',categoryCode:'',subtype:'',specs:{},source:''});
const locationModel=computed({get:()=>draft,set:v=>Object.assign(draft,v)});
const template=ref([]),points=ref([]),pointMode=ref('auto'),modelId=ref(''),saveModel=ref(false);
const feedback=ref(''),top=ref(null),locked=ref(false),loading=ref(false),newType=ref(false);
const custom=reactive({id:'',mn:'',en:'',fields:[]});
const options=computed(()=>props.directory.types);
const type=computed(()=>options.value.find(row=>row.id===draft.categoryCode));
const typeLabel=item=>item?t(item.mn,item.en):'';
const code=computed(()=>clean(draft.code) || suggestCode(props.directory.items,draft));
const title=computed(()=>moving?t('Байршил солих','Move equipment'):editingModel?(source?t('Загвар засах','Edit model'):t('Загвар нэмэх','New model')):copying?t('Хуулбарлан бүртгэх','Copy equipment'):t('Төхөөрөмж нэмэх','Add equipment'));
const steps=computed(()=>[t('Байршил','Location'),editingModel?t('Загвар','Model'):t('Төхөөрөмж','Equipment'),t('Шалгаж хадгалах','Review and save')]);
const candidates=computed(()=>props.directory.models.filter(m=>!draft.categoryCode||m.categoryCode===draft.categoryCode).map(m=>({
  ...m,search:modelSearchTerms(m),title:[m.manufacturer,m.model,'·',typeLabel(miningGroup(m)||options.value.find(o=>o.id===m.categoryCode)),m.sample?t('· Жишиг','· Sample'):''].join(' ').trim()
})));
const activeModel=computed(()=>props.directory.models.find(m=>m.id===modelId.value));
const manufacturers=computed(()=>[...new Set(props.directory.models.map(m=>m.manufacturer))].sort());
const variants=computed(()=>type.value?.subtypes[prefs.lang==='en'?1:0]?.split('|').filter(Boolean)||[]);
const knownModel=computed(()=>props.directory.models.find(m=>!m.assetId && catalogueKey(m)===catalogueKey(draft)));
const isCatalogue=computed(()=>choice.value==='catalogue'&&!editingModel);
const hasModel=computed(()=>!!clean(draft.model)&&!!clean(draft.manufacturer));
const modelSource=computed(()=>activeModel.value && !activeModel.value.assetId && modelKey(activeModel.value)===modelKey(draft) ? activeModel.value : null);
const autoName=computed(()=>[typeLabel(miningGroup(modelSource.value)||type.value).slice(0,119-code.value.length).trim(),code.value].filter(Boolean).join(' '));
const subtypeText=computed({
  get:()=>modelSource.value?.builtin&&draft.subtype===modelSource.value.subtype?t(draft.subtype,miningEnglish(draft.subtype)):draft.subtype,
  set:value=>{draft.subtype=value;}
});
const displaySpecs=computed(()=>specKeys(type.value).filter(k=>clean(draft.specs[k])));
const installation=ref(emptyInstallation());
watch(()=>modelKey(draft),()=>{
  installation.value.verified=false;
  if(!isCatalogue.value&&activeModel.value&&modelKey(activeModel.value)!==modelKey(draft)){
    modelId.value='';
    draft.source='';
    installation.value.variant='';
  }
});
const pointSuggestion=computed(()=>!editingModel&&modelSource.value?.builtin&&!template.value.length&&!points.value.length&&type.value?pointTemplate(type.value.id,prefs.lang==='en'):[]);
function chooseConfiguration(values,note){
  Object.assign(draft.specs,values);
  installation.value.variant=note;
  installation.value.verified=false;
}
const dirtyPoints=computed(()=>pointMode.value==='auto'?template.value:points.value.filter(p=>p.enabled));
const clone=obj=>JSON.parse(JSON.stringify(obj));
const msg=async text=>{feedback.value=text;await nextTick();top.value?.scrollIntoView?.({block:'start'});};
function installPoints(rows){
  template.value=pointDefaults(rows);
  points.value=template.value.map(p=>({...p,enabled:true}));
  pointMode.value=rows.length?'auto':'manual';
}
function changeType(id){
  draft.categoryCode=id;
  installation.value=emptyInstallation();
  draft.subtype='';
  draft.specs={};draft.source='';modelId.value='';saveModel.value=false;
  if(isCatalogue.value){draft.manufacturer='';draft.model='';}
  installPoints(pointTemplate(id,prefs.lang==='en'));
}
function manual(flag){
  if (isCatalogue.value===!flag)return;
  choice.value=flag?'manual':'catalogue';
  feedback.value='';
  newType.value=false;
  if(!flag){
    if(activeModel.value && modelKey(activeModel.value)!==modelKey(draft))modelId.value='';
    if(!modelId.value&&knownModel.value)void selectModel(knownModel.value.id);
  }
}
let loadId=0;
async function selectModel(id){
  const m=props.directory.models.find(m=>m.id===id);
  if(!m)return;
  const request=++loadId;
  loading.value=true;feedback.value='';
  try{
    const rows=m.assetId?(await api('/equipment/'+m.assetId+'/options')).items:m.points;
    if(request!==loadId)return;
    Object.assign(draft,{categoryCode:m.categoryCode,manufacturer:m.manufacturer,model:m.model,subtype:m.subtype||'',specs:clone(m.specs||{}),source:m.source||''});
    if(modelId.value!==id)installation.value=emptyInstallation();
    modelId.value=id;
    installPoints(rows?.length || !m.assetId ? rows??[] : pointTemplate(m.categoryCode,prefs.lang==='en'));
  } catch(e){modelId.value='';await msg(issueText(e));}
  finally{if(request===loadId)loading.value=false;}
}
onMounted(async()=>{
  if(!source)return;
  if(copying||moving)for(const k of placeKeys) draft[k]=source[k]||'';
  if(moving)return;
  if(props.mode==='use'||editingModel){await selectModel(source.id);return;}
  if(copying){
    loading.value=true;
    try{
      Object.assign(draft,{categoryCode:typeFor(source,options.value)?.id||'OTH',manufacturer:source.manufacturer,
        model:source.model,subtype:source.subtype||'',specs:clone(source.specs||{})});
      installPoints((await api('/equipment/'+source.id+'/options')).items);
    }catch(e){await msg(issueText(e));}finally{loading.value=false;}
  }
});
async function addType(){
  if(locked.value)return;
  locked.value=true;
  try{
    const created=await api('/equipment-types',{method:'POST',body:custom});
    emit('type',created);
    await nextTick();changeType(created.id);newType.value=false;feedback.value='';
    Object.assign(custom,{id:'',mn:'',en:'',fields:[]});
  }catch(e){await msg(issueText(e));}finally{locked.value=false;}
}
function payload(){
  const model=modelSource.value;
  return {...draft,code:code.value,name:clean(draft.name)||autoName.value,points:pointDefaults(dirtyPoints.value),
    ...(model?{modelId:model.id,modelVersion:model.version}:{}),
    ...(!editingModel&&!moving?{installation:clone(installation.value)}:{}),
    saveAsModel:!isCatalogue.value&&saveModel.value&&hasModel.value&&!knownModel.value};
}
function go(to){step.value=to;void msg('');}
async function submit(){
  if(locked.value||loading.value)return;
  if(step.value===1&&!clean(draft.site))return msg(t('Объектын нэрийг оруулна уу.','Enter a site name.'));
  if(!moving&&step.value===1){go(2);return;}
  const data=payload();
  if(step.value===2){
    if(newType.value)return msg(t('Шинэ ангиллаа хадгалах эсвэл хаана уу.','Save or close the new category.'));
    if(isCatalogue.value&&!activeModel.value)return msg(t('Загвар сонгох эсвэл «Гараар» бүртгэнэ үү.','Select a model or switch to Manual.'));
    if(!type.value)return msg(t('Ангилал сонгоно уу.','Choose a category.'));
    if((editingModel||data.saveAsModel)&&!hasModel.value)return msg(t('Үйлдвэрлэгч, загварын нэрийг оруулна уу.','Enter manufacturer and model.'));
    if(editingModel&&knownModel.value&&knownModel.value.id!==source?.id)return msg(t('Загвар аль хэдийн бүртгэлтэй байна.','Model already exists.'));
    const invalid=displaySpecs.value.find(k=>!validSpec(k,Number(draft.specs[k])));
    if(invalid)return msg(t(...specFields[invalid])+' · '+t('Утгаа шалгана уу.','Check this value.'));
    try{if(!editingModel) duplicateCheck(props.directory.items)(prepareAsset({...data,installation:undefined,points:[]},options.value));}
    catch(e){return msg(issueText(e));}
    go(3);return;
  }
  locked.value=true;
  try{
    let saved;
    if(moving)saved=await api('/equipment/'+source.id+'/location',{method:'POST',body:{...draft,version:source.locationVersion||0}});
    else if(editingModel)saved=await api('/equipment-models',{method:'POST',body:{...data,id:source?.id,version:source?.version}});
    else saved=await api('/equipment',{method:'POST',body:data});
    emit('saved',saved);
  }catch(e){await msg(issueText(e));}finally{locked.value=false;}
}
</script>

<template>
<section ref="top" class="panel stack ea-wizard">
  <header class="row spread">
    <h2>{{title}}</h2>
    <button type="button" class="btn small icon-only" :disabled="locked" :aria-label="t('Хаах','Close')" @click="emit('cancel')"><X :size="16"/></button>
  </header>
  <ol v-if="!moving" class="ea-steps">
    <li v-for="n in (editingModel?[2,3]:[1,2,3])" :key="n" :aria-current="n===step?'step':null" :class="{done:n<step}">
      <span><Check v-if="n<step" :size="14"/><template v-else>{{editingModel?n-1:n}}</template></span>{{steps[n-1]}}
    </li>
  </ol>
  <p v-if="feedback" class="flash error" role="alert">{{feedback}}</p>
  <div v-if="copying" class="ea-note">{{t('Хуулбарлах эх','Copy from')}} · {{source.code}} — {{source.name}}. {{t('Мэдрэгч, серийн дугаар болон хэмжилтийн түүхийг хуулахгүй.','Sensors, serial number and measurement history stay with the original.')}}</div>
  <form class="stack" @submit.prevent="submit">
    <template v-if="step===1">
      <div><h3>{{moving?source.code+' · '+source.name:t('Төхөөрөмж хаана байрлах вэ?','Where is this equipment located?')}}</h3>
        <small>{{moving?t('Өмнөх хэмжилтүүд анхны байршлаа хадгална.','Past readings retain their original location.'):t('Бүртгэлтэй байршлаас сонгох эсвэл шинээр бичнэ үү. Одтой талбарыг заавал бөглөнө.','Choose an existing location or enter a new one. Fields marked * are required.')}}</small></div>
      <div v-if="activeModel" class="ea-note"><BookOpen :size="15"/>{{activeModel.manufacturer}} · {{activeModel.model}} · {{typeLabel(miningGroup(activeModel)||type)}}</div>
      <EquipmentLocation v-model="locationModel" :items="directory.items"/>
    </template>
    <template v-else-if="step===2">
      <div v-if="!editingModel" class="row spread">
        <div class="ea-switch">
          <button type="button" :disabled="loading" :aria-pressed="isCatalogue" @click="!isCatalogue&&manual(false)"><BookOpen :size="15"/>{{t('Каталогоос','Catalogue')}}</button>
          <button type="button" :disabled="loading" :aria-pressed="!isCatalogue" @click="manual(true)"><PenLine :size="14"/>{{t('Гараар','Manual')}}</button>
        </div>
        <small>{{place(draft)}}</small>
      </div>
      <div class="ea-fields">
        <label class="field"><span>{{t('Ангилал','Category')}}{{isCatalogue?'':' *'}}</span>
          <select :value="draft.categoryCode" :disabled="loading" @change="changeType($event.target.value)">
            <option value="">{{isCatalogue?t('Бүх ангилал','All categories'):t('Ангилал сонгох','Choose category')}}</option>
            <option v-for="c in options" :key="c.id" :value="c.id">{{typeLabel(c)}} · {{c.id}}</option>
          </select>
        </label>
        <EquipmentPicker v-if="isCatalogue" :model-value="modelId" :items="candidates" :disabled="loading"
          :label="t('Үйлдвэрлэгч, загвар *','Manufacturer and model *')" :placeholder="t('Загвар хайх','Search models')" @change="selectModel"/>
        <label v-else class="field"><span>{{t('Дэд төрөл','Subtype')}}</span><input v-model="subtypeText" maxlength="100" list="ea-subtypes" :placeholder="t('Сонгох эсвэл бичих','Choose or type')"/>
          <datalist id="ea-subtypes"><option v-for="sub in variants" :key="sub" :value="sub"/></datalist></label>
      </div>
      <div v-if="isCatalogue" class="ea-note">
        <span v-if="loading">{{t('Загвар уншиж байна…','Loading model…')}}</span>
        <span v-else-if="activeModel?.builtin">{{typeLabel(miningGroup(activeModel))}} · {{activeModel.manufacturer}} {{activeModel.model}}. {{t('Үзүүлэлтийг пайзтай тулгаж, хэмжилтийн цэгийг дараагийн алхамд нэмнэ үү.','Check ratings against the nameplate and add points at the next step.')}}</span>
        <span v-else-if="activeModel">{{activeModel.manufacturer}} {{activeModel.model}} · {{activeModel.sample?t('Жишиг бүртгэл','Sample record'):activeModel.assetId?t('Төхөөрөмжөөс авсан загвар','From an existing asset'):'v'+activeModel.version}} {{draft.source}} · {{template.length}} {{t('цэг','points')}}. {{t('Үзүүлэлтүүдийг доор шалгана уу.','Review specifications below.')}}</span>
        <span v-else>{{candidates.length?t('Загвар сонгоход бүртгэлтэй үзүүлэлт, цэгүүдийг бөглөнө.','Select a model to apply its available specifications and points.'):t('Энэ ангилалд загвар байхгүй.','No models in this category.')}}</span>
        <button type="button" class="link" :disabled="loading" @click="manual(true)">{{t('Гараар оруулах','Enter manually')}}</button>
      </div>
      <template v-else>
        <button class="link ea-link" type="button" @click="newType=!newType"><Plus :size="13"/>{{t('Шинэ ангилал','New category')}}</button>
        <div v-if="newType" class="ea-inset stack compact">
          <div class="ea-fields">
            <label class="field"><span>{{t('Ангиллын код','Category code')}}</span><input v-model="custom.id" maxlength="12" placeholder="EXC"/></label>
            <label class="field"><span>{{t('Ангиллын нэр','Category name')}}</span><input v-model="custom.mn" maxlength="80"/></label>
            <label class="field"><span>{{t('Англи нэр','English name')}}</span><input v-model="custom.en" maxlength="80"/></label>
          </div>
          <small>{{t('Нэрлэсэн RPM дээр нэмэх үзүүлэлтүүд','Additional fields alongside rated RPM')}}</small>
          <div class="row"><template v-for="(pair,k) in specFields" :key="k"><label v-if="k!=='rpm'" class="check-label"><input type="checkbox" v-model="custom.fields" :value="k"/>{{t(...pair)}}</label></template></div>
          <div class="row"><button type="button" class="btn small primary" :disabled="locked" @click="addType">{{t('Ангилал хадгалах','Save category')}}</button>
            <button type="button" class="btn small" @click="newType=false">{{t('Болих','Cancel')}}</button></div>
        </div>
        <div class="ea-fields">
          <label class="field"><span>{{t('Үйлдвэрлэгч','Manufacturer')}}{{editingModel?' *':''}}</span>
            <input v-model="draft.manufacturer" maxlength="100" list="ea-makers" :required="editingModel"/>
            <datalist id="ea-makers"><option v-for="brand in manufacturers" :key="brand" :value="brand"/></datalist>
          </label>
          <label class="field"><span>{{t('Загвар','Model')}}{{editingModel?' *':''}}</span><input v-model="draft.model" maxlength="100" :required="editingModel"/></label>
        </div>
        <label v-if="!editingModel&&hasModel&&!knownModel" class="check-label"><input type="checkbox" v-model="saveModel"/>{{t('Дараа ашиглахаар загварын каталогт хадгалах','Save as a reusable catalogue model')}}</label>
        <div v-else-if="!editingModel&&knownModel" class="ea-note">
          <span>{{t('Каталогт тохирох загвар байна.','A matching model is available.')}}</span>
          <button type="button" class="link" :disabled="loading" @click="modelId='';manual(false)">{{t('Загвараас бөглөх','Fill from catalogue')}}</button>
        </div>
      </template>
      <div v-if="!editingModel" class="ea-fields">
        <label class="field"><span>{{t('Төхөөрөмжийн код','Equipment code')}}</span><input v-model="draft.code" maxlength="40" :placeholder="code"/><small>{{t('Хоосон үлдээвэл кодыг автоматаар өгнө.','Leave empty to assign the suggested code.')}}</small></label>
        <label class="field"><span>{{t('Төхөөрөмжийн нэр','Equipment name')}}</span><input v-model="draft.name" maxlength="120" :placeholder="autoName"/></label>
        <label class="field"><span>{{t('Серийн дугаар','Serial number')}}</span><input v-model="draft.serial" maxlength="100"/></label>
        <label v-if="isCatalogue" class="field"><span>{{t('Дэд төрөл','Subtype')}}</span><input v-model="subtypeText" maxlength="100"/></label>
      </div>
      <label v-if="editingModel || (saveModel&&!knownModel&&hasModel)" class="field"><span>{{t('Загварын мэдээллийн эх сурвалж','Source of specifications')}}</span><input v-model="draft.source" maxlength="180" :placeholder="t('Пайз, паспорт эсвэл баримтын дугаар','Nameplate, datasheet or document number')"/></label>
      <MiningModelDetails v-if="isCatalogue&&activeModel?.mining" :model="activeModel"
        :draft-specs="draft.specs" :chosen="installation.variant" @apply="chooseConfiguration"/>
      <details v-if="type" class="ea-extra" :open="editingModel||!!modelSource?.mining">
        <summary>{{t('Техникийн үзүүлэлт','Technical specifications')}} · {{displaySpecs.length}} / {{specKeys(type).length}}</summary>
        <div class="ea-fields"><label v-for="k in specKeys(type)" :key="k" class="field"><span>{{t(...specFields[k])}}</span>
          <input type="number" min="0" step="any" v-model.number="draft.specs[k]" @input="installation.verified=false;installation.variant=''"/></label></div>
        <small>{{t('Нэрлэсэн RPM нь бодитоор хэмжсэн RPM-ийг орлохгүй.','Rated RPM is independent of measured RPM.')}}</small>
      </details>
    </template>
    <template v-else>
      <div class="ea-inset stack compact">
        <h3>{{editingModel?draft.manufacturer+' '+draft.model:code+' · '+(clean(draft.name)||autoName)}}</h3>
        <p v-if="!editingModel">{{place(draft)}}</p>
        <span>{{[typeLabel(type),subtypeText,draft.manufacturer,draft.model,draft.serial].filter(Boolean).join(' · ')}}</span>
        <small v-if="installation.variant">{{t('Сонгосон хувилбар','Selected configuration')}} · {{installation.variant}}</small>
        <div v-if="displaySpecs.length" class="ea-chips"><span v-for="k in displaySpecs" :key="k">{{t(...specFields[k])}} · {{draft.specs[k]}}</span></div>
      </div>
      <div v-if="pointSuggestion.length" class="ea-note row">
        <span>{{t('Ангиллын жишиг цэг','Suggested points by category')}} · {{pointSuggestion.length}}</span>
        <button type="button" class="btn small" @click="installPoints(pointSuggestion)">{{t('Жишиг цэг нэмэх','Use suggested points')}}</button>
      </div>
      <EquipmentPoints v-model="points" v-model:mode="pointMode" :template="template" :bearing-codes="modelSource?.mining?.bearings" :rated-speed="draft.specs.rpm"/>
      <InstallationEditor v-if="!editingModel" v-model="installation" :points="dirtyPoints" :reference="modelSource" :models="directory.models" :expanded="!!(installation.variant||modelSource?.mining?.proposal||modelSource?.mining?.review)"/>
      <small v-if="!dirtyPoints.length">{{t('Хэмжилт хийхийн өмнө цэг нэмэх шаардлагатай.','Add a point before taking measurements.')}}</small>
    </template>
    <footer class="row spread">
      <button type="button" class="btn small" :disabled="locked||loading" @click="step===(editingModel?2:1)?emit('cancel'):go(step-1)">
        <ArrowLeft v-if="step>(editingModel?2:1)" :size="14"/>{{step===(editingModel?2:1)?t('Болих','Cancel'):t('Буцах','Back')}}
      </button>
      <button type="submit" class="btn primary" :disabled="locked||loading">
        {{locked?t('Хадгалж байна…','Saving…'):moving||step===3?t('Хадгалах','Save'):t('Үргэлжлүүлэх','Continue')}}
        <Check v-if="moving||step===3" :size="15"/><ArrowRight v-else :size="15"/>
      </button>
    </footer>
  </form>
</section>
</template>
