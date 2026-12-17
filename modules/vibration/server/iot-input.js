// One accepted packet is one durable input. The two views use the same identifier and raw object.
import { catalog, points } from '../src/measurement-points.js';
import {check, identifier, text, object} from './iot-codec.js';

const first=async statement=>(await statement.all()).results[0];
const seeds=new Map(points.map(p=>[p.id,{point:p,equipment:catalog.find(a=>a.id===p.equipmentId)}]));

export async function bindPoint(db,workspace,body) {
  const a=body.equipment, p=body.point;
  check(object(a)&&object(p)&&p.equipmentId===a.id,'POINT_MISMATCH');
  const equipmentId=identifier(a.id),pointId=identifier(p.id);
  check(!seeds.has(pointId),'POINT_MISMATCH');
  const named=o=>({id:o.id,code:text(o.code,40),name:text(o.name,120)});
  const equipment=catalog.find(e=>e.id===equipmentId) || {...named(a),
    manufacturer:a.manufacturer===''?'':text(a.manufacturer,100),model:a.model===''?'':text(a.model,100),
    category:text(a.category,100),categoryCode:text(a.categoryCode,100)};
  const point={...named(p),equipmentId,axis:text(p.axis,40),shaftName:text(p.shaftName,100),
    shaftId:text(p.shaftId,280),sensorLabel:p.sensorLabel?text(p.sensorLabel,120):''};
  const binding=JSON.stringify({point,equipment});
  await db.prepare(`INSERT INTO vibration_iot_points (id,workspace_id,equipment_id,point_id,binding,created_at)
    VALUES(?,?,?,?,?,?) ON CONFLICT (workspace_id,point_id) DO NOTHING`)
    .bind(crypto.randomUUID(),workspace,equipmentId,pointId,binding,new Date().toISOString()).run();
  const saved=await sensorBinding(db,workspace,equipmentId,pointId);
  check(JSON.stringify(saved)===binding,'POINT_MISMATCH',409);
  return saved;
}

export async function sensorBinding(db,workspace,equipmentId,pointId) {
  let binding=seeds.get(pointId);
  if(!binding){
    const row=await first(db.prepare('SELECT binding FROM vibration_iot_points WHERE workspace_id=? AND point_id=?')
      .bind(workspace,pointId));
    if(row)binding=JSON.parse(row.binding);
  }
  check(binding && binding.point.equipmentId===equipmentId && binding.equipment.id===equipmentId,'POINT_MISMATCH',422);
  return binding;
}

export function inputClass(data,source,deviceId) {
  if(data.flags.includes('clock'))return 'clock';
  if(data.mode==='SYNTHETIC'||deviceId==='DEMO-01')return 'sample';
  if(source==='replay'||data.flags.some(f=>f==='late'||f==='out_of_order'))return 'history';
  if(data.flags.some(f=>['unverified','constant','clipped'].includes(f)))return 'review';
  return 'live';
}

export function intakeState(body,stream,flags=body.flags){
  if(stream==='clock')return 'review';
  if(flags.length||stream==='sample'||(body.wave&&!body.calibration))return 'limited';
  return 'valid';
}

// Populate only the new metadata of pre-upgrade packets, in a bounded, retryable
// workspace batch. No source payloads, original alerts or acknowledgements change.
export async function indexPreviousInputs(db,workspace) {
  const rows=(await db.prepare(`SELECT p.id,p.body,d.device_id FROM vibration_iot_packets p
    INNER JOIN vibration_iot_devices d ON p.device=d.id
    WHERE d.workspace_id=? AND p.stream_class IS NULL
    ORDER BY p.received DESC,p.id DESC LIMIT 32`).bind(workspace).all()).results;
  if(!rows.length)return 0;
  await db.batch(rows.map(row=>{
    const body=JSON.parse(row.body);
    const stream=inputClass(body,body.source,row.device_id);
    return db.prepare(`UPDATE vibration_iot_packets
      SET input_state=?,stream_class=?,seq_no=?,session_ref=?
      WHERE id=? AND stream_class IS NULL AND device IN
        (SELECT id FROM vibration_iot_devices WHERE workspace_id=?)`)
      .bind(intakeState(body,stream),stream,body.sequence??null,body.session??'',row.id,workspace);
  }));
  return rows.length;
}

