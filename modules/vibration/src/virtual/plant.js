// All quantities describe a teaching scenario, independent of catalogue ratings.
import { miningGroups } from '../preview/mining/catalogue.js';

export const groups = miningGroups;
export const counts = { EXC:4, TRK:12, LDR:4, CRS:3, MIL:3, SCR:4, CNV:8, MOT:20, GEN:4, GRB:10, CMP:4, HPU:8 };
const drives = { EXC:1800, TRK:1500, LDR:1750, CRS:750, MIL:990, SCR:900, CNV:1480, MOT:1480, GEN:1500, GRB:990, CMP:2980, HPU:1450 };
export const areas = [
  ['Ил уурхай','Open pit'], ['Бутлах хэсэг','Crushing'], ['Баяжуулах үйлдвэр','Concentrator'], ['Тээврийн шугам','Conveying'],
];
export const axes = ['X','Y','Z'];
export const rate = 25600, size = 5 * rate;
export const conditions = {
  healthy:['Хэвийн','Healthy'], imbalance:['Тэнцвэргүйдэл','Imbalance'], misalignment:['Тэнхлэгийн зөрүү','Misalignment'],
  looseness:['Механик сулрал','Mechanical looseness'], outer:['Гадна цагираг · BPFO','Outer ring · BPFO'],
  inner:['Дотор цагираг · BPFI','Inner ring · BPFI'], ball:['Өнхрөх биет · BSF','Rolling element · BSF'],
  cage:['Тусгаарлагч · FTF','Cage · FTF'], gear:['Арааны элэгдэл','Gear wear'], resonance:['Резонанс','Resonance'],
  cavitation:['Кавитаци','Cavitation'], sensor:['Мэдрэгчийн доголдол','Sensor fault'],
};
export const signs = {
  healthy:['Эргэлтийн үндсэн давтамж давамгайлна. Хэвийн үеийг харьцуулах суурь болгоно.','Shaft speed dominates. Use this record as a baseline.'],
  imbalance:['Радиаль X, Y чиглэлд 1× оргил өснө. Ижил хурдтай хэвийн дохиотой харьцуул.','Compare the radial 1× peak with a healthy run at the same speed.'],
  misalignment:['Тэнхлэгийн дагуух Z сувгийн 2× оргилыг X, Y сувагтай харьцуул.','Compare axial 2× on Z with radial X and Y.'],
  looseness:['1×-ээс 6× хүртэлх эргэлтийн гармоникуудыг ажигла.','Look for shaft harmonics from 1× through 6×.'],
  outer:['BPFO орчим давтагдах цохилт ба түүний гармоникуудыг ажигла.','Look for impacts repeating near BPFO and its harmonics.'],
  inner:['BPFI оргилын хоёр талд 1× зайтай зурвасуудыг хай.','Look for sidebands separated by shaft speed around BPFI.'],
  ball:['BSF, 2×BSF ба тусгаарлагчийн давтамжаар өөрчлөгдөх цохилтыг харьцуул.','Compare BSF and twice BSF with cage-modulated impacts.'],
  cage:['Эргэлтээс бага FTF давтамж дээрх оргилыг шалга.','Check the FTF peak below shaft speed.'],
  gear:['23 шүдтэй арааны 23× оргилын хоёр талд 1× зайтай зурвас үүснэ. 0–2,000 Hz мужийг сонго.','Use 0–2,000 Hz to inspect 1× sidebands around the 23-tooth gear mesh.'],
  resonance:['Эргэлтийг 1,800 RPM орчим өөрчилж 30 Hz-д ойртоход далайц хэрхэн өсөхийг хар.','Sweep speed around 1,800 RPM and observe the rise in amplitude near 30 Hz.'],
  cavitation:['Бүтэн мужид өргөн зурвасын шуугиан, долгионд санамсаргүй цохилт нэмэгдэнэ.','Inspect broadband noise and random bursts in the full spectrum and waveform.'],
  sensor:['Z суваг тасарсан тул чанарын шалгалт зогсоно. Хэвийн төлөв сонгож дахин хэмж.','The Z channel is flat. Restore healthy operation and retake the measurement.'],
};
export const bearings = [
  {code:'V-B08', balls:8, ratio:.24}, {code:'V-B09', balls:9, ratio:.205}, {code:'V-B12', balls:12, ratio:.16},
];
export function frequencies(rpm, index = 0) {
  const {balls,ratio:r} = bearings[index], hz = rpm / 60;
  return { '1×':hz, '2×':2*hz, FTF:hz*(1-r)/2, BPFO:hz*balls*(1-r)/2, BPFI:hz*balls*(1+r)/2,
    BSF:hz*(1-r*r)/(2*r), BDF:hz*(1-r*r)/r, GMF:23*hz };
}
export function fleet() {
  const assets=[];
  for(const [group,count] of Object.entries(counts)) for(let j=0;j<count;j++) {
    const first=group==='MOT' && !j;
    assets.push({ id:'V-'+group+'-'+String(j+1).padStart(2,'0'), group, index:j,
      name:first?['Конвейрын хөтлүүрийн хөдөлгүүр','Conveyor drive motor']:null,
      area:first?3:['EXC','TRK','LDR'].includes(group)?0:['SCR','CRS'].includes(group)?1:group==='CNV'?3:2,
      rpm:drives[group], kw:first?315:[132,250,400,500][j%4], bearing:j%3, linked:true });
  }
  return assets;
}
export const defaults = () => ({ id:'V-MOT-01', rpm:1480, load:75, fault:'healthy', level:65, bearing:0, seed:42 });
export const temperature = c => 24 + .4*c.load + (c.fault==='healthy'||c.fault==='sensor'?0:c.level*.16);
export function wave(c, a = 0, length = size) {
  const out = new Float64Array(length);
  if(c.fault==='sensor' && a===2) return out;
  const f=frequencies(c.rpm,c.bearing), hz=f['1×'], tau=Math.PI*2;
  const hitHz=({outer:f.BPFO,inner:f.BPFI,ball:f.BSF,cage:f.FTF})[c.fault];
  const radial=[1,.81,.32][a], gain=c.level/100, load=.55+.006*c.load;
  let state=(c.seed*17 + a*2357 + 37)>>>0;
  const random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296-.5);
  const response=1/Math.hypot(1-(hz/30)**2,.12*hz/30);
  for(let i=0;i<length;i++){
    const t=i/rate, w=tau*hz*t, p=w+a*1.4;
    const base=(.5*radial*Math.sin(p)+.095*Math.sin(2*p)+.12*random());
    let fault=0;
    switch(c.fault){
      case 'imbalance': fault=6*radial*Math.sin(p);break;
      case 'misalignment': fault=(a===2?7:3.6)*Math.sin(2*p)+1.2*Math.sin(p);break;
      case 'looseness': for(let h=1;h<=6;h++)fault+=3.3*Math.sin(h*p)/Math.sqrt(h);break;
      case 'gear': fault=4*(1+.75*Math.sin(w))*Math.sin(23*w+a);break;
      case 'resonance': fault=radial*response*Math.sin(p);break;
      case 'cavitation': fault=13*random()*(1+4*(random()>.49));break;
      default: if(hitHz){
        const age=t% (1/hitHz), phase=tau*hitHz*t;
        const mod=c.fault==='inner'?1+.6*Math.sin(w):c.fault==='ball'?1+.7*Math.sin(tau*f.FTF*t):1;
        fault=radial*mod*(2.3*Math.sin(phase)+1.4*Math.sin(2*phase)+
          11*Math.exp(-1600*age)*Math.sin(tau*2900*age));
      }
    }
    out[i]=load*(base+fault*gain);
  }
  return out;
}
export function rms(v) { return Math.sqrt(v.reduce((s,x)=>s+x*x,0)/v.length); }
export function validate(c) {
  if(!Number.isInteger(c.rpm)||c.rpm<60||c.rpm>3600||!Number.isFinite(c.load)||c.load<0||c.load>100||
    !Number.isFinite(c.level)||c.level<0||c.level>100||!Object.hasOwn(conditions,c.fault)||
    !bearings[c.bearing]||!Number.isSafeInteger(c.seed))return 'invalid';
  if(c.fault==='sensor')return 'flat';
  return 'ok';
}
export function packet(c) {
  return {sec:c.sec, rms:axes.map((_,a)=>rms(wave(c,a,5120))), temp:temperature(c)};
}
export function status(rms,limits){
  return !Number.isFinite(rms)?'missing':rms>=limits[1]?'alarm':rms>=limits[0]?'warning':'ok';
}
// Keep both extrema in each bucket so narrow peaks survive display decimation.
export function plotPoints(series, limit, pixels=1600) {
  const x=[],y=[],v=series.values, end=Math.min(v.length,Math.floor(limit/series.step)+1);
  const stride=Math.max(1,Math.ceil(end/pixels));
  for(let i=0;i<end;i+=stride){
    let low=i, high=i;
    for(let j=i+1;j<Math.min(i+stride,end);j++){
      if(v[j]<v[low])low=j;
      if(v[j]>v[high])high=j;
    }
    for(const k of low===high?[low]:[Math.min(low,high),Math.max(low,high)]){x.push(k*series.step);y.push(v[k]);}
  }
  return {x,y};
}
