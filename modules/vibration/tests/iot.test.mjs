import 'fake-indexeddb/auto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {indexPreviousInputs} from '../server/iot-input.js';
import {iotRequest} from '../server/iot.js';
import {workspaceAccess} from '../server/workspace.js';
import {captureForm} from '../src/iot-import.js';
import {browserApi} from '../src/preview/api.js';
import {configureWorkspace} from '../src/preview/store.js';
import {digest} from '../server/iot-codec.js';
import {analyzeSignals,parseMeasurement,fftAmplitude,welchDensity} from '../src/preview/dsp.js';

const workerWait = 0;
globalThis.Worker = class FixtureWorker {
  postMessage(message) {
    this.timer = setTimeout(async () => {
      try {
        const value = message.type === 'IMPORT'
          ? await parseMeasurement(message.file, message.manifest, message.sessionRpm, message.speedFile)
          : analyzeSignals(message.inputs, message.methods, message.bands, message.profileId, message.advanced);
        this.onmessage({ data: { result: value } });
      } catch (issue) { this.onmessage({ data: { issue: { code: issue.code, detail: issue.message, row: issue.row } } }); }
    }, message.type === 'ANALYSIS' ? workerWait : 0);
  }
  terminate() { clearTimeout(this.timer); }
};
const user={userId:'admin:123',homeOwner:true};
const device={deviceId:'Test001',gatewayId:'gw-01',name:'QA',pointId:'P01-M1',equipmentId:'P-01',equipment:'P-01',point:'M1',
  sensorId:'ACC01',period:60,velocityLimit:3,temperatureLimit:60,accelerationLimit:1};
const anchor=Date.now()-107000;
const packet=(i=1,extra={})=>({quality:'good',device_id:device.deviceId,message_id:'t'+i,measured_at:new Date(anchor+i*1000).toISOString(),
  velocity_rms_mm_s:{x:1.01,y:2,z:i===3?4:1},temperature_c:34.2,sequence:i,...extra});
