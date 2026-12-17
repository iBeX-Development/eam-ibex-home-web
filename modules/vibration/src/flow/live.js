import { api, formatTime, may, t } from '../client.js';
import { requireLive } from '../environment.js';
import { iot, openWave, explain, flagText } from '../iot-client.js';
import { verifyWave } from '../iot-import.js';
import { datedPage, list, requireWorkspaceRole } from '../preview/store.js';
import { previewData, usable, validAxes } from './model.js';

let originals=new WeakMap();
const displayTime=value=>value?formatTime(value)+':'+new Date(value).toISOString().slice(17,19):'—';
function authorize(role) {
  requireLive();
  requireWorkspaceRole(role);
}
function sensorData(d,assets){
  const a=assets.get(d.equipmentId)??d.binding?.equipment;
  return { id:d.id, code:a?.code||d.equipmentId, name:d.name, gateway:d.gatewayId,
    organization:a?.organization,site:a?.site,area:a?.area,category:a?.category,
    equipment:a?[a.code,a.name].join(' · '):d.equipment,point:d.point,
    sensor:[d.deviceId,d.name,d.sensorId!==d.deviceId?d.sensorId:''].filter(Boolean).join(' · ') };
}
async function summary() {
  authorize();
  const {devices,now}=await iot('list');
  const {waves,total}=devices.length?await iot('inputs',{countOnly:true}):{waves:0,total:0};
  const connected=devices.filter(d=>d.active&&d.lastReceived&&d.lastSource==='gateway'&&
    !d.example&&Date.parse(now)-Date.parse(d.lastReceived)<=d.period*2000);
  const last=devices.map(d=>d.lastReceived).filter(Boolean).sort().at(-1);
  return {devices,online:connected.length,total:devices.length,waves,packets:total,now:Date.parse(now),
    last:last?displayTime(last):'',signal:last||''};
}
async function sensors(info) {
  authorize();
  const assets=new Map((await list('equipment')).map(a=>[a.id,a]));
  return info.devices.map(d=>sensorData(d,assets));
}
// Reuse the server's (receipt, id) cursor across device groups. Keep each query within
// both the management request size and the SQL parameter limit on either runtime.
async function inputPage(payload,devices) {
  if(!devices)return iot('inputs',payload);
  if(!devices.length)return {items:[],total:0,next:null};
  if(devices.length===1)return iot('inputs',{...payload,device:devices[0]});
  let items=[],total=0,more=false;
  const ids=[...new Set(devices)];
  for(let start=0;start<ids.length;start+=60){
    const page=await iot('inputs',{...payload,devices:ids.slice(start,start+60)});
    total+=page.total;
    items.push(...page.items);
    more=more||!!page.next||items.length>40;
    items.sort(({packet:a},{packet:b})=>{
      if(a.received!==b.received)return a.received>b.received?-1:1;
      return a.id===b.id?0:a.id>b.id?-1:1;
    });
    items=items.slice(0,40);
  }
  const tail=items.at(-1)?.packet;
  return {items,total,next:more&&tail?{received:tail.received,id:tail.id}:null};
}
async function page({devices,kind,since,before}){
  authorize();
  const payload={kind,before,since:since?new Date(since).toISOString():undefined};
  const data=await inputPage(payload,devices);
  return { next:data.next,total:data.total,rows:data.items.map(({sensor,packet:p})=>({
    id:p.id,device:sensor.id,sensor,packet:p,stamp:displayTime(p.captured),label:p.messageId,
    kind:p.kind,status:p.inputState,stream:p.stream,fs:p.wave?.fs_hz,frames:p.wave?.frames,
    unit:p.wave?.unit,rpm:p.values?.rpm,calibration:p.calibration,flags:(p.flags??[]).map(flagText),
    details:{path:'/iot',query:{device:sensor.id,packet:p.id}},
    monitor:{path:'/monitoring',query:{device:sensor.id}},
  })) };
}
async function preview(row){
  authorize();
  if(!usable(row))throw Error('WAVE_REQUIRED');
  const raw=await iot('source',{id:row.device,packetId:row.id});
  await verifyWave(row.packet,raw);
  const data=previewData(raw,row.packet.wave);
  originals=new WeakMap([[row,raw]]);
  return data;
}

async function run(row,axes,stage){
  authorize('operator');
  const wanted=validAxes(axes);
  if(!usable(row))throw Error('WAVE_REQUIRED');
  stage('input');
  // Check the live registration and immutable packet again, even for a locally cached record.
  const {packets}=await iot('history',{id:row.device,packetId:row.id});
  const p=packets[0];
  if(!p?.wave || p.id!==row.id || p.device!==row.sensor.id || p.wave.sha256!==row.packet.wave.sha256)
    throw Error('PACKET_CONFLICT');
  stage('quality');
  if(p.inputState==='review'||p.stream==='clock')throw Error('CLOCK_INVALID');
  const id=await openWave(row.sensor,p,originals.get(row));
  stage('measurements');
  const record=await api('/records/'+id);
  if(record.manifest?.iot?.packetId!==p.id || record.pointId!==row.sensor.pointId ||
    record.sourceSha256!==p.wave.sha256)throw Error('PACKET_CONFLICT');
  const channelIds=wanted.map(axis=>{
    const found=record.channels.filter(c=>c.axis===axis);
    if(found.length!==1)throw Error('AXIS_INVALID');
    return found[0].id;
  });
  stage('analysis');
  // Foreground submission waits for the normal worker and its durable status.
  const job=await api('/analyses',{method:'POST',body:{inputRevisionIds:[record.inputRevisionId],
    channelIds,methods:['fft','psd','waveform'],profileId:'hann-welch-v1'}});
  const result=await api('/analyses/'+job.id);
  if(result.status!=='SUCCEEDED')throw Error('ANALYSIS_FAILED');
  return '/analysis/'+job.id;
}

async function latest(){
  authorize();
  const {items:[run]}=await datedPage('runs',{limit:1,match:r=>r.status==='SUCCEEDED'&&r.methods?.includes('fft')&&r.channels?.length});
  if(!run)return null;
  const first=run.channels[0], names=run.channels.map(c=>c.axis||c.name);
  return {id:run.id,code:[...new Set(run.channels.map(c=>c.equipmentCode))].join(' / ')||first.pointCode,
    stamp:formatTime(run.createdAt),channels:names.join(' · '),synthetic:run.channels.some(c=>c.synthetic)};
}
export const flowSource={summary,sensors,page,preview,run,latest,canRun:()=>may('operator'),
  interval:30000, reopen:r=>'/analysis/'+r.id,
  explain:e=>e.message==='AXIS_INVALID'?t('Сувгийн тохиргоог нягтална уу.','Check the channel mapping.'):explain(e)};
