import { computed, reactive, shallowRef, watch } from 'vue';
import { defaults, fleet, packet, validate, status, axes, conditions, groups, bearings } from './plant.js';
import { virtualMode } from '../environment.js';
import { t, prefs } from '../client.js';

if(!virtualMode)throw Error('Simulator requires a dedicated virtual entry');

const initial = () => ({
  assets:fleet(), config:defaults(), run:true, speed:1, elapsed:120, limits:[1.2,2.4],
  records:[], active:'', serial:0, trends:{}, alerts:[], audit:[], role:'guide',
  tour:-1, autoplay:false, algorithm:'forest', sequence:0, incident:'', baseline:'',
  flowAxes:null,selectedBearing:null, source:'iot', overlay:true, marks:true,
});
export const sim=reactive(initial());
export const live=computed(()=>sim.assets.find(d=>d.id===sim.config.id));
export const saved=computed(()=>sim.records.find(r=>r.key===sim.active));
export const subject=computed(()=>saved.value?.config ?? sim.config);
export const deviceName=d=>d.name?t(...d.name):groups.find(g=>g.id===d.group)?.[prefs.lang];
export const label=c=>t(...conditions[c.fault]);
export const enabled=computed(()=>sim.role!=='observer');
export const canApprove=computed(()=>sim.role==='guide'||sim.role==='expert');
export const limits=computed(()=>saved.value?.limits||sim.limits);
export const trail=computed(()=>sim.trends[live.value.id]||[]);
export const last=computed(()=>trail.value.at(-1));
export const health=computed(()=>live.value.linked && sim.config.fault!=='sensor' && last.value?.rms
  ? status(Math.max(...last.value.rms),sim.limits):'missing');
export const signal=computed(()=>sim.source==='iot' ? {...sim.config,seed:sim.config.seed+sim.elapsed} :
  {...sim.config,seed:299,level:70,fault:sim.source});
