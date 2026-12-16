// Device ingest and authenticated offline replay share the same contract.
// A decoded UG56 envelope may also carry the original LoRa frame for traceability.
import { timestamp, canonicalJson } from '../src/preview/input-validation.js';
import { fftAmplitude, welchDensity } from '../src/preview/dsp.js';

export function check(value, code = 'INVALID_PACKET', status = 422) {
  if (!value) throw Object.assign(new Error(code), { code, status });
}
export const object = v => v && typeof v === 'object' && !Array.isArray(v);
export const bytesToHex = data => Array.from(new Uint8Array(data), b => b.toString(16).padStart(2,'0')).join('');
export async function digest(value) {
  return bytesToHex(await crypto.subtle.digest('SHA-256', typeof value === 'string' ? new TextEncoder().encode(value) : value));
}
export function text(value, max = 128) {
  check(typeof value === 'string' && value.trim().length && value.trim().length <= max && !/[\x00-\x1F]/.test(value), 'FIELD_INVALID');
  return value.trim();
}
export function identifier(s) {
  check(typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,119}$/.test(s), 'ID_INVALID');
  return s;
}
export function numeric(v, low, high, code = 'UNIT_RANGE') {
  check(Number.isFinite(v) && v >= low && v <= high, code);
  return v;
}
export function limits(body) {
  return {
    period: numeric(Number.isSafeInteger(body.period) ? body.period : NaN, 1, 604800),
    velocityLimit: body.velocityLimit == null ? null : numeric(body.velocityLimit, .000001, 1e6),
    temperatureLimit: body.temperatureLimit == null ? null : numeric(body.temperatureLimit, -273.15, 2500),
    accelerationLimit: body.accelerationLimit == null ? null : numeric(body.accelerationLimit, .000001, 1e8),
  };
}
export const axes = ['x','y','z'];
function vector(v) {
  check(object(v) && Object.keys(v).length && Object.keys(v).every(k => axes.includes(k)), 'XYZ_INVALID');
  return Object.fromEntries(Object.entries(v).map(([k,n]) => [k,numeric(n,0,1e8)]));
}
function decode(input) {
  check(object(input));
  if (!input.devEUI && !input.devEui) return input;
  const decoded = input.object ?? input.decoded ?? input.decoded_payload;
  check(object(decoded), 'CODEC_REQUIRED');
  const device_id = input.devEUI ?? input.devEui;
  if (decoded.device_id) check(decoded.device_id === device_id, 'DEVICE_MISMATCH',403);
  return {...decoded, device_id, sequence: decoded.sequence ?? input.fCnt ?? input.fCntUp,
    gateway_id: input.gateway_id ?? decoded.gateway_id,
    measured_at: decoded.measured_at ?? input.measured_at };
}

