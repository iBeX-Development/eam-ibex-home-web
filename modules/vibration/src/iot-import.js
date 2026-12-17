// Bind an immutable server capture to a local measurement and retain its evidence IDs.
export async function verifyWave(p,buffer) {
  const w=p.wave;
  if(!w) throw new Error('WAVE_REQUIRED');
  const hash=await crypto.subtle.digest('SHA-256',buffer);
  if(Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')!==w.sha256) throw new Error('CHECKSUM');
}
export async function captureForm(device,p,buffer) {
  await verifyWave(p,buffer);
  const w=p.wave;
  const channels=['X','Y','Z'].map((axis,column)=>({column,name:axis,axis,
    unit:w.unit==='m/s^2'?'m/s²':w.unit,gain:w.gain,offset:0}));
  const manifest={
    kind:'waveform',format:'bin',layout:'csv_simple',sheet:'Signal',xMode:'implicit',
    timeUnit:'s',timeColumn:null,declaredRateHz:w.fs_hz,channels,
    raw:{type:w.format.slice(0,3),endian:'little',frames:w.frames,sampleRateHz:w.fs_hz,channels},
    calibrationRef:p.calibration||('IoT gain '+w.gain+' · unverified'),
    sensorId:device.sensorId, rpm:p.values.rpm>0?p.values.rpm:null,
    sourcePath:'IoT/'+device.id+'/'+p.id+'.bin',
    provenance:{specimenId:device.deviceId,trajectoryId:p.eventId||p.id},
    iot:{registration:device.id,synthetic:p.mode==='SYNTHETIC'||device.deviceId==='DEMO-01',packetId:p.id,deviceId:device.deviceId,gatewayId:device.gatewayId,
      measuredRpm:p.values.rpm??null,band:p.band??null,stream:p.stream,receivedFlags:p.receivedFlags??p.flags,
      messageId:p.messageId,source:p.source,eventId:p.eventId,phase:p.phase,flags:p.flags,rpmSource:p.rpmSource}
  };
  const form=new FormData();
  form.set('file',new File([buffer],'IoT-'+p.id+'.bin'));
  form.set('manifest',JSON.stringify(manifest));
  form.set('session',JSON.stringify({pointId:device.pointId,key:'iot-'+p.id,
    measurement:{name:('IoT · '+device.name+' · '+(p.eventId||p.id)).slice(0,160),
      measuredAt:p.captured,operatingMode:p.mode||'unknown',loadCondition:p.load||null,rpm:null}}));
  return form;
}
