<script setup>
import IotCaptureStatus from '../components/IotCaptureStatus.vue';
import {computed,onBeforeUnmount,onMounted,ref} from 'vue';
import {useRouter} from 'vue-router';
import {Activity,Radio,RefreshCw} from '@lucide/vue';
import {may,pretty,formatTime,t} from '../client.js';
import {explain,iot,openWave,syncStatus} from '../iot-client.js';

defineProps({measurements:Boolean});
const emit=defineEmits(['synced']);
const router=useRouter();
const page=ref({items:[],total:0,waves:0}),kind=ref(''),busy=ref(false),opening=ref(''),error=ref('');
const previous=ref([]),start=ref(0),expanded=ref(true);
const rows=computed(()=>page.value.items.slice(start.value,start.value+5));
const more=computed(()=>start.value+5<page.value.items.length||page.value.next);
const offset=computed(()=>40*previous.value.length+start.value);
const stages={
  sample:['Жишээ','Example'],history:['Түүхэн','Historical'],clock:['Цаг шалгах','Check time'],
  review:['Нягтлах','Review'],valid:['Хэвийн','Valid'],limited:['Хязгаарлагдсан','Limited']
};
const status=p=>t(...stages[p.stream==='live'?p.inputState:p.stream]);
function value(p){
  if(p.wave)return 'XYZ · '+p.wave.frames+' × '+p.wave.fs_hz+' Hz';
  const v=p.values;
  const cells=[];
  for(const [key,unit] of [['velocity','mm/s'],['acceleration','m/s²'],['peak','m/s² peak']]){
    if(v[key])cells.push(Object.entries(v[key]).map(([a,n])=>a.toUpperCase()+' '+pretty(n,4)).join(' · ')+' '+unit);
  }
  if(v.temperature!=null)cells.push(pretty(v.temperature,3)+' °C');
  if(v.rpm!=null)cells.push(pretty(v.rpm,4)+' RPM');
  return cells.join(' · ');
}
let timer,epoch=0;
async function load(stack=[],index=0){
  const n=++epoch;
  busy.value=true;
  try{
    const data=await iot('inputs',{kind:kind.value,before:stack.at(-1)});
    if(n!==epoch)return;
    page.value=data;previous.value=stack;start.value=index;error.value='';
  }catch(e){if(n===epoch)error.value=explain(e);}
  finally{if(n===epoch)busy.value=false;}
}
function move(delta){
  if(delta===1 && start.value+5>=page.value.items.length)return load([...previous.value,page.value.next]);
  if(delta===-1 && !start.value)return load(previous.value.slice(0,-1),35);
  start.value+=delta*5;
}
async function analyze({sensor,packet},train=false){
  opening.value=packet.id;
  try{
    const id=await openWave(sensor,packet);
    if(train)return await router.push({path:'/research',query:{tab:'training',source:'iot',records:id}});
    await router.push({path:'/analysis',query:{records:[id,id,id].join(','),run:'1'}});
  }catch(e){error.value=explain(e);}finally{opening.value='';}
}
function update(){
  if(!busy.value&&!document.hidden&&!offset.value&&!opening.value)load();
}
function synced(){update();emit('synced');}
onMounted(()=>{load();timer=setInterval(update,30000);window.addEventListener('iot:synced',synced);});
onBeforeUnmount(()=>{epoch++;clearInterval(timer);window.removeEventListener('iot:synced',synced);});
</script>
<template>
  <article class="panel intake">
    <div class="row">
      <Radio :size="17" class="signal"/>
      <h2>{{ measurements?t('IoT хэмжилтүүд','IoT measurements'):t('IoT оролт','IoT inputs') }}</h2>
      <span class="pill">{{ page.total }}</span>
      <small v-if="page.total&&!kind" class="muted">{{ t('Тренд','Trends') }} {{ page.total-page.waves }} · XYZ {{ page.waves }}</small>
      <div class="row controls">
        <select v-if="page.total||kind" v-model="kind" :aria-label="t('Багцын төрөл','Packet type')" @change="load()">
          <option value="">{{ t('Бүгд','All') }}</option><option value="trend">{{ t('Тренд','Trends') }}</option><option value="waveform">{{ t('XYZ долгион','XYZ waveforms') }}</option>
        </select>
        <button class="btn small" :aria-label="t('Шинэчлэх','Refresh')" :disabled="busy" @click="load()"><RefreshCw :size="14"/></button>
        <button v-if="page.total" class="btn small" :aria-expanded="expanded" @click="expanded=!expanded">{{ expanded?t('Хураах','Collapse'):t('Дэлгэх','Expand') }}</button>
      </div>
    </div>
    <p v-if="error||syncStatus.error" role="alert" class="flash warn">{{ error||syncStatus.error }}</p>
    <small v-else-if="!page.total&&!busy" class="muted">{{ kind?t('Энэ төрлийн багц алга.','No packets of this kind.'):t('Бүртгэлтэй мэдрэгчээс ирсэн багц энд автоматаар харагдана.','Incoming packets from linked sensors appear here automatically.') }}</small>
    <template v-if="expanded&&page.total">
      <div class="table-scroll">
        <table>
          <thead><tr><th>{{ t('Хэмжсэн цаг','Measured') }}</th><th>{{ t('Төхөөрөмж ба цэг','Equipment and point') }}</th><th>{{ t('Багц','Packet') }}</th><th>{{ t('Хэмжилт','Measurement') }}</th><th>{{ t('Чанар','Quality') }}</th><th>{{ t('Үйлдэл','Action') }}</th></tr></thead>
          <tbody><tr v-for="row in rows" :key="row.packet.id">
            <td>{{ formatTime(row.packet.captured) }}</td>
            <td>{{ row.sensor.binding?.equipment.code||row.sensor.equipmentId }} · {{ row.sensor.binding?.point.code||row.sensor.pointId }}<br><small class="muted">{{ row.sensor.name }}</small></td>
            <td><RouterLink class="link" :to="{path:'/iot',query:{device:row.sensor.id,packet:row.packet.id}}">{{ row.packet.messageId }}</RouterLink></td>
            <td>{{ value(row.packet) }}</td>
            <td><span class="pill" :class="{amber:row.packet.inputState!=='valid'}">{{ status(row.packet) }}</span>
              <small v-if="row.packet.stream!=='live'&&row.packet.inputState==='limited'" class="muted"> · {{ t(...stages.limited) }}</small>
              <IotCaptureStatus :packet="row.packet" :device="row.sensor" compact/></td>
            <td><div class="row" v-if="row.packet.wave&&may('operator')&&row.packet.inputState!=='review'"><button class="btn small" :disabled="!!opening" @click="analyze(row)"><Activity :size="14"/>{{ opening===row.packet.id?'…':'FFT / PSD' }}</button>
              <button v-if="row.sensor.deviceId!=='DEMO-01' && !['sample','clock'].includes(row.packet.stream) && row.packet.mode!=='SYNTHETIC' && row.packet.wave.frames>=1024" class="btn small" :disabled="!!opening" @click="analyze(row,true)">{{ t('Сургалтад сонгох','Select for training') }}</button></div>
              <RouterLink v-else-if="row.packet.wave||row.packet.inputState==='review'" class="link" :to="{path:'/iot',query:{device:row.sensor.id,packet:row.packet.id}}">{{ t('Нягтлах','Review') }}</RouterLink>
              <RouterLink v-else class="link" :to="{path:'/monitoring',query:{device:row.sensor.id}}">{{ t('Мониторинг','Monitoring') }}</RouterLink></td>
          </tr></tbody>
        </table>
      </div>
      <div class="row" v-if="page.total>5">
        <small class="muted">{{ offset+1 }}–{{ offset+rows.length }} / {{ page.total }}</small>
        <button class="btn small" :disabled="busy||!offset" @click="move(-1)">{{ t('Өмнөх','Previous') }}</button>
        <button class="btn small" :disabled="busy||!more" @click="move(1)">{{ t('Дараах','Next') }}</button>
      </div>
    </template>
  </article>
</template>
<style scoped>
.intake{display:grid;gap:10px;min-width:0;margin-bottom:14px;grid-template-columns:minmax(0,1fr)}
.signal{color:var(--accent)}
.controls{margin-left:auto}
.controls select{width:auto;font-size:12px;min-height:30px;padding-block:4px}
td{font-size:12px;overflow-wrap:anywhere;max-width:290px}
td:nth-child(1),td:last-child{white-space:nowrap}
@media(max-width:640px){.controls{margin-left:0}.intake table{min-width:680px}}
</style>
