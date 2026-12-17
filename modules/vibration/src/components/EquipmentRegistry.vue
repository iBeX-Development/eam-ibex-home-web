<script setup>
import {computed,onMounted,ref,shallowRef,watch} from 'vue';
import {useRoute,useRouter} from 'vue-router';
import {ArrowRight,BookOpen,Check,ChevronLeft,ChevronRight,Copy,ExternalLink,FileSpreadsheet,FolderTree,Layers,List,Plus,Radio,Search} from '@lucide/vue';
import {api,may,t} from '../client.js';
import {matchesText,place,searchText,specFields,typeFor} from '../preview/equipment.js';
import {miningGroups,miningGroup,modelSearchTerms} from '../preview/mining/catalogue.js';
import {miningEnglish} from '../preview/mining/labels.js';
import {hasRatios,sourceIndex} from '../preview/mining/research.js';
import MiningModelDetails from './MiningModelDetails.vue';
import EquipmentFolders from './EquipmentFolders.vue';
import EquipmentWizard from './EquipmentWizard.vue';
import EquipmentBatch from './EquipmentBatch.vue';

const route=useRoute(),router=useRouter();
const dir=shallowRef({items:[],models:[],types:[]}),ready=ref(false),mode=ref(''),source=shallowRef(null);
const message=ref(''),error=ref(''),page=ref(1),size=25;
const filter=ref(''),category=ref(''),site=ref(''),brand=ref(''),expanded=ref('');
const views=[['list',List,'Жагсаалт','List'],['location',FolderTree,'Байршил','Locations'],
  ['category',Layers,'Ангилал','Categories'],['folders',BookOpen,'Үйлдвэрлэгч','Manufacturers'],
  ['models',BookOpen,'Загварын каталог','Model catalogue']];
const view=ref(route.query.view==='models'?'models':views.find(v=>v[0]===localStorage.getItem('vib-equipment-view'))?.[0]||'list');
const scope=ref('mining'), facet=ref(''), docs=shallowRef(null), sourceText=ref(''), sourceKey=ref(''), showSources=ref(false);
const filters=[
  ['added','Шинэ лавлагаа','New references',m=>m.mining.proposal],
  ['review','Нягтлах','Check values',m=>m.mining.review?.action==='check'],
  ['variant','Хувилбартай','Compare variants',m=>m.mining.review?.action==='variant'],
  ['rename','Нэр зассан','Renamed',m=>m.mining.review?.action==='rename'],
  ['bearing','Холхивчны код','Bearing codes',m=>m.mining.bearings?.length],
  ['gear','Харьцааны хүснэгт','Gear ratios',hasRatios],
  ['rpm','RPM лавлагаа','RPM references',m=>m.mining.rpmCount]
];
const visibleSources=computed(()=>Object.entries(docs.value||{}).filter(([key,x])=>matchesText([key,x.publisher,x.title,x.host,x.format].join(' '),sourceText.value)));
async function openSources(){
  showSources.value=!showSources.value;
  if(showSources.value&&!docs.value) try{docs.value=await sourceIndex();}catch(e){error.value=e.message;}
}
function byDocument(key){reset();sourceKey.value=key;showSources.value=false;}

const scopes=[['mining','Уурхайн сан','Mining'],['workspace','Ажлын орчин','Workspace'],['all','Бүгд','All']];
const models=computed(()=>({
  mining:dir.value.models.filter(m=>m.mining),
  workspace:dir.value.models.filter(m=>!m.builtin),
  all:dir.value.models
}));
const portfolio=computed(()=>new Set(models.value.mining.map(m=>m.manufacturer)).size);
const catalogue=computed(()=>view.value==='models');
const mining=computed(()=>catalogue.value&&scope.value==='mining');
const categories=computed(()=>mining.value?miningGroups:dir.value.types);
const categoryOf=item=>mining.value?miningGroup(item):typeFor(item,dir.value.types);
const path=computed(()=>({location:['organization','site','area','line'],category:['categoryLabel','subtype'],folders:['manufacturer','model']})[view.value]
  ?.filter(key=>['site','categoryLabel','manufacturer'].includes(key)||matches.value.some(a=>a[key])));