// Keep the original packet immutable. Resolve repaired sequence gaps against the same sensor and session.
export const packetFields=`p.*, CASE WHEN p.gap_after IS NOT NULL THEN
  (SELECT COUNT(DISTINCT x.seq_no) FROM vibration_iot_packets x WHERE x.device=p.device AND x.session_ref=p.session_ref
    AND x.seq_no>p.gap_after AND x.seq_no<p.seq_no) ELSE 0 END AS recovered`;

export function packetView(p){
  const body=JSON.parse(p.body);
  const stream=p.stream_class || inputClass(body,body.source,p.device_id);
  const receivedFlags=body.flags;
  const resolved=p.gap_after!=null && Number(p.recovered)>=Number(p.seq_no)-Number(p.gap_after)-1;
  const flags=resolved?receivedFlags.filter(f=>f!=='sequence_gap'):receivedFlags;
  const alert=JSON.parse(p.alert||'[]');
  const quality=intakeState(body,stream,flags);
  return {...body,id:p.id,device:p.device,messageId:p.message_id,captured:p.captured,received:p.received,kind:p.kind,
    flags,receivedFlags,resolved,inputState:p.input_state==='review'?'review':quality,
    stream,alert:stream==='live'?alert:[],referenceAlerts:body.referenceAlerts??(stream==='live'?[]:alert),
    acknowledged:p.acknowledged,
    measurementId:p.id,channels:p.kind==='waveform'?['X','Y','Z']:[]};
}

export async function inputs(db,workspace,body){
  const args=[workspace],where=['d.workspace_id=?'];
  if(body.device){where.push('p.device=?');args.push(identifier(body.device));}
  // Narrow the existing workspace query before counting or paginating.
  if(body.devices!==undefined){
    check(Array.isArray(body.devices)&&body.devices.length>0&&body.devices.length<=60,'DEVICE_MISMATCH');
    where.push('p.device IN ('+body.devices.map(()=>'?').join(',')+')');
    args.push(...body.devices.map(id=>identifier(id)));
  }
  if(body.since!==undefined){
    const ms=Date.parse(text(body.since,40));
    check(Number.isFinite(ms),'CLOCK_INVALID');
    where.push('p.captured>=?');args.push(new Date(ms).toISOString());
  }
  if(body.kind){check(['trend','waveform'].includes(body.kind),'TYPE_INVALID');where.push('p.kind=?');args.push(body.kind);}
  const from=' FROM vibration_iot_packets p INNER JOIN vibration_iot_devices d ON p.device=d.id WHERE ';
  const base=from+where.join(' AND ');
  const counts=await first(db.prepare(`SELECT count(*) AS total,count(CASE WHEN p.kind='waveform' THEN 1 END) AS waves`+base).bind(...args));
  if(body.countOnly===true)return {total:Number(counts.total),waves:Number(counts.waves)};
  let filter='';
  if(body.before){
    const t=text(body.before.received,40);
    filter=' AND (p.received<? OR (p.received=? AND p.id<?))';
    args.push(t,t,identifier(body.before.id));
  }
  const rows=(await db.prepare('SELECT '+packetFields+', d.device_id,d.gateway_id,d.config'+base+filter+
    ' ORDER BY p.received DESC,p.id DESC LIMIT 41').bind(...args).all()).results;
  const items=rows.slice(0,40).map(r=>({packet:packetView(r),sensor:{...JSON.parse(r.config),id:r.device,deviceId:r.device_id,gatewayId:r.gateway_id}}));
  const tail=items.at(-1)?.packet;
  return {items,total:Number(counts.total),waves:Number(counts.waves),next:rows.length>40?{received:tail.received,id:tail.id}:null};
}
