<script setup>
import IotCaptureStatus from '../components/IotCaptureStatus.vue';
import {computed,defineAsyncComponent,onMounted,onBeforeUnmount,ref} from 'vue';
import {useRoute,useRouter} from 'vue-router';
import {Activity,ArrowRight,RadioTower,Router as Gateway,Plus,Download,RefreshCw,Settings2,Upload,FileInput,ShieldCheck,Database,Copy,ChevronRight} from '@lucide/vue';
import {may,pretty,t,formatTime} from '../client.js';
import {endpoint,explain,iot,openWave,trendLines} from '../iot-client.js';
import {modulePath} from '../module-paths.js';
import {invalidRow} from '../iot-relay.js';
import IotRelay from '../components/IotRelay.vue';
import IotForm from '../components/IotForm.vue';
const SpectrumPlot=defineAsyncComponent(()=>import('../components/SpectrumPlot.vue'));
const route=useRoute(),router=useRouter();
const watching=ref(false),refreshError=ref('');
const rejected=ref([]);
const devices=ref([]),selected=ref(''),packets=ref([]),events=ref([]),more=ref(false),unread=ref(false);
const draft=ref(''),busy=ref(false),loading=ref(true),error=ref(''),notice=ref(''),secret=ref('');
const now=ref(''),privateSite=ref(false),metric=ref('velocity'),activeId=ref(''),picker=ref(null);
const device=computed(()=>devices.value.find(d=>d.id===selected.value));
const active=computed(()=>packets.value.find(p=>p.id===activeId.value));
const canWrite=computed(()=>may('operator'));
const metrics=computed(()=>({
  velocity:[t('Хурдны RMS','Velocity RMS'),'mm/s','velocityLimit'],
  acceleration:[t('Хурдатгалын RMS','Acceleration RMS'),'m/s²','accelerationLimit'],
  peak:[t('Оргил хурдатгал','Acceleration peak'),'m/s²'],
  temperature:[t('Температур','Temperature'),'°C','temperatureLimit'],
  rpm:[t('Эргэлтийн хурд','Speed'),'RPM'],
  welch:[t('Welch PSD-ээс тооцсон RMS','RMS from Welch PSD'),'m/s²','accelerationLimit'],
}));
const present=computed(()=>Object.keys(metrics.value).filter(k=>packets.value.some(p=>k==='welch'?p.spectrum:p.values[k]!=null)));
const displayPackets=computed(()=>packets.value.filter(p=>p.stream!=='clock'));
const lines=computed(()=>trendLines(displayPackets.value,metric.value,device.value?.period));
const latest=computed(()=>displayPackets.value.find(p=>metric.value==='welch'?p.spectrum:p.values[metric.value]!=null));
const limit=computed(()=>device.value?.[metrics.value[metric.value][2]]);
const time=v=>v?formatTime(v)+':'+v.slice(17,19):'—';
const values=(p,k)=>k==='welch'?Object.fromEntries(Object.entries(p.spectrum?.axes||{}).map(([key,a])=>[key,a.rms])):p.values[k];
function render(p,k){
  const v=values(p,k);
  if(v==null)return '—';
  const label=typeof v==='number'?pretty(v,4):Object.entries(v).map(([a,n])=>a.toUpperCase()+' '+pretty(n,4)).join(' · ');
  return label?label+' '+metrics.value[k][1]:'—';
}
const latency=computed(()=>{
  const delays=packets.value.filter(p=>p.source==='gateway').map(p=>Date.parse(p.received)-Date.parse(p.captured)).filter(v=>v>=0).sort((a,b)=>a-b);
  if(!delays.length)return null;
  return delays[Math.ceil(.95*delays.length)-1]/1000;
});
const eventPhases=computed(()=>new Set(packets.value.filter(p=>p.eventId===active.value?.eventId).map(p=>p.phase)));
const source=p=>p.source==='relay'?t('Файлаас дамжуулсан','File relay'):p.source==='replay'?t('Нөхөн оруулсан','Replayed'):'Gateway';
const flags=k=>({
  late:t('Хоцорсон','Late'),clock:t('Цаг зөрсөн','Clock skew'),gap:t('Тасалдал','Gap'),unverified:t('Баталгаажаагүй','Unverified'),
  clipped:t('Хязгаарт хүрсэн','Clipped'),constant:t('Тогтмол утга','Constant'),out_of_order:t('Дараалал зөрсөн','Out of order'),sequence_gap:t('Дугаар тасарсан','Sequence gap')
})[k]||k;
function status(d){
  if(!d.active)return t('Идэвхгүй','Disabled');
  if(!d.lastReceived)return t('Хүлээж байна','Waiting');
  if(d.lastSource==='relay')return t('Файлаас дамжуулсан','File relay');
  if(d.lastSource==='replay')return t('Нөхөн оруулсан','Replayed');
  return Date.parse(now.value)-Date.parse(d.lastReceived)>d.period*2000?t('Холбоо тасарсан','Overdue'):t('Холбоотой','Connected');
}
function tags(p){
  return p.alert.map(tag=>{const [key,axis]=tag.split('.');return metrics.value[key]?.[0]+(axis?' '+axis.toUpperCase():'');}).join(', ');
}
const guideExample=computed(()=>JSON.stringify({device_id:device.value?.deviceId||'ACC-01',gateway_id:device.value?.gatewayId||'GW-01',
  message_id:'example-01',measured_at:'2026-01-01T08:00:00+08:00',velocity_rms_mm_s:{x:1.24,y:1.02,z:0.83},temperature_c:38.2,quality:'good'},null,2));