export const quality=computed(()=>!live.value.linked && sim.source==='iot'?'offline':validate(signal.value));
export function time(sec) { return [Math.floor(sec/3600), Math.floor(sec/60)%60, sec%60].map(n=>(''+n).padStart(2,'0')).join(':'); }
export function log(mn,en,id=sim.config.id) {
  sim.audit.unshift({sec:sim.elapsed,id,role:sim.role,description:[mn,en]});
  sim.audit.splice(150);
}
function append(sec) {
  const id=sim.config.id, points=sim.trends[id]??(sim.trends[id]=[]);
  const p=live.value.linked && sim.config.fault!=='sensor'?
    packet({...sim.config,sec,seed:sim.config.seed+sec}):{sec,rms:null,temp:null};
  const state=p.rms?status(Math.max(...p.rms),sim.limits):'missing';
  const previous=points.at(-1);
  if(previous?.state!==state && (previous||state!=='ok')){
    sim.alerts.unshift({id,sec,state});sim.alerts.splice(80);
  }
  if(previous?.sec===sec) points.pop();
  points.push({...p,state}); if(points.length>180) points.shift();
}
export function refresh(){append(sim.elapsed);}
export function tick() {
  if(!sim.run)return;
  sim.elapsed+=sim.speed;
  append(sim.elapsed);
}
export function follow() {
  sim.active='';sim.selectedBearing=null;sim.flowAxes=null;
}
export function configure(part) {
  if(!enabled.value)return;
  const next={...sim.config,...part};
  if(validate(next)==='invalid'||!sim.assets.some(d=>d.id===next.id))return;
  follow();
  Object.assign(sim.config,next);
  sim.source='iot';
  append(sim.elapsed);
}
export function selectAsset(d){
  if(!d)return;
  follow();
  Object.assign(sim.config,defaults(),{id:d.id,rpm:d.rpm,bearing:d.bearing});
  sim.source='iot';
  append(sim.elapsed);
}
export function toggleSensor() {
  if(!enabled.value)return;
  live.value.linked=!live.value.linked;
  log(...(live.value.linked?['Мэдрэгч холбогдов','Sensor connected']:['Мэдрэгч салав','Sensor disconnected']));
  append(sim.elapsed);
}
export function openRecord(row){
  sim.active=row.key;sim.selectedBearing=null;sim.flowAxes=null;
}
export function capture(preview=false) {
  if(quality.value!=='ok'||!enabled.value)return;
  const config=preview ? {...sim.config} : {...signal.value};
  return saveSnapshot(config,sim.source,sim.elapsed,sim.limits);
}
export function saveSnapshot(config,source,sec,limits) {
  const asset=sim.assets.find(d=>d.id===config.id);
  if(!asset||!enabled.value||validate(config)!=='ok'||!Number.isSafeInteger(sec)||sec<0||sec>sim.elapsed)return;
  const key='V-'+String(++sim.serial).padStart(4,'0');
  const row={key,config:{...config},source,sec,limits:[...limits],decision:'pending',note:'',rating:asset.kw};
  sim.records.unshift(row);
  openRecord(row);
  log('Хэмжилт хадгалсан · '+key, 'Captured · '+key,config.id);
  return key;
}
export function decide(outcome,note) {
  if(!canApprove.value||!saved.value||saved.value.decision!=='pending'||!['approved','returned'].includes(outcome))return;
  Object.assign(saved.value,{decision:outcome,note:note.trim().slice(0,350),reviewed:sim.elapsed,reviewer:sim.role});
  log('Хяналт · '+saved.value.key+' · '+outcome,'Review · '+saved.value.key+' · '+outcome,saved.value.config.id);
}
export const recentSpectrum=shallowRef(null);
export function restore() {
  recentSpectrum.value=null;
  stopJobs();
  Object.assign(sim,initial());
  for(let i=0;i<=120;i+=4)append(i);
  capture(); follow();
}
export const catalog=shallowRef([]);
export const dsp=shallowRef(null), ml=shallowRef(null);
export const busy=reactive({analysis:false,model:false}), failed=reactive({analysis:false,model:false});
const jobs={};
function cancel(type){
  const job=jobs[type];
  if(job){ job.terminate();delete jobs[type]; }
  busy[type]=false;failed[type]=false;
}
export function stopJobs() {
  cancel('analysis');cancel('model');dsp.value=null;ml.value=null;
}
const inputKey=computed(()=>JSON.stringify(subject.value));
watch(inputKey,stopJobs,{flush:'sync'});
watch(()=>sim.algorithm,()=>{ cancel('model');ml.value=null; },{flush:'sync'});
export const available=computed(()=>!!saved.value||(live.value.linked&&validate(subject.value)==='ok'));
export function compute(task='analysis'){
  const type=task==='analysis'?'analysis':'model';
  const target=type==='analysis'?dsp:ml;
  if(!available.value||busy[type]||(target.value&&task!=='train'))return;
  const key=inputKey.value;
  busy[type]=true;failed[type]=false;
  const finish=(result)=>{
    cancel(type);
    if(key!==inputKey.value)return;
    if(result?.error||!result)failed[type]=true;
    else {
      target.value=result;
      // Cache only small derived summaries against the exact capture for the monitoring view.
      const record=saved.value;
      if(record&&type==='analysis'){
        record.psd=results.value.map(r=>r.psd);
        recentSpectrum.value={key:record.key,data:result,axes:sim.flowAxes||axes};
      }
      if(record&&type==='model')record.model=result.scores?.[0]?.label??null;
      if(type==='model')log('Виртуал загвар үнэлсэн','Local model evaluated',subject.value.id);
    }
  };
  try{
    const worker=jobs[type]=new Worker(new URL('./lab.worker.js',import.meta.url),{type:'module'});
    worker.onmessage=e=>{if(jobs[type]===worker)finish(e.data);};
    worker.onerror=()=>{if(jobs[type]===worker)finish(null);};
    const c=JSON.parse(key);
    const base=sim.records.find(r=>r.config.fault==='healthy' && ['id','rpm','bearing','load'].every(k=>r.config[k]===c[k]));
    worker.postMessage({task,c,algorithm:sim.algorithm,baseline:base?{...base.config}:null});
  }catch { finish(null); }
}
export const results=computed(()=>dsp.value?axes.map(axis=>{
  const rows=dsp.value.evidence.filter(e=>e.channelId===axis);
  const peak=rows.filter(r=>r.kind==='peak'||r.kind==='spectrum_max').sort((a,b)=>b.value-a.value)[0];
  return {axis,peak,psd:rows.find(r=>r.kind==='overall').value,rms:rows.find(r=>r.kind==='waveform_rms').value};
}):[]);
export const reference=computed(()=>bearings[sim.selectedBearing??subject.value.bearing]);
export const steps=[
  ['/assets','Конвейрын 315 кВт хөдөлгүүрийг сонголоо. Хөтлөх талын хэмжилтийн цэгийг ажигла.','We selected the 315 kW conveyor motor. Locate the drive-end measurement point.'],
  ['/iot','Мэдрэгч X, Y, Z гурван тэнхлэгийн дохиог гарцаар дамжуулна. RMS утгууд шинэчлэгдэнэ.','The gateway receives X, Y and Z acceleration. Watch the RMS readings update.'],
  ['/import','IoT-оос таван секундийн долгион авна. Суваг бүр 128,000 дээжтэй.','Input receives five seconds of waveform data, 128,000 samples per axis.'],
  ['/import?step=quality','Хадгалахын өмнө түүвэрлэлтийн давтамж, нэгж, дохионы бүрэн байдлыг шалгана.','Check the sample rate, units and signal integrity before saving.'],
  ['/measurements','Хэвийн үеийн хэмжилтийг хадгаллаа. Энэ бичлэгийг дараа нь харьцуулна.','The healthy capture is saved as a baseline for comparison.'],
  ['/analysis','Хэвийн спектрийн 1× оргил нь 1,480 ÷ 60 буюу 24.67 Hz орчим байна.','Find the healthy 1× peak near 1,480 ÷ 60 or 24.67 Hz.'],
  ['/monitoring','Гадна цагирагийн доголдлыг загварчиллаа. RMS өсөж, сургалтын босгыг давахыг ажигла.','An outer race defect is now simulated. Observe the RMS crossing the teaching threshold.'],
  ['/analysis','Шинэ хэмжилтийг хэвийн үетэй тулгав. BPFO ба түүний гармоникуудын өсөлтийг ажигла.','Compare this capture against the baseline. Look for BPFO and its harmonics.'],
  ['/ai-analysis','Загварын таамгийг үүсгэсэн нөхцөлтэй тулга. Шинжээч эцсийн шийдвэрийг гаргана.','Compare the local prediction with the injected condition. The reviewer makes the decision.'],
  ['/reports','Тайланд хэмжилт, оргилууд, хяналтын төлөв орно. Виртуал тайланг PDF эсвэл Excel хэлбэрээр татаж болно.','The report contains the readings, peaks and review state. Export a labelled virtual PDF or workbook.'],
];
export function stage(i){
  if(i<0||i>=steps.length)return;
  if(sim.tour<0){
    sim.role='guide';
    sim.assets.find(a=>a.id==='V-MOT-01').linked=true;
    sim.baseline='';sim.incident='';sim.run=true;sim.speed=1;
    sim.limits=[1.2,2.4];
    sim.trends['V-MOT-01']=[];
    sim.overlay=true;sim.marks=true;
  }
  sim.tour=i;
  Object.assign(sim.config,defaults(),i>=6?{fault:'outer',level:85}:{});
  sim.source='iot';follow();
  if(!sim.trends[sim.config.id]?.length)for(let sec=sim.elapsed-80;sec<=sim.elapsed;sec+=4)append(sec);
  sim.elapsed++;append(sim.elapsed);
  const field=i>=7?'incident':i===4||i===5?'baseline':null;
  if(field){
    const prior=sim.records.find(row=>row.key===sim[field]);
    if(prior)openRecord(prior);
    else sim[field]=capture();
  }
  return steps[i][0];
}
export function endTour() {sim.tour=-1;sim.autoplay=false;}
restore();
