import {reactive} from 'vue';
import {modulePath} from './module-paths.js';
import {catalog,points} from './measurement-points.js';
import {workspaceActor,serialize,get,findIndexed,write,auditEntry,requireWorkspaceRole} from './preview/store.js';
import {api,t} from './client.js';
import {refreshIotEvidence} from './preview/api.js';
import {calibrationApplies} from './preview/calibration.js';
import {isActive,requireActive} from './preview/measurement-management.js';
import {captureForm} from './iot-import.js';

export const endpoint=()=>new URL(modulePath('api/iot/v1/uplinks'),location.origin).href;
export const flagText=k=>({
  late:t('Хоцорсон','Late'),clock:t('Цаг зөрсөн','Clock skew'),gap:t('Тасалдал','Gap'),unverified:t('Баталгаажаагүй','Unverified'),
  clipped:t('Хязгаарт хүрсэн','Clipped'),constant:t('Тогтмол утга','Constant'),out_of_order:t('Дараалал зөрсөн','Out of order'),sequence_gap:t('Дугаар тасарсан','Sequence gap')
})[k]||k;
const errors={
  POINT_MISMATCH:['Төхөөрөмж ба хэмжилтийн цэг таарахгүй байна. Бүртгэлээ шалгана уу.','The measurement point does not match the equipment. Check the registration.'],
  FILE_TRUNCATED:['Файлын хэмжээ багассан тул дамжуулалт зогслоо. Файлаа шалгаад дахин сонгоно уу.','File truncated. Check the file and select it again.'],
  PAYLOAD_LIMIT:['Нэг багцын хэмжээ хязгаараас хэтэрсэн байна.','Packet size exceeds the limit.'],
  DEVICE_EXISTS:['Энэ ID бүртгэлтэй байна. Мэдрэгчийн жагсаалтыг шалгана уу.','This device ID is already registered.'],
  DEVICE_MISMATCH:['Багцын мэдрэгч эсвэл gateway бүртгэлтэй таарахгүй байна.','The packet does not match the sensor or gateway.'],
  CHECKSUM:['SHA-256 хэш зөрлөө. Эх бичлэгийг шалгана уу.','SHA-256 mismatch. Check the original capture.'],
  PACKET_CONFLICT:['Ижил дугаарт өөр агуулгатай багц бүртгэгдсэн байна.','A different packet already has this ID.'],
  WAVE_LENGTH:['Долгионы байт ба дээжийн тоо зөрлөө.','Waveform size and frame count do not match.'],
  CLOCK_INVALID:['Хэмжсэн цаг болон цагийн бүсийг шалгана уу.','Check the measurement time and time zone.'],
  KEY_DISABLED:['Түлхүүр хүчингүй болсон байна.','The key has been revoked.'],
  UNIT_RANGE:['Хэмжих нэгж, утгын хязгаар, давтамжийг шалгана уу.','Check physical units, range and interval.'],
  CODEC_REQUIRED:['LoRaWAN багцыг эхлээд задалж, нэгжийг хөрвүүлнэ үү.','Decode the LoRaWAN payload and map units first.'],
  ID_INVALID:['ID нь 1–120 тэмдэгттэй байна. Латин үсэг, тоо, цэг, зураас, доогуур зураас эсвэл хоёр цэг хэрэглэнэ.','Use 1–120 letters, numbers, periods, hyphens, underscores or colons.'],
  INVALID_JSON:['JSON бүтэц алдаатай байна.','Invalid JSON.'],
  ACCESS_DENIED:['Үйлдэл хийх эрх хүрэлцэхгүй байна.','Access denied.'],
  SIGN_IN_REQUIRED:['Дахин нэвтэрнэ үү.','Please sign in again.'],
  IOT_UNAVAILABLE:['IoT үйлчилгээтэй холбогдож чадсангүй. Дахин оролдоно уу.','IoT service unavailable. Try again.'],
};
export function explain(error){
  const code=error.code||error.message;
  return errors[code]?t(...errors[code]):error.message||String(code);
}
export async function iot(action,body={}){
  const result=await fetch(modulePath('api/iot/'+action),{method:'POST',headers:{'Content-Type':'application/json'},
    credentials:'same-origin',redirect:'error',cache:'no-store',body:JSON.stringify(body)});
  if(result.ok && action==='source') return result.arrayBuffer();
  const obj=await result.json().catch(()=>null);
  if(!result.ok||!obj) throw Object.assign(new Error(obj?.code||'IOT_UNAVAILABLE'),{status:result.status});
  return obj;
}
async function ensurePoint(d) {
  if(points.some(p=>p.id===d.pointId && p.equipmentId===d.equipmentId))return;
  await serialize(async()=>{
    const current=await get('points',d.pointId);
    if(current && current.equipmentId!==d.equipmentId)throw new Error('POINT_MISMATCH');
    const asset=catalog.find(e=>e.id===d.equipmentId)||await get('equipment',d.equipmentId);
    if(current && asset)return;
    const {point,equipment}=d.binding||{};
    if(point?.id!==d.pointId || equipment?.id!==d.equipmentId || point.equipmentId!==equipment.id ||
       points.some(p=>p.id===point.id))throw new Error('POINT_MISMATCH');
    await write([...(asset?[]:[['equipment',equipment]]),...(current?[]:[['points',point]]),
      auditEntry('iot.point.link',point.id)]);
  });
}
async function importWave(d,p,preview) {
  requireWorkspaceRole('operator');
  if(!p.wave||d.id!==p.device)throw new Error('DEVICE_MISMATCH');
  await ensurePoint(d);
  const key='iot-'+p.id;
  const prev=await findIndexed('imports','byRequest',key);
  const record=prev?.recordId?await get('records',prev.recordId):null;
  let certificate;
  if(p.calibration && p.mode!=='SYNTHETIC' && d.deviceId!=='DEMO-01' && !record?.calibration){
    const matches=(await allLocal('/points/'+encodeURIComponent(d.pointId)+'/calibrations')).filter(c=>
      c.number===p.calibration && c.unit==='m/s²' && calibrationApplies(c,d.pointId,d.sensorId,p.captured));
    if(matches.length===1)certificate=matches[0].id;
  }
  let result;
  if(record){
    requireActive(record);
    if(record.sourceSha256!==p.wave.sha256 || record.pointId!==d.pointId || record.manifest.iot?.packetId!==p.id)
      throw new Error('PACKET_CONFLICT');
    const recovered=p.resolved && record.manifest.iot.flags?.includes('sequence_gap');
    if(!certificate && !recovered)return record.id;
    result=await refreshIotEvidence(record.id,record.inputRevisionId,p,certificate);
  }else{
    const raw=preview??await iot('source',{id:d.id,packetId:p.id});
    const body=await captureForm(d,p,raw);
    if(certificate){
      const manifest=JSON.parse(body.get('manifest'));
      body.set('manifest',JSON.stringify({...manifest,calibrationId:certificate}));
    }
    result=await api('/imports',{method:'POST',body,idempotencyKey:key});
  }
  if(result.status!=='READY')throw new Error(result.issue?.detail||result.issue?.code||result.status);
  return result.recordId;
}
const opening=new Map();
export function openWave(d,p,preview){
  const name='wave:'+workspaceActor().actorId+':'+p.id;
  if(!opening.has(name)){
    const run=()=>importWave(d,p,preview);
    const promise=globalThis.navigator?.locks?navigator.locks.request(name,run):run();
    opening.set(name,promise.finally(()=>opening.delete(name)));
  }
  return opening.get(name);
}