let rev=0,timer;
async function refresh({append=false,silent=false}={}){
  const current=++rev;
  if(!silent)loading.value=true;
  try{
    const data=await iot('list');
    if(current!==rev)return;
    refreshError.value='';devices.value=data.devices;now.value=data.now;privateSite.value=data.privateSite;
    const id=device.value?.id||data.devices[0]?.id||'';
    selected.value=id;
    if(!id){packets.value=[];return;}
    const before=append?packets.value.at(-1):null;
    const result=await iot('history',{id,unread:unread.value,before:before?{captured:before.captured,id:before.id}:undefined});
    if(current!==rev)return;
    const keep=silent&&!unread.value&&(packets.value.length>120||route.query.packet);
    if(keep){
      const byId=new Map([...packets.value,...result.packets].map(p=>[p.id,p]));
      packets.value=[...byId.values()].sort((a,b)=>b.captured.localeCompare(a.captured)||b.id.localeCompare(a.id));
    }else packets.value=append?[...packets.value,...result.packets]:result.packets;
    events.value=result.events;
    if(!keep)more.value=result.more;
    if(!present.value.includes(metric.value))metric.value=present.value[0]||'velocity';
    if(!active.value)activeId.value=packets.value[0]?.id||'';
  }catch(e){if(current===rev)refreshError.value=explain(e);}
  finally{if(current===rev)loading.value=false;}
}
function clear(){notice.value='';error.value='';rejected.value=[];}
function select(id){
  clear();secret.value='';draft.value='';selected.value=id;
  packets.value=[];events.value=[];unread.value=false;more.value=false;activeId.value='';
  refresh();
}
async function run(fn){
  if(busy.value)return;
  clear();busy.value=true;
  try{await fn();}catch(e){error.value=explain(e);}finally{busy.value=false;}
}
async function saved(result){
  clear();draft.value='';selected.value=result.id;secret.value=result.key||'';
  packets.value=[];events.value=[];unread.value=false;
  notice.value=t('Хадгаллаа.','Saved.');
  await refresh();
}
function keyAction(action){
  if(!window.confirm(t('Одоогийн түлхүүр шууд хүчингүй болно. Үргэлжлүүлэх үү?','The current key will stop working immediately. Continue?')))return;
  run(async()=>{const res=await iot(action,{id:selected.value});secret.value=res.key||'';draft.value='';await refresh();});
}
async function replay(event){
  const file=event.target.files[0];event.target.value='';
  if(!file)return;
  const id=selected.value;
  await run(async()=>{
    if(!file.size||file.size>32*1024*1024)throw new Error(t('1 байт–32 MiB файл сонгоно уу.','Choose a file between 1 byte and 32 MiB.'));
    const raw=await file.text();
    let rows;
    try{
      const parsed=JSON.parse(raw);
      rows=(Array.isArray(parsed)?parsed:[parsed]).map((packet,i)=>({packet,n:i+1}));
    }catch{
      rows=raw.split(/\r?\n/).map((line,i)=>({line,n:i+1})).filter(r=>r.line.trim());
    }
    if(!rows.length||rows.length>1000)throw new Error(t('Нэг удаа 1–1000 багц оруулна.','Import 1–1000 packets at a time.'));
    let ok=0,dupes=0;
    try{
      for(const row of rows){
        try{
          if(row.line){try{row.packet=JSON.parse(row.line);}catch{throw new Error('INVALID_JSON');}}
          const result=await iot('replay',{id,packet:row.packet});
          if(!result.accepted||!result.id)throw new Error('IOT_UNAVAILABLE');
          if(result.duplicate)dupes++;else ok++;
        }catch(e){
          if(!invalidRow(e))throw new Error(t('Зогссон мөр №','Stopped at line #')+row.n+' · '+explain(e));
          rejected.value.push('#'+row.n+' · '+explain(e));
        }
        notice.value=t('Шинэ','New')+' '+ok+' · '+t('Давхардсан','Repeated')+' '+dupes+' / '+rows.length;
      }
    }
    finally{unread.value=false;await refresh();}
  });
}
function download(p){
  run(async()=>{
    const data=await iot('source',{id:selected.value,packetId:p.id});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([data]));a.download='iot-'+p.id+(p.wave?'.bin':'.json');a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),3000);
  });
}
function analyze(p,train=false){
  const d=device.value;
  run(async()=>{
    const id=await openWave(d,p);
    if(train)return router.push({path:'/research',query:{tab:'training',source:'iot',records:id}});
    await router.push({path:'/analysis',query:{records:[id,id,id].join(','),run:'1'}});
  });
}
function acknowledge(p){
  run(async()=>{await iot('ack',{id:selected.value,packetId:p.id});await refresh();});
}
const details=ref(null);
function show(p){
  activeId.value=p.id;
  details.value?.scrollIntoView({block:'nearest'});
}
function copyKey(){
  run(async()=>{await navigator.clipboard.writeText(secret.value);notice.value=t('Хууллаа.','Copied.');});
}
const actionLabel=k=>({
  register:t('Бүртгэсэн','Registered'),rotate:t('Түлхүүр шинэчилсэн','Key rotated'),disable:t('Хүлээн авалтыг зогсоосон','Disabled'),
  configure:t('Босго эсвэл хугацаа шинэчилсэн','Limits updated'),ack:t('Дохиолол нягталсан','Acknowledged'),rejected:t('Буцаасан','Rejected')
})[k]||k;
onMounted(async()=>{
  selected.value=route.query.device||'';
  await refresh();
  if(device.value && route.query.device===device.value.id && route.query.packet){
    const data=await iot('history',{id:selected.value,packetId:route.query.packet}).catch(()=>null);
    if(data?.packets?.[0]){
      if(!packets.value.some(p=>p.id===route.query.packet))packets.value.push(data.packets[0]);
      activeId.value=route.query.packet;
    }
  }
  if(route.query.point && canWrite.value)draft.value='new';
  timer=setInterval(()=>{if(!document.hidden&&!loading.value&&!busy.value&&!draft.value)refresh({silent:true});},30000);
});
onBeforeUnmount(()=>{clearInterval(timer);rev++;secret.value='';});
</script>
<template>
<section class="stack iot">
  <p v-if="refreshError" class="flash warn" role="alert">{{ refreshError }}</p>
  <details v-if="rejected.length" class="flash warn"><summary>{{ t('Алдаатай мөр','Rejected lines') }} · {{ rejected.length }}</summary>
    <div v-for="r in rejected" :key="r">{{ r }}</div>
  </details>
  <header class="page-head">
    <div>
      <h1>{{ t('IoT холболт','IoT connections') }}</h1>
      <p>{{ t('Мэдрэгчийн өгөгдөл, дамжуулалтын төлөв, дохиолол','Sensor readings, connection status and alerts') }}</p>
    </div>
    <div class="row">
      <RouterLink v-if="canWrite" class="btn small" to="/import">{{ t('Оролт ба Дата','Inputs & Data') }} <ArrowRight :size="14"/></RouterLink>
      <button class="btn small" :disabled="busy||loading" @click="clear();refresh()"><RefreshCw :size="14"/>{{ t('Шинэчлэх','Refresh') }}</button>
      <button v-if="canWrite" class="btn small primary" :disabled="busy||watching||!!secret||!!draft" @click="clear();draft='new'"><Plus :size="15"/>{{ t('Мэдрэгч бүртгэх','Register sensor') }}</button>
    </div>
  </header>
  <div v-if="error" class="flash error" role="alert">{{ error }}</div>
  <div v-if="notice" class="flash" role="status">{{ notice }}</div>
  <article v-if="secret" class="panel stack key">
    <h2>{{ t('Түлхүүрийг зөвхөн нэг удаа харуулна','This key is shown only once') }}</h2>
    <p>{{ t('Дамжуулагчийн нууц тохиргоонд хадгална. Хөтчөөс хуулсны дараа хаана уу.','Save in the gateway secret store and close after copying.') }}</p>
    <code>{{ secret }}</code>
    <div class="row"><button class="btn small" @click="copyKey"><Copy :size="14"/>{{ t('Хуулах','Copy') }}</button>
    <button class="btn small primary" @click="secret='';clear()">{{ t('Хаах','Close') }}</button></div>
  </article>
  <IotForm v-if="draft" :key="draft" :device="draft==='edit'?device:null" @cancel="draft=''" @saved="saved"/>
  <div v-if="loading&&!device&&!draft" class="empty">{{ t('Бүртгэл уншиж байна…','Loading registrations…') }}</div>
  <article v-if="!device&&!draft&&!loading&&!error" class="panel start">
    <div class="path">
      <div><span><RadioTower/></span><h2>{{ t('Төхөөрөмж','Equipment') }}</h2><p>{{ t('Цэг ба мэдрэгч','Point and sensor') }}</p></div>
      <ArrowRight/>
      <div><span><Gateway/></span><h2>{{ t('IoT холболт','IoT connections') }}</h2><p>HTTPS · JSON</p></div>
      <ArrowRight/>
      <div><span><FileInput/></span><h2>{{ t('Оролт ба Дата','Inputs & Data') }}</h2><p>{{ t('Тренд ба XYZ','Trends and XYZ') }}</p></div>
      <ArrowRight/>
      <div><span><ShieldCheck/></span><h2>{{ t('Чанарын шалгалт','Quality checks') }}</h2><p>{{ t('Цаг, нэгж, хэш','Time, units, digest') }}</p></div>
      <ArrowRight/>
      <div><span><Database/></span><h2>{{ t('Хэмжилтүүд','Measurements') }}</h2><p>{{ t('Мониторинг ба спектр','Monitoring and spectrum') }}</p></div>
    </div>
    <div class="intro">
      <h2>{{ t('Мэдрэгч холбогдоогүй байна','No sensors registered yet') }}</h2>
      <p>{{ canWrite?t('Хэмжилтийн цэгээ сонгож мэдрэгчээ бүртгэнэ. Дараа нь дамжуулагчаа тохируулах эсвэл хадгалсан багцаа оруулна.','Register a sensor at a measurement point, then configure its gateway or replay saved packets.'):t('Мэдрэгч бүртгэхэд операторын эрх шаардлагатай.','An operator role is required to register sensors.') }}</p>
      <RouterLink class="link" to="/assets">{{ t('Төхөөрөмж ба хэмжилтийн цэг','Equipment and points') }} <ChevronRight :size="14"/></RouterLink>
    </div>
  </article>
  <details class="panel guide" :open="!device||!!secret">
    <summary>{{ t('Холболтын заавар ба дамжуулагчийн программ','Connection guide and gateway software') }}</summary>
    <div class="stack">
      <p v-if="privateSite" class="flash warn">{{ t('Энэ туршилтын сайт нэвтрэлт шаарддаг. Төхөөрөмжийн түлхүүр дангаараа сайтын нэвтрэлтийг нээхгүй. Шууд илгээх боломжгүй үед талбайн программаас JSONL файлаа гаргаж «Нөхөн оруулах» товчоор уншуулна.','This pilot requires site sign-in. A device key alone cannot open a private site. If the gateway cannot connect, export JSONL from the edge agent and use Replay.') }}</p>
      <p>{{ t('1. Мэдрэгчийн ID, gateway ID-г бүртгэлтэй яг ижил бичнэ. Төхөөрөмжийн багцыг задалж нэгжийг хөрвүүлнэ.','1. Match the registered sensor and gateway IDs exactly. Decode the device packet and convert units.') }}</p>
      <p>{{ t('2. HTTPS хүлээн авагч руу доорх хаягаар илгээнэ. Хэмжилт бүрд өөр message_id, хэмжсэн цагийн бүсийг заана. Дахин илгээхдээ анхны ID-г хадгална.','2. Send to the HTTPS receiver below. Use a unique message_id and zoned timestamp per reading. Keep the same ID on retries.') }}</p>
      <code>POST {{ endpoint() }}<br>Authorization: Bearer &lt;device-key&gt;<br>Content-Type: application/json</code>
      <details><summary>{{ t('JSON бүтцийн жишээ','Sample JSON structure') }}</summary><pre>{{ guideExample }}</pre></details>
      <p>{{ t('3. Сүүлийн холбоо, XYZ утга, цагийг багажтай тулгана. FFT ба PSD-д дээжийн давтамж, масштаб бүхий эх долгион шаардана.','3. Compare the last receipt, XYZ readings and timestamps with the instrument. FFT and PSD require a raw waveform, sample rate and scale.') }}</p>
      <div class="row"><a class="btn small" :href="modulePath('iot-edge.zip')" download><Download :size="15"/>iBeX IoT Edge · ZIP</a>
        <span class="muted">{{ t('Python программ, тохиргоо, туршилтын өгөгдөл үүсгэгч','Python agent, configuration and test data generator') }}</span></div>
    </div>
  </details>
  <template v-if="device&&!draft">
    <div v-if="device.deviceId==='DEMO-01'||active?.mode==='SYNTHETIC'" class="flash warn">{{ t('Зохиомол жишээ. Талбайн оношилгоо, загварын сургалтад ашиглахгүй.','Synthetic example. Exclude from field diagnosis and model training.') }}</div>
    <article class="panel stack">
      <div class="split">
        <label class="field sensor"><span>{{ t('Хэмжилтийн цэг ба мэдрэгч','Point and sensor') }} · {{ devices.length }}</span>
          <select :value="selected" @change="select($event.target.value)" :disabled="busy||watching||!!secret">
          <option v-for="d in devices" :key="d.id" :value="d.id">{{ d.equipment }} / {{ d.point }} · {{ d.name }} ({{ d.deviceId }}) {{ d.openAlerts?' · ⚠ '+d.openAlerts:'' }}</option>
          </select>
        </label>
        <div v-if="canWrite" class="row">
          <input ref="picker" type="file" hidden accept=".json,.jsonl,.ndjson" @change="replay">
          <button class="btn small" :disabled="busy||watching||!device.active" @click="picker.click()"><Upload :size="15"/>{{ t('Нөхөн оруулах','Replay') }} · JSON / JSONL</button>
          <button class="btn small" :disabled="busy||watching||!!secret" @click="clear();draft='edit'"><Settings2 :size="15"/>{{ t('Босго ба хугацаа','Thresholds and interval') }}</button>
        </div>
      </div>
      <IotRelay v-if="canWrite&&device.active" :key="device.id" :disabled="busy||!!secret" :device="device" @lock="watching=$event" @received="refresh({silent:true})"/>
      <div class="stats">
        <div><small>{{ t('Сүүлийн холбоо','Connection') }}</small><strong>{{ status(device) }}</strong><small>{{ device.gatewayId }} · {{ device.period }} s</small></div>
        <div><small>{{ t('Сүүлд хэмжсэн','Last measurement') }}</small><strong>{{ time(device.lastMeasured) }}</strong><small>{{ device.model }} · {{ device.firmware||device.deviceId }}</small></div>
        <div><small>{{ t('Сүүлд хүлээн авсан','Last receipt') }}</small><strong>{{ time(device.lastReceived) }}</strong><small>{{ t('Шалгасан','Checked') }} · {{ time(now) }}</small></div>
        <div><small>{{ t('Нээлттэй дохиолол','Open alerts') }}</small><strong :class="{'hot':device.openAlerts}">{{ device.openAlerts }}</strong>
          <button class="link" :disabled="busy||loading" @click="unread=!unread;packets=[];refresh()">{{ unread?t('Бүгдийг харах','Show all'):t('Шүүж харах','Filter alerts') }}</button></div>
      </div>
      <template v-if="packets.length">
        <div class="split"><div class="row"><button v-for="k in present" :key="k" :aria-pressed="k===metric" class="btn small" @click="metric=k">{{ metrics[k][0] }}</button></div>
          <span v-if="limit!=null" class="pill amber">{{ t('Одоогийн босго','Current limit') }} ≥ {{ limit }} {{ metrics[metric][1] }}</span>
        </div>
        <div v-if="latest" class="row"><h2>{{ render(latest,metric) }}</h2><small class="muted">{{ time(latest.captured) }} · {{ source(latest) }}</small></div>
        <SpectrumPlot v-if="lines.length" :traces="lines" :x-title="t('Хэмжсэн цаг · UTC','Measured at · UTC')" :y-title="metrics[metric].slice(0,2).join(' · ')"
          axis-type="date" :legend="!['temperature','rpm'].includes(metric)" :view-key="selected+metric+unread" :height="310"
          :shapes="limit==null?[]:[{type:'line',xref:'paper',x0:0,x1:1,y0:limit,y1:limit,line:{color:'#c48032',dash:'dot',width:1.4}}]"/>
        <small v-if="latency!=null" class="muted">{{ t('Gateway · Хэмжсэн цагаас серверт ирэх хүртэлх хугацаа, P95','Gateway · Measurement to receipt delay, P95') }} · {{ pretty(latency,3) }} s</small>
        <small class="muted">{{ t('Цагийн зөрүүтэй багцыг графикт оруулаагүй. Хоёр ба түүнээс олон мөчлөгийн завсрыг тасархай үлдээнэ. Хүснэгтийн цаг Улаанбаатарын цагаар гарна.','Clock-skewed packets are excluded from the chart. Gaps of at least two intervals are left blank. Table times use Ulaanbaatar time.') }}</small>
      </template>
      <div v-else class="empty">{{ loading?t('Уншиж байна…','Loading…'):unread?t('Нээлттэй дохиолол алга.','No open alerts.'):t('Хэмжилт ирээгүй байна. Дамжуулагчаа тохируулж эсвэл хадгалсан багцаа оруулна уу.','No readings yet. Configure the gateway or replay a saved file.') }}</div>
    </article>
    <article ref="details" v-if="active" class="panel stack">
      <div class="split">
        <h2>{{ t('Багцын дэлгэрэнгүй','Packet details') }} · {{ time(active.captured) }}</h2>
        <div class="row">
          <button class="btn small" :disabled="busy" @click="download(active)"><Download :size="14"/>{{ t('Эх файл','Source') }}</button>
          <button v-if="canWrite&&active.alert.length&&!active.acknowledged" class="btn small" :disabled="busy" @click="acknowledge(active)">{{ t('Дохиолол нягталсан','Acknowledge') }}</button>
          <button v-if="canWrite&&active.wave&&active.inputState!=='review'" class="btn small primary" :disabled="busy" @click="analyze(active)"><Activity :size="15"/>{{ t('XYZ шинжлэх','Analyze XYZ') }}</button>
        </div>
      </div>
      <div class="row">
        <RouterLink v-if="canWrite" class="link" to="/import">{{ t('Оролт ба Дата','Inputs & Data') }}</RouterLink>
        <RouterLink class="link" to="/measurements">{{ t('Хэмжилтүүд','Measurements') }}</RouterLink>
        <RouterLink :to="{path:'/monitoring',query:{device:device.id}}" class="link">{{ t('Тренд харах','View trends') }}</RouterLink>
        <button v-if="canWrite && active.wave && active.inputState!=='review' && device.deviceId!=='DEMO-01' && !['sample','clock'].includes(active.stream) && active.mode!=='SYNTHETIC' && active.wave.frames>=1024" class="btn small" :disabled="busy" @click="analyze(active,true)">{{ t('Сургалтад сонгох','Select for training') }}</button>
        <small v-else-if="!active.wave" class="muted">{{ t('Тренд хүлээн авсан. FFT болон сургалтад XYZ долгион шаардлагатай.','Trend received. FFT and training require raw XYZ samples.') }}</small>
        <span v-if="active.resolved" class="pill">{{ t('Дутуу дугаар нөхөгдсөн','Sequence gap resolved') }}</span>
      </div>
      <IotCaptureStatus :packet="active" :device="device"/>
      <p v-if="active.referenceAlerts?.length" class="flash warn">{{ t('Лавлах босго давсан. Идэвхтэй дохиололд тооцохгүй.','Reference threshold reached. Excluded from active alerts.') }} · {{ tags({alert:active.referenceAlerts}) }}</p>
      <p v-if="active.alert.length"  class="flash warn">{{ tags(active) }} · {{ active.acknowledged?t('Нягталсан','Acknowledged')+' '+time(active.acknowledged):t('Босгод хүрсэн','Limit reached') }}</p>
      <div class="row"><span class="pill">{{ source(active) }}</span><span>{{ active.messageId }}</span>
        <span class="muted">{{ t('Хүлээн авсан','Received') }} {{ time(active.received) }}</span>
        <span v-for="k in active.flags" :key="k" class="pill amber">{{ flags(k) }}</span></div>
      <div class="fields info">
        <span v-for="k in Object.keys(active.values)" :key="k">{{ metrics[k][0] }} · {{ render(active,k) }}</span>
      </div>
      <div v-if="active.eventId">{{ t('Үйл явдал','Event') }} · {{ active.eventId }} · {{ active.phase }}
        <div class="row"><span class="muted">{{ t('Ачаалсан багцуудад','Within loaded packets') }}</span>
          <span v-for="part in ['pre','trigger','post']" :key="part" class="pill" :class="{amber:!eventPhases.has(part)}">{{ part }} {{ eventPhases.has(part)?'✓':'—' }}</span></div>
      </div>
      <template v-if="active.wave">
        <p>{{ active.wave.frames }} × XYZ · {{ active.wave.fs_hz }} Hz · {{ pretty(active.wave.frames/active.wave.fs_hz,5) }} s · {{ active.wave.format }} · {{ active.wave.gain }} {{ active.wave.unit }}</p>
        <div class="table-scroll"><table><thead><tr><th>{{ t('Тэнхлэг','Axis') }}</th><th>FFT · Hz</th><th>Peak · m/s²</th><th>Welch RMS · m/s²</th></tr></thead>
          <tbody><tr v-for="(a,k) in active.spectrum.axes" :key="k"><td>{{ k.toUpperCase() }}</td><td>{{ pretty(a.hz,4) }}</td><td>{{ pretty(a.amplitude,6) }}</td><td>{{ pretty(a.rms,6) }}</td></tr></tbody>
        </table></div>
        <small class="muted">{{ t('XYZ долгион оролтод автоматаар бүртгэгдэнэ. Шинжилгээний өмнө калибровк болон RPM-ийг нягтална уу.','XYZ waveforms are registered automatically. Check calibration and RPM before analysis.') }}</small>
      </template>
      <details><summary>{{ t('Эх сурвалж ба мөрдөх мэдээлэл','Source and traceability') }}</summary>
        <p>ID · {{ active.id }} · {{ device.sensorId }} · {{ active.session }} · {{ active.sequence??'—' }}</p>
        <p>{{ t('Горим ба ачаалал','Mode and load') }} · {{ active.mode||'—' }} / {{ active.load||'—' }} · RPM · {{ active.rpmSource||'—' }}</p>
        <p>{{ t('Калибровкийн лавлагаа','Calibration reference') }} · {{ active.calibration||'—' }} · {{ active.band?.join('–')||'—' }} Hz</p>
        <p>{{ active.limitsAtCapture?t('Хэмжих үеийн босго','Limits at capture'):t('Лавлах босго','Reference limits') }} · {{ active.limits.velocityLimit??'—' }} mm/s · {{ active.limits.accelerationLimit??'—' }} m/s² · {{ active.limits.temperatureLimit??'—' }} °C</p>
        <p v-if="active.wave">SHA-256 · {{ active.wave.sha256 }}</p>
      </details>
    </article>
    <article v-if="packets.length" class="panel stack">
      <h2>{{ unread?t('Нээлттэй дохиолол','Open alerts'):t('Хэмжилтийн түүх','Measurement history') }} · {{ packets.length }}</h2>
      <div class="table-scroll history">
        <table><thead><tr><th>{{ t('Хэмжсэн цаг','Measurement time') }}</th><th>{{ t('Эх үүсвэр','Source') }}</th><th>{{ metrics[metric][0] }}</th><th>{{ t('Чанар','Quality') }}</th><th>{{ t('Дохиолол','Alarm') }}</th></tr></thead>
          <tbody><tr v-for="p in packets" :key="p.id" :class="{highlight:activeId===p.id}">
            <td><button class="link" @click="show(p)">{{ time(p.captured) }}</button></td>
            <td>{{ source(p) }} · {{ p.wave?'XYZ':t('Үзүүлэлт','Trend') }}</td>
            <td>{{ render(p,metric) }}</td><td>{{ p.flags.map(flags).join(', ')||'✓' }}</td>
            <td :class="{hot:p.alert.length&&!p.acknowledged}">{{ p.acknowledged?'✓ ':'' }}{{ tags(p)||'—' }}</td>
          </tr></tbody></table>
      </div>
      <div class="row" v-if="more"><button class="btn small" :disabled="busy||loading" @click="refresh({append:true})">{{ t('Өмнөх багцыг харах','Load earlier readings') }}</button></div>
    </article>
    <details class="panel guide"><summary>{{ t('Түлхүүр ба үйлдлийн түүх','Key and audit log') }}</summary>
      <div class="stack">
        <div class="row" v-if="canWrite"><button class="btn small" :disabled="busy||watching||!!secret" @click="keyAction('rotate')">{{ t('Шинэ түлхүүр авах','Rotate key') }}</button>
          <button v-if="device.active" class="btn small" :disabled="busy||watching||!!secret" @click="keyAction('disable')">{{ t('Хүлээн авалтыг зогсоох','Disable ingestion') }}</button></div>
        <div v-for="e in events" :key="e.at+e.action" class="row"><small>{{ time(e.at) }}</small><span>{{ actionLabel(e.action) }}</span><small class="muted">{{ e.detail.code||e.detail.packetId||e.detail.deviceId||'' }}</small></div>
      </div>
    </details>
  </template>