async function setup(){
  const sql=new DatabaseSync(':memory:');
  for(const file of ['0015_vibration_workspace','0016_viot','0017_viot_intake']) sql.exec(readFileSync(new URL('../../../drizzle/'+file+'.sql',import.meta.url),'utf8'));
  const objects=new Map();
  const env={PROFILE_DB:{
    prepare(query){
      const stmt=sql.prepare(query);
      let args=[];
      return {bind(...v){args=v;return this;}, async all(){return {results:stmt.all(...args)};},async run(){return {meta:stmt.run(...args)};}};
    },
    async batch(stmts){
      sql.exec('BEGIN');
      try { const results=[]; for(const s of stmts)results.push(await s.run());sql.exec('COMMIT');return results; }
      catch(e){sql.exec('ROLLBACK');throw e;}
    },
  },BUCKET:{put:async (k,v)=>objects.set(k,v),get:async k=>objects.has(k)?{body:objects.get(k)}:null,delete:async k=>objects.delete(k)}};
  await workspaceAccess(env,user,{provision:true});
  const post=(path,data,who=user,key,origin='https://test.local')=>iotRequest(new Request('https://test.local/api/iot/'+path,{
    method:'POST',headers:{origin,authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(data)
  }),env,who);
  const registered=await post('register',device);
  const d=await registered.json();
  assert.equal(registered.status,201,JSON.stringify(d));
  const send=(body,key=d.key)=>post('v1/uplinks',body,null,key,'');
  return {sql,env,objects,send,post,...d};
}
test('IoT • scope, key lifecycle and payload validation',async ()=>{
  const {sql,send,id,key,post,objects}=await setup();
  const guest={userId:'user:other'};
  assert.equal((await post('register',device,guest)).status,403);
  assert.equal((await post('register',device)).status,409);
  assert.equal((await post('list',{},user,'','https://example.net')).status,403);
  assert.equal((await post('history',{id},guest)).status,404);
  assert.equal((await (await post('list',{},guest)).json()).devices.length,0);
  assert.equal((await post('replay',{id,packet:packet()},guest)).status,403);
  assert.equal((await send(packet(),'invalid')).status,401);
  for(const [k,v] of Object.entries({tenant_id:'other',workspace_id:'other',device_id:'wrong',gateway_id:'foo'}))
    assert.equal((await send(packet(1,{[k]:v}))).status,403);
  for(const [k,v] of Object.entries({velocity_rms_mm_s:{a:3},temperature_c:-500,measured_at:'bad',sequence:-1,quality:'bad',band_hz:[100,50]}))
    assert.equal((await send(packet(1,{[k]:v}))).status,422,k);
  assert.equal(objects.size,0);
  const newKey=(await (await post('rotate',{id})).json()).key;
  assert.equal((await send(packet(),key)).status,401);
  assert.equal((await send(packet(),newKey)).status,201);
  assert.equal((await post('disable',{id})).status,200);
  assert.equal((await send(packet(2),newKey)).status,401);
  assert.equal((await post('replay',{id,packet:packet(2)})).status,403);
  assert.ok(!JSON.stringify(sql.prepare('SELECT * FROM vibration_iot_log').all()).includes('viot_'));
});
test('IoT • 100 uplinks + 10 retries, conflict, delayed replay, alerts and audit',async ()=>{
  const {id,send,post,objects,sql}=await setup();
  for(let i=1;i<=100;i++)assert.equal((await send(packet(i))).status,201);
  for(let i=1;i<=10;i++)assert.equal((await (await send(packet(i))).json()).duplicate,true);
  assert.equal((await send(packet(1,{temperature_c:99}))).status,409);
  assert.equal(objects.size,100);
  assert.equal(sql.prepare('SELECT count(*) n FROM vibration_iot_packets').get().n,100);
  const list=async ()=>(await (await post('list',{})).json()).devices[0];
  assert.equal((await list()).openAlerts,1);
  assert.equal((await list()).lastSource,'gateway');
  const history=async (props={})=>(await (await post('history',{id,...props})).json()).packets;
  const filtered=await history({unread:true});
  assert.equal(filtered.length,1);
  assert.deepEqual(filtered[0].alert,['velocity.z']);
  assert.equal((await post('ack',{id,packetId:filtered[0].id})).status,200);
  assert.equal((await list()).openAlerts,0);
  const replay=await (await post('replay',{id,packet:packet(0,{temperature_c:55})})).json();
  assert.ok(replay.flags.includes('out_of_order'));
  assert.equal((await list()).lastMeasured,packet(100).measured_at);
  assert.equal((await list()).values.temperature,34.2);
  assert.equal((await history()).at(-1).source,'replay');
  const {device_id,...decoded}=packet(102);
  const r=await send({devEUI:device_id,object:decoded});
  assert.ok((await r.json()).flags.includes('sequence_gap'));
});
test('IoT • 25.6 kHz, 5 s, 3 interleaved axes, server and saved measurement parity',async ()=>{
  const {id,send,post}=await setup();
  const n=128000, rate=25600;
  const raw=Buffer.alloc(n*6);
  for(let i=0;i<n;i++)for(let j=0;j<3;j++) raw.writeInt16LE(Math.round(2000*Math.sin(2*Math.PI*50*(j+1)*i/rate)),6*i+2*j);
  const wave={format:'i16le',unit:'m/s²',frames:n,fs_hz:rate,gain:.001,data_base64:raw.toString('base64'),sha256:await digest(raw)};
  const body=packet(5,{kind:'waveform',waveform:wave,event_id:'evt1',phase:'trigger',quality:'good',calibration_ref:'QA-01'});
  for(const [key,value] of [['sha256','0'.repeat(64)],['frames',n-1],['fs_hz',0],['unit','mm']])
    assert.equal((await send({...body,waveform:{...wave,[key]:value}})).status,422);
  const res=await send(body);
  assert.equal(res.status,201,await res.text());
  const [p]=(await (await post('history',{id})).json()).packets;
  assert.deepEqual(Object.values(p.spectrum.axes).map(a=>a.hz),[50,100,150]);
  const source=await post('source',{id,packetId:p.id});
  const bin=await source.arrayBuffer();
  assert.deepEqual(Buffer.from(bin),raw);
  const form=await captureForm({...device,id},p,bin);
  const m=JSON.parse(form.get('manifest'));
  const reading=await parseMeasurement(form.get('file'),m);
  for(const [index,c] of reading.channels.entries()){
    const values=c.signal;
    const fft=fftAmplitude(values,rate),psd=welchDensity(values,rate);
    const axis=Object.values(p.spectrum.axes)[index];
    assert.ok(Math.abs(fft.values[axis.hz/fft.step]-axis.amplitude)<1e-6);
    assert.ok(Math.abs(Math.sqrt(psd.values.reduce((a,b)=>a+b,0)*psd.step)-axis.rms)<1e-6);
  }
  configureWorkspace({workspaceId:'1'.repeat(64),owner:true,name:'QA',role:'admin',roles:['operator','analyst','admin']});
  const save=()=>browserApi('/imports',{method:'POST',body:form,idempotencyKey:'iot-'+p.id});
  const item=await save();
  assert.equal(item.status,'READY',JSON.stringify(item));
  const record=await browserApi('/records/'+item.recordId);
  assert.equal(record.channels.length,3);
  assert.equal((await save()).recordId,item.recordId);
});

test('IoT • file relay waits for full lines, checks receipts and survives resends',async ()=>{
  const {forwardLines}=await import('../src/iot-relay.js');
  const {id,post,objects}=await setup();
  const cursor={offset:0},signal=new AbortController().signal;
  const accept=async p=>(await post('relay',{id,packet:p})).json();
  const line=JSON.stringify(packet(1,{load:'Туршилт'}))+'\r\n';
  const file=new Blob([line,JSON.stringify(packet(2))]);
  assert.equal(await forwardLines(file,cursor,signal,accept),1);
  const chunk=new Blob([file,'\n']);
  const pos=cursor.offset;
  await assert.rejects(forwardLines(chunk,cursor,signal,async()=>({})),/IOT_UNAVAILABLE/);
  assert.equal(cursor.offset,pos);
  assert.equal(await forwardLines(chunk,cursor,signal,accept),1);
  assert.equal(await forwardLines(chunk,cursor,signal,accept),0);
  assert.equal(await forwardLines(chunk,{offset:0},signal,accept),2);
  assert.equal(objects.size,2);
  await assert.rejects(forwardLines(file,cursor,signal,accept),/FILE_TRUNCATED/);
  assert.equal((await (await post('history',{id})).json()).packets[0].source,'relay');
});

test('IoT • shipped example produces 24 trends, 1 wave and an isolated Z reference alert',async ()=>{
  const {post}=await setup();
  const {id}=await (await post('register',{...device,accelerationLimit:null,deviceId:'DEMO-01',gatewayId:'GW-DEMO'})).json();
  const lines=readFileSync(new URL('../edge/DEMO-01.jsonl',import.meta.url),'utf8').trim().split('\n');
  for(const line of lines){
    assert.equal((await post('replay',{id,packet:JSON.parse(line)})).status,201);
  }
  const {packets}=await (await post('history',{id})).json();
  assert.equal(packets.filter(p=>p.kind==='trend').length,24);
  assert.equal(packets.filter(p=>p.wave).length,1);
  assert.deepEqual(packets.flatMap(p=>p.alert),[]);
  assert.deepEqual(packets.flatMap(p=>p.referenceAlerts),['velocity.z']);
  assert.equal((await (await post('list',{})).json()).devices.find(d=>d.id===id).openAlerts,0);
  const inputs=await (await post('inputs',{device:id})).json();
  assert.equal(inputs.total,25);
  assert.equal(inputs.waves,1);
  assert.ok(inputs.items.every(({packet:p})=>p.measurementId===p.id&&p.stream==='sample'));
  assert.deepEqual(Object.values(packets[0].spectrum.axes).map(a=>a.hz),[50,100,150]);
});

test('IoT • control point bindings are verified before registration and isolated by workspace',async()=>{
  const {post,sql}=await setup();
  const other={userId:'user:other'};
  assert.equal((await post('register',{...device,deviceId:'invalid',pointId:'M03-A1'})).status,422);
  const equipment={id:'asset-01',code:'P-2',name:'Pump',category:'Pump',categoryCode:'pump',manufacturer:'Test',model:'v1'};
  const point={id:'custom-01',equipmentId:equipment.id,code:'R',name:'Motor',shaftId:'s1',shaftName:'Drive',axis:'Radial'};
  assert.equal((await post('bind-point',{equipment,point},other)).status,403);
  assert.equal((await post('bind-point',{equipment,point})).status,200);
  assert.equal((await post('bind-point',{equipment,point})).status,200);
  assert.equal((await post('bind-point',{equipment,point:{...point,code:'changed'}})).status,409);
  const link={...device,deviceId:'custom-sensor',equipmentId:equipment.id,pointId:point.id};
  assert.equal((await post('register',link)).status,201);
  assert.equal((await post('register',{...link,deviceId:'wrong-2',equipmentId:'M-03'})).status,422);
  assert.equal(sql.prepare('SELECT count(*) n FROM vibration_iot_devices').get().n,2);
  assert.equal((await (await post('inputs',{},other)).json()).total,0);
});

test('IoT • a journal failure rolls back registration and acknowledgement, retries are safe',async()=>{
  const {post,send,sql,id}=await setup();
  const alarm=await (await send(packet(3,{measured_at:new Date().toISOString()}))).json();
  assert.deepEqual(alarm.alerts,['velocity.z']);
  sql.exec("CREATE TRIGGER journal_failure BEFORE INSERT ON vibration_iot_log BEGIN SELECT RAISE(ABORT,'Test rollback'); END;");
  const register=()=>post('register',{...device,deviceId:'retry'});
  const ack=()=>post('ack',{id,packetId:alarm.id});
  assert.equal((await register()).status,503);
  assert.equal((await ack()).status,503);
  assert.equal(sql.prepare('SELECT count(*) n FROM vibration_iot_devices').get().n,1);
  assert.equal(sql.prepare('SELECT acknowledged FROM vibration_iot_packets').get().acknowledged,null);
  sql.exec('DROP TRIGGER journal_failure');
  assert.equal((await register()).status,201);
  assert.equal((await ack()).status,200);
  assert.equal((await ack()).status,200);
  assert.equal(sql.prepare("SELECT count(*) n FROM vibration_iot_log WHERE action='ack'").get().n,1);
});

test('IoT • sequence recovery preserves original flags, time and eligibility control live alarms',async()=>{
  const {post,send,id}=await setup();
  const time=Date.now()-6000;
  const fresh=(i,more={})=>packet(i,{measured_at:new Date(time+i*1000).toISOString(),...more});
  for(const i of [1,2,4,3])assert.equal((await send(fresh(i))).status,201);
  const resend=await send({...fresh(1),gateway_id:device.gatewayId});
  assert.equal(resend.status,200);
  assert.equal((await resend.json()).duplicate,true);
  assert.equal((await send(fresh(1,{temperature_c:80}))).status,409);
  const page=async()=> (await post('inputs',{device:id})).json();
  const list=async()=> (await (await post('list',{})).json()).devices[0];
  const recovered=(await page()).items.find(row=>row.packet.sequence===4).packet;
  assert.ok(recovered.receivedFlags.includes('sequence_gap'));
  assert.ok(recovered.resolved&&!recovered.flags.includes('sequence_gap'));
  const future=fresh(6,{measured_at:new Date(Date.now()+140000).toISOString(),temperature_c:75});
  assert.equal((await send(future)).status,201);
  assert.equal((await send(fresh(5,{temperature_c:71,quality:'unverified'}))).status,201);
  const archived=fresh(7,{measured_at:new Date(time-86400000).toISOString(),temperature_c:80});
  assert.equal((await post('replay',{id,packet:archived})).status,201);
  const status=await list();
  assert.equal(status.openAlerts,0);
  assert.equal(status.lastMeasured,fresh(5).measured_at);
  const view=await page();
  assert.equal(view.items.find(row=>row.packet.sequence===6).packet.inputState,'review');
  assert.ok(view.items.filter(row=>row.packet.sequence>4).every(r=>r.packet.referenceAlerts.length===1));
});

test('IoT • a malformed row is isolated while transient failures keep their cursor',async()=>{
  const {forwardLines}=await import('../src/iot-relay.js');
  const file=new Blob(['{"a":1}\ninvalid\n{"a":3}\n']);
  const cursor={offset:0},signal=new AbortController().signal,rejected=[],kept=[];
  const valid=async value=>{kept.push(value.a);return {accepted:true,id:String(value.a)};};
  await assert.rejects(forwardLines(file,cursor,signal,async value=>{
    if(value.a===3)throw Object.assign(new Error('temporary'),{status:503});
    return valid(value);
  },n=>rejected.push(n)),/temporary/);
  assert.equal(cursor.line,2);
  assert.equal(await forwardLines(file,cursor,signal,valid),1);
  assert.deepEqual(kept,[1,3]);
  assert.deepEqual(rejected,[2]);
  assert.equal(cursor.offset,file.size);
});

test('IoT • automatic XYZ import links the original, preserves speed and band, reopens after calibration',async()=>{
  const {post,send}=await setup();
  const example=JSON.parse(readFileSync(new URL('../edge/DEMO-01.jsonl',import.meta.url),'utf8').trim().split('\n').at(-1));
  const newWave={...example,operating_mode:'Steady',quality:'good',device_id:device.deviceId,gateway_id:device.gatewayId,
    calibration_ref:'CERT-T',rpm_source:'tachometer',band_hz:[10,1000],measured_at:new Date().toISOString(),rpm:1440};
  assert.equal((await send(packet(1))).status,201);
  assert.equal((await send(newWave)).status,201);
  const originalFetch=globalThis.fetch,storage=globalThis.localStorage;
  globalThis.localStorage={getItem:()=>null};
  const {openWave,syncWaves}=await import('../src/iot-client.js');
  const profile={workspaceId:'1'.repeat(64),owner:true,name:'QA',role:'admin',roles:['operator','analyst','admin']};
  configureWorkspace(profile);
  const {auth}=await import('../src/client.js');
  auth.member=profile;
  globalThis.fetch=(path,opts)=>post(path.split('/').pop(),JSON.parse(opts.body));
  try{
    const view=await (await post('inputs',{})).json();
    assert.equal(view.total,2);assert.equal(view.waves,1);
    const {packet:p,sensor:d}=view.items.find(item=>item.packet.wave);
    assert.equal((await (await post('list',{})).json()).devices[0].trendValues.temperature,34.2);
    assert.deepEqual(await syncWaves(),{count:1,failed:[]});
    assert.equal((await syncWaves()).count,0);
    const id=await openWave(d,p);
    const record=await browserApi('/records/'+id);
    assert.equal(record.rpm,1440);assert.equal(record.rpmSource,'tachometer');
    assert.equal(record.channelIds.length,3);
    assert.deepEqual(record.manifest.iot.band,[10,1000]);
    assert.equal(record.manifest.iot.packetId,p.measurementId);
    const form=new FormData();
    form.set('certificate',new File(['%PDF-1.5\nQA\n%%EOF'],'test.pdf',{type:'application/pdf'}));
    form.set('calibration',JSON.stringify({sensorId:d.sensorId,number:newWave.calibration_ref,unit:'m/s²',min:-100,max:100,
      validFrom:new Date(Date.now()-86400000).toISOString(),validThrough:new Date(Date.now()+86400000).toISOString()}));
    await browserApi('/points/'+d.pointId+'/calibrations',{method:'POST',body:form});
    assert.equal(await openWave(d,p),id);
    assert.equal((await browserApi('/records/'+id)).version,2);
    assert.equal(await openWave(d,p),id);
    assert.equal((await browserApi('/records/'+id)).version,2);
    const stopped={...newWave,message_id:'zero',rpm:0};
    assert.equal((await send(stopped)).status,201);
    const item=(await (await post('inputs',{})).json()).items.find(i=>i.packet.messageId==='zero');
    assert.equal((await browserApi('/records/'+await openWave(item.sensor,item.packet))).rpm,0);
  }finally{globalThis.fetch=originalFetch;globalThis.localStorage=storage;auth.member=null;}
});

test('IoT • existing packets migrate without losing sources, valid alarms or acknowledgements',async()=>{
  const db=new DatabaseSync(':memory:');
  const migrate=tag=>db.exec(readFileSync(new URL('../../../drizzle/'+tag+'.sql',import.meta.url),'utf8'));
  migrate('0016_viot');
  db.exec("INSERT INTO vibration_iot_devices VALUES('a','w','m','g','{}',NULL,'now','now')");
  const packets=[{flags:[],source:'gateway'},{flags:['clock']},{flags:['late']},{flags:[],mode:'SYNTHETIC'},{flags:['unverified']}];
  const insert=db.prepare('INSERT INTO vibration_iot_packets VALUES(?,?,?,?,?,?,?,?,?,?,?)');
  for(const [n,p] of packets.entries())insert.run(String(n),'a','m'+n,'t','r','trend','sha',JSON.stringify({...p,sequence:n,session:'s'}),'key'+n,'["velocity.z"]',n===2?'ack':null);
  const snapshot=()=>db.prepare('SELECT id,body,raw_key,acknowledged,alert FROM vibration_iot_packets ORDER BY id').all();
  const before=snapshot();
  migrate('0017_viot_intake');
  const adapter={prepare(sql){
    const st=db.prepare(sql);
    return {bind(...args){return {all:()=>({results:st.all(...args)}),run:()=>st.run(...args)};}};
  },batch:statements=>statements.map(stmt=>stmt.run())};
  assert.equal(await indexPreviousInputs(adapter,'elsewhere'),0);
  assert.equal(await indexPreviousInputs(adapter,'w'),packets.length);
  assert.equal(await indexPreviousInputs(adapter,'w'),0);
  assert.deepEqual(snapshot(),before);
  const after=db.prepare('SELECT stream_class,seq_no,session_ref FROM vibration_iot_packets ORDER BY id').all();
  assert.deepEqual(after.map(p=>p.stream_class),['live','clock','history','sample','review']);
  assert.ok(after.every((p,i)=>p.seq_no===i&&p.session_ref==='s'));
  db.close();
});

test('Flowsheet • scoped sensor/time filters, verified preview, XYZ selection, reuse and saved FFT link',async()=>{
  const {post,send}=await setup();
  const example=JSON.parse(readFileSync(new URL('../edge/DEMO-01.jsonl',import.meta.url),'utf8').trim().split('\n').at(-1));
  const wave={...example,operating_mode:'Steady',quality:'good',device_id:device.deviceId,gateway_id:device.gatewayId,
    calibration_ref:'CERT-T',rpm_source:'tachometer',band_hz:[10,1000],measured_at:new Date().toISOString(),rpm:1440};
  assert.equal((await send(packet())).status,201);
  assert.equal((await send(wave)).status,201);
  const originalFetch=globalThis.fetch,storage=globalThis.localStorage;
  globalThis.localStorage={getItem:()=>null};
  const profile={workspaceId:'1'.repeat(64),owner:true,name:'QA',role:'admin',roles:['operator','analyst','admin']};
  configureWorkspace(profile);
  const {auth}=await import('../src/client.js');
  auth.member=profile;
  const {flowSource:f}=await import('../src/flow/live.js');
  let downloads=0;
  globalThis.fetch=(path,opts)=>{
    if(path.endsWith('/source'))downloads++;
    return post(path.split('/').pop(),JSON.parse(opts.body));
  };
  try{
    const info=await f.summary(), devices=await f.sensors(info);
    assert.equal(info.total,1);assert.equal(info.packets,2);assert.equal(info.waves,1);
    assert.equal(devices[0].code,'P-01');assert.equal(downloads,0);assert.equal(info.online,1);
    const large=Array.from({length:120},(_,i)=>'demo'+i).concat(devices[0].id);
    assert.equal((await f.page({devices:large,kind:'waveform'})).total,1);
    const ids=[devices[0].id,'different-device'];
    assert.equal((await f.page({kind:'waveform',devices:['unknown','none']})).total,0);
    assert.equal((await f.page({kind:'waveform',since:Date.now()+86400000})).total,0);
    const trend=(await f.page({kind:'trend'})).rows[0];
    await assert.rejects(f.run(trend,['X'],()=>{}),/WAVE_REQUIRED/);
    const {rows:[row],total}=await f.page({kind:'waveform',devices:ids,since:Date.now()-86400000});
    assert.equal(total,1);
    await assert.rejects(f.run({...row,status:'review'},['X'],()=>{}),/WAVE_REQUIRED/);
    await assert.rejects(f.run(row,['X','X'],()=>{}),/AXIS_INVALID/);
    assert.equal((await f.preview(row)).length,3);
    const stages=[],link=await f.run(row,['Z','X'],step=>stages.push(step));
    assert.deepEqual(stages,['input','quality','measurements','analysis']);
    const latest=await f.latest();
    assert.equal(link,f.reopen(latest));
    assert.equal(latest.channels,'X · Z');assert.equal(downloads,1);
    const result=await browserApi('/analyses/'+latest.id);
    assert.equal(result.status,'SUCCEEDED');
    assert.deepEqual([...new Set(result.series.map(s=>s.method))].sort(),['fft','psd','waveform']);
    assert.equal(result.channels[0].rpm,1440);
    const link2=await f.run(row,['Y'],()=>{});
    assert.notEqual(link2,link);
    const other=await browserApi('/analyses/'+link2.split('/').at(-1));
    assert.equal(other.channels[0].axis,'Y');
    assert.deepEqual(other.inputRevisionIds,result.inputRevisionIds);
    assert.equal(downloads,1);
    configureWorkspace({...profile,role:'viewer',roles:['viewer']});
    await assert.rejects(f.run(row,['X'],()=>{}),e=>e.code==='ACCESS_DENIED');
  }finally{globalThis.fetch=originalFetch;globalThis.localStorage=storage;auth.member=null;}
});
