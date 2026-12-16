<script setup>
import {useRoute} from 'vue-router';
import {onBeforeUnmount,onMounted,ref} from 'vue';
import {t,formatTime,pretty} from '../client.js';
import {iot,explain} from '../iot-client.js';
const route=useRoute();
const devices=ref([]),error=ref(''),now=ref(''),ready=ref(false);
let timer,reading=false;
function vector(v){return Object.entries(v||{}).map(([k,n])=>k.toUpperCase()+' '+pretty(n,4)).join(' · ')||'—';}
async function refresh(){
  if(document.hidden||reading)return;
  reading=true;
  try{
    const data=await iot('list');
    error.value='';devices.value=data.devices;now.value=data.now;
  }catch(e){error.value=explain(e);}finally{ready.value=true;reading=false;}
}
onMounted(()=>{refresh();timer=setInterval(refresh,30000);});
onBeforeUnmount(()=>clearInterval(timer));
</script>
<template>
  <article class="panel stack">
    <div class="row"><h2>{{ t('IoT мэдрэгч','IoT sensors') }} · {{ devices.length }}</h2>
      <RouterLink v-if="route.query.device" class="btn small" to="/monitoring">{{ t('Бүх мэдрэгч','All sensors') }}</RouterLink>
      <RouterLink class="btn small" :to="{path:'/iot',query:{device:route.query.device}}">{{ t('Тренд ба дохиолол','Trends and alerts') }}</RouterLink>
    </div>
    <div v-if="error" role="alert" class="flash error">{{ error }}</div>
    <p v-else-if="ready&&!devices.length" class="muted">{{ t('Мэдрэгчээ «IoT холболт» хэсэгт бүртгэнэ үү.','Register a sensor in IoT connections.') }}</p>
    <div v-if="devices.length" class="table-scroll">
      <table><thead><tr><th>{{ t('Цэг ба мэдрэгч','Point and sensor') }}</th><th>{{ t('Хүлээн авалт','Receipt') }}</th>
        <th>{{ t('Хэмжсэн цаг','Measured') }}</th><th>RMS · mm/s</th><th>RMS · m/s²</th><th>°C</th><th>{{ t('Нээлттэй дохиолол','Open alerts') }}</th></tr></thead>
        <tbody><tr v-for="d in devices.filter(d=>!route.query.device||d.id===route.query.device)" :key="d.id">
          <td><RouterLink class="link" :to="{path:'/iot',query:{device:d.id}}">{{ d.equipment }} / {{ d.point }} · {{ d.name }}</RouterLink></td>
          <td><span v-if="!d.active">{{ t('Идэвхгүй','Disabled') }}</span>
            <span v-else-if="!d.lastReceived">{{ t('Хүлээж байна','Waiting') }}</span>
            <span v-else-if="d.lastSource==='replay'">{{ t('Нөхөн оруулсан','Replay') }}</span>
            <span v-else-if="d.lastSource==='relay'">{{ t('JSONL файл','JSONL relay') }}</span>
            <span v-else-if="Date.parse(now)-Date.parse(d.lastReceived)>d.period*2000" class="pill amber">{{ t('Холбоо тасарсан','Overdue') }}</span>
            <span v-else>Gateway</span><br><small class="muted">{{ formatTime(d.lastReceived) }}</small></td>
          <td>{{ formatTime(d.trendAt??d.lastMeasured) }}<br><small v-if="d.trendExample??d.example" class="pill amber">{{ t('Жишээ','Demo') }}</small>
            <small v-else-if="(d.trendFlags??d.flags)?.length" class="pill amber">{{ t('Шалгах','Review') }} · {{ (d.trendFlags??d.flags).length }}</small></td>
          <td>{{ vector((d.trendValues??d.values)?.velocity) }}</td><td>{{ vector((d.trendValues??d.values)?.acceleration) }}</td><td>{{ pretty((d.trendValues??d.values)?.temperature) }}</td>
          <td><span class="pill" :class="{amber:d.openAlerts}">{{ d.openAlerts }}</span></td>
        </tr></tbody>
      </table>
      <small class="muted">{{ t('Сүүлийн трендийн утгууд. Илгээгээгүй үзүүлэлтийг зураасаар тэмдэглэв.','Latest trend values per sensor. Missing metrics are shown as dashes.') }}</small>
    </div>
  </article>
</template>
