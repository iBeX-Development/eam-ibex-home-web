<script setup>
import {computed,onMounted,ref,reactive} from 'vue';
import {useRoute} from 'vue-router';
import {points as builtInPoints} from '../measurement-points.js';
import {t,may} from '../client.js';
import {allLocal,iot,explain} from '../iot-client.js';
const props=defineProps({device:Object});
const emit=defineEmits(['saved','cancel']);
const route=useRoute();
const assets=ref([]),points=ref([]),loading=ref(true),busy=ref(false),error=ref('');
const fields=reactive({name:'',deviceId:'',gatewayId:'',model:'',firmware:'',sensorId:'',equipmentId:'',pointId:'',
  period:props.device?.period??600,velocityLimit:props.device?.velocityLimit,accelerationLimit:props.device?.accelerationLimit,temperatureLimit:props.device?.temperatureLimit});
const name=item=>[item.code,item.name].filter(Boolean).join(' · ');
const selectedPoint=computed(()=>points.value.find(p=>p.id===fields.pointId));
async function loadPoints(preselect){
  points.value=[];fields.pointId='';error.value='';
  if(!fields.equipmentId)return;
  const selected=fields.equipmentId;
  try{
    const result=await allLocal('/equipment/'+encodeURIComponent(selected)+'/points');
    if(fields.equipmentId!==selected)return;
    points.value=result;
    fields.pointId=points.value.find(p=>p.id===preselect)?.id||points.value[0]?.id||'';
  }catch(e){error.value=explain(e);}
}
onMounted(async()=>{
  try{
    if(!props.device){
      assets.value=await allLocal('/equipment');
      fields.equipmentId=assets.value.find(a=>a.id===route.query.equipment)?.id||assets.value[0]?.id||'';
      await loadPoints(route.query.point);
    }
  }catch(e){error.value=explain(e);}finally{loading.value=false;}
});
async function save(){
  if(busy.value)return;
  busy.value=true;
  try{
    const config={period:fields.period};
    for(const key of ['velocityLimit','accelerationLimit','temperatureLimit'])config[key]=fields[key]===''?null:fields[key]??null;
    if(props.device){
      await iot('configure',{id:props.device.id,...config});
      emit('saved',{id:props.device.id});
    } else {
      if(may('admin') && !builtInPoints.some(p=>p.id===fields.pointId)){
        await iot('bind-point',{equipment:assets.value.find(a=>a.id===fields.equipmentId),point:selectedPoint.value});
      }
      const res=await iot('register',{...fields,...config,
        sensorId:fields.sensorId||selectedPoint.value.sensorLabel||fields.deviceId,
        equipment:name(assets.value.find(a=>a.id===fields.equipmentId)),point:name(selectedPoint.value)});
      emit('saved',res);
    }
  }catch(e){error.value=explain(e);}finally{busy.value=false;}
}
</script>
<template>
  <form class="panel stack" @submit.prevent="save">
    <h2>{{ device?t('Хэмжилтийн босго ба хугацаа','Thresholds and intervals'):t('Мэдрэгч бүртгэх','Register sensor') }}</h2>
    <template v-if="!device">
      <div class="fields">
        <label class="field"><span>{{ t('Төхөөрөмж','Equipment') }}</span><select required v-model="fields.equipmentId" @change="loadPoints()"><option v-for="asset in assets" :key="asset.id" :value="asset.id">{{ name(asset) }}</option></select></label>
        <label class="field"><span>{{ t('Хэмжилтийн цэг','Measurement point') }}</span><select required v-model="fields.pointId"><option v-for="point in points" :key="point.id" :value="point.id">{{ name(point) }}</option></select></label>
      </div>
      <RouterLink v-if="!loading&&!selectedPoint" class="link" :to="'/assets/'+fields.equipmentId">{{ t('Эхлээд төхөөрөмж, хэмжилтийн цэгээ бүртгэнэ үү.','Register equipment and a point first.') }}</RouterLink>
      <div class="fields">
        <label class="field"><span>{{ t('Мэдрэгчийн нэр','Sensor name') }}</span><input required maxlength="100" v-model.trim="fields.name" :placeholder="t('Холхивч B','Bearing B')"></label>
        <label class="field"><span>{{ t('Мэдрэгчийн ID эсвэл DevEUI','Device ID or DevEUI') }}</span><input required maxlength="120" v-model.trim="fields.deviceId" placeholder="ACC-01"></label>
        <label class="field"><span>Gateway ID</span><input required maxlength="120" v-model.trim="fields.gatewayId" placeholder="GW-01"></label>
        <label class="field"><span>{{ t('Мэдрэгчийн загвар','Sensor model') }}</span><input required maxlength="100" v-model.trim="fields.model" placeholder="WISE-2410"></label>
        <label class="field"><span>{{ t('Программын хувилбар','Firmware version') }}</span><input maxlength="100" v-model.trim="fields.firmware"></label>
        <label class="field"><span>{{ t('Калибровк дахь мэдрэгчийн ID','Calibration sensor ID') }}</span><input maxlength="120" v-model.trim="fields.sensorId" :placeholder="selectedPoint?.sensorLabel||fields.deviceId"></label>
      </div>
    </template>
    <div class="fields">
      <label class="field"><span>{{ t('Илгээх зай, секунд','Expected interval, seconds') }}</span><input type="number" min="1" max="604800" required v-model.number="fields.period"></label>
      <label class="field"><span>{{ t('Температурын босго','Temperature limit') }} · °C</span><input type="number" step="any" min="-273.15" max="2500" v-model.number="fields.temperatureLimit"></label>
      <label class="field"><span>{{ t('Хурдны RMS босго','Velocity RMS limit') }} · mm/s</span><input type="number" step="any" min="0.000001" max="1000000" v-model.number="fields.velocityLimit"></label>
      <label class="field"><span>{{ t('Хурдатгалын RMS босго','Acceleration RMS limit') }} · m/s²</span><input type="number" step="any" min="0.000001" max="100000000" v-model.number="fields.accelerationLimit"></label>
    </div>
    <p class="muted">{{ t('Босгыг тухайн цэгийн баталсан утгаар бөглөнө. Хоосон үлдээсэн үзүүлэлтэд дохиолол үүсэхгүй. Өөрчлөлт дараагийн багцаас үйлчилнэ.','Use approved site thresholds. Empty limits disable alerts for that metric. Changes apply to future packets.') }}</p>
    <div v-if="error" class="flash error" role="alert">{{ error }}</div>
    <div class="row"><button class="btn primary" :disabled="busy||loading||(!device&&!selectedPoint)">{{ device?t('Хадгалах','Save'):t('Бүртгэж түлхүүр авах','Register and issue key') }}</button>
      <button type="button" class="btn" :disabled="busy" @click="emit('cancel')">{{ t('Болих','Cancel') }}</button></div>
  </form>
</template>
