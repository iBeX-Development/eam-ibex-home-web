import { workbook } from '../preview/export.js';
import { plotPoints, rate, size, bearings } from './plant.js';
const stamp='VIRTUAL  /  iBeX Vibration analysis';
const clean=text=>String(text??'').replace(/[\u0000-\u001f]/g,' ').trim();
function* rows(series,method) {
  const data=series.filter(s=>s.method===method);
  yield [stamp,method.toUpperCase(),data[0].yUnit];
  yield [data[0].xUnit,...data.map(s=>s.channelId)];
  for(let n=0;n<data[0].values.length;n++)yield [n*data[0].step,...data.map(s=>s.values[n])];
}
export function sheet(data){
  const {key,config:c,series,summary,decision,note,condition,limits}=data;
  return workbook([{name:'VIRTUAL',rows:[[stamp],['Record',key],['Equipment',c.id],['Scenario',condition],
    ['RPM',c.rpm],['Load %',c.load],['Severity %',c.fault==='healthy'?0:c.level],['Fs (Hz)',rate],['Samples per axis',size],
    ['Bearing',bearings[c.bearing].code],['Teaching limits (m/s²)',...limits],['Review',decision],['Comment',clean(note)],
    ['Axis','Peak Hz','Peak m/s²','PSD RMS m/s²','Wave RMS m/s²'],...summary.map(r=>[r.axis,r.peak.frequency,r.peak.value,r.psd,r.rms])]},
    ...['fft','psd','waveform'].map(method=>({name:'VIRTUAL '+method.toUpperCase(),rows:rows(series,method)}))]);
}
export async function pdf(data,bytes){
  const [{PDFDocument,rgb},{default:fontkit}]=await Promise.all([import('pdf-lib'),import('@pdf-lib/fontkit')]);
  const doc=await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font=await doc.embedFont(bytes,{subset:true});
  doc.setTitle('VIRTUAL · '+data.key);
  const page=doc.addPage([595,842]), ink=rgb(.11,.16,.26), violet=rgb(.38,.25,.69);
  const text=(s,x,y,size=11,color=ink)=>page.drawText(clean(s),{x,y,size,color,font});
  const {config:c,lang,summary,condition,decision,note,limits,series}=data;
  const t=(mn,en)=>lang==='en'?en:mn;
  page.drawRectangle({x:0,y:760,width:595,height:82,color:ink});
  text(stamp,36,792,20,rgb(1,1,1));
  text(t('Сургалтын тайлан','Training report')+'   /   '+data.key+'    ·    '+c.id,36,718,18);
  text(condition+'   ·   '+c.rpm+' RPM   ·   '+c.load+'%   ·   '+bearings[c.bearing].code,36,688);
  text('DE-01     /     '+summary.map(r=>r.axis).join(' · ')+'     /     25,600 Hz     /     5 s     /     128,000 × '+summary.length,36,664);
  text(t('Хяналт','Review')+'    ·    '+decision,36,638,12,violet);
  const columns=[36,115,210,335,460];
  ['Axis','Peak Hz','Peak m/s²','PSD RMS','RMS (m/s²)'].forEach((s,i)=>text(s,columns[i],598,11,violet));
  summary.forEach((r,j)=>[r.axis,r.peak.frequency,r.peak.value,r.psd,r.rms].forEach((v,i)=>text(typeof v==='number'?v.toFixed(4):v,columns[i],573-j*23)));
  const limit=c.fault==='gear'?2000:c.fault==='cavitation'?12800:250;
  const lines=series.filter(s=>s.method==='fft').map(s=>({...plotPoints(s,limit,600),axis:s.channelId}));
  const max=Math.max(1e-7,...lines.flatMap(s=>s.y));
  text('FFT     /     0 – '+limit+' Hz     /     '+max.toFixed(3)+' m/s² peak',36,472,12);
  for(let i=0;i<=4;i++){
    const y=255+i*45;
    page.drawLine({start:{x:36,y},end:{x:554,y},color:rgb(.86,.87,.94),thickness:.5});
    text(String(i*limit/4),36+i*124,233,9);
  }
  lines.forEach(({x,y,axis},j)=>{
    const color=[rgb(.22,.38,.88),rgb(.11,.56,.5),rgb(.82,.44,.08)][['X','Y','Z'].indexOf(axis)];
    text(axis,450+j*30,473,11,color);
    const pt=i=>({x:36+518*x[i]/limit,y:255+180*y[i]/max});
    for(let i=1;i<x.length;i++)page.drawLine({start:pt(i-1),end:pt(i),color,thickness:.7});
  });
  text(t('Сургалтын босго','Training limits')+'   ·   '+limits.join(' / ')+' m/s² RMS',36,198);
  const content=clean(note)||t('Тэмдэглэл оруулаагүй.','No review note.');
  let line='',y=168;
  for(const word of content.split(/\s+/)){
    if(line&&font.widthOfTextAtSize(line+' '+word,10)>518){text(line,36,y,10);line='';y-=15;}
    if(line)line+=' ';
    for(const ch of word){
      if(font.widthOfTextAtSize(line+ch,10)>518){text(line,36,y,10);line='';y-=15;}
      line+=ch;
    }
  }
  text(line,36,y,10);
  text(t('VIRTUAL  ·  Зөвхөн сургалтад зориулсан зохиомол өгөгдөл.','VIRTUAL  ·  Synthetic data for training only.'),36,35,11,violet);
  return new Blob([await doc.save()],{type:'application/pdf'});
}
