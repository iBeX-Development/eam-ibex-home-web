import { watch } from 'vue';
import { t,prefs } from '../client.js';
import { axes,rate,size,wave,areas,groups,validate } from './plant.js';
import { sim,live,enabled,selectAsset,saveSnapshot,openRecord,deviceName,label,time,compute,busy,failed,dsp,recentSpectrum } from './session.js';
import { usable,validAxes } from '../flow/model.js';

// Only this tab's simulator can populate this adapter. Its clock is elapsed simulation time.
function snapshots(){
  const rows=sim.records.filter(r=>r.source==='iot');
  if(live.value.linked){
    const config={...sim.config,seed:sim.config.seed+sim.elapsed};
    if(!rows.some(r=>r.sec===sim.elapsed&&JSON.stringify(r.config)===JSON.stringify(config)))
      rows.unshift({key:'now-'+sim.elapsed,sec:sim.elapsed,config,limits:[...sim.limits],current:true});
  }
  return rows.sort((a,b)=>b.sec-a.sec);
}
function summary(){
  const rows=snapshots();
  const trends=Object.values(sim.trends).flat().filter(r=>r.rms);
  const last=Math.max(-1,rows[0]?.sec??-1,...trends.map(r=>r.sec));
  return {activeCode:live.value.id,total:1,online:live.value.linked&&sim.config.fault!=='sensor'?1:0,now:sim.elapsed*1000,
    waves:rows.length,packets:rows.length+trends.length,last:last>=0?time(last):'',signal:last<0?'':String(last)};
}
function sensors(){
  const ids=new Set([live.value.id,...snapshots().map(r=>r.config.id),...Object.keys(sim.trends)]);
  return sim.assets.filter(a=>ids.has(a.id)).map(a=>({
    id:a.id,code:a.id,name:deviceName(a),equipment:a.id+' · '+deviceName(a),
    sensor:'S-'+a.id,point:'DE-01',organization:'iBeX Virtual',site:t('Виртуал уурхай','Virtual mine'),
    area:t(...areas[a.area]),category:groups.find(g=>g.id===a.group)?.[prefs.lang],gateway:'V-GW-01',
  }));
}
const match=(row,devices,since)=>(!devices||devices.includes(row.device))&&(!since||row.sec*1000>=since);
function page({devices,kind,since,before}){
  const rows=(kind==='trend'?Object.entries(sim.trends).flatMap(([device,items])=>items.filter(i=>i.rms).map(i=>({
    device,id:device+'-'+i.sec,stamp:time(i.sec),sec:i.sec,label:'RMS',kind:'trend',status:'valid',
    monitor:'/monitoring',details:'/monitoring',flags:[],
  }))).sort((a,b)=>b.sec-a.sec):snapshots().map(item=>({
    device:item.config.id,id:item.key,stamp:time(item.sec),sec:item.sec,config:{...item.config},
    limits:[...item.limits],current:!!item.current,kind:'waveform',fs:rate,frames:size,unit:'m/s²',
    rpm:item.config.rpm,calibration:'Virtual',flags:[],status:validate(item.config)==='ok'?'valid':'review',
    label:(item.current?t('Одоогийн дохио','Current signal'):item.key)+' · '+label(item.config),
    details:item.current?'/iot':'/measurements/'+item.key,monitor:'/monitoring',
  }))).filter(r=>match(r,devices,since));
  const pos=before?rows.findIndex(r=>r.id===before)+1:0;
  const batch=rows.slice(pos,pos+40);
  return {total:rows.length,rows:batch,next:pos+40<rows.length?batch.at(-1).id:null};
}
function preview(row) {
  if(!usable(row)||validate(row.config)!=='ok')throw Error('quality');
  return axes.map((_,i)=>wave(row.config,i,2048));
}
async function run(row,selection,stage){
  const chosen=validAxes(selection);
  if(!enabled.value||!usable(row)||busy.analysis)throw Error('access');
  stage('input');
  const same=r=>r.source==='iot'&&r.sec===row.sec&&JSON.stringify(r.config)===JSON.stringify(row.config);
  let record=sim.records.find(r=>(row.current||r.key===row.id)&&same(r));
  if(!record&&(!row.current||row.device!==live.value.id||!live.value.linked))throw Error('changed');
  stage('quality');
  if(validate(row.config)!=='ok')throw Error('quality');
  if(!record){
    const key=saveSnapshot(row.config,'iot',row.sec,row.limits);
    record=sim.records.find(r=>r.key===key);
  }
  if(!record)throw Error('changed');
  stage('measurements');
  openRecord(record);
  sim.flowAxes=chosen;
  stage('analysis');
  compute();
  if(busy.analysis)await new Promise(resolve=>{
    const stop=watch(()=>busy.analysis,running=>{if(!running){stop();resolve();}},{flush:'post'});
  });
  if(failed.analysis||!dsp.value||sim.active!==record.key)throw Error('dsp');
  recentSpectrum.value={key:record.key,data:dsp.value,axes:chosen};
  return '/analysis';
}
function latest(){
  const cached=recentSpectrum.value;
  const r=cached&&sim.records.find(item=>item.key===cached.key);
  return r?{id:r.key,code:r.config.id,stamp:time(r.sec),channels:cached.axes.join(' · ')}:null;
}
function reopen(result){
  const cached=recentSpectrum.value,r=sim.records.find(item=>item.key===result.id);
  if(!r||r.key!==cached?.key)throw Error('changed');
  sim.autoplay=false;
  openRecord(r);
  sim.flowAxes=[...cached.axes];
  dsp.value=cached.data;
  return '/analysis';
}
function visit(row,target) {
  if(!row)return;
  if(target==='/monitoring'&&row.device!==live.value.id)selectAsset(sim.assets.find(a=>a.id===row.device));
  if(!row.current&&row.kind==='waveform'){
    const record=sim.records.find(r=>r.key===row.id);
    if(record)openRecord(record);
  }
}
export const flowSource={summary,sensors,page,preview,run,latest,reopen,visit,interval:2000,
  canRun:()=>enabled.value&&!busy.analysis,begin:()=>{sim.autoplay=false;},
  explain:e=>e.message==='dsp'?t('Тооцоолол амжилтгүй боллоо. Дахин оролдоно уу.','Computation failed. Please retry.'):
    t('Виртуал мэдрэгч, дохио болон эрхээ шалгаад дахин сонгоно уу.','Check the virtual sensor, signal and role, then select again.')};
