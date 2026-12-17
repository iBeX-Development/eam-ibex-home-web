// Evidence is fetched only when a user opens the corresponding model.
// The loader list is explicit so Node tests and Vite use identical files.
const loaders = {
  TRK:()=>import('./data/TRK.json',{with:{type:'json'}}),
  EXC:()=>import('./data/EXC.json',{with:{type:'json'}}),
  LDR:()=>import('./data/LDR.json',{with:{type:'json'}}),
  MOT:()=>import('./data/MOT.json',{with:{type:'json'}}),
  GEN:()=>import('./data/GEN.json',{with:{type:'json'}}),
  CRS:()=>import('./data/CRS.json',{with:{type:'json'}}),
  MIL:()=>import('./data/MIL.json',{with:{type:'json'}}),
  SCR:()=>import('./data/SCR.json',{with:{type:'json'}}),
  CNV:()=>import('./data/CNV.json',{with:{type:'json'}}),
  GRB:()=>import('./data/GRB.json',{with:{type:'json'}}),
  CMP:()=>import('./data/CMP.json',{with:{type:'json'}}),
  HPU:()=>import('./data/HPU.json',{with:{type:'json'}}),
};
export async function sourceIndex(){
  return (await import('./data/sources.json',{with:{type:'json'}})).default;
}
export async function modelEvidence(info){
  const [group, fields, sources]=await Promise.all([
    loaders[info.group](), import('./data/fields.json',{with:{type:'json'}}), sourceIndex()
  ]);
  return group.default[info.id].map(([src,line,locator,field,value,unit,condition,grade])=>
    ({src,line,locator,field,en:fields.default[field],value,unit,condition,grade,source:sources[src]}));
}

export function hasRatios(m){
  return m?.mining?.group==='GRB' && ['NORD','SEW-EURODRIVE'].includes(m.mining.maker);
}
export async function gearRows(model){
  if(!hasRatios(model))return [];
  const {default:data}=await import('./data/ratios.json',{with:{type:'json'}});
  const {designation, maker}=model.mining;
  return (maker==='NORD'
    ? data.nord.filter(r=>[r.model_a,r.model_b].includes(designation))
    : data.sew.filter(r=>designation==='X.F.. '+r.size))
    .sort((a,b)=>a.nominal-b.nominal||a.exact-b.exact);
}

export const codeKey=s=>String(s??'').normalize('NFKC').toUpperCase().replace(/\s/g,'');
// Never strip bearing suffixes, seals, cage or internal clearance.
export function bearingCandidates(codes,options,position){
  const ends=position.toUpperCase();
  const hits=new Map();
  for(const ref of codes||[]){
    if(ref.end && ref.end!==ends)continue;
    for(const o of options){
      if(o.status!=='active'||!codeKey(ref.code)||codeKey(o.model)!==codeKey(ref.code))continue;
      hits.set(o.id,{...ref,id:o.id,title:o.brand+' '+o.model});
    }
  }
  return [...hits.values()];
}

// Only a directly comparable, unambiguous rating may be offered for explicit
// use in registration. No speeds of engines, auxiliary drives, tests or limits.
export function suggestedSpecs(m,facts){
  if(!m.builtin||!m.mining?.proposal||m.mining.review||m.mining.kind==='series')return {};
  const specs={};
  const take=(key,unit,...fields)=>{
    const rows=facts.filter(f=>fields.includes(f.field)&&f.unit===unit&&f.grade==='candidate');
    const vals=new Set(rows.map(r=>Number(r.value)));
    if(vals.size===1 && Number.isFinite([...vals][0]) && [...vals][0]>0)specs[key]=[...vals][0];
  };
  switch(m.categoryCode){
    case 'MOT':take('kw','kW','Чадал');take('amps','A','400 В гүйдэл');take('poles','','Туйл');break;
    case 'VEH':take('kw','kW','Чадал','Нийт чадал','SAE J1995');break;
    case 'CRS':take('kw','kW','Чадал');break;
    case 'MIL':take('kw','kW','Моторын чадал','Моторын сонголт');break;
    case 'GEN':
      take('hz','Hz','Давтамж');
      if(m.mining.sourceId==='Z1'){take('kva','kVA','Бүрэн чадал');take('volts','V','Хүчдэл');}
      break;
  }
  return specs;
}
