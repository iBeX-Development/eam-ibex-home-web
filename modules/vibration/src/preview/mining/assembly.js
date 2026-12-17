import {clean,norm} from '../equipment.js';

export const assemblies=[
 ['ENG','Дизель хөдөлгүүр','Diesel engine'],['MOT','Цахилгаан хөдөлгүүр','Electric motor'],
 ['GEN','Генератор','Generator'],['GRB','Редуктор','Gearbox'],['PMP','Насос','Pump'],
 ['FAN','Сэнс','Fan'],['CMP','Компрессор','Compressor'],['DRV','Хөтлүүр','Drive'],['OTH','Бусад','Other']
];
export const partTypes=[
 ['shaft','Гол','Shaft'],['bearing','Холхивч','Bearing'],['gear','Араа','Gear'],
 ['coupling','Холбоос муфт','Coupling'],['rotor','Ротор','Rotor'],['other','Бусад','Other']
];
export const emptyInstallation=()=>({year:'',designation:'',variant:'',evidence:'',verified:false,units:[]});
function bad(mn,en){
  throw Object.assign(new Error(mn+' / '+en),{code:'INSTALLATION_INVALID',status:422});
}
function text(v,len=100){
  const value=clean(v);
  if(value.length>len||/[\x00-\x1f]/.test(value))bad('Текстийн урт эсвэл тэмдэгт буруу байна.','Check text length and characters.');
  return value;
}
function tags(){
  const used=new Set();
  return v=>{
    const code=text(v,40);
    if(!code||used.has(norm(code)))bad('Зангилаа, эд ангийн код дутуу эсвэл давхардсан.','Missing or duplicate assembly or part code.');
    used.add(norm(code));return code;
  };
}
function list(rows){
  if(!Array.isArray(rows))bad('Бүтцийг шалгана уу.','Invalid installation structure.');
  return rows;
}
function choice(kind,items){
  if(!items.some(([k])=>k===kind))bad('Төрлөө шалгана уу.','Check assembly or part type.');
  return kind;
}
export function prepareInstallation(input,points){
  if(input==null)return;
  const result={year:text(input.year,4),designation:text(input.designation,120),variant:text(input.variant,240),
    evidence:text(input.evidence,200),verified:input.verified===true,units:[]};
  if(result.year && (!/^\d{4}$/.test(result.year)||Number(result.year)<1000||Number(result.year)>new Date().getFullYear()+1)){
    bad('Үйлдвэрлэсэн оныг шалгана уу.','Check manufacturing year.');
  }
  if(result.verified&&!result.evidence)bad('Баталгаажуулсан эх баримтаа оруулна уу.','Enter the evidence used for verification.');
  const pointCodes=new Map(points.map(p=>[norm(p.code),p.code])),assigned=new Set(),unitTag=tags();
  for(const unit of list(input.units??[])){
    const saved={code:unitTag(unit.code),kind:choice(unit.kind,assemblies),model:text(unit.model,150),serial:text(unit.serial),parts:[]};
    if(clean(unit.rpm)){
      const rpm=Number(unit.rpm);
      if(!Number.isFinite(rpm)||rpm<=0)bad('Зангилааны эргэлт 0-ээс их байна.','Assembly speed must be positive.');
      saved.rpm=rpm;
    }
    const partTag=tags();
    for(const p of list(unit.parts??[])){
      const part={code:partTag(p.code),kind:choice(p.kind,partTypes),model:text(p.model,120),points:[]};
      for(const code of list(p.points??[])){
        const key=norm(code);
        if(!pointCodes.has(key)||assigned.has(key))bad('Хэмжилтийн цэг давхардсан эсвэл байхгүй байна.','Measurement point is missing or already linked.');
        assigned.add(key);part.points.push(pointCodes.get(key));
      }
      saved.parts.push(part);
    }
    result.units.push(saved);
  }
  if(result.units.length||result.year||result.designation||result.variant||result.evidence)return result;
}
export function positionOf(installation,point){
  for(const unit of installation?.units||[]){
    const part=unit.parts.find(p=>p.points.some(code=>norm(code)===norm(point.code)));
    if(part)return [unit.code,part.code,part.model].filter(Boolean).join(' / ');
  }
  return '';
}
