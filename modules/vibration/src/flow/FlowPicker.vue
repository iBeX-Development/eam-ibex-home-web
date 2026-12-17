<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Activity, ArrowUpRight, Check, ChevronRight, ListFilter, RadioTower, RefreshCw, Search, X } from '@lucide/vue';
import { pretty,t } from '../client.js';
import { virtualMode } from '../environment.js';
import { axes,filters,matching,plot,stages,usable } from './model.js';
import './picker.css';

const emit=defineEmits(['progress','close']);
const source=inject('flowSource'),router=useRouter(),modal=ref(null);
const info=shallowRef(null),devices=shallowRef([]),rows=shallowRef([]),chosen=shallowRef(null);
const samples=shallowRef(null),channels=ref([...axes]),kind=ref('waveform'),term=ref(''),period=ref(0);
const values=ref({}),expanded=ref(false),cursor=ref(null),count=ref(0);
const loading=ref(false),reading=ref(false),running=ref(false),issue=ref(''),phase=ref('');
const names={
  organization:['Байгууллага','Organization'],site:['Байршил','Site'],area:['Хэсэг','Area'],
  category:['Ангилал','Category'],equipment:['Төхөөрөмж','Equipment'],point:['Хэмжилтийн цэг','Point'],sensor:['Мэдрэгч','Sensor'],
};
const steps={iot:['IoT холболт','IoT connection'],input:['Оролт ба Дата','Inputs & Data'],quality:['Чанарын шалгалт','Quality checks'],
  measurements:['Хэмжилтүүд','Measurements'],analysis:['Спектрийн шинжилгээ','Spectrum analysis']};
const labels={review:['Нягтлах','Review'],limited:['Хязгаарлалттай','Limited'],valid:['Бэлэн','Ready']};
const tags={sample:['Жишээ','Sample'],history:['Архив','Historical'],clock:['Цаг зөрсөн','Clock error'],review:['Нягтлах','Review']};
const filtered=computed(()=>matching(devices.value,term.value,values.value));
const filtersOn=computed(()=>Object.values(values.value).filter(Boolean).length);
const byId=computed(()=>new Map(devices.value.map(d=>[d.id,d])));
const pickedDevice=computed(()=>byId.value.get(chosen.value?.device));
const chart=computed(()=>plot(samples.value,channels.value));
const canStart=computed(()=>source.canRun()&&usable(chosen.value)&&samples.value&&channels.value.length&&!reading.value&&!loading.value&&!running.value);
let lookup=0,read=0,closed=false,delay,previous;
function options(field) {
  return [...new Set(matching(devices.value,'',values.value,filters.indexOf(field)).map(d=>d[field]).filter(Boolean))].sort();
}
function updateFilter(field,value){
  for(const key of filters.slice(filters.indexOf(field)+1))delete values.value[key];
  values.value[field]=value;
}
function clearSelection(){
  read++;reading.value=false;chosen.value=null;samples.value=null;channels.value=[...axes];issue.value='';phase.value='';
  emit('progress','');
}
function clearFilters(){values.value={};period.value=0;term.value='';}
function close(){
  if(running.value)return;
  modal.value?.close();
  emit('close');
}
async function refresh(){
  clearTimeout(delay);
  const ticket=++lookup;
  clearSelection();loading.value=true;rows.value=[];cursor.value=null;
  try{
    const infoNow=await source.summary();
    const list=await source.sensors(infoNow);
    if(lookup!==ticket)return;
    info.value=infoNow;devices.value=list;
    // Changing the list neither selects a new signal nor starts any job.
    await load(false);
  }catch(e){
    if(ticket===lookup){issue.value=source.explain(e);loading.value=false;}
  }
}
async function load(more){
  const ticket=++lookup;
  if(!more){clearSelection();rows.value=[];cursor.value=null;count.value=0;}
  loading.value=true;issue.value='';
  try{
    if(!filtered.value.length)return;
    const ids=filtered.value.map(d=>d.id);
    const data=await source.page({kind:kind.value,
      devices:ids.length===devices.value.length?undefined:ids,
      since:period.value?info.value.now-period.value*3600000:undefined,
      before:more?cursor.value:undefined});
    if(ticket!==lookup)return;
    const unique=new Map(rows.value.map(r=>[r.id,r]));
    for(const row of data.rows)if(byId.value.has(row.device))unique.set(row.id,row);
    rows.value=[...unique.values()].sort((a,b)=>Number(usable(b))-Number(usable(a)));
    cursor.value=data.next;count.value=data.total;
  }catch(e){if(ticket===lookup)issue.value=source.explain(e);}
  finally{if(ticket===lookup)loading.value=false;}
}
watch([term,period,kind,values],()=>{
  if(running.value||!info.value)return;
  clearTimeout(delay);lookup++;clearSelection();loading.value=true;rows.value=[];cursor.value=null;
  delay=setTimeout(()=>load(false),180);
},{deep:true});

