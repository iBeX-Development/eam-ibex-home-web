import { bindPoint, sensorBinding, packetView, packetFields, inputs, inputClass, intakeState, indexPreviousInputs } from './iot-input.js';
import { workspaceAccess, workspaceProfile } from './workspace.js';
import { alarms, check, digest, identifier, limits, normalize, object, summarize, text, bytesToHex } from './iot-codec.js';
const id=()=>crypto.randomUUID();
const iso=()=>new Date().toISOString();
const hashKey=token=>digest('viot:'+token);
const newToken=()=> 'viot_'+bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
const noStore={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const json=(result,status=200)=>Response.json(result,{status,headers:noStore});
const all=async q=>(await q.all()).results;
const one=async q=>(await all(q))[0];
const log=(db,dev,action,detail)=>db.prepare('INSERT INTO vibration_iot_log (id,device,action,at,detail) VALUES (?,?,?,?,?)')
  .bind(id(),dev,action,iso(),JSON.stringify(detail));
async function readPacket(request,maxBytes) {
  check(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json','JSON_REQUIRED',415);
  check(request.body && Number(request.headers.get('content-length')||0)<=maxBytes,'PAYLOAD_LIMIT',413);
  const stream=request.body.getReader(), decoder=new TextDecoder();
  let size=0,source='';
  while(true){
    const part=await stream.read();
    if(part.done) break;
    size+=part.value.byteLength;
    if(size>maxBytes){await stream.cancel();check(false,'PAYLOAD_LIMIT',413);}
    source+=decoder.decode(part.value,{stream:true});
  }
  let data;
  try { data=JSON.parse(source+decoder.decode()); } catch { check(false,'INVALID_JSON',400); }
  check(object(data),'INVALID_JSON',400);
  return data;
}
function deviceView(d){
  const latest=d.measured_body?JSON.parse(d.measured_body):null;
  const trend=d.trend_body?JSON.parse(d.trend_body):null;
  return {id:d.id, deviceId:d.device_id,gatewayId:d.gateway_id,active:!!d.token_hash,
    ...JSON.parse(d.config),updatedAt:d.updated_at, lastReceived:d.last_received??null,
    trendValues:trend?.values??null,trendAt:d.trend_at??null,trendFlags:trend?.flags??null,
    trendExample:trend?d.device_id==='DEMO-01'||trend.mode==='SYNTHETIC':null,
    values:latest?.values||{},flags:latest?.flags||[],example:d.device_id==='DEMO-01'||latest?.mode==='SYNTHETIC',
    lastSource:d.last_body?JSON.parse(d.last_body).source:null,lastMeasured:d.last_measured??null,openAlerts:Number(d.open_alerts??0)};
}
export async function ingest(env,dev,input,source='gateway') {
  const db=env.PROFILE_DB;
  const {data,raw,captured,kind,message,fingerprint,gatewayFingerprint}=await normalize(input,dev,Date.now());
  const lookup=()=>one(db.prepare('SELECT id,fingerprint FROM vibration_iot_packets WHERE device=? AND message_id=?').bind(dev.id,message));
  function duplicate(row){
    check(row && [fingerprint,gatewayFingerprint].includes(row.fingerprint),'PACKET_CONFLICT',409);
    return json({accepted:true,duplicate:true,id:row.id,inputId:row.id,measurementId:row.id},200);
  }
  const present=await lookup();
  if(present) return duplicate(present);
  const cfg=JSON.parse(dev.config);
  await sensorBinding(db,dev.workspace_id,cfg.equipmentId,cfg.pointId);
  const example=data.mode==='SYNTHETIC'||dev.device_id==='DEMO-01';
  const prev=await one(db.prepare(`SELECT captured,body FROM vibration_iot_packets WHERE device=? AND
      (stream_class IS NULL OR stream_class ${example?"='sample'":"NOT IN ('clock','sample')"}) AND captured<=?
      ORDER BY captured DESC,id DESC LIMIT 1`).bind(dev.id,new Date(Date.now()+30000).toISOString()));
  let gapAfter=null;
  if(prev){
    const last=JSON.parse(prev.body);
    if(captured<prev.captured) data.flags.push('out_of_order');
    if(Date.parse(captured)-Date.parse(prev.captured)>=cfg.period*2000) data.flags.push('gap');
    if(data.sequence!=null && last.sequence!=null && data.session===last.session && data.sequence>last.sequence+1){gapAfter=last.sequence;data.flags.push('sequence_gap');}
  }
  if(raw) data.spectrum=summarize(raw,data.wave,data.flags);
  const stream=inputClass(data,source,dev.device_id);
  // Use the threshold revision effective when the sensor captured the sample.
  let atCapture=cfg;
  if(captured<dev.updated_at){
    const version=await one(db.prepare(`SELECT detail FROM vibration_iot_log WHERE device=? AND action IN ('configure','register') AND at<=? ORDER BY at DESC LIMIT 1`).bind(dev.id,captured));
    atCapture=version?JSON.parse(version.detail):null;
    if(!atCapture?.period)atCapture=null;
  }
  const applicable=atCapture||cfg;
  const tags=alarms(data.values,applicable);
  if(data.spectrum && applicable.accelerationLimit!=null){
    for(const [axis,metric] of Object.entries(data.spectrum.axes)) if(metric.rms>=applicable.accelerationLimit) tags.push('welch.'+axis);
  }
  data.limits=limits(applicable);data.limitsAtCapture=!!atCapture;data.source=source;
  const live=stream==='live' && (atCapture || Math.abs(Date.now()-Date.parse(captured))<=cfg.period*2000);
  const state=intakeState(data,stream);
  data.referenceAlerts=live?[]:tags;
  const packetId=id(), received=iso();
  const key='vibration/iot/'+dev.workspace_id+'/'+dev.id+'/'+packetId+(raw?'.bin':'.json');
  // Persist the actual source before acknowledging. No overwrites on concurrent retries.
  const content=raw??JSON.stringify(input);
  check(raw || new TextEncoder().encode(content).length<=65536,'PAYLOAD_LIMIT',413);
  await env.BUCKET.put(key,content,{httpMetadata:{contentType:raw?'application/octet-stream':'application/json'}});
  const stmt=db.prepare(`INSERT INTO vibration_iot_packets
    (id,device,message_id,captured,received,kind,fingerprint,body,raw_key,alert,input_state,stream_class,seq_no,session_ref,gap_after)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS
      (SELECT 1 FROM vibration_iot_devices WHERE id=? AND token_hash=?)
    ON CONFLICT (device,message_id) DO NOTHING`)
    .bind(packetId,dev.id,message,captured,received,kind,fingerprint,JSON.stringify(data),key,
          live&&tags.length?JSON.stringify(tags):null,state,stream,data.sequence,data.session,gapAfter,dev.id,dev.token_hash);
  let saved;
  try{saved=await stmt.run();}
  catch(error){
    // An uncertain commit must not cause a recorded source to be deleted.
    const row=await lookup();
    if(row?.id===packetId) return duplicate(row);
    await env.BUCKET.delete(key);
    throw error;
  }
  if(!saved.meta.changes){
    await env.BUCKET.delete(key);
    const row=await lookup();
    check(row,'KEY_DISABLED',403);
    return duplicate(row);
  }
  return json({accepted:true,duplicate:false,id:packetId,inputId:packetId,measurementId:packetId,inputState:state,alerts:live?tags:[],flags:data.flags},201);
}
async function register(db,workspace,body){
  check(!('workspace_id' in body || 'tenant_id' in body || 'workspaceId' in body),'DEVICE_MISMATCH',403);
  const deviceId=identifier(body.deviceId),gateway=identifier(body.gatewayId);
  const cfg={...limits(body),equipmentId:text(body.equipmentId),pointId:text(body.pointId),
    equipment:text(body.equipment,220),point:text(body.point,220),name:text(body.name,100),
    sensorId:text(body.sensorId||deviceId,120),model:text(body.model||'HTTPS',100),
    firmware:body.firmware?text(body.firmware,100):null};
  const binding=await sensorBinding(db,workspace,cfg.equipmentId,cfg.pointId);
  cfg.equipment=[binding.equipment.code,binding.equipment.name].join(' · ');
  cfg.point=[binding.point.code,binding.point.name].join(' · ');
  cfg.binding=binding;
  const device=id(),key=newToken(),now=iso();
  const [result]=await db.batch([
    db.prepare(`INSERT INTO vibration_iot_devices (id,workspace_id,device_id,gateway_id,config,token_hash,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(workspace_id,device_id) DO NOTHING`)
      .bind(device,workspace,deviceId,gateway,JSON.stringify(cfg),await hashKey(key),now,now),
    db.prepare(`INSERT INTO vibration_iot_log (id,device,action,at,detail) SELECT ?,?,?,?,?
      WHERE EXISTS (SELECT 1 FROM vibration_iot_devices WHERE id=?)`)
      .bind(id(),device,'register',now,JSON.stringify({gateway,deviceId,...limits(cfg)}),device)
  ]);
  check(result.meta.changes,'DEVICE_EXISTS',409);
  return json({id:device,key},201);
}

async function manage(path,body,env,user) {
  const db=env.PROFILE_DB;
  const access=await workspaceAccess(env,user);
  const {workspaceId}=await workspaceProfile(user,access);
  const read=['list','history','source','inputs'].includes(path);
  check(read || access.roles.includes('operator'),'ACCESS_DENIED',403);
  if(path==='bind-point'){
    check(access.roles.includes('admin'),'ACCESS_DENIED',403);
    return json(await bindPoint(db,workspaceId,body));
  }
  if((path==='inputs'||path==='list') && access.roles.includes('operator')){
    await indexPreviousInputs(db,workspaceId);
  }
  if(path==='inputs')return json(await inputs(db,workspaceId,body));
  if(path==='register')return register(db,workspaceId,body);
  if(path==='list'){
    const devices=await all(db.prepare(`SELECT d.*,
      (SELECT max(received) FROM vibration_iot_packets p WHERE p.device=d.id) AS last_received,
      (SELECT body FROM vibration_iot_packets p WHERE p.device=d.id ORDER BY received DESC,id DESC LIMIT 1) AS last_body,
      (SELECT body FROM vibration_iot_packets p WHERE p.device=d.id AND (stream_class IS NULL OR stream_class<>'clock') ORDER BY CASE WHEN stream_class='sample' THEN 1 ELSE 0 END, captured DESC,id DESC LIMIT 1) AS measured_body,
      (SELECT captured FROM vibration_iot_packets p WHERE p.device=d.id AND (stream_class IS NULL OR stream_class<>'clock') ORDER BY CASE WHEN stream_class='sample' THEN 1 ELSE 0 END, captured DESC,id DESC LIMIT 1) AS last_measured,
      (SELECT body FROM vibration_iot_packets p WHERE p.device=d.id AND p.kind='trend' AND (stream_class IS NULL OR stream_class<>'clock') ORDER BY CASE WHEN stream_class='sample' THEN 1 ELSE 0 END,captured DESC,id DESC LIMIT 1) AS trend_body,
      (SELECT captured FROM vibration_iot_packets p WHERE p.device=d.id AND p.kind='trend' AND (stream_class IS NULL OR stream_class<>'clock') ORDER BY CASE WHEN stream_class='sample' THEN 1 ELSE 0 END,captured DESC,id DESC LIMIT 1) AS trend_at,
      (SELECT count(*) FROM vibration_iot_packets p WHERE p.device=d.id AND p.alert IS NOT NULL AND p.acknowledged IS NULL AND p.stream_class='live') AS open_alerts
      FROM vibration_iot_devices d WHERE d.workspace_id=? ORDER BY d.created_at DESC`).bind(workspaceId));
    return json({devices:devices.map(deviceView),now:iso(),privateSite:!!env.PRIVATE_PILOT});
  }
  const dev=await one(db.prepare('SELECT * FROM vibration_iot_devices WHERE workspace_id=? AND id=?').bind(workspaceId,identifier(body.id)));
  check(dev,'NOT_FOUND',404);
  if(path==='history'){
    const cursor=body.before;
    const args=[dev.id];
    let filter='';
    if(body.packetId){
      filter+=' AND p.id=?';
      args.push(identifier(body.packetId));
    }
    if(body.unread===true)filter+=" AND p.alert IS NOT NULL AND p.acknowledged IS NULL AND p.stream_class='live'";
    if(cursor){
      filter+=' AND (p.captured < ? OR (p.captured=? AND p.id<?))';
      args.push(text(cursor.captured,40),cursor.captured,identifier(cursor.id));
    }
    const packets=await all(db.prepare('SELECT '+packetFields+' FROM vibration_iot_packets p WHERE p.device=?'+filter+' ORDER BY p.captured DESC,p.id DESC LIMIT 121').bind(...args));
    const events=await all(db.prepare('SELECT action,at,detail FROM vibration_iot_log WHERE device=? ORDER BY at DESC LIMIT 12').bind(dev.id));
    return json({packets:packets.slice(0,120).map(p=>packetView({...p,device_id:dev.device_id})),more:packets.length>120,
      events:events.map(e=>({...e,detail:JSON.parse(e.detail)}))});
  }
  if(path==='source' || path==='ack'){
    const p=await one(db.prepare('SELECT * FROM vibration_iot_packets WHERE device=? AND id=?').bind(dev.id,identifier(body.packetId)));
    check(p,'NOT_FOUND',404);
    if(path==='source'){
      const file=await env.BUCKET.get(p.raw_key);
      check(file,'SOURCE_MISSING',404);
      const binary=p.kind==='waveform';
      return new Response(file.body,{headers:{...noStore,'Content-Type':binary?'application/octet-stream':'application/json',
        'Content-Disposition':'attachment; filename="iot-'+p.id+(binary?'.bin':'.json')+'"'}});
    }
    check(p.alert && p.stream_class==='live','NO_ALERT');
    const at=iso();
    await db.batch([
      db.prepare(`INSERT INTO vibration_iot_log (id,device,action,at,detail)
        SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM vibration_iot_packets WHERE id=? AND device=? AND acknowledged IS NULL)
        ON CONFLICT(id) DO NOTHING`).bind('ack-'+p.id,dev.id,'ack',at,JSON.stringify({packetId:p.id}),p.id,dev.id),
      db.prepare('UPDATE vibration_iot_packets SET acknowledged=? WHERE id=? AND device=? AND acknowledged IS NULL')
        .bind(at,p.id,dev.id)
    ]);
    return json({ok:true});
  }
  if(path==='replay'||path==='relay'){
    check(dev.token_hash,'KEY_DISABLED',403);
    try { return await ingest(env,dev,body.packet,path); }
    catch (error) {
      if(error.status>=400 && error.status<500) await Promise.resolve().then(()=>log(db,dev.id,'rejected',{code:error.code}).run()).catch(()=>{});
      throw error;
    }
  }
  check(['rotate','disable','configure'].includes(path),'NOT_FOUND',404);
  const key=path==='rotate'?newToken():null;
  const cfg=path==='configure'?{...JSON.parse(dev.config),...limits(body)}:null;
  await db.batch([
    cfg ? db.prepare('UPDATE vibration_iot_devices SET config=?,updated_at=? WHERE id=? AND workspace_id=?').bind(JSON.stringify(cfg),iso(),dev.id,workspaceId)
        : db.prepare('UPDATE vibration_iot_devices SET token_hash=?,updated_at=? WHERE id=? AND workspace_id=?').bind(key?await hashKey(key):null,iso(),dev.id,workspaceId),
    log(db,dev.id,path,cfg?limits(cfg):{}),
  ]);
  return json({ok:true,key});
}

export async function iotRequest(request,env,user) {
  const url=new URL(request.url),action=url.pathname.split('/').pop();
  const external=url.pathname==='/api/iot/v1/uplinks';
  let dev;
  try{
    check(request.method==='POST','METHOD_NOT_ALLOWED',405);
    if(external){
      const auth=request.headers.get('authorization')||'';
      check(/^Bearer viot_[a-f0-9]{64}$/.test(auth),'DEVICE_AUTH',401);
      dev=await one(env.PROFILE_DB.prepare('SELECT * FROM vibration_iot_devices WHERE token_hash=?').bind(await hashKey(auth.slice(7))));
      check(dev,'DEVICE_AUTH',401);
      return await ingest(env,dev,await readPacket(request,4500000));
    }
    check(user && request.headers.get('origin')===url.origin,'ACCESS_DENIED',403);
    check(url.pathname==='/api/iot/'+action,'NOT_FOUND',404);
    return await manage(action,await readPacket(request,['replay','relay'].includes(action)?4500000:8192),env,user);
  }catch(e){
    const known=Number.isInteger(e.status) && e.status>=400 && e.status<500 && /^[A-Z_]+$/.test(e.code);
    if(dev && known) await Promise.resolve().then(()=>log(env.PROFILE_DB,dev.id,'rejected',{code:e.code}).run()).catch(()=>{});
    return json({code:known?e.code:'IOT_UNAVAILABLE'},known?e.status:503);
  }
}