// Server inputs are complete even when no operator is online. Materialize XYZ in bounded
// batches for this browser's DSP worker, independent of the input page or manual actions.
export const syncStatus=reactive({error:''});
let syncing,backlog;
export function startWaveSync(){
  let stopped=false,timer;
  async function tick(){
    if(stopped)return;
    if(!document.hidden){
      try{
        const {count,failed}=await syncWaves();
        if(stopped)return;
        syncStatus.error=failed.length?failed[0].message:'';
        if(count)window.dispatchEvent(new Event('iot:synced'));
      }catch(e){syncStatus.error=explain(e);}
    }
    if(!stopped)timer=setTimeout(tick,backlog&&!document.hidden&&!syncStatus.error?4000:30000);
  }
  tick();
  return ()=>{stopped=true;clearTimeout(timer);};
}
export function syncWaves(){
  if(!syncing)syncing=syncPage().finally(()=>{syncing=null;});
  return syncing;
}
async function syncPage(){
  requireWorkspaceRole('operator');
  const results={count:0,failed:[]};
  const before=backlog;
  const page=await iot('inputs',{kind:'waveform',before});
  backlog=page.next;
  for(const {sensor,packet} of page.items){
    if(packet.inputState==='review')continue;
    const prev=await findIndexed('imports','byRequest','iot-'+packet.id);
    if(prev?.status==='READY' && !packet.resolved)continue;
    if(prev?.status==='READY'){
      const record=await get('records',prev.recordId);
      if(!record || !isActive(record) || !record.manifest?.iot?.flags?.includes('sequence_gap'))continue;
    }
    try{
      await openWave(sensor,packet);
      results.count++;
    }catch(e){
      results.failed.push({id:packet.id,message:explain(e)});
    }
    if(results.count+results.failed.length>=4){
      backlog={received:packet.received,id:packet.id};
      break;
    }
  }
  return results;
}
export async function allLocal(path){
  const params=new URLSearchParams({limit:'100'}),rows=[];
  for(;;){
    const r=await api(path+'?'+params);
    rows.push(...r.items);
    if(!r.nextCursor) return rows;
    params.set('cursor',r.nextCursor);
  }
}
export function trendLines(data,metric,period) {
  const scalar=['temperature','rpm'].includes(metric);
  const items=[...data].reverse();
  const colors=['#4a67d5','#2d9e83','#ce8538'];
  return (scalar?['']:['x','y','z']).map((axis,i)=>{
    const x=[],y=[];
    let last;
    for(const p of items){
      const ts=Date.parse(p.captured);
      const v=metric==='welch'?p.spectrum?.axes[axis]?.rms:scalar?p.values[metric]:p.values[metric]?.[axis];
      if(v==null)continue;
      if(ts-last>=period*2000){x.push(new Date((ts+last)/2).toISOString());y.push(null);}
      x.push(p.captured);y.push(v);last=ts;
    }
    return {name:axis.toUpperCase()||metric,type:'scatter',mode:'lines+markers',x,y,connectgaps:false,
      line:{width:1.8,color:colors[i]},marker:{size:5}};
  }).filter(row=>row.y.length);
}
