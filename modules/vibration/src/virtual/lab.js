import { analyzeSignals } from '../preview/dsp.js';
import { classes, extract, sampleWindows, train, predict } from '../research/field-models.js';
import { axes, rate, size, validate, wave } from './plant.js';

export function analyze(c, baseline) {
  if(validate(c)!=='ok')throw Error('quality');
  const time=Float64Array.from({length:size},(_,i)=>i/rate);
  const channels=axes.map((channelId,i)=>({channelId, rate, time, unit:'m/s²', rpm:c.rpm, harmonics:true, values:wave(c,i)}));
  if(channels.some(row=>row.values.length!==size||row.values.every(x=>x===0)||!row.values.every(Number.isFinite)))throw Error('signal');
  const result=analyzeSignals(channels,['fft','psd','waveform'],[[10,1000]],'hann-welch-v1');
  if(c.fault!=='healthy'){
    const healthy=baseline??{...c,fault:'healthy'};
    const clean=analyzeSignals([{...channels[0],values:wave(healthy)}],['fft','psd','waveform'],[[10,1000]]);
    result.baseline=clean.series;
  }
  return result;
}
export async function fit(c) {
  const rows=[];
  for(const [j,label] of Object.keys(classes).entries()) for(let n=0;n<8;n++){
    const seed=900000+j*10+n, source='SIM-'+seed;
    const cfg={...c,fault:label,seed,rpm:Math.round(c.rpm*(.97+.008*n)),level:35+8*n,load:Math.min(100,Math.max(10,c.load-14+n*4))};
    // Match the evaluation clock. Eight contiguous windows would only cover
    // 0.32 s while the prediction uses eight windows spread over five seconds.
    const x=wave(cfg);
    rows.push({label,source,group:source,axis:'X',reference:'Virtual',unit:'m/s²',hz:rate,...await extract(sampleWindows(x),rate)});
  }
  return train(rows);
}
export async function classify(c, trained, algorithm) {
  if(!Object.hasOwn(classes,c.fault)||validate(c)!=='ok')return null;
  const model=trained.models.find(m=>m.id===algorithm);
  const {features}=await extract(sampleWindows(wave(c)),rate);
  const scores=predict(model,features);
  return trained.split.labels.map((label,i)=>({label,value:scores[i]})).sort((a,b)=>b.value-a.value);
}