async function select(row){
  if(running.value||loading.value)return;
  clearSelection();chosen.value=row;
  if(!usable(row))return;
  const ticket=read;
  reading.value=true;
  try{
    const data=await source.preview(row);
    if(ticket===read){
      samples.value=data;
      await nextTick();
      if(ticket===read)modal.value?.querySelector('.signal-selected')?.scrollIntoView({block:'nearest'});
    }
  }catch(e){if(ticket===read)issue.value=source.explain(e);}
  finally{if(ticket===read)reading.value=false;}
}
function toggle(axis){
  channels.value=channels.value.includes(axis)?channels.value.filter(c=>c!==axis):axes.filter(c=>c===axis||channels.value.includes(c));
}
function step(id){phase.value=id;emit('progress',id);}
async function start(){
  if(!canStart.value)return;
  running.value=true;issue.value='';step('iot');
  try{
    const path=await source.run(chosen.value,[...channels.value],step);
    if(!closed){
      const failure=await router.push(path);
      if(failure)throw Error(t('Үр дүнг ерөнхий урсгалаас нээнэ үү.','Open the result from the overview.'));
    }
  }catch(e){
    if(!closed){
      running.value=false;issue.value=source.explain(e);
      emit('progress',phase.value,true);
      await nextTick();
      modal.value?.querySelector('[role=alert]')?.focus();
    }
  }
}
function visit(target){
  if(running.value)return;
  source.visit?.(chosen.value,target);
  close();router.push(target);
}
onMounted(()=>{
  previous=document.activeElement;
  modal.value.showModal();
  refresh();
});
onBeforeUnmount(()=>{
  closed=true;lookup++;read++;clearTimeout(delay);
  modal.value?.close();
  if(!running.value)previous?.focus({preventScroll:true});
});
</script>