const label=item=>{const matched=categoryOf(item);return matched?t(matched.mn,matched.en):item.category;};
const options=computed(()=>dir.value.items.map(a=>({...a,categoryLabel:label(a),locationLabel:place(a)})));
const pool=computed(()=>catalogue.value?models.value[scope.value]:options.value);
const brands=computed(()=>[...new Set(pool.value.filter(a=>!category.value||categoryOf(a)?.id===category.value).map(a=>a.manufacturer).filter(Boolean))].sort());
const describe=m=>m.builtin?t(m.subtype,miningEnglish(m.subtype)):m.subtype;
const kind=m=>m.mining.kind==='series'?t('Цуврал','Series'):m.mining.kind==='candidate'?t('Шинэ загвар','New model'):m.mining.kind==='size'?t('Хэмжээс','Size'):m.mining.kind==='configuration'?t('Хувилбар','Configuration'):t('Загвар','Model');
const sites=computed(()=>[...new Set(options.value.map(a=>place({organization:a.organization,site:a.site})).filter(Boolean))].sort());
const matches=computed(()=>pool.value.filter(a=>{
  if(mining.value&&sourceKey.value&&!a.mining.sources.includes(sourceKey.value))return false;
  if(mining.value&&facet.value&&!filters.find(f=>f[0]===facet.value)[3](a))return false;
  if(category.value&&categoryOf(a)?.id!==category.value)return false;
  if(!catalogue.value&&site.value&&place({organization:a.organization,site:a.site})!==site.value)return false;
  if(brand.value&&brand.value!==a.manufacturer)return false;
  return matchesText([searchText(a),label(a),modelSearchTerms(a),describe(a)].join(' '),filter.value);
}).sort((a,b)=>(a.code||a.manufacturer+' '+a.model).localeCompare(b.code||b.manufacturer+' '+b.model,undefined,{numeric:true})));
const count=computed(()=>Math.max(1,Math.ceil(matches.value.length/size)));
const rows=computed(()=>matches.value.slice((page.value-1)*size,page.value*size));
function reset(){sourceKey.value=facet.value='';filter.value=category.value=site.value=brand.value='';page.value=1;}
function switchView(key){
  if((key==='models')!==catalogue.value)reset();
  view.value=key;
  localStorage.setItem('vib-equipment-view',key);
  if(!route.query.copy&&!route.query.move)router.replace({path:'/assets',query:key==='models'?{view:'models'}:{}});
}
function switchScope(key){if(key!==scope.value){reset();scope.value=key;}}
watch(()=>route.query.view,value=>{if(value==='models'&&!mode.value){reset();view.value='models';}});
watch(category,()=>{if(brand.value&&!brands.value.includes(brand.value))brand.value='';});
watch([filter,category,site,brand,view,scope,facet,sourceKey],()=>{page.value=1;expanded.value='';});
function start(action,item=null){error.value=message.value='';mode.value=action;source.value=item;window.scrollTo?.(0,0);}
async function load(){
  try{dir.value=await api('/equipment-directory');ready.value=true;error.value='';}
  catch(e){error.value=e.message;}
}
function addType(created){dir.value={...dir.value,types:[...dir.value.types,created]};}
function cancel(){
  if(route.query.copy||route.query.move){router.replace('/assets/'+(route.query.copy||route.query.move));return;}
  mode.value='';source.value=null;
}
async function saved(row){
  const action=mode.value;mode.value='';source.value=null;
  if(action==='batch'||action==='model'){
    await load();reset();switchView(action==='model'?'models':'list');
    if(action==='model'){switchScope('workspace');filter.value=row.model;message.value=t('Загварыг хадгаллаа.','Model saved.');}
    else message.value=t('Бүртгэсэн','Imported')+' · '+row.count+'   '+t('Алгассан','Skipped')+' · '+row.skipped;
  }else{
    const target='/assets/'+row.id;
    if(route.query.copy||route.query.move)await router.replace(target);
    else await router.push(target);
  }
}
onMounted(async()=>{
  await load();
  if(!may('admin'))return;
  const from=dir.value.items.find(a=>a.id===(route.query.copy||route.query.move));
  if(from)start(route.query.copy?'copy':'move',from);
});
</script>
<template>
<section class="ea stack">
  <header class="page-head">
    <div><h1>{{t('Төхөөрөмж','Equipment')}}</h1>
      <p v-if="!mode">{{t('Байршил, ангилал, загвараар хайж хэмжилтийн цэгээ нээнэ үү.','Find a machine by site, category or model to open its measurement points.')}}</p>
    </div>
    <div v-if="!mode&&ready" class="row">
      <RouterLink class="btn small" to="/iot"><Radio :size="15"/>{{t('IoT холболт','IoT connections')}}</RouterLink>
      <template v-if="may('admin')">
        <button type="button" class="btn small" @click="start('batch')"><FileSpreadsheet :size="15"/>{{t('Excel, CSV оруулах','Import Excel, CSV')}}</button>
        <button type="button" class="btn primary small" @click="start(catalogue?'model':'new')"><Plus :size="15"/>{{catalogue?t('Загвар нэмэх','Add model'):t('Төхөөрөмж нэмэх','Add equipment')}}</button>
      </template>
    </div>
  </header>
  <div v-if="error" role="alert" class="flash error">{{error}} <button type="button" class="btn small" @click="load">{{t('Дахин оролдох','Retry')}}</button></div>
  <div v-if="!ready&&!error" class="panel empty">{{t('Уншиж байна…','Loading…')}}</div>
  <EquipmentBatch v-else-if="mode==='batch'" :directory="dir" @cancel="cancel" @saved="saved"/>
  <EquipmentWizard v-else-if="mode" :mode="mode" :directory="dir" :source="source" @cancel="cancel" @saved="saved" @type="addType"/>
  <section v-else-if="ready" class="panel stack ea-directory">
    <div class="ea-tabs" role="group" :aria-label="t('Харагдац','View')">
      <button v-for="[key,icon,mn,en] in views" :key="key" :aria-pressed="view===key" type="button" @click="switchView(key)">
        <component :is="icon" :size="15"/>{{t(mn,en)}}<small v-if="key==='list'||key==='models'">{{(key==='list'?dir.items:dir.models).length}}</small>
      </button>
    </div>
    <div v-if="message" role="status" class="ea-note"><Check :size="16"/>{{message}}</div>
    <div v-if="catalogue" class="row spread ea-catalogue-head">
      <div class="ea-switch" role="group" :aria-label="t('Загварын сан','Model source')">
        <button v-for="[key,mn,en] in scopes" :key="key" type="button" :aria-pressed="scope===key" @click="switchScope(key)">
          {{t(mn,en)}} <span>{{models[key].length}}</span>
        </button>
      </div>
      <div v-if="mining" class="row">
        <small>{{miningGroups.length}} {{t('ангилал','categories')}} · {{portfolio}} {{t('брэнд','brands')}}</small>
        <button class="btn small" type="button" :aria-expanded="showSources" @click="openSources"><BookOpen :size="14"/>{{t('Эх сурвалж','Sources')}} · 126</button>
      </div>
      <small v-else>{{t('Загварт хийсэн засвар бүртгэлтэй төхөөрөмжид нөлөөлөхгүй.','Editing a model leaves registered equipment unchanged.')}}</small>
    </div>
    <section v-if="mining&&showSources" class="ea-inset stack compact">
      <label class="field"><span>{{t('Эх сурвалж хайх','Find a source')}}</span><input v-model="sourceText" type="search" :placeholder="t('Код, үйлдвэрлэгч, баримтын нэр','Code, publisher or document')"></label>
      <div class="mine-sources">
        <div v-for="[key,s] of visibleSources" :key="key">
          <a class="link" :href="s.url" target="_blank" rel="noopener noreferrer">{{key}} · {{s.publisher}} · {{s.title}} <ExternalLink :size="12"/></a>
          <small>{{s.format}} · {{s.date}}</small>
          <button type="button" v-if="models.mining.some(m=>m.mining.sources.includes(key))" class="btn small" @click="byDocument(key)">{{t('Загварууд','Models')}}</button>
          <small v-else>{{t('Төслийн жишээ','Case study')}}</small>
        </div>
        <small v-if="!visibleSources.length">{{t('Илэрцгүй','No results')}}</small>
      </div>
    </section>
    <div class="ea-filters">
      <label class="field ea-search"><span>{{t('Хайх','Search')}}</span><div><Search :size="15"/><input class="control" type="search" v-model="filter" :placeholder="catalogue?t('Үйлдвэрлэгч, загвар, код…','Manufacturer, model, code…'):t('Код, нэр, серийн дугаар, загвар…','Code, name, serial, model…')"/></div></label>
      <label v-if="!catalogue" class="field"><span>{{t('Байршил','Location')}}</span><select v-model="site"><option value="">{{t('Бүх байршил','All sites')}}</option><option v-for="a in sites" :key="a">{{a}}</option></select></label>
      <label class="field"><span>{{t('Ангилал','Category')}}</span><select v-model="category"><option value="">{{t('Бүх ангилал','All categories')}}</option><option v-for="c in categories" :key="c.id" :value="c.id">{{t(c.mn,c.en)}}</option></select></label>
      <label class="field"><span>{{t('Үйлдвэрлэгч','Manufacturer')}}</span><select v-model="brand"><option value="">{{t('Бүгд','All')}}</option><option v-for="b in brands" :key="b">{{b}}</option></select></label>
    </div>
    <div v-if="mining" class="mine-facets" role="group" :aria-label="t('Лавлагааны шүүлтүүр','Reference filters')">
      <button v-if="sourceKey" type="button" aria-pressed="true" :title="t('Эх сурвалжийн шүүлтийг цэвэрлэх','Clear source filter')" @click="sourceKey=''">{{sourceKey}} · {{docs?.[sourceKey]?.publisher}} ×</button>
      <button v-for="[key,mn,en,accept] in filters" type="button" :key="key" :aria-pressed="facet===key" @click="facet=facet===key?'':key">{{t(mn,en)}} <span>{{models.mining.filter(accept).length}}</span></button>
    </div>
    <div class="row spread"><small role="status">{{t('Олдсон','Matches')}} · {{matches.length}}<template v-if="catalogue&&matches.length"> · {{t('Загварын нэр дээр дарж үзүүлэлт, эх сурвалжийг харна уу.','Select a model name for specifications and sources.')}}</template></small>
      <button v-if="site||category||brand||filter||facet||sourceKey" type="button" class="link" @click="reset">{{t('Шүүлтүүр цэвэрлэх','Clear filters')}}</button></div>
    <div v-if="!matches.length" class="empty">{{t('Тохирох бүртгэл олдсонгүй.','No matching records.')}}</div>
    <div v-else-if="catalogue" class="table-scroll ea-models">
      <table>
        <thead><tr><th>{{t('Үйлдвэрлэгч, загвар','Manufacturer and model')}}</th><th>{{t('Ангилал','Category')}}</th><th>{{t('Эх сурвалж','Source')}}</th><th>{{t('Үйлдэл','Actions')}}</th></tr></thead>
        <tbody>
          <template v-for="m in rows" :key="m.id">
            <tr>
              <td><button class="link" type="button" :aria-expanded="expanded===m.id" @click="expanded=expanded===m.id?'':m.id"><ChevronRight :size="14"/>{{m.manufacturer}} · {{m.model}}</button>
                <small v-if="m.mining&&m.mining.kind!=='model'" class="ea-kind">{{kind(m)}}</small>
                <small class="mine-tag" v-if="m.mining?.review">{{m.mining.review.action==='rename'?t('Нэр зассан','Renamed'):m.mining.review.action==='check'?t('Утга нягтлах','Check value'):t('Хувилбарыг нягтлах','Verify variant')}}</small></td>
              <td>{{label(m)}}<small v-if="describe(m)!==label(m)">{{describe(m)}}</small></td>
              <td v-if="m.builtin">
                <a class="link ea-publisher" :href="m.mining.source.url" target="_blank" rel="noopener noreferrer">{{m.mining.source.publisher}}<ExternalLink :size="12"/></a>
                <small>{{m.mining.count}} {{t('үзүүлэлт','values')}} · {{m.mining.sources.length}} {{t('эх','sources')}}</small>
              </td>
              <td v-else>{{m.sample?t('Жишиг лаборатори','Sample lab'):m.assetId?t('Төхөөрөмжөөс','Equipment'):t('Хадгалсан загвар','Saved model')+' · v'+m.version}}<small>{{m.source}}</small></td>
              <td><div class="row">
                <button v-if="may('admin')&&!m.assetId&&!m.builtin" class="btn small" type="button" @click="start('model',m)">{{t('Засах','Edit')}}</button>
                <button v-if="may('admin')" class="btn small" type="button" @click="start('use',m)"><Plus :size="14"/>{{m.builtin&&m.mining.proposal?t('Лавлагаагаар бүртгэх','Use reference'):t('Төхөөрөмж үүсгэх','Use model')}}</button>
                <button v-else class="btn small" type="button" @click="expanded=expanded===m.id?'':m.id">{{t('Үзэх','Details')}}</button>
              </div></td>
            </tr>
            <tr v-if="expanded===m.id" class="ea-model-expanded"><td colspan="4">
              <div class="ea-chips"><span v-for="(value,k) in m.specs" :key="k">{{t(...specFields[k])}} · {{value}}</span>
                <span v-for="p in m.points" :key="p.code">{{p.code}} · {{p.name}} {{p.bearingName}}</span>
                <RouterLink v-if="m.assetId" class="link" :to="'/assets/'+m.assetId">{{t('Эх төхөөрөмжийг үзэх','View source equipment')}}</RouterLink>
                <small v-else-if="!m.mining&&!m.points?.length&&!Object.keys(m.specs).length">{{t('Нэмэлт үзүүлэлтгүй','No additional specifications')}}</small>
              </div>
              <MiningModelDetails v-if="m.mining" :model="m"/>
            </td></tr>
          </template>
        </tbody>
      </table>
    </div>
    <EquipmentFolders v-else-if="path" :key="view+path.join()" :items="matches" :path="path" :expand="!!filter&&matches.length<=100" @copy="start('copy',$event)"/>
    <div v-else class="table-scroll">
      <table>
        <thead><tr><th>{{t('Код / Нэр','Code / Name')}}</th><th>{{t('Байршил','Location')}}</th><th>{{t('Ангилал','Category')}}</th><th>{{t('Үйлдвэрлэгч, загвар','Manufacturer, model')}}</th><th>{{t('Үйлдэл','Actions')}}</th></tr></thead>
        <tbody><tr v-for="asset in rows" :key="asset.id">
          <td><RouterLink class="link" :to="'/assets/'+asset.id">{{asset.code}}</RouterLink><small>{{asset.name}}</small><small v-if="asset.serial">S/N · {{asset.serial}}</small></td>
          <td>{{asset.locationLabel||'—'}}</td>
          <td>{{asset.categoryLabel}}<small>{{asset.subtype}}</small></td>
          <td>{{asset.manufacturer||'—'}}<small>{{asset.model}}</small></td>
          <td><div class="row">
            <button v-if="may('admin')" type="button" class="btn small" @click="start('copy',asset)"><Copy :size="14"/>{{t('Хуулах','Copy')}}</button>
            <RouterLink class="btn small" :to="'/assets/'+asset.id">{{t('Нээх','Open')}}<ArrowRight :size="14"/></RouterLink>
          </div></td>
        </tr></tbody>
      </table>
    </div>
    <footer v-if="!path&&count>1" class="row spread">
      <button class="btn small" :disabled="page===1" @click="page--"><ChevronLeft :size="15"/>{{t('Өмнөх','Previous')}}</button>
      <small>{{page}} / {{count}}</small><button class="btn small" :disabled="page>=count" @click="page++">{{t('Дараах','Next')}}<ChevronRight :size="15"/></button>
    </footer>
  </section>
</section>
</template>

<style scoped>
.mine-facets{display:flex;gap:6px;flex-wrap:wrap}
.mine-facets button{min-height:32px;padding:5px 10px;display:inline-flex;align-items:center;gap:7px;border-radius:7px;background:var(--surface);color:var(--muted);border:1px solid var(--line);font:inherit;font-size:.75rem;cursor:pointer}
.mine-facets button[aria-pressed=true],.mine-facets button:hover{color:var(--accent);background:var(--blue-bg);border-color:currentColor}
.mine-facets button span{font-variant-numeric:tabular-nums;color:var(--accent)}
.mine-sources{max-height:312px;overflow:auto}
.mine-sources>div{display:grid;grid-template-columns:1fr auto 112px;align-items:center;gap:10px;padding:8px 4px;border-bottom:1px solid var(--line)}
.mine-sources .link{text-align:left;overflow-wrap:anywhere}
.ea .mine-tag{display:block;color:var(--accent);padding-left:20px}
@media(max-width:680px){.mine-sources>div{grid-template-columns:minmax(0,1fr) auto}.mine-sources a{grid-column:1/-1}}
</style>
