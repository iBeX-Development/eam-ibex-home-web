export const axes = ['X','Y','Z'];
export const stages = ['iot','input','quality','measurements','analysis'];
export const filters = ['organization','site','area','category','equipment','point','sensor'];

export function validAxes(channels) {
  if (!Array.isArray(channels) || !channels.length || new Set(channels).size !== channels.length ||
      channels.some(a=>!axes.includes(a))) throw Error('AXIS_INVALID');
  return axes.filter(a=>channels.includes(a));
}

export function usable(row) {
  return !!row && row.kind==='waveform' && ['valid','limited'].includes(row.status) && Number.isFinite(row.fs) &&
    row.fs>0 && Number.isInteger(row.frames) && row.frames>=16 && !!row.unit;
}

export function matching(devices,query,values,end=filters.length) {
  const term=query.trim().toLowerCase();
  return devices.filter(d=>filters.slice(0,end).every(k=>!values[k]||d[k]===values[k]) &&
    (!term||[d.code,d.name,d.gateway,...filters.map(k=>d[k])].join(' ').toLowerCase().includes(term)));
}

// Keep only the beginning of the signal for the preview. Analysis always receives the full capture.
export function previewData(buffer,w) {
  const integer=w.format==='i16le', bytes=integer?2:4;
  if ((!integer && w.format!=='f32le') || buffer.byteLength!==3*bytes*w.frames) throw Error('WAVE_LENGTH');
  const view=new DataView(buffer);
  return axes.map((_,a)=>Float64Array.from({length:Math.min(2048,w.frames)},(_,i)=>{
    const offset=(3*i+a)*bytes;
    const x=w.gain*(integer?view.getInt16(offset,true):view.getFloat32(offset,true));
    if(!Number.isFinite(x))throw Error('WAVE_INVALID');
    return x;
  }));
}

export function plot(samples,selected) {
  if(!samples?.length || !selected.length)return [];
  const columns=axes.map((axis,i)=>({axis,i,values:samples[i]})).filter(row=>selected.includes(row.axis));
  const scale=Math.max(...columns.map(({values})=>Math.max(...values.map(Math.abs))))||1;
  return columns.map(({axis,i,values})=>({axis,i,points:Array.from(values,(v,j)=>
    (j*500/(values.length-1)).toFixed(2)+','+(40-v*37/scale).toFixed(2)).join(' ')}));
}