</section>
</template>
<style scoped>
.iot {overflow-wrap:anywhere;min-width:0}
.iot .page-head {margin-bottom:0}
.iot .btn {font-size:12px}
.iot .split {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
.iot .sensor {flex:1;min-width:min(270px,100%)}
.iot .sensor select {width:100%;text-overflow:ellipsis}
.iot .guide summary,.iot details summary {cursor:pointer;font-size:13px;color:var(--accent);font-weight:500}
.iot details[open]>summary {margin-bottom:15px}
.iot .guide,.iot .info,.iot .start,.iot .key,.iot details {font-size:13px;line-height:1.6}
.iot pre,.iot code {background:var(--subtle);color:var(--ink);padding:12px 16px;font-size:12px;border-radius:8px;white-space:pre-wrap;word-break:break-all}
.iot .warn {color:var(--amber);background:var(--amber-bg)}
.iot .hot {color:var(--amber)}
.iot .stats {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:3px 0}
.iot .stats>div {display:flex;flex-direction:column;align-items:flex-start;gap:6px;border:1px solid var(--line);border-radius:10px;padding:15px 17px}
.iot small,.iot .start p {color:var(--muted);font-size:12px}
.iot .stats strong {font-size:15px;font-weight:500;font-variant-numeric:tabular-nums}
.iot .path {display:flex;align-items:center;justify-content:space-evenly;gap:15px;text-align:center;padding:32px 16px}
.iot .path span {display:inline-grid;place-items:center;width:48px;height:48px;border-radius:14px;background:var(--mint);color:var(--accent);margin-bottom:10px}
.iot .path>svg {color:var(--accent);width:18px;flex:none}
.iot .intro {border-top:1px solid var(--line);padding:22px 12px 10px;text-align:center}
.iot .intro p {margin:6px auto 12px;max-width:620px;font-size:13px}
.iot .intro a {display:inline-flex;align-items:center}
.iot .highlight {background:var(--mint)}
.iot .history {max-height:380px}
.iot .history thead {position:sticky;top:0;background:var(--surface)}
.iot .history td {font-size:12px}
.iot .link {font-size:12px}
@media(max-width:1050px){.iot .stats {grid-template-columns:1fr 1fr}}
@media(max-width:680px){
.iot .path {display:grid;grid-template-columns:1fr;gap:9px;padding:8px 0;text-align:left}
.iot .path>div{display:grid;grid-template-columns:48px 1fr;column-gap:12px;align-items:center}
.iot .path span{grid-row:1 / 3;margin:0}
.iot .path p,.iot .path h2{margin:0}
.iot .path>svg{display:none}
.iot .stats {gap:8px}
.iot .stats>div {padding:10px}
.iot .stats strong {font-size:13px}
.iot .fields,.iot :deep(.fields) {grid-template-columns:1fr}
}
</style>