export async function normalize(input, dev, now) {
  const p = decode(input);
  check(!('tenant_id' in input || 'workspace_id' in input || 'tenant_id' in p || 'workspace_id' in p), 'DEVICE_MISMATCH',403);
  check(p.device_id === dev.device_id && (p.gateway_id == null || p.gateway_id === dev.gateway_id), 'DEVICE_MISMATCH',403);
  check(p.schema_version == null || p.schema_version === 1,'SCHEMA_INVALID');
  const message = identifier(p.message_id);
  const ms = timestamp(p.measured_at);
  check(Number.isFinite(ms) && /(?:Z|[+-]\d{2}:\d{2})$/i.test(p.measured_at) && ms >= 0 && ms <= now+300000,'CLOCK_INVALID');
  const captured = new Date(ms).toISOString();
  const config = JSON.parse(dev.config);
  const kind = p.kind ?? 'trend';
  check(['trend','waveform'].includes(kind) && (kind === 'waveform') === (p.waveform != null),'TYPE_INVALID');
  const flags = [];
  if (now-ms > 2*config.period*1000) flags.push('late');
  if (ms>now+30000) flags.push('clock');
  if (p.quality === 'invalid' || p.quality === 'bad') check(false,'BAD_QUALITY');
  check(p.quality == null || ['good','unverified','limited'].includes(p.quality),'BAD_QUALITY');
  if (p.quality!=='good') flags.push('unverified');
  const values = {};
  if (p.velocity_rms_mm_s != null) values.velocity = vector(p.velocity_rms_mm_s);
  if (p.acceleration_rms_m_s2 != null) values.acceleration = vector(p.acceleration_rms_m_s2);
  if (p.acceleration_peak_m_s2 != null) values.peak = vector(p.acceleration_peak_m_s2);
  if (p.temperature_c != null) values.temperature = numeric(p.temperature_c,-273.15,2500);
  if (p.rpm != null) values.rpm = numeric(p.rpm,0,1e7);
  if (p.sequence!=null) check(Number.isSafeInteger(p.sequence) && p.sequence>=0,'SEQUENCE_INVALID');
  if (kind==='trend') check(Object.keys(values).length,'NO_VALUES');
  const origin = p.session_id==null ? '' : identifier(p.session_id);
  // Canonicalize only the declared input. Receipt time and alarm settings are not part of packet identity.
  const { waveform, ...rest } = p;
  let raw=null, meta=null;
  if (waveform) {
    check(object(waveform),'WAVE_INVALID');
    const { data_base64, format, frames, unit, gain, fs_hz, sha256 } = waveform;
    check(['i16le','f32le'].includes(format) && ['g','m/s²','m/s^2'].includes(unit), 'WAVE_UNIT');
    check(Number.isInteger(frames) && frames>=16 && frames<=262144, 'WAVE_LENGTH');
    numeric(fs_hz, .05, 1e6, 'WAVE_RATE');
    numeric(gain, 1e-12, 1e8,'WAVE_GAIN');
    check(typeof data_base64==='string' && data_base64.length === frames*(format==='i16le'?8:16),'WAVE_LENGTH');
    try {
      const bytes=atob(data_base64);
      raw=new Uint8Array(bytes.length);
      for(let i=0;i<bytes.length;i++) raw[i]=bytes.charCodeAt(i);
    }
    catch { check(false,'WAVE_LENGTH'); }
    check(raw.length===frames*(format==='i16le'?6:12),'WAVE_LENGTH');
    check(typeof sha256==='string' && /^[a-f0-9]{64}$/.test(sha256) && await digest(raw)===sha256,'CHECKSUM');
    meta={format,frames,unit,gain,fs_hz,sha256};
  }
  const data={ values, flags, quality:p.quality??'unverified', session:origin, sequence:p.sequence??null,
    rpmSource:p.rpm==null?null:(p.rpm_source?text(p.rpm_source,100):'device'),
    mode: p.operating_mode == null ? null : text(p.operating_mode,80),
    load: p.load == null ? null : text(p.load,80),
    eventId:p.event_id == null ? null : identifier(p.event_id),
    phase:p.phase==null ? null : text(p.phase,10),
    calibration:p.calibration_ref == null ? null : text(p.calibration_ref),
    band:p.band_hz??null, wave:meta };
  check(!data.phase || (data.eventId && ['pre','trigger','post'].includes(data.phase)), 'EVENT_INVALID');
  if (data.band!=null) check(Array.isArray(data.band) && data.band.length===2 && data.band.every(v=>Number.isFinite(v) && v>=0) && data.band[1]>data.band[0],'BAND_INVALID');
  const identity = origin ? origin+'/'+message : message;
  // Omitted and explicit matching gateway IDs identify the same reading. Accept both old hashes on retries.
  const canonical={...rest, measured_at:captured, waveform:meta};
  delete canonical.gateway_id;
  const fingerprint=await digest(canonicalJson(canonical));
  const gatewayFingerprint=await digest(canonicalJson({...canonical, gateway_id:dev.gateway_id}));
  return {data, raw, captured, kind, message:identity, fingerprint, gatewayFingerprint};
}

// Same Hann FFT and Welch PSD implementations as the interactive analysis.
export function summarize(raw, meta, flags) {
  const { frames, format, gain, fs_hz, unit }=meta;
  const view=new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
  const factor=gain*(unit==='g'?9.80665:1);
  const results={};
  for(const [axis,k] of axes.map((key,i)=>[key,i])){
    const signal=new Float64Array(frames);
    let low=Infinity, high=-Infinity, saturated=0;
    for(let i=0;i<frames;i++){
      const offset=i*3+k;
      const v=format==='i16le'?view.getInt16(offset*2,true):view.getFloat32(offset*4,true);
      if(format==='i16le' && (v===32767||v===-32768)) saturated++;
      const a=signal[i]=numeric(v*factor,-1e9,1e9,'WAVE_INVALID');
      low=Math.min(a,low); high=Math.max(a,high);
    }
    if(high===low&&!flags.includes('constant')) flags.push('constant');
    if(saturated&&!flags.includes('clipped')) flags.push('clipped');
    const fft=fftAmplitude(signal,fs_hz);
    let bin=1;
    for(let i=2;i<fft.values.length;i++) if(fft.values[i]>fft.values[bin]) bin=i;
    const psd=welchDensity(signal,fs_hz);
    results[axis]={ hz:high===low ? null : bin*fft.step, amplitude:fft.values[bin],
      rms:Math.sqrt(psd.values.reduce((a,b)=>a+b,0)*psd.step) };
  }
  return { profile:'hann-welch-v1', axes:results };
}

export function alarms(values,config) {
  const tags=[];
  for(const key of ['velocity','acceleration']) for(const a of axes) {
    const limit=config[key+'Limit'];
    if(limit!=null && values[key]?.[a]>=limit) tags.push(key+'.'+a);
  }
  if (config.temperatureLimit!=null && values.temperature!=null && values.temperature>=config.temperatureLimit) tags.push('temperature');
  return tags;
}