<template>
  <dialog ref="modal" class="signal-picker" :class="{'is-running':running}" aria-labelledby="signal-title"
    @cancel.prevent="close" @click.self="close">
    <div v-if="running" class="signal-progress" role="status" aria-live="polite">
      <h2 id="signal-title">{{ pickedDevice?.code }} · {{ channels.join(' / ') }} · {{ t(...steps[phase]) }}…</h2>
      <ol>
        <li v-for="(id,i) in stages" :key="id" :class="{finished:i<stages.indexOf(phase),current:phase===id}">
          <Check v-if="i<stages.indexOf(phase)" :size="15"/><span v-else>{{ i+1 }}</span>
          {{ t(...steps[id]) }}
        </li>
      </ol>
    </div>
    <div v-else class="signal-shell">
      <header>
        <div class="signal-flex">
          <RadioTower :size="21" class="signal-teal"/>
          <h2 id="signal-title">{{ t('IoT өгөгдөл сонгох','Select IoT data') }}</h2>
          <span v-if="virtualMode" class="signal-tag">Virtual</span>
          <button type="button" class="signal-tool push" :disabled="loading" :title="t('Шинэчлэх','Refresh')" :aria-label="t('Шинэчлэх','Refresh')" @click="refresh"><RefreshCw :size="16"/></button>
          <button type="button" class="signal-tool" :aria-label="t('Хаах','Close')" @click="close"><X :size="19"/></button>
        </div>
        <p>{{ t('Хэмжилтээ сонгоод X, Y, Z сувгаас шинжлэх сувгаа тэмдэглэнэ үү.','Select a capture, then choose the X, Y or Z channels to analyze.') }}</p>
      </header>
      <div class="signal-body">
        <div class="signal-flex signal-search">
          <label><Search :size="16"/><input type="search" v-model="term" :aria-label="t('Хайх','Search')" :placeholder="t('Төхөөрөмж, код, мэдрэгч','Equipment, code, sensor')"/></label>
          <select v-model="period" :aria-label="t('Хугацаа','Time range')">
            <option :value="0">{{ t('Бүх хугацаа','All time') }}</option>
            <option :value="1">{{ t('Сүүлийн 1 цаг','Last hour') }}</option>
            <option :value="24">{{ t('Сүүлийн 24 цаг','Last 24 h') }}</option>
            <option :value="168">{{ t('Сүүлийн 7 хоног','Last 7 days') }}</option>
            <option :value="720">{{ t('Сүүлийн 30 хоног','Last 30 days') }}</option>
          </select>
          <button type="button" class="signal-tool" :aria-expanded="expanded" @click="expanded=!expanded">
            <ListFilter :size="16"/>{{ t('Шүүлтүүр','Filters') }}{{ filtersOn?' · '+filtersOn:'' }}
          </button>
        </div>
        <div class="signal-filters" v-if="expanded">
          <template v-for="key in filters" :key="key">
            <label v-if="options(key).length||values[key]">{{ t(...names[key]) }}
              <select :value="values[key]||''" @change="updateFilter(key,$event.target.value)">
                <option value="">{{ t('Бүгд','All') }}</option>
                <option v-for="item in options(key)" :key="item" :value="item">{{item}}</option>
              </select>
            </label>
          </template>
          <button class="signal-text" type="button" @click="clearFilters">{{t('Шүүлтүүр цэвэрлэх','Clear filters')}}</button>
        </div>
        <div class="signal-tabs signal-flex">
          <button type="button" :aria-pressed="kind==='waveform'" @click="kind='waveform'">{{ t('XYZ долгион','XYZ waveforms') }}</button>
          <button type="button" :aria-pressed="kind==='trend'" @click="kind='trend'">{{ t('Тренд / RMS','Trends / RMS') }}</button>
          <small class="push" v-if="!loading&&rows.length">{{ rows.length }} / {{ count }}</small>
        </div>
        <p class="signal-note" v-if="info&&info.total&&!info.online">
          {{ t('Шууд дамжуулалт идэвхгүй байна. Өмнөх хэмжилтээс сонгож болно.','No active telemetry. Saved captures are still available.') }}
        </p>
        <p class="signal-note" v-if="kind==='trend'">{{ t('RMS нь нэгтгэсэн утга. Спектр гаргахад хугацааны долгион хэрэгтэй.','RMS is a summary. A waveform is needed for the spectrum.') }}</p>
        <section class="signal-list" :aria-label="t('Хүлээн авсан багц','Received packets')" :aria-busy="loading">
          <button v-for="row in rows" :key="row.id" type="button" :aria-pressed="row.id===chosen?.id" @click="select(row)">
            <span class="signal-pick"><Check v-if="row.id===chosen?.id" :size="13"/></span>
            <span class="signal-reading">
              <strong>{{ byId.get(row.device)?.code }} · {{ byId.get(row.device)?.point }} · {{ row.stamp }}</strong>
              <small>{{ byId.get(row.device)?.sensor }} · {{ row.label }}</small>
              <small v-if="row.fs">XYZ · {{ pretty(row.fs) }} Hz · {{ pretty(row.frames/row.fs,4) }} s</small>
            </span>
            <span class="signal-tags">
              <span v-if="tags[row.stream]&&row.stream!==row.status" class="signal-tag">{{ t(...tags[row.stream]) }}</span>
              <span class="signal-tag" :class="{caution:row.status!=='valid'}">{{ t(...(labels[row.status]||labels.review)) }}</span>
            </span>
          </button>
          <button type="button" class="signal-text" v-if="cursor&&!loading" @click="load(true)">{{ t('Өмнөх багцуудыг харах','Load older packets') }}</button>
        </section>
        <p v-if="loading" role="status">{{t('Хэмжилт хайж байна…','Finding captures…')}}</p>
        <div v-if="!rows.length&&!issue&&!loading" class="signal-empty">
          <template v-if="filtersOn||term||period">
            <p>{{ t('Шүүлтүүрт тохирох хэмжилт олдсонгүй.','No matching measurements.') }}</p>
            <button class="signal-text" @click="clearFilters">{{t('Шүүлтүүр цэвэрлэх','Clear filters')}}</button>
          </template>
          <template v-else-if="!info?.total||!info.packets">
            <p>{{ !info?.total?t('IoT мэдрэгч бүртгээгүй байна.','No IoT sensor registered.'):t('Одоогоор багц ирээгүй байна.','No packets received yet.') }}</p>
            <button class="signal-text" @click="visit('/iot')">{{ t('IoT холболт нээх','Open IoT connections') }} →</button>
          </template>
          <template v-else>
            <p>{{ kind==='waveform'?t('XYZ долгион ирээгүй байна. Трендийг мониторингоос харна уу.','No waveforms received. See trends in Monitoring.'):t('Трендийн бичлэг алга.','No trend readings.') }}</p>
            <button v-if="kind==='waveform'" class="signal-text" @click="visit('/monitoring')">{{ t('Мониторинг','Monitoring') }} →</button>
          </template>
        </div>
        <p v-if="issue" role="alert" tabindex="-1" class="signal-error">
          {{ phase?t(...steps[phase])+' · ':'' }}{{ issue }}
          <button class="signal-text" @click="refresh">{{ t('Дахин ачаалах','Reload') }}</button>
        </p>
        <section class="signal-selected" v-if="chosen">
          <div class="signal-flex">
            <h3>{{ pickedDevice?.equipment }}</h3>
            <button type="button" class="signal-text push" @click="visit(chosen.details)">{{ t('Дэлгэрэнгүй харах','Details') }} <ArrowUpRight :size="14"/></button>
          </div>
          <p>{{ pickedDevice?.point }} · {{ pickedDevice?.sensor }} · {{ chosen.stamp }}</p>
          <p v-if="chosen.kind==='trend'">
            <button class="signal-text" @click="visit(chosen.monitor)">{{ t('Мониторинг нээх','Open monitoring') }} <ChevronRight :size="14"/></button>
          </p>
          <p v-else-if="!usable(chosen)" class="signal-note">
            {{ virtualMode?t('Z сувгийн дохио тасарсан байна. Мэдрэгчээ шалгана уу.','Z is flat. Check the sensor.'):t('Багцыг шинжлэхийн өмнө хугацаа, дээжийн мэдээллийг нягтална уу.','Check the timestamp and sample information before analysis.') }}
            <button class="signal-text" @click="visit(chosen.details)">{{ t('Нягтлах','Review') }} →</button>
          </p>
          <template v-else>
            <dl>
              <div><dt>{{t('Дээж / суваг','Samples / axis')}}</dt><dd>{{ pretty(chosen.frames) }}</dd></div>
              <div><dt>Fs</dt><dd>{{ pretty(chosen.fs) }} Hz</dd></div>
              <div><dt>{{t('Хугацаа','Duration')}}</dt><dd>{{ pretty(chosen.frames/chosen.fs,4) }} s</dd></div>
              <div><dt>{{t('Хурдатгал','Acceleration')}}</dt><dd>{{ chosen.unit }}</dd></div>
              <div><dt>RPM</dt><dd>{{ chosen.rpm??'—' }}</dd></div>
              <div><dt>{{ t('Калибровкийн лавлагаа','Calibration ref.') }}</dt><dd>{{ chosen.calibration||'—' }}</dd></div>
            </dl>
            <div class="signal-flex signal-axes" role="group" :aria-label="t('Сувгууд','Channels')">
              <span>{{ t('Суваг','Channels') }}</span>
              <button v-for="(axis,i) in axes" :key="axis" type="button" :aria-pressed="channels.includes(axis)" @click="toggle(axis)">
                <i :class="'signal-line-'+i"></i>{{ axis }}
                <Check v-if="channels.includes(axis)" :size="13"/>
              </button>
              <button type="button" class="signal-text push" @click="channels=[...axes]">{{ t('Бүгд','All') }}</button>
            </div>
            <p v-if="!channels.length" class="signal-note">{{ t('Дор хаяж нэг суваг сонгоно уу.','Choose at least one channel.') }}</p>
            <p v-else-if="reading" role="status">{{t('Долгионыг шалгаж байна…','Verifying waveform…')}}</p>
            <figure v-else-if="chart.length">
              <svg viewBox="0 0 500 80" preserveAspectRatio="none" role="img" :aria-label="t('Долгионы эхний хэсэг','Waveform preview')">
                <path d="M0 40H500" stroke="var(--control-line)" stroke-dasharray="2 4"/>
                <polyline v-for="line in chart" :key="line.axis" :class="'signal-line-'+line.i" :points="line.points"
                  fill="none" stroke="currentColor" stroke-width="1.25" vector-effect="non-scaling-stroke"/>
              </svg>
              <figcaption>0–{{ pretty(samples[0].length*1000/chosen.fs,2) }} ms · {{ t('Эхний хэсэг. Бүтэн долгионыг шинжилнэ.','Preview only. The full waveform will be analyzed.') }}</figcaption>
            </figure>
            <p v-if="!virtualMode&&(!chosen.calibration||!chosen.rpm||chosen.status==='limited')" class="signal-note">
              <span v-if="!chosen.rpm">{{ t('Эргэлтийн хурдгүй тул голын гармоникийг тэмдэглэхгүй.','Shaft harmonics require RPM.') }} </span>
              <span v-if="!chosen.calibration">{{ t('Калибровкийн гэрчилгээ заагаагүй.','Calibration reference missing.') }} </span>
              <span v-if="chosen.flags.length">{{ t('Чанарын тэмдэглэгээ','Quality flags') }} · {{ chosen.flags.join(', ') }}</span>
            </p>
          </template>
        </section>
      </div>
      <footer>
        <p v-if="!source.canRun()" class="signal-note">{{ t('Шинжилгээ ажиллуулахад операторын эрх шаардлагатай.','Operator access is required to run a spectrum.') }}</p>
        <div class="signal-flex">
          <button class="btn small" type="button" @click="close">{{ t('Болих','Cancel') }}</button>
          <button class="btn primary small" type="button" :disabled="!canStart" @click="start">
            <Activity :size="16"/>{{ t('Спектрийн шинжилгээ ажиллуулах','Run spectrum analysis') }}
          </button>
        </div>
      </footer>
    </div>
  </dialog>
</template>
